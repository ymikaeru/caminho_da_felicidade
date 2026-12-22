// Regras de acesso de supabase/migrations/conferencia_sync.sql, rodadas num Postgres de verdade
// em miniatura (PGlite), com uma imitação do que o Supabase traz pronto (papéis, auth.uid(),
// permissões-padrão frouxas, publicação do Realtime).
//
// O PGlite não é dependência do projeto. Para rodar:
//   npm install --prefix /algum/lugar @electric-sql/pglite
//   CONF_PGLITE=/algum/lugar/node_modules/@electric-sql/pglite/dist/index.js node --test tests/conferencia_sync.test.mjs
// Sem ele, os testes são pulados.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

let PGlite = null;
try { ({ PGlite } = await import(process.env.CONF_PGLITE || '@electric-sql/pglite')); } catch { /* sem o pacote */ }
const pular = PGlite ? false : 'PGlite não instalado (ver o alto do arquivo)';

const SQL = fs.readFileSync(new URL('../supabase/migrations/conferencia_sync.sql', import.meta.url), 'utf8');

// O que o Supabase já tem antes de qualquer migração.
const SUPABASE = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  create schema auth;
  create table auth.users (id uuid primary key, email text);
  create function auth.uid() returns uuid language sql stable
    as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth, public to anon, authenticated, service_role;
  grant execute on function auth.uid() to anon, authenticated, service_role;
  -- o padrão frouxo do Supabase: tabela e função novas de public nascem abertas a todos
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
  create publication supabase_realtime;
`;

const ANA = '00000000-0000-0000-0000-00000000000a';      // corretora
const BETO = '00000000-0000-0000-0000-00000000000b';     // corretor
const ROBO = '00000000-0000-0000-0000-00000000000c';     // escritor
const FORA = '00000000-0000-0000-0000-00000000000f';     // tem conta no site, não é membro

let db;
async function banco() {
  if (db) return db;
  db = new PGlite();
  await db.exec(SUPABASE);
  await db.exec(SQL);
  await db.exec(SQL);   // idempotente: roda de novo sem erro
  await db.exec(`
    insert into auth.users (id) values ('${ANA}'), ('${BETO}'), ('${ROBO}'), ('${FORA}');
    insert into public.conf_membros (user_id, nome) values ('${ANA}', 'Ana'), ('${BETO}', 'Beto');
    insert into public.conf_membros (user_id, nome, papel) values ('${ROBO}', 'Claude Code', 'escritor');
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
const membro = (uid, fn) => como('authenticated', uid, fn);
const servico = fn => como('service_role', null, fn);
const dono = async (sql, p) => (await (await banco()).query(sql, p)).rows;
const NEGADO = /permission denied|row-level security|conferencia:/;

const TABELAS = ['conf_membros', 'conf_anotacoes', 'conf_perguntas', 'conf_obras'];

test('a migração roda duas vezes e liga a proteção nas quatro tabelas', { skip: pular }, async () => {
  const r = await dono(`select c.relname, c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
                        where n.nspname = 'public' and c.relname like 'conf\\_%' and c.relkind = 'r' order by 1`);
  assert.deepEqual(r.map(x => x.relname), [...TABELAS].sort());
  assert.ok(r.every(x => x.relrowsecurity));
});

test('quem não entrou (anon) não lê, não grava e não chama as funções', { skip: pular }, async () => {
  await como('anon', null, async d => {
    for (const t of TABELAS) await assert.rejects(d.query(`select * from public.${t}`), /permission denied/, t);
    await assert.rejects(d.query(`insert into public.conf_anotacoes (obra, id) values ('teste', 'x')`), /permission denied/);
    await assert.rejects(d.query(`select public.conf_e_membro()`), /permission denied/);
    await assert.rejects(d.query(`select public.conf_e_escritor()`), /permission denied/);
  });
});

