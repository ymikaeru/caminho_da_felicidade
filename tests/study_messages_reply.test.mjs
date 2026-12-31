// Resposta a uma recomendação (supabase/migrations/study_messages_v2.sql), rodada num Postgres
// de verdade em miniatura (PGlite), por cima de study_messages.sql e de uma imitação do que as
// duas migrações esperam encontrar (papéis, auth.uid(), is_admin(), tabelas vizinhas).
//
// O PGlite não é dependência do projeto. Para rodar (o mesmo de conferencia_sync.test.mjs):
//   npm install --prefix /algum/lugar @electric-sql/pglite
//   CONF_PGLITE=/algum/lugar/node_modules/@electric-sql/pglite/dist/index.js node --test tests/study_messages_reply.test.mjs
// Sem ele, os testes são pulados.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

let PGlite = null;
try { ({ PGlite } = await import(process.env.CONF_PGLITE || '@electric-sql/pglite')); } catch { /* sem o pacote */ }
const pular = PGlite ? false : 'PGlite não instalado (ver o alto do arquivo)';

const ler = nome => fs.readFileSync(new URL(`../supabase/migrations/${nome}`, import.meta.url), 'utf8');
const V1 = ler('study_messages.sql');
const V2 = ler('study_messages_v2.sql');

const ANA = '00000000-0000-0000-0000-00000000000a';      // usuária comum
const BETO = '00000000-0000-0000-0000-00000000000b';     // outro usuário comum
const REV = '00000000-0000-0000-0000-00000000000c';      // admin
const REC_ANA = '10000000-0000-0000-0000-000000000001';  // Ensinamento, com texto
const REC_BETO = '10000000-0000-0000-0000-000000000002'; // de outro usuário
const REC_AUDIO = '10000000-0000-0000-0000-000000000003';
const REC_POEMA = '10000000-0000-0000-0000-000000000004';

// O que já existe no banco antes destas migrações.
const ANTES = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  create schema auth;
  create table auth.users (id uuid primary key, email text);
  create function auth.uid() returns uuid language sql stable
    as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth, public to anon, authenticated, service_role;
  grant execute on function auth.uid() to anon, authenticated, service_role;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

  create table public.user_profiles (id uuid primary key, display_name text, role text not null default 'user');
  create function public.is_admin() returns boolean language sql stable security definer set search_path = public
    as $$ select exists (select 1 from public.user_profiles where id = auth.uid() and role = 'admin') $$;
  create table public.teachings_topics (vol text, file text, topic_idx int, title_pt text, title_ja text);
  create table public.study_recommendations (
    id uuid primary key, user_id uuid not null references auth.users(id),
    vol text, file text, topic_idx int not null default 0, note text,
    poem_topic_id text, poem_title text, audio_path text, audio_title text);
`;

let db;
async function banco() {
  if (db) return db;
  db = new PGlite();
  await db.exec(ANTES);
  await db.exec(V1);
  await db.exec(V2);
  await db.exec(V2);   // idempotente: roda de novo sem erro
  await db.exec(`
    insert into auth.users (id, email) values ('${ANA}', 'ana@teste.test'), ('${BETO}', 'beto@teste.test'), ('${REV}', 'rev@teste.test');
    insert into public.user_profiles (id, display_name, role) values
      ('${ANA}', 'Ana', 'user'), ('${BETO}', 'Beto', 'user'), ('${REV}', 'Reverendo', 'admin');
    insert into public.teachings_topics values ('mioshiec1', 'a.html', 2, 'Título do Ensinamento', '題');
    insert into public.study_recommendations (id, user_id, vol, file, topic_idx, note) values
      ('${REC_ANA}', '${ANA}', 'mioshiec1', 'a.html', 2, '  Leia com calma.  '),
      ('${REC_BETO}', '${BETO}', 'mioshiec1', 'a.html', 2, 'Para o Beto.');
    insert into public.study_recommendations (id, user_id, note, audio_path, audio_title) values
      ('${REC_AUDIO}', '${ANA}', 'Ouça.', 'pasta/palestra.mp3', 'Palestra');
    insert into public.study_recommendations (id, user_id, vol, file, note, poem_topic_id, poem_title) values
      ('${REC_POEMA}', '${ANA}', 'poetry', 'yama-to-mizu', 'Um poema.', 'p-7', 'Yama to Mizu · № 7');
  `);
  return db;
}

// Roda fn como a API rodaria: papel do Postgres + id de quem está logado.
async function como(papel, uid, fn) {
  const d = await banco();
  await d.exec(`select set_config('request.jwt.claim.sub', '${uid || ''}', false); set role ${papel};`);
  try { return await fn(d); } finally {
    await d.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`);
  }
}
const logado = (uid, fn) => como('authenticated', uid, fn);
const dono = async (sql, p) => (await (await banco()).query(sql, p)).rows;
const linha = async id => (await dono('select * from public.study_messages where id = $1', [id]))[0];

