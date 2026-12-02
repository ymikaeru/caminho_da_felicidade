// Testes do planejamento do sync Storage → teachings_topics
// (supabase/functions/_shared/topic_sync_plan.mjs, usado pela edge
// function sync-teaching-topic).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildEmbedInput,
  chunkByBudget,
  embeddingIsStale,
  planTopicSync,
  upsertRowFor,
  VOYAGE_MAX_CHARS,
} from '../supabase/functions/_shared/topic_sync_plan.mjs';
import { extractTopicsFromJson } from '../supabase/functions/_shared/topic_normalize.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NOW = '2026-12-02T10:00:00.000Z';
const SRC = '2026-05-20T03:04:05.123456+00:00';

const row = (idx, over = {}) => ({
  vol: 'mioshiec2', file: 'IDS5.html', topic_idx: idx,
  title_pt: `Título ${idx}`, content_pt: `Conteúdo ${idx}`,
  title_ja: `題 ${idx}`, content_ja: `本文 ${idx}`,
  ...over,
});

// Linha do banco "em dia": mesmo texto, embedding feito depois da source.
const dbRow = (idx, over = {}) => ({
  topic_idx: idx,
  title_pt: `Título ${idx}`, content_pt: `Conteúdo ${idx}`,
  title_ja: `題 ${idx}`, content_ja: `本文 ${idx}`,
  nav_title_pt: null, nav_title_ja: null, section_pt: null, section_ja: null,
  source_updated_at: SRC,
  updated_at: '2026-04-01T00:00:00+00:00',
  embedding_updated_at: '2026-05-21T00:00:00.000Z',
  ...over,
});

test('só metadados tocados: nada a gravar, nada a embeddar, nada a apagar', () => {
  const rows = [0, 1, 2].map((i) => row(i));
  const existing = [0, 1, 2].map((i) => dbRow(i));
  const plan = planTopicSync({ rows, existing, nullEmbeddingIdx: [], nowIso: NOW });
  assert.equal(plan.work.length, 0);
  assert.deepEqual(plan.trim, []);
  assert.deepEqual(plan.stats, { inserted: 0, changed: 0, reembed: 0, unchanged: 3, trimmed: 0 });
});

test('texto mudado em um tópico: só ele vai para a Voyage, com updated_at novo', () => {
  const rows = [row(0), row(1, { content_pt: 'Conteúdo revisado' }), row(2)];
  const existing = [0, 1, 2].map((i) => dbRow(i));
  const plan = planTopicSync({ rows, existing, nowIso: NOW });
  assert.equal(plan.work.length, 1);
  const [w] = plan.work;
  assert.equal(w.row.topic_idx, 1);
  assert.equal(w.textChanged, true);
  assert.equal(w.isNew, false);
  assert.equal(w.updatedAt, NOW);
  assert.match(w.input, /Conteúdo revisado/);
  assert.equal(plan.stats.changed, 1);
  assert.equal(plan.stats.unchanged, 2);
});

test('mudança só em title_ja ou content_ja também conta', () => {
  const existing = [dbRow(0), dbRow(1)];
  const plan = planTopicSync({
    rows: [row(0, { title_ja: '新題' }), row(1, { content_ja: null })],
    existing, nowIso: NOW,
  });
  assert.deepEqual(plan.work.map((w) => w.row.topic_idx), [0, 1]);
});

test('"" e null são o mesmo valor (não re-embedda à toa)', () => {
  const plan = planTopicSync({
    rows: [row(0, { title_pt: null, title_ja: null })],
    existing: [dbRow(0, { title_pt: '', title_ja: '' })],
    nowIso: NOW,
  });
  assert.equal(plan.work.length, 0);
});

test('embedding nulo / embedding_updated_at nulo / mais velho que a source → re-embed sem mexer em updated_at', () => {
  const rows = [0, 1, 2].map((i) => row(i));
  const existing = [
    dbRow(0),
    dbRow(1, { embedding_updated_at: null }),
    dbRow(2, { embedding_updated_at: '2026-05-01T00:00:00Z' }),
  ];
  const plan = planTopicSync({ rows, existing, nullEmbeddingIdx: [0], nowIso: NOW });
  assert.deepEqual(plan.work.map((w) => w.row.topic_idx), [0, 1, 2]);
  for (const w of plan.work) {
    assert.equal(w.textChanged, false);
    assert.equal(w.updatedAt, '2026-04-01T00:00:00+00:00');
  }
  assert.equal(plan.stats.reembed, 3);
});