test('quem tem conta no site mas não é membro não vê nada e não grava', { skip: pular }, async () => {
  await servico(d => d.exec(`insert into public.conf_anotacoes (obra, id, dados) values ('teste', 'vis1', '{"nota":"n"}');
                             insert into public.conf_perguntas (obra, id, anotacao_id, texto) values ('teste', 'pv1', 'vis1', 'por quê?');
                             insert into public.conf_obras (obra, dados) values ('teste', '{"resumos":{}}');`));
  await membro(FORA, async d => {
    for (const t of TABELAS) assert.equal((await d.query(`select * from public.${t}`)).rows.length, 0, t);
    await assert.rejects(d.query(`insert into public.conf_anotacoes (obra, id) values ('teste', 'fora1')`), /row-level security/);
    await assert.rejects(d.query(`insert into public.conf_perguntas (obra, id, anotacao_id, texto) values ('teste', 'pf', 'vis1', 'oi')`), /row-level security/);
    await assert.rejects(d.query(`insert into public.conf_membros (user_id, nome) values ('${FORA}', 'Eu')`), /permission denied/);
    assert.equal((await d.query(`update public.conf_anotacoes set status = 'aprovada' where id = 'vis1'`)).affectedRows, 0);
    assert.equal((await d.query(`update public.conf_perguntas set resposta = 'x' where id = 'pv1'`)).affectedRows, 0);
  });
  assert.equal((await dono(`select status from public.conf_anotacoes where id = 'vis1'`))[0].status, 'pendente');
});

test('o membro lê, e a lista de membros não muda pela API', { skip: pular }, async () => {
  await membro(ANA, async d => {
    assert.equal((await d.query(`select * from public.conf_anotacoes where id = 'vis1'`)).rows.length, 1);
    assert.deepEqual((await d.query(`select nome from public.conf_membros order by 1`)).rows.map(r => r.nome), ['Ana', 'Beto', 'Claude Code']);
    await assert.rejects(d.query(`update public.conf_membros set papel = 'escritor' where user_id = '${ANA}'`), /permission denied/);
    await assert.rejects(d.query(`delete from public.conf_membros where user_id = '${BETO}'`), /permission denied/);
    await assert.rejects(d.query(`insert into public.conf_membros (user_id, nome) values ('${FORA}', 'Amigo')`), /permission denied/);
  });
});

test('quem criou e quando vêm do banco, não do que a página manda', { skip: pular }, async () => {
  await membro(ANA, d => d.query(
    `insert into public.conf_anotacoes (obra, id, dados, criado_por, criado_em, atualizado_por, status_por)
     values ('teste', 'a1', '{"tipo":"sugestao"}', '${BETO}', '2001-01-01', '${BETO}', '${BETO}')`));
  const [a] = await dono(`select * from public.conf_anotacoes where id = 'a1'`);
  assert.equal(a.criado_por, ANA);
  assert.equal(a.atualizado_por, ANA);
  assert.equal(a.status_por, null);
  assert.ok(a.criado_em.getFullYear() > 2001);
});

test('aprovar grava quem aprovou; mexer na nota não desfaz a aprovação', { skip: pular }, async () => {
  await membro(BETO, d => d.query(`update public.conf_anotacoes set status = 'aprovada' where obra = 'teste' and id = 'a1'`));
  let [a] = await dono(`select * from public.conf_anotacoes where id = 'a1'`);
  assert.equal(a.status, 'aprovada');
  assert.equal(a.status_por, BETO);
  assert.ok(a.status_em);
  const quando = a.status_em.getTime();

  // Ana reescreve a nota (só a coluna dados) e tenta passar por autora da aprovação
  await membro(ANA, d => d.query(
    `update public.conf_anotacoes set dados = '{"tipo":"sugestao","nota":"nova"}', status_por = '${ANA}', criado_por = '${BETO}'
     where obra = 'teste' and id = 'a1'`));
  [a] = await dono(`select * from public.conf_anotacoes where id = 'a1'`);
  assert.equal(a.status, 'aprovada');
  assert.equal(a.status_por, BETO);
  assert.equal(a.status_em.getTime(), quando);
  assert.equal(a.criado_por, ANA);
  assert.equal(a.atualizado_por, ANA);
  assert.equal(a.dados.nota, 'nova');

  // desfazer (volta a pendente) também fica com nome
  await membro(ANA, d => d.query(`update public.conf_anotacoes set status = 'pendente' where obra = 'teste' and id = 'a1'`));
  [a] = await dono(`select * from public.conf_anotacoes where id = 'a1'`);
  assert.equal(a.status_por, ANA);
});