test('a resposta fica ligada à recomendação e guarda o texto dela', { skip: pular }, async () => {
  // A página manda outro Ensinamento de propósito: quem decide é a recomendação.
  const id = await logado(ANA, async d => (await d.query(
    `select public.send_study_message(p_vol => 'mioshiec9', p_file => 'outro.html', p_topic_idx => 5,
       p_title => 'Título visto', p_body => '  Obrigada.  ', p_recommendation_id => $1) as id`, [REC_ANA])).rows[0].id);
  const m = await linha(id);
  assert.equal(m.user_id, ANA);
  assert.equal(m.recommendation_id, REC_ANA);
  assert.equal(m.rec_note, 'Leia com calma.');
  assert.deepEqual([m.vol, m.file, m.topic_idx], ['mioshiec1', 'a.html', 2]);
  assert.equal(m.body, 'Obrigada.');
  assert.equal(m.title_snapshot, 'Título visto');
});

test('ninguém responde à recomendação de outra pessoa', { skip: pular }, async () => {
  await assert.rejects(logado(ANA, d => d.query(
    `select public.send_study_message(p_body => 'Oi', p_recommendation_id => $1)`, [REC_BETO])),
    /recomendação não encontrada/);
  assert.equal((await dono(`select count(*)::int n from public.study_messages where recommendation_id = $1`, [REC_BETO]))[0].n, 0);
});

test('o site antigo, com os 6 argumentos de sempre, continua enviando', { skip: pular }, async () => {
  const id = await logado(BETO, async d => (await d.query(
    `select public.send_study_message(p_vol => 'mioshiec1', p_file => 'a.html', p_topic_idx => 2,
       p_poem_topic_id => null, p_title => 'T', p_body => 'Mensagem comum') as id`)).rows[0].id);
  const m = await linha(id);
  assert.equal(m.recommendation_id, null);
  assert.equal(m.rec_note, null);
  await assert.rejects(logado(BETO, d => d.query(`select public.send_study_message(p_body => 'sem Ensinamento')`)),
    /vol e file são obrigatórios/);
});

test('recomendação de áudio e de poema: o Ensinamento vem da recomendação', { skip: pular }, async () => {
  const audio = await logado(ANA, async d => (await d.query(
    `select public.send_study_message(p_body => 'Ouvi.', p_recommendation_id => $1) as id`, [REC_AUDIO])).rows[0].id);
  const a = await linha(audio);
  assert.deepEqual([a.vol, a.file, a.title_snapshot, a.rec_note], ['audio', 'pasta/palestra.mp3', 'Palestra', 'Ouça.']);

  const poema = await logado(ANA, async d => (await d.query(
    `select public.send_study_message(p_body => 'Lindo.', p_recommendation_id => $1) as id`, [REC_POEMA])).rows[0].id);
  const p = await linha(poema);
  assert.deepEqual([p.vol, p.file, p.poem_topic_id, p.title_snapshot], ['poetry', 'yama-to-mizu', 'p-7', 'Yama to Mizu · № 7']);
});

test('as listas devolvem o texto; cada um vê só as suas, o admin vê todas', { skip: pular }, async () => {
  const minhas = await logado(ANA, async d => (await d.query('select * from public.get_my_messages()')).rows);
  assert.ok(minhas.length >= 3);
  const doEnsinamento = minhas.find(m => m.recommendation_id === REC_ANA);
  assert.equal(doEnsinamento.rec_note, 'Leia com calma.');
  assert.equal(doEnsinamento.title_pt, 'Título do Ensinamento');

  const doBeto = await logado(BETO, async d => (await d.query('select * from public.get_my_messages()')).rows);
  assert.ok(doBeto.every(m => m.recommendation_id == null));

  await assert.rejects(logado(ANA, d => d.query('select * from public.admin_get_messages()')), /admin only/);
  const todas = await logado(REV, async d => (await d.query('select * from public.admin_get_messages()')).rows);
  const naCaixa = todas.find(m => m.recommendation_id === REC_ANA);
  assert.deepEqual([naCaixa.sender_name, naCaixa.sender_email, naCaixa.rec_note], ['Ana', 'ana@teste.test', 'Leia com calma.']);
});

test('apagar a recomendação não apaga a resposta nem o texto guardado', { skip: pular }, async () => {
  await dono('delete from public.study_recommendations where id = $1', [REC_ANA]);
  const resto = await dono(`select recommendation_id, rec_note from public.study_messages where rec_note = 'Leia com calma.'`);
  assert.equal(resto.length, 1);
  assert.equal(resto[0].recommendation_id, null);
});

test('anônimo não chama nenhuma das três funções', { skip: pular }, async () => {
  const NEGADO = /permission denied/;
  await assert.rejects(como('anon', null, d => d.query(`select public.send_study_message(p_body => 'x')`)), NEGADO);
  await assert.rejects(como('anon', null, d => d.query('select * from public.get_my_messages()')), NEGADO);
  await assert.rejects(como('anon', null, d => d.query('select * from public.admin_get_messages()')), NEGADO);
});
