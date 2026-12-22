// ============================================================
// claude-review — o Claude relê um Ensinamento ao lado do japonês e sugere
// correções e notas do tradutor. Não altera nenhum texto: só grava as
// sugestões em claude_reviews, para o admin decidir uma a uma.
//
// Requer administrador. Cada chamada gasta crédito da API da Anthropic.
//
// Vars de ambiente (supabase secrets set ...):
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY  (auto)
//   ANTHROPIC_API_KEY                        (definir manualmente)
//
// Resposta: uma linha JSON por evento. { t: 'ping' } enquanto o Claude lê
// (sem isso a plataforma corta a conexão parada em 150 s) e, no fim,
// { t: 'done', review } ou { t: 'error', error }.
// ============================================================

import { serve } from 'https://deno.land/std@0.192.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import Anthropic from 'npm:@anthropic-ai/sdk@1.23.0';
import { MODEL, MODELS, dictionary, review, toText } from './review.mjs';

const ALLOWED_ORIGINS = ['https://www.cmu.org.br', 'https://cmu.org.br'];

function corsHeaders(req: Request) {
  const origin = req.headers.get('Origin') || '';
  const isLocalhost = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  return {
    'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) || isLocalhost ? origin : ALLOWED_ORIGINS[0],
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Vary': 'Origin',
  };
}

serve(async (req: Request) => {
  const CORS = corsHeaders(req);
  const json = (body: object, status: number) => new Response(JSON.stringify(body), {
    status, headers: { ...CORS, 'Content-Type': 'application/json' },
  });
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });

  try {
    const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const token = (req.headers.get('Authorization') || '').replace('Bearer ', '');
    if (!token) return json({ error: 'Unauthorized' }, 401);
    const { data: { user }, error: authError } = await db.auth.getUser(token);
    if (authError || !user) return json({ error: 'Token inválido' }, 401);
    const { data: profile } = await db.from('user_profiles').select('role').eq('id', user.id).single();
    if (profile?.role !== 'admin') return json({ error: 'Acesso restrito a administradores' }, 403);
    // Allowlist de admins (is_admin_uid, admin_hardening_2026_12.sql). Se a função
    // ainda não existe no banco, a chamada dá erro e vale só o cargo, como antes.
    const { data: allowed, error: allowErr } = await db.rpc('is_admin_uid', { p_uid: user.id });
    if (!allowErr && allowed !== true) return json({ error: 'Acesso restrito a administradores' }, 403);

    const apiKey = Deno.env.get('ANTHROPIC_API_KEY');
    if (!apiKey) return json({ error: 'ANTHROPIC_API_KEY não configurada no servidor' }, 500);

    const { vol, file, topicIdx, reportId, model = MODEL } = await req.json();
    if (!/^mioshiec\d$/.test(vol || '') || !/^[^/\\]+\.html$/.test(file || '') || !Number.isInteger(topicIdx)) {
      return json({ error: 'Ensinamento inválido' }, 400);
    }
    if (!Object.hasOwn(MODELS, model)) return json({ error: 'Modelo inválido' }, 400);

    const { data: blob, error: dlError } = await db.storage.from('teachings').download(`${vol}/${file}.json`);
    if (dlError || !blob) return json({ error: 'Texto não encontrado' }, 404);
    const topics = JSON.parse(await blob.text()).themes.flatMap((t: any) => t.topics || []);
    const topic = topics[topicIdx];
    const ja = toText(topic?.content);
    const pt = toText(topic?.content_ptbr || topic?.content_pt);
    if (!ja || !pt) return json({ error: 'Este Ensinamento não tem os dois textos para comparar' }, 400);

    let report: any = null;
    if (reportId) {
      const { data } = await db.from('translation_reports').select('*').eq('id', reportId).maybeSingle();
      if (data) report = { text: data.selected_text, description: data.description, kind: data.kind };
    }

    const { data: notes, error: notesError } = await db.from('translator_notes')
      .select('vol, file, topic_idx, status, term, reading, short_text, more_text, updated_at').neq('status', 'removed').neq('term', '');
    if (notesError) return json({ error: 'Não foi possível abrir os verbetes aprovados' }, 500);
    const entries = dictionary((notes || []).filter((n: any) => n.status === 'published'));
    // Rascunho também conta: o termo já foi tratado neste Ensinamento.
    const noted = [...new Set((notes || []).filter((n: any) => n.vol === vol && n.file === file && n.topic_idx === topicIdx).map((n: any) => n.term.trim()))] as string[];

    const enc = new TextEncoder();
    let open = true;
    const body = new ReadableStream({
      start(ctl) {
        const work = run(ctl);
        // Se o admin fechar a página, a leitura (já paga) segue e fica guardada.
        (globalThis as any).EdgeRuntime?.waitUntil?.(work);
        return work;
      },
      cancel() { open = false; },
    });
    async function run(ctl: ReadableStreamDefaultController) {
      const send = (o: object) => { if (open) try { ctl.enqueue(enc.encode(JSON.stringify(o) + '\n')); } catch { open = false; } };
      send({ t: 'ping' });
      const beat = setInterval(() => send({ t: 'ping' }), 10_000);
      try {
        const r = await review(new Anthropic({ apiKey }), { ja, pt, report, entries, noted, model });
        const { data, error } = await db.from('claude_reviews').insert({
          vol, file, topic_idx: topicIdx, summary: r.summary, items: r.items,
          model: r.model, usage: r.usage, cost_usd: r.cost, created_by: user.id,
        }).select().single();
        if (error) console.error('[claude-review] não gravou:', error.message);
        send({ t: 'done', review: data || { vol, file, topic_idx: topicIdx, summary: r.summary, items: r.items, cost_usd: r.cost, created_at: new Date().toISOString() } });
      } catch (e) {
        console.error('[claude-review]', e);
        const err = e as any;
        const msg = err?.status === 401 ? 'A chave da API foi recusada.'
          : /credit balance/i.test(err?.message || '') ? 'O crédito da API acabou.'
          : err?.status === 429 || err?.status === 529 ? 'A API está ocupada. Tente de novo em alguns minutos.'
          : err?.message || 'Falha ao consultar o Claude.';
        send({ t: 'error', error: msg, cost: err?.cost || 0 });
      } finally {
        clearInterval(beat);
        if (open) try { ctl.close(); } catch { /* já fechado */ }
      }
    }
    return new Response(body, { headers: { ...CORS, 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' } });
  } catch (e) {
    return json({ error: (e as Error).message }, 500);
  }
});
