// Migração da palavra do mês (supabase/migrations/landing_palavra_do_mes.sql), rodada num
// Postgres de verdade em miniatura (PGlite): a limpeza de 90 dias guarda os cliques no
// "Leia mais" da landing e continua limpando todo o resto.
//
// O PGlite não é dependência do projeto. Para rodar (o mesmo de conferencia_sync.test.mjs):
//   npm install --prefix /algum/lugar @electric-sql/pglite
//   CONF_PGLITE=/algum/lugar/node_modules/@electric-sql/pglite/dist/index.js node --test tests/palavra_do_mes.test.mjs
// Sem ele, os testes são pulados.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

let PGlite = null;
try { ({ PGlite } = await import(process.env.CONF_PGLITE || '@electric-sql/pglite')); } catch { /* sem o pacote */ }
const pular = PGlite ? false : 'PGlite não instalado (ver o alto do arquivo)';

const ler = nome => fs.readFileSync(new URL(`../supabase/migrations/${nome}`, import.meta.url), 'utf8');

const ANTES = `
  create role anon nologin;
  create role authenticated nologin;
  create function public.is_admin() returns boolean language sql stable as $$ select true $$;`;

async function banco() {
  const db = new PGlite();
  await db.exec(ANTES);
  await db.exec(ler('site_events.sql'));
  await db.exec(ler('landing_config.sql'));
  await db.exec(ler('landing_palavra_do_mes.sql'));
  await db.exec(ler('landing_palavra_do_mes.sql')); // idempotente
  return db;
}

test('a limpeza guarda os cliques no "Leia mais" e só eles', { skip: pular }, async () => {
  const db = await banco();
  const evento = (site, tipo, props, dias) => db.query(
    `insert into site_events (site, event_type, anon_id, session_id, props, created_at)
     values ($1, $2, gen_random_uuid(), gen_random_uuid(), $3, now() - make_interval(days => $4))`,
    [site, tipo, JSON.stringify(props), dias]);
  await evento('landing', 'cta', { label: 'leia-mais 2027-01 sunao' }, 200); // fica
  await evento('landing', 'cta', { label: 'leia-mais 2027-01 sunao' }, 5);   // fica (recente)
  await evento('landing', 'cta', { label: 'outro botão' }, 200);
  await evento('landing', 'cta', {}, 200);                                   // sem label
  await evento('landing', 'pageview', {}, 200);
  await evento('johrei', 'cta', { label: 'leia-mais 2027-01 sunao' }, 200);  // outro site
  await evento('johrei', 'pageview', {}, 5);                                 // recente

  await db.query('select public.site_events_retention()');

  const { rows: ficaram } = await db.query(
    `select site, event_type, props->>'label' as label from site_events order by id`);
  assert.deepEqual(ficaram, [
    { site: 'landing', event_type: 'cta', label: 'leia-mais 2027-01 sunao' },
    { site: 'landing', event_type: 'cta', label: 'leia-mais 2027-01 sunao' },
    { site: 'johrei', event_type: 'pageview', label: null }
  ]);
  // Quem ficou na tabela não entra no total por dia, senão contaria duas vezes.
  const { rows: totais } = await db.query(
    `select site, event_type, events::int as n from site_events_daily order by site, event_type`);
  assert.deepEqual(totais, [
    { site: 'johrei', event_type: 'cta', n: 1 },
    { site: 'landing', event_type: 'cta', n: 2 },
    { site: 'landing', event_type: 'pageview', n: 1 }
  ]);
});

test('começa com Sunao em janeiro, e rodar de novo não desfaz a escolha', { skip: pular }, async () => {
  const db = await banco();
  const escolhas = async () => (await db.query('select palavras_mes from landing_config where id = 1')).rows[0].palavras_mes;
  assert.deepEqual(await escolhas(), { '2027-01': 'sunao' });
  await db.query(`update landing_config set palavras_mes = '{"2027-02":"makoto"}' where id = 1`);
  await db.exec(ler('landing_palavra_do_mes.sql'));
  assert.deepEqual(await escolhas(), { '2027-02': 'makoto' });
});