test('dois corretores em anotações diferentes: nada se perde', { skip: pular }, async () => {
  await servico(d => d.exec(`insert into public.conf_anotacoes (obra, id) values ('teste', 'c1'), ('teste', 'c2')`));
  await membro(ANA, d => d.query(`update public.conf_anotacoes set status = 'aprovada' where obra = 'teste' and id = 'c1'`));
  await membro(BETO, d => d.query(`update public.conf_anotacoes set status = 'recusada' where obra = 'teste' and id = 'c2'`));
  const r = await dono(`select id, status, status_por from public.conf_anotacoes where id in ('c1', 'c2') order by id`);
  assert.deepEqual(r, [{ id: 'c1', status: 'aprovada', status_por: ANA }, { id: 'c2', status: 'recusada', status_por: BETO }]);
});

test('ninguém apaga pela API; retirar é marcar removida', { skip: pular }, async () => {
  await membro(ANA, async d => {
    await assert.rejects(d.query(`delete from public.conf_anotacoes where id = 'a1'`), /permission denied/);
    await assert.rejects(d.query(`delete from public.conf_perguntas where id = 'pv1'`), /permission denied/);
    await d.query(`update public.conf_anotacoes set removida = true where obra = 'teste' and id = 'c2'`);
  });
  assert.equal((await dono(`select removida from public.conf_anotacoes where id = 'c2'`))[0].removida, true);
});

test('"aplicada" só pelo programa: corretor não marca nem desmarca', { skip: pular }, async () => {
  await membro(ANA, async d => {
    await assert.rejects(d.query(`update public.conf_anotacoes set status = 'aplicada' where obra = 'teste' and id = 'c1'`), /conferencia:/);
    await assert.rejects(d.query(`insert into public.conf_anotacoes (obra, id, status) values ('teste', 'ap0', 'aplicada')`), /conferencia:/);
  });
  await membro(ROBO, d => d.query(`update public.conf_anotacoes set status = 'aplicada' where obra = 'teste' and id = 'c1'`));
  let [a] = await dono(`select status, status_por from public.conf_anotacoes where id = 'c1'`);
  assert.deepEqual(a, { status: 'aplicada', status_por: ROBO });
  await membro(BETO, d => assert.rejects(d.query(`update public.conf_anotacoes set status = 'pendente' where obra = 'teste' and id = 'c1'`), /conferencia:/));
  // mas o corretor ainda pode perguntar e mexer no resto de uma anotação aplicada
  await membro(BETO, d => d.query(`update public.conf_anotacoes set dados = '{"nota":"ok"}' where obra = 'teste' and id = 'c1'`));
  [a] = await dono(`select status from public.conf_anotacoes where id = 'c1'`);
  assert.equal(a.status, 'aplicada');
});

test('obra e id de uma anotação não mudam', { skip: pular }, async () => {
  await membro(ANA, d => assert.rejects(d.query(`update public.conf_anotacoes set id = 'outro' where obra = 'teste' and id = 'a1'`), /conferencia:/));
  await servico(d => assert.rejects(d.query(`update public.conf_anotacoes set obra = 'outra' where obra = 'teste' and id = 'a1'`), /conferencia:/));
});

test('o programa sobe as notas de novo sem tocar na situação dada pelo corretor', { skip: pular }, async () => {
  await membro(ANA, d => d.query(`update public.conf_anotacoes set status = 'aprovada' where obra = 'teste' and id = 'a1'`));
  const sobe = d => d.query(
    `insert into public.conf_anotacoes (obra, id, dados) values ('teste', 'a1', '{"nota":"lote novo"}'), ('teste', 'novo1', '{"nota":"x"}')
     on conflict (obra, id) do update set dados = excluded.dados`);
  await servico(sobe);
  await membro(ROBO, sobe);
  const r = await dono(`select id, status, status_por, dados->>'nota' as nota, atualizado_por from public.conf_anotacoes where id in ('a1', 'novo1') order by id`);
  assert.deepEqual(r, [
    { id: 'a1', status: 'aprovada', status_por: ANA, nota: 'lote novo', atualizado_por: ROBO },
    { id: 'novo1', status: 'pendente', status_por: null, nota: 'x', atualizado_por: ROBO },
  ]);
});

