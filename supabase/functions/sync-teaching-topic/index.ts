// ============================================================
// sync-teaching-topic — webhook handler para storage.objects
// ============================================================
// Recebe payload de Database Webhook do Supabase quando objetos
// no bucket `teachings` são INSERIDOS/ATUALIZADOS/DELETADOS.
// Atualiza a tabela `teachings_topics` para refletir a mudança.
// Também é chamada pelo cron `reconcile_teachings_topics()` (migration
// teachings_topics_reconcile_throttle.sql), com o mesmo payload.
//
// Configuração no painel:
//   Database → Webhooks → Create
//     - Table: storage.objects
//     - Events: INSERT, UPDATE, DELETE
//     - HTTP Request → POST → URL desta função
//     - HTTP Headers → Authorization: Bearer <SYNC_WEBHOOK_SECRET>
//
// ⚠️ verify_jwt = false (supabase/config.toml): o segredo acima não é JWT.
//
// Variáveis de ambiente esperadas (supabase secrets set ...):
//   SUPABASE_URL                  (auto)
//   SUPABASE_SERVICE_ROLE_KEY     (auto)
//   SYNC_WEBHOOK_SECRET           (definir manualmente, mesmo valor do header acima)
//   VOYAGE_API_KEY                (embeddings; sem ela o sync de texto segue
//                                  e os embeddings ficam marcados como velhos)
//
// Custo por chamada (motivo do desenho: mudanças em massa no Storage, como
// os ~1500 arquivos com só metadados tocados em 20/05/2026, não podem
// derrubar o banco nem gastar Voyage à toa):
//   - lê os tópicos que já estão no banco e compara com o JSON;
//   - tópico igual e com embedding em dia: nenhuma gravação;
//   - tópico novo/mudado (ou com embedding velho): embedding em lotes
//     de ≤32 entradas e ≤80k chars, e UMA gravação por tópico
//     (texto + embedding juntos);
//   - tópico que sumiu do JSON: apagado;
//   - no fim, grava o estado do arquivo em teachings_files_sync — é isso
//     que diz ao reconcile que o arquivo está em dia.
// ============================================================

import { serve } from 'https://deno.land/std@0.192.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { extractTopicsFromJson } from '../_shared/topic_normalize.mjs';
import { chunkByBudget, planTopicSync, upsertRowFor } from '../_shared/topic_sync_plan.mjs';

const PATH_RE = /^(mioshiec[1-9])\/(.+)\.json$/;
const BUCKET = 'teachings';

const VOYAGE_URL = 'https://api.voyageai.com/v1/embeddings';
const VOYAGE_MODEL = 'voyage-3';
// Lote por chamada à Voyage, que também é o lote de gravação no banco.
// O maior arquivo (mioshiec2/IDS5.html) tem 199 tópicos / 249k chars:
// numa chamada só, estourava o limite de tokens por requisição.
const VOYAGE_BATCH_MAX_INPUTS = 32;
const VOYAGE_BATCH_MAX_CHARS = 80_000;
const VOYAGE_TIMEOUT_MS = 30_000;
const VOYAGE_RETRIES = 2;

const EXISTING_COLUMNS = [
  'topic_idx',
  'title_pt', 'content_pt', 'title_ja', 'content_ja',
  'nav_title_pt', 'nav_title_ja', 'section_pt', 'section_ja',
  'source_updated_at', 'updated_at', 'embedding_updated_at',
].join(',');

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Uma chamada à Voyage, com retry curto em 429/5xx/erro de rede.
async function voyageEmbed(key: string, inputs: string[]): Promise<number[][]> {
  for (let attempt = 0; ; attempt++) {
    const retryLeft = attempt < VOYAGE_RETRIES;
    let res: Response;
    try {
      res = await fetch(VOYAGE_URL, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ input: inputs, model: VOYAGE_MODEL, input_type: 'document' }),
        signal: AbortSignal.timeout(VOYAGE_TIMEOUT_MS),
      });
    } catch (e) {
      if (retryLeft) { await sleep(1000 * 3 ** attempt); continue; }
      throw new Error(`voyage_fetch: ${(e as Error).message}`);
    }
    if ((res.status === 429 || res.status >= 500) && retryLeft) {
      await res.body?.cancel();
      await sleep(1000 * 3 ** attempt);
      continue;
    }
    if (!res.ok) {
      const body = (await res.text().catch(() => '')).slice(0, 200);
      throw new Error(`voyage_${res.status}: ${body}`);
    }
    const json = await res.json();
    const data = Array.isArray(json?.data) ? [...json.data] : [];
    data.sort((a: any, b: any) => (a.index ?? 0) - (b.index ?? 0));
    const embeds: number[][] = data.map((d: any) => d.embedding);
    if (embeds.length !== inputs.length || embeds.some((e) => !Array.isArray(e))) {
      throw new Error('voyage_shape');
    }
    return embeds;
  }
}