test('diferença só de microssegundos não marca embedding como velho (paridade com date_trunc ms)', () => {
  // embedding_updated_at gravado pelo JS (ms) no mesmo ms da source (µs).
  assert.equal(embeddingIsStale(
    { source_updated_at: '2026-05-20T03:04:05.123456+00:00', embedding_updated_at: '2026-05-20T03:04:05.123Z' },
    true,
  ), false);
  assert.equal(embeddingIsStale(
    { source_updated_at: '2026-05-20T03:04:05.124+00:00', embedding_updated_at: '2026-05-20T03:04:05.123Z' },
    true,
  ), true);
  // sem source_updated_at não há como estar velho (mesmo que o SQL: NULL < x é falso)
  assert.equal(embeddingIsStale({ source_updated_at: null, embedding_updated_at: NOW }, true), false);
});

test('tópico novo é inserido; tópicos que sumiram são apagados, inclusive no meio', () => {
  // banco tem 0,1,2,3; JSON novo tem 0,2,4 (1 e 3 ficaram vazios/sumiram)
  const existing = [0, 1, 2, 3].map((i) => dbRow(i));
  const plan = planTopicSync({ rows: [row(0), row(2), row(4)], existing, nowIso: NOW });
  assert.deepEqual(plan.trim, [1, 3]);
  assert.deepEqual(plan.work.map((w) => [w.row.topic_idx, w.isNew]), [[4, true]]);
  assert.equal(plan.stats.inserted, 1);
  assert.equal(plan.stats.trimmed, 2);
});

test('arquivo sem tópicos indexáveis apaga tudo o que havia', () => {
  const plan = planTopicSync({ rows: [], existing: [dbRow(0), dbRow(5)], nowIso: NOW });
  assert.deepEqual(plan.trim, [0, 5]);
  assert.equal(plan.work.length, 0);
});

test('nav_title/section do banco entram no texto do embedding', () => {
  const plan = planTopicSync({
    rows: [row(0, { content_pt: 'novo' })],
    existing: [dbRow(0, { nav_title_pt: 'O Instante da Morte', section_ja: '霊界' })],
    nowIso: NOW,
  });
  assert.match(plan.work[0].input, /O Instante da Morte/);
  assert.match(plan.work[0].input, /霊界/);
});

test('buildEmbedInput: ordem dos campos e corte em VOYAGE_MAX_CHARS', () => {
  assert.equal(
    buildEmbedInput({ title_pt: 'a', content_pt: 'b', title_ja: null, content_ja: 'c', nav_title_pt: 'n' }),
    'a\n\nn\n\nb\n\nc',
  );
  assert.equal(buildEmbedInput({ content_pt: 'x'.repeat(10_000) }).length, VOYAGE_MAX_CHARS);
});

test('upsertRowFor: duas formas, cada uma com conjunto de colunas fixo', () => {
  const plan = planTopicSync({
    rows: [row(0, { content_pt: 'novo' }), row(1)],
    existing: [dbRow(0), dbRow(1, { embedding_updated_at: null })],
    nowIso: NOW,
  });
  const ok = plan.work.map((w) => upsertRowFor(w, { sourceTs: SRC, embedding: [0.1, 0.2], embeddedAt: NOW }));
  const fail = plan.work.map((w) => upsertRowFor(w, { sourceTs: SRC }));
  const keys = (r) => Object.keys(r).sort().join(',');
  assert.equal(new Set(ok.map(keys)).size, 1);
  assert.equal(new Set(fail.map(keys)).size, 1);
  assert.ok('embedding' in ok[0]);
  assert.equal(ok[0].embedding_updated_at, NOW);
  assert.ok(!('embedding' in fail[0]), 'sem embedding novo não pode apagar o vetor antigo');
  assert.equal(fail[0].embedding_updated_at, null);
  // nunca grava as colunas de navegação do seeder
  for (const r of [...ok, ...fail]) {
    for (const k of ['nav_title_pt', 'nav_title_ja', 'section_pt', 'section_ja']) assert.ok(!(k in r));
  }
  // updated_at: texto mudado → agora; só re-embed → preserva
  assert.equal(ok[0].updated_at, NOW);
  assert.equal(ok[1].updated_at, '2026-04-01T00:00:00+00:00');
});