test('a primeira carga pode informar quem aprovou e quando (só o programa)', { skip: pular }, async () => {
  await servico(d => d.query(
    `insert into public.conf_anotacoes (obra, id, status, status_por, status_em, criado_por)
     values ('teste', 'carga1', 'aprovada', '${ANA}', '2026-12-20T10:00:00Z', '${ANA}')`));
  const [a] = await dono(`select status_por, status_em, criado_por, atualizado_por from public.conf_anotacoes where id = 'carga1'`);
  assert.equal(a.status_por, ANA);
  assert.equal(a.status_em.toISOString(), '2026-12-20T10:00:00.000Z');
  assert.equal(a.criado_por, ANA);
  assert.equal(a.atualizado_por, null);
});

test('atualizado_em é sempre a hora do banco e anda a cada mudança', { skip: pular }, async () => {
  await servico(d => d.query(`insert into public.conf_anotacoes (obra, id, atualizado_em) values ('teste', 'h1', '2001-01-01')`));
  const [a] = await dono(`select atualizado_em from public.conf_anotacoes where id = 'h1'`);
  assert.ok(a.atualizado_em.getFullYear() > 2001);
  await new Promise(r => setTimeout(r, 15));
  await membro(ANA, d => d.query(`update public.conf_anotacoes set atualizado_em = '2001-01-01', removida = true where obra = 'teste' and id = 'h1'`));
  const [b] = await dono(`select atualizado_em from public.conf_anotacoes where id = 'h1'`);
  assert.ok(b.atualizado_em > a.atualizado_em);
  // o pedido "o que mudou desde…" acha a linha
  const r = await membro(BETO, d => d.query(`select id from public.conf_anotacoes where obra = 'teste' and atualizado_em > $1`, [a.atualizado_em.toISOString()]));
  assert.deepEqual(r.rows.map(x => x.id), ['h1']);
});

test('pergunta: o autor é quem está logado, e ninguém já chega com a resposta', { skip: pular }, async () => {
  await membro(BETO, d => d.query(
    `insert into public.conf_perguntas (obra, id, anotacao_id, texto, autor, resposta, auto, modelo)
     values ('teste', 'p1', 'a1', 'O japonês diz isso mesmo?', '${ANA}', 'sim', true, 'x')`));
  const [p] = await dono(`select * from public.conf_perguntas where id = 'p1'`);
  assert.equal(p.autor, BETO);
  assert.equal(p.resposta, null);
  assert.equal(p.auto, false);
  assert.equal(p.modelo, null);
  // pergunta de anotação que não existe não entra
  await membro(BETO, d => assert.rejects(d.query(`insert into public.conf_perguntas (obra, id, anotacao_id, texto) values ('teste', 'p9', 'nao-existe', 'oi')`), /foreign key/));
  // "propria" exige o mesmo id da anotação
  await membro(BETO, d => assert.rejects(d.query(`insert into public.conf_perguntas (obra, id, anotacao_id, propria, texto) values ('teste', 'p8', 'a1', true, 'oi')`), /check constraint/));
});

test('só quem perguntou muda o texto da pergunta', { skip: pular }, async () => {
  await membro(ANA, d => assert.rejects(d.query(`update public.conf_perguntas set texto = 'outra coisa' where obra = 'teste' and id = 'p1'`), /conferencia:/));
  await membro(BETO, d => d.query(`update public.conf_perguntas set texto = 'O japonês diz isso?' where obra = 'teste' and id = 'p1'`));
  assert.equal((await dono(`select texto from public.conf_perguntas where id = 'p1'`))[0].texto, 'O japonês diz isso?');
});

