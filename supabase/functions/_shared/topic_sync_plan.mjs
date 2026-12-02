// ============================================================
// Planejamento do sync Storage → teachings_topics (Node + Deno).
// ============================================================
// Puro, sem deps e sem I/O: recebe os tópicos extraídos do JSON
// (topic_normalize.mjs) e as linhas que já estão no banco, e decide
// o que gravar, o que mandar à Voyage e o que apagar. Usado por
// supabase/functions/sync-teaching-topic e testado em
// tests/topic_sync_plan.test.mjs.
//
// Regras (motivo: mudanças em massa no Storage — ex.: 1500 arquivos com
// só metadados tocados em 20/05/2026 — não podem virar 17 mil gravações
// no índice HNSW nem 17 mil embeddings pagos):
//   - tópico com texto igual e embedding em dia → nenhuma gravação;
//   - tópico novo ou com texto mudado → grava texto + embedding novo;
//   - tópico com texto igual mas embedding faltando/velho → só re-embedda;
//   - tópico que sumiu do JSON → apaga.
//
// "Embedding velho" = embedding nulo, embedding_updated_at nulo, ou
// embedding_updated_at < source_updated_at. É o MESMO critério da SQL
// private.teachings_topics_pending() (migration
// teachings_topics_reconcile_throttle.sql). Se mudar aqui, mude lá —
// senão o reconcile fica disparando arquivos que a função acha em dia.
// ============================================================

// Colunas de texto que esta função grava (as de navegação — nav_title_*,
// section_* — são do seeder e ficam como estão).
export const TEXT_FIELDS = ['title_pt', 'content_pt', 'title_ja', 'content_ja'];

const EMBED_FIELDS = [
  'title_pt', 'nav_title_pt', 'section_pt', 'content_pt',
  'title_ja', 'nav_title_ja', 'section_ja', 'content_ja',
];
const NAV_FIELDS = ['nav_title_pt', 'nav_title_ja', 'section_pt', 'section_ja'];

// Igual a scripts/generate_topic_embeddings.mjs (MAX_CHARS_PER_DOC).
export const VOYAGE_MAX_CHARS = 6000;

export function buildEmbedInput(r) {
  const parts = EMBED_FIELDS.map((k) => r[k]).filter(Boolean);
  let text = parts.join('\n\n');
  if (text.length > VOYAGE_MAX_CHARS) text = text.slice(0, VOYAGE_MAX_CHARS);
  return text;
}

// '' e null significam "sem valor" nos dois lados.
const norm = (v) => (v === undefined || v === null || v === '' ? null : v);

// Timestamp em milissegundos. O banco guarda µs e o JS só tem ms
// (Date.parse trunca os µs); o SQL compara com date_trunc('milliseconds')
// pelo mesmo motivo.
export function tsMs(v) {
  if (!v) return null;
  const n = Date.parse(v);
  return Number.isNaN(n) ? null : n;
}

export function embeddingIsStale(existing, hasEmbedding) {
  if (!hasEmbedding) return true;
  const emb = tsMs(existing.embedding_updated_at);
  if (emb === null) return true;
  const src = tsMs(existing.source_updated_at);
  return src !== null && emb < src;
}

export function textChanged(row, existing) {
  return TEXT_FIELDS.some((k) => norm(row[k]) !== norm(existing[k]));
}

