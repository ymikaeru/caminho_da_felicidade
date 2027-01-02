// Migração que tira os robôs das estatísticas do Guia
// (supabase/migrations/site_events_sem_robos.sql), rodada num Postgres em miniatura.
//
// O PGlite não é dependência do projeto. Para rodar (o mesmo de conferencia_sync.test.mjs):
//   npm install --prefix /algum/lugar @electric-sql/pglite
//   CONF_PGLITE=/algum/lugar/node_modules/@electric-sql/pglite/dist/index.js node --test tests/site_events_sem_robos.test.mjs
// Sem ele, o teste é pulado.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

let PGlite = null;
try { ({ PGlite } = await import(process.env.CONF_PGLITE || '@electric-sql/pglite')); } catch { /* sem o pacote */ }
const pular = PGlite ? false : 'PGlite não instalado (ver o alto do arquivo)';
const ler = nome => fs.readFileSync(new URL(`../supabase/migrations/${nome}`, import.meta.url), 'utf8');

const META = 'Mozilla/5.0 (Windows NT 10.0) Chrome/159.0.0.0 Safari/537.36 (compatible; meta-webindexer/1.1 (+https://developers.facebook.com/docs)';
const CUBOT = 'Mozilla/5.0 (Linux; Android 11; CUBOT X30) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36';

test('robôs saem das contas do Guia, sem apagar nada nem tocar na landing', { skip: pular }, async () => {
  const db = new PGlite();
  await db.exec(`create role anon nologin; create role authenticated nologin;
    create function public.is_admin() returns boolean language sql stable as $$ select true $$;`);
  for (const m of ['site_events.sql', 'guia_visitas.sql', 'guia_visitas_sem_nome_de_condicao.sql']) await db.exec(ler(m));
  const n = async sql => Number((await db.query(sql)).rows[0].n);
  const visita = async (site, ua) => {
    const { rows: [{ s }] } = await db.query('select gen_random_uuid() s');
    const ev = (tipo, props) => db.query(`insert into site_events (site, event_type, anon_id, session_id, path, props)
      values ($1, $2, gen_random_uuid(), $3, '/guia_do_johrei/?item=x', $4)`, [site, tipo, s, JSON.stringify(props)]);
    await ev('pageview', { referrer: null, user_agent: ua });
    await ev('section', { tab: 'home' });
    return s;
  };
  const robo = await visita('johrei', META), gente = await visita('johrei', CUBOT);
  await visita('landing', META);
  await db.exec('select guia_visitas_atualizar(null)');
  assert.equal(await n('select count(*) n from guia_visitas'), 2);

  for (let i = 0; i < 2; i++) { // rodar de novo não muda nada
    await db.exec(ler('site_events_sem_robos.sql'));
    await db.exec('select guia_visitas_atualizar(null)'); // a atualização diária não traz o robô de volta
    assert.deepEqual((await db.query('select session_id s from guia_visitas')).rows, [{ s: gente }]);
    assert.deepEqual((await db.query('select session_id s from guia_visitas_robos')).rows, [{ s: robo }]);
    assert.equal(await n("select count(*) n from site_events where site = 'johrei'"), 2);
    assert.equal(await n("select count(*) n from site_events where site = 'landing'"), 2);
    assert.equal(await n('select count(*) n from site_events_robos'), 2); // a visita toda, não só o primeiro evento
  }

  for (const papel of ['anon', 'authenticated']) {
    await db.exec(`set role ${papel}`);
    await assert.rejects(db.query('select * from site_events_robos'), /permission denied/);
    await assert.rejects(db.query('select * from guia_visitas_robos'), /permission denied/);
    await db.exec('reset role');
  }

  // O "desfazer" do fim do arquivo funciona.
  const desfazer = ler('site_events_sem_robos.sql').split('-- DESFAZER')[1].split('\n').slice(1).join('\n').replace(/^--/gm, '');
  await db.exec(desfazer);
  assert.equal(await n('select count(*) n from guia_visitas'), 2);
  assert.equal(await n("select count(*) n from site_events where site = 'johrei'"), 4);
});