test('resposta automática vem do sistema; corrigida à mão, deixa de ser automática', { skip: pular }, async () => {
  // o corretor não consegue marcar uma resposta como automática
  await membro(ANA, d => d.query(`update public.conf_perguntas set auto = true, modelo = 'falso' where obra = 'teste' and id = 'p1'`));
  let [p] = await dono(`select auto, modelo from public.conf_perguntas where id = 'p1'`);
  assert.deepEqual(p, { auto: false, modelo: null });

  // a função das perguntas (service_role) grava a resposta, só se ainda não há uma
  await servico(d => d.query(`update public.conf_perguntas set resposta = 'O japonês diz X.', auto = true, modelo = 'claude-x'
                              where obra = 'teste' and id = 'p1' and resposta is null`));
  [p] = await dono(`select * from public.conf_perguntas where id = 'p1'`);
  assert.equal(p.resposta, 'O japonês diz X.');
  assert.equal(p.auto, true);
  assert.equal(p.modelo, 'claude-x');
  assert.equal(p.respondido_por, null);
  assert.ok(p.respondido_em);
  assert.equal(p.autor, BETO);

  // mexer em outra coluna não mexe na resposta nem nas marcas dela
  await membro(BETO, d => d.query(`update public.conf_perguntas set removida = false, respondido_por = '${BETO}' where obra = 'teste' and id = 'p1'`));
  [p] = await dono(`select auto, respondido_por from public.conf_perguntas where id = 'p1'`);
  assert.deepEqual(p, { auto: true, respondido_por: null });

  // Ana confere e reescreve: sai a marca de automática e entra o nome dela
  await membro(ANA, d => d.query(`update public.conf_perguntas set resposta = 'Conferido: o japonês diz X.', auto = true where obra = 'teste' and id = 'p1'`));
  [p] = await dono(`select resposta, auto, modelo, respondido_por from public.conf_perguntas where id = 'p1'`);
  assert.deepEqual(p, { resposta: 'Conferido: o japonês diz X.', auto: false, modelo: null, respondido_por: ANA });

  // o escritor responde em seu nome
  await membro(BETO, d => d.query(`insert into public.conf_perguntas (obra, id, anotacao_id, texto) values ('teste', 'p2', 'a1', 'E aqui?')`));
  await membro(ROBO, d => d.query(`update public.conf_perguntas set resposta = 'Aqui também.' where obra = 'teste' and id = 'p2'`));
  [p] = await dono(`select respondido_por, auto from public.conf_perguntas where id = 'p2'`);
  assert.deepEqual(p, { respondido_por: ROBO, auto: false });
});

test('o que é da obra inteira: corretor só lê, escritor grava', { skip: pular }, async () => {
  await membro(ANA, async d => {
    assert.equal((await d.query(`select * from public.conf_obras where obra = 'teste'`)).rows.length, 1);
    await assert.rejects(d.query(`insert into public.conf_obras (obra) values ('outra')`), /row-level security/);
    assert.equal((await d.query(`update public.conf_obras set dados = '{"x":1}' where obra = 'teste'`)).affectedRows, 0);
  });
  await membro(ROBO, d => d.query(`insert into public.conf_obras (obra, dados) values ('teste', '{"resumos":{"t1":{"licao":"chega"}}}')
                                   on conflict (obra) do update set dados = excluded.dados`));
  const [o] = await dono(`select dados, atualizado_por from public.conf_obras where obra = 'teste'`);
  assert.equal(o.dados.resumos.t1.licao, 'chega');
  assert.equal(o.atualizado_por, ROBO);
});