// rows:             saída de extractTopicsFromJson (vol, file, topic_idx, title_pt, content_pt, title_ja, content_ja)
// existing:         linhas do banco para (vol, file), com TEXT_FIELDS, NAV_FIELDS,
//                   source_updated_at, updated_at, embedding_updated_at
// nullEmbeddingIdx: topic_idx das linhas do banco com embedding IS NULL
// nowIso:           relógio desta execução (vai para updated_at quando o texto muda)
//
// Retorna:
//   work:  [{ row, isNew, textChanged, updatedAt, existingSourceTs, input }]
//          — tudo que precisa de embedding novo (e portanto de gravação)
//   trim:  topic_idx que existem no banco e sumiram do JSON
//   stats: contagens para o log/resposta
export function planTopicSync({ rows, existing, nullEmbeddingIdx = [], nowIso }) {
  const byIdx = new Map(existing.map((e) => [e.topic_idx, e]));
  const noEmbedding = new Set(nullEmbeddingIdx);
  const keep = new Set();
  const work = [];
  const stats = { inserted: 0, changed: 0, reembed: 0, unchanged: 0, trimmed: 0 };

  for (const r of rows) {
    keep.add(r.topic_idx);
    const ex = byIdx.get(r.topic_idx);
    if (!ex) {
      stats.inserted++;
      work.push({
        row: r, isNew: true, textChanged: true,
        updatedAt: nowIso, existingSourceTs: null,
        input: buildEmbedInput(r),
      });
      continue;
    }
    const changed = textChanged(r, ex);
    const stale = embeddingIsStale(ex, !noEmbedding.has(r.topic_idx));
    if (!changed && !stale) {
      stats.unchanged++;
      continue;
    }
    if (changed) stats.changed++;
    else stats.reembed++;
    const merged = { ...r };
    for (const k of NAV_FIELDS) merged[k] = ex[k] ?? null;
    work.push({
      row: r, isNew: false, textChanged: changed,
      // updated_at = quando o texto mudou pela última vez. Re-embed sem
      // mudança de texto preserva o valor antigo.
      updatedAt: changed ? nowIso : (ex.updated_at ?? nowIso),
      existingSourceTs: ex.source_updated_at ?? null,
      input: buildEmbedInput(merged),
    });
  }

  const trim = existing
    .map((e) => e.topic_idx)
    .filter((idx) => !keep.has(idx))
    .sort((a, b) => a - b);
  stats.trimmed = trim.length;

  return { work, trim, stats };
}

// Linha para o upsert em teachings_topics.
//  - com embedding: grava texto + embedding + embedding_updated_at;
//  - sem embedding (Voyage falhou/sem chave): só faz sentido para texto
//    novo/mudado, e zera embedding_updated_at para marcar o vetor antigo
//    como velho sem apagá-lo (a busca segue usando o vetor antigo até o
//    reconcile conseguir re-embeddar).
// As duas formas têm conjuntos de colunas fixos: o PostgREST preenche com
// NULL as colunas que faltam num lote, então nunca misture as duas no
// mesmo upsert.
/**
 * @param {any} w item de planTopicSync().work
 * @param {{ sourceTs: string | null, embedding?: number[] | null, embeddedAt?: string | null }} opts
 */
export function upsertRowFor(w, { sourceTs, embedding = null, embeddedAt = null }) {
  const r = w.row;
  const base = {
    vol: r.vol,
    file: r.file,
    topic_idx: r.topic_idx,
    title_pt: r.title_pt ?? null,
    content_pt: r.content_pt ?? null,
    title_ja: r.title_ja ?? null,
    content_ja: r.content_ja ?? null,
    source_updated_at: sourceTs ?? w.existingSourceTs ?? null,
    updated_at: w.updatedAt,
  };
  if (embedding) return { ...base, embedding, embedding_updated_at: embeddedAt };
  return { ...base, embedding_updated_at: null };
}

// Fatia itens em lotes com teto de itens E de caracteres. A Voyage limita
// tokens por requisição (~120k no voyage-3); JA chega perto de 1 token por
// caractere, então 80k chars por lote deixa folga mesmo no pior caso.
export function chunkByBudget(items, { maxItems, maxChars, size = (it) => it.input.length }) {
  const out = [];
  let cur = [];
  let chars = 0;
  for (const it of items) {
    const n = size(it);
    if (cur.length > 0 && (cur.length >= maxItems || chars + n > maxChars)) {
      out.push(cur);
      cur = [];
      chars = 0;
    }
    cur.push(it);
    chars += n;
  }
  if (cur.length > 0) out.push(cur);
  return out;
}