test('upsertRowFor: sem updated_at no payload, preserva o source_updated_at do banco', () => {
  const [w] = planTopicSync({ rows: [row(0, { content_pt: 'x' })], existing: [dbRow(0)], nowIso: NOW }).work;
  assert.equal(upsertRowFor(w, { sourceTs: null }).source_updated_at, SRC);
  assert.equal(upsertRowFor(w, { sourceTs: '2026-12-01T00:00:00Z' }).source_updated_at, '2026-12-01T00:00:00Z');
});

test('chunkByBudget: teto de itens e de caracteres', () => {
  const items = (n, len) => Array.from({ length: n }, (_, i) => ({ i, input: 'x'.repeat(len) }));
  // IDS5.html: 199 tópicos, ~1250 chars cada → lotes de até 32
  const a = chunkByBudget(items(199, 1250), { maxItems: 32, maxChars: 80_000 });
  assert.equal(a.length, 7);
  assert.ok(a.every((c) => c.length <= 32));
  assert.equal(a.flat().length, 199);
  // tópicos no teto de 6000 chars → o limite de caracteres manda (13 × 6000 ≤ 80k)
  const b = chunkByBudget(items(40, 6000), { maxItems: 32, maxChars: 80_000 });
  assert.ok(b.every((c) => c.reduce((s, it) => s + it.input.length, 0) <= 80_000));
  assert.deepEqual(b.map((c) => c.length), [13, 13, 13, 1]);
  // item maior que o teto vai sozinho, não trava
  const c = chunkByBudget([{ input: 'x'.repeat(90_000) }, { input: 'y' }], { maxItems: 32, maxChars: 80_000 });
  assert.deepEqual(c.map((x) => x.length), [1, 1]);
  assert.deepEqual(chunkByBudget([], { maxItems: 32, maxChars: 80_000 }), []);
});

test('ponta a ponta com extractTopicsFromJson: JSON re-enviado sem mudança não gera trabalho', () => {
  const json = {
    themes: [{
      topics: [
        { title_ptbr: 'A', content_ptbr: 'texto A', title: '甲', content: '本文甲' },
        { title_ptbr: 'B', content_ptbr: '', content: '' }, // vazio: pula, mas topic_idx avança
        { title_ptbr: 'C', content_ptbr: 'texto C', title: '丙', content: '本文丙' },
      ],
    }],
  };
  const { rows } = extractTopicsFromJson({ vol: 'mioshiec1', file: 'X.html', json });
  assert.deepEqual(rows.map((r) => r.topic_idx), [0, 2]);
  const existing = rows.map((r) => ({
    ...r, nav_title_pt: null, nav_title_ja: null, section_pt: null, section_ja: null,
    source_updated_at: SRC, updated_at: SRC, embedding_updated_at: NOW,
  }));
  const plan = planTopicSync({ rows, existing, nowIso: NOW });
  assert.equal(plan.work.length, 0);
  assert.deepEqual(plan.trim, []);
});

test('critério de "embedding velho" é o mesmo na migration do reconcile', () => {
  // Se este teste falhar, alinhe embeddingIsStale() (topic_sync_plan.mjs) e
  // private.teachings_topics_pending() (migration) — divergência = o
  // reconcile dispara para sempre arquivos que a função acha em dia.
  const sql = fs.readFileSync(
    path.join(ROOT, 'supabase/migrations/teachings_topics_reconcile_throttle.sql'), 'utf8');
  const norm = sql.replace(/\s+/g, ' ');
  assert.ok(norm.includes(
    "where t.embedding is null or t.embedding_updated_at is null " +
    "or date_trunc('milliseconds', t.embedding_updated_at) < date_trunc('milliseconds', t.source_updated_at)",
  ), 'critério de embedding velho mudou na migration');
});