async function upsertTopics(supabase: any, rows: any[]) {
  if (rows.length === 0) return;
  const { error } = await supabase
    .from('teachings_topics')
    .upsert(rows, { onConflict: 'vol,file,topic_idx' });
  if (error) throw new Error(`upsert: ${error.message}`);
}

type WebhookPayload = {
  type: 'INSERT' | 'UPDATE' | 'DELETE';
  table: string;
  schema: string;
  record: {
    bucket_id?: string;
    name?: string;
    updated_at?: string;
  } | null;
  old_record: {
    bucket_id?: string;
    name?: string;
  } | null;
};

serve(async (req) => {
  if (req.method !== 'POST') {
    return new Response('Method not allowed', { status: 405 });
  }

  // Auth: shared secret via Authorization header.
  const expected = Deno.env.get('SYNC_WEBHOOK_SECRET');
  if (!expected) {
    return new Response('Server misconfigured (SYNC_WEBHOOK_SECRET unset)', { status: 500 });
  }
  const auth = req.headers.get('Authorization') || '';
  const got = auth.startsWith('Bearer ') ? auth.slice(7) : auth;
  if (got !== expected) {
    return new Response('Unauthorized', { status: 401 });
  }

  let payload: WebhookPayload;
  try {
    payload = await req.json();
  } catch {
    return new Response('Bad JSON', { status: 400 });
  }

  // Garante que é um evento da tabela storage.objects.
  if (payload.schema !== 'storage' || payload.table !== 'objects') {
    return new Response('Ignored (not storage.objects)', { status: 200 });
  }

  const isDelete = payload.type === 'DELETE';
  const rec = isDelete ? payload.old_record : payload.record;
  if (!rec || rec.bucket_id !== BUCKET || !rec.name) {
    return new Response('Ignored (bucket/path mismatch)', { status: 200 });
  }

  const m = rec.name.match(PATH_RE);
  if (!m) {
    return new Response('Ignored (path does not match mioshiecN/*.json)', { status: 200 });
  }
  const vol = m[1];
  const fileKey = m[2];

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );

  try {
    if (isDelete) {
      const { error } = await supabase
        .from('teachings_topics')
        .delete()
        .eq('vol', vol)
        .eq('file', fileKey);
      if (error) throw new Error(`delete: ${error.message}`);
      const { error: stErr } = await supabase
        .from('teachings_files_sync')
        .delete()
        .eq('vol', vol)
        .eq('file', fileKey);
      if (stErr) console.warn(`[sync-teaching-topic] estado ${vol}/${fileKey}: ${stErr.message}`);
      return new Response(JSON.stringify({ ok: true, action: 'deleted', vol, file: fileKey }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }

    // INSERT/UPDATE: baixa e normaliza.
    const { data: blob, error: dlErr } = await supabase
      .storage
      .from(BUCKET)
      .download(`${vol}/${fileKey}.json`);
    if (dlErr) throw new Error(`download: ${dlErr.message}`);

    let json: unknown;
    try {
      json = JSON.parse(await blob.text());
    } catch (e) {
      throw new Error(`parse: ${(e as Error).message}`);
    }

    const { rows } = extractTopicsFromJson({ vol, file: fileKey, json });
    const sourceTs = payload.record?.updated_at || null;
    const nowIso = new Date().toISOString();

    // O que já está no banco para este arquivo. O embedding em si não vem
    // (1024 números por linha); basta saber quais linhas não têm.
    const { data: existing, error: exErr } = await supabase
      .from('teachings_topics')
      .select(EXISTING_COLUMNS)
      .eq('vol', vol)
      .eq('file', fileKey)
      .order('topic_idx');
    if (exErr) throw new Error(`select: ${exErr.message}`);
    const { data: noEmb, error: neErr } = await supabase
      .from('teachings_topics')
      .select('topic_idx')
      .eq('vol', vol)
      .eq('file', fileKey)
      .is('embedding', null);
    if (neErr) throw new Error(`select embedding: ${neErr.message}`);

    // Nota: nav_title_pt/ja e section_pt/ja são gravados apenas pelo seeder
    // (seed_teachings_topics.mjs) a partir de site_data/section_map.js.
    // O upsert daqui NÃO inclui essas colunas, então o ON CONFLICT preserva
    // os valores existentes em updates (e eles entram no texto do embedding).
    // Em INSERTs novos (arquivo criado via Storage sem passar pelo seeder),
    // ficam NULL até a próxima rodada do seeder.
    const plan = planTopicSync({
      rows,
      existing: existing || [],
      nullEmbeddingIdx: (noEmb || []).map((r: any) => r.topic_idx),
      nowIso,
    });

    // Embedding + gravação, lote a lote. Se a Voyage falhar (depois dos
    // retries), para de chamá-la nesta execução: tópicos com texto novo são
    // gravados sem embedding novo (embedding_updated_at = NULL marca o vetor
    // antigo como velho) e o reconcile tenta de novo depois. Tópicos que só
    // precisavam de re-embed ficam como estão.
    const voyageKey = Deno.env.get('VOYAGE_API_KEY');
    let embedError: string | null = voyageKey ? null : 'no_key';
    let embedded = 0;
    let embedFailed = 0;
    const chunks = chunkByBudget(plan.work, {
      maxItems: VOYAGE_BATCH_MAX_INPUTS,
      maxChars: VOYAGE_BATCH_MAX_CHARS,
    });
    for (const chunk of chunks) {
      let embeds: number[][] | null = null;
      if (!embedError) {
        try {
          embeds = await voyageEmbed(voyageKey!, chunk.map((w: any) => w.input));
        } catch (e) {
          embedError = (e as Error).message;
        }
      }
      if (embeds) {
        const embeddedAt = new Date().toISOString();
        await upsertTopics(supabase, chunk.map((w: any, i: number) =>
          upsertRowFor(w, { sourceTs, embedding: embeds![i], embeddedAt })));
        embedded += chunk.length;
      } else {
        embedFailed += chunk.length;
        await upsertTopics(supabase, chunk
          .filter((w: any) => w.textChanged)
          .map((w: any) => upsertRowFor(w, { sourceTs })));
      }
    }
    if (embedError && embedError !== 'no_key') {
      console.warn(`[sync-teaching-topic] embedding falhou ${vol}/${fileKey}: ${embedError}`);
    }

    // Trim: apaga tópicos que existem no banco e sumiram do JSON.
    if (plan.trim.length > 0) {
      const { error: trimErr } = await supabase
        .from('teachings_topics')
        .delete()
        .eq('vol', vol)
        .eq('file', fileKey)
        .in('topic_idx', plan.trim);
      if (trimErr) throw new Error(`trim: ${trimErr.message}`);
    }

    // Estado do arquivo: é o que tira o arquivo da fila do reconcile quando
    // nada mudou (sem isso, só metadados tocados = pendente para sempre).
    // Falha aqui não desfaz o sync; no pior caso o reconcile dispara o
    // arquivo de novo, e aí não há nada para gravar.
    const { error: stErr } = await supabase
      .from('teachings_files_sync')
      .upsert({
        vol,
        file: fileKey,
        source_updated_at: sourceTs,
        synced_at: new Date().toISOString(),
        topics: rows.length,
      }, { onConflict: 'vol,file' });
    if (stErr) console.warn(`[sync-teaching-topic] estado ${vol}/${fileKey}: ${stErr.message}`);

    return new Response(
      JSON.stringify({
        ok: true,
        action: payload.type.toLowerCase(),
        vol,
        file: fileKey,
        rows: rows.length,
        inserted: plan.stats.inserted,
        changed: plan.stats.changed,
        reembed: plan.stats.reembed,
        unchanged: plan.stats.unchanged,
        trimmed: plan.stats.trimmed,
        embedded,
        embed_failed: embedFailed,
        ...(embedError ? { embed_error: embedError } : {}),
        ...(stErr ? { state_error: stErr.message } : {}),
      }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  } catch (err) {
    console.error(`[sync-teaching-topic] ${vol}/${fileKey}:`, err);
    return new Response(
      JSON.stringify({ ok: false, error: (err as Error).message, vol, file: fileKey }),
      { status: 500, headers: { 'content-type': 'application/json' } }
    );
  }
});