// O que scripts/conferencia_sync.py (no Zenshu) faz, com a conta de escritor: grava só as colunas que mudaram
test('o programa de baixar e subir: uma coluna por vez, sem tocar nas outras', { skip: pular }, async () => {
  await membro(ROBO, d => d.query(
    `insert into public.conf_anotacoes (obra, id, dados, status, removida, ordem) values
       ('teste', 'sy1', '{"nota":"um"}', 'aprovada', false, 1000), ('teste', 'sy2', '{"nota":"dois"}', 'pendente', false, 2000),
       ('teste', 'sy-tumba', '{}', 'pendente', true, null)`));
  await membro(ANA, d => d.query(`update public.conf_anotacoes set status = 'recusada' where obra = 'teste' and id = 'sy2'`));
  await membro(ROBO, async d => {
    // só a posição (é o que o PostgREST faz com on_conflict e as colunas enviadas)
    await d.query(`insert into public.conf_anotacoes (obra, id, ordem) values ('teste', 'sy1', 1500), ('teste', 'sy2', 2500)
                   on conflict (obra, id) do update set ordem = excluded.ordem`);
    // só a situação: "aplicada" é do programa
    await d.query(`insert into public.conf_anotacoes (obra, id, status) values ('teste', 'sy1', 'aplicada')
                   on conflict (obra, id) do update set status = excluded.status`);
    // só a exclusão
    await d.query(`insert into public.conf_anotacoes (obra, id, removida) values ('teste', 'sy2', true)
                   on conflict (obra, id) do update set removida = excluded.removida`);
  });
  const r = await dono(`select id, dados->>'nota' as nota, status, status_por, removida, ordem from public.conf_anotacoes where id like 'sy%' order by id`);
  assert.deepEqual(r, [
    { id: 'sy-tumba', nota: null, status: 'pendente', status_por: null, removida: true, ordem: null },
    { id: 'sy1', nota: 'um', status: 'aplicada', status_por: ROBO, removida: false, ordem: 1500 },
    { id: 'sy2', nota: 'dois', status: 'recusada', status_por: ANA, removida: true, ordem: 2500 },
  ]);
  // perguntas: a carga leva a resposta que já existia; depois, a resposta revista troca a automática
  await membro(ROBO, async d => {
    await d.query(`insert into public.conf_perguntas (obra, id, anotacao_id, propria, texto, criado_em, resposta, auto, modelo, respondido_em)
                   values ('teste', 'syq1', 'sy1', false, 'por quê?', '2026-12-01T10:00:00Z', 'automática', true, 'm1', '2026-12-01T11:00:00Z')`);
    await d.query(`insert into public.conf_perguntas (obra, id, anotacao_id, propria, texto) values ('teste', 'syq2', 'sy1', false, 'e isto?')`);
    // a hora vai junto: o gatilho só a preenche sozinho quando ela chega igual à antiga
    await d.query(`update public.conf_perguntas set resposta = 'revista', auto = false, modelo = null, respondido_em = '2026-12-22T09:00:00Z' where obra = 'teste' and id = 'syq1'`);
    await d.query(`update public.conf_perguntas set resposta = 'é assim', auto = false, modelo = null, respondido_em = '2026-12-22T09:00:00Z' where obra = 'teste' and id = 'syq2'`);
  });
  const q = await dono(`select id, resposta, auto, modelo, respondido_por, respondido_em is not null as tem_hora, criado_em from public.conf_perguntas where id like 'syq%' order by id`);
  assert.deepEqual(q.map(x => [x.id, x.resposta, x.auto, x.modelo, x.respondido_por, x.tem_hora]),
    [['syq1', 'revista', false, null, ROBO, true], ['syq2', 'é assim', false, null, ROBO, true]]);
  assert.equal(q[0].criado_em.toISOString(), '2026-12-01T10:00:00.000Z');
});

test('os limites de formato valem para todos', { skip: pular }, async () => {
  await servico(async d => {
    await assert.rejects(d.query(`insert into public.conf_anotacoes (obra, id) values ('Obra Errada', 'x')`), /check constraint/);
    await assert.rejects(d.query(`insert into public.conf_anotacoes (obra, id, status) values ('teste', 'x', 'talvez')`), /check constraint/);
    await assert.rejects(d.query(`insert into public.conf_anotacoes (obra, id, dados) values ('teste', 'x', '[1,2]')`), /check constraint/);
    await assert.rejects(d.query(`insert into public.conf_anotacoes (obra, id, dados) values ('teste', 'x', $1)`, [JSON.stringify({ nota: 'あ'.repeat(30000) })]), /check constraint/);
  });
});

test('as duas tabelas de trabalho entram no Realtime, e só elas', { skip: pular }, async () => {
  const r = await dono(`select tablename from pg_publication_tables where pubname = 'supabase_realtime' order by 1`);
  assert.deepEqual(r.map(x => x.tablename), ['conf_anotacoes', 'conf_perguntas']);
});

test('nenhuma função conf_ responde a quem não entrou, e a API não chama os gatilhos', { skip: pular }, async () => {
  const r = await dono(`select p.proname, has_function_privilege('anon', p.oid, 'execute') as anon,
                               has_function_privilege('authenticated', p.oid, 'execute') as autenticado
                        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                        where n.nspname = 'public' and p.proname like 'conf\\_%' order by 1`);
  assert.deepEqual(r, [
    { proname: 'conf_anotacoes_carimbo', anon: false, autenticado: false },
    { proname: 'conf_e_escritor', anon: false, autenticado: true },
    { proname: 'conf_e_membro', anon: false, autenticado: true },
    { proname: 'conf_obras_carimbo', anon: false, autenticado: false },
    { proname: 'conf_perguntas_carimbo', anon: false, autenticado: false },
  ]);
});
