import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// O package.json é commonjs, e o admin usa módulos do navegador: carrega o código como módulo.
const src = readFileSync(new URL('../js/admin/shared/conversas-core.js', import.meta.url), 'utf8');
const { splitPeople, peopleFromMessages, buildThreads } = await import('data:text/javascript,' + encodeURIComponent(src));

const users = [
  { id: 'ana', display_name: 'Ana', email: 'ana@teste.test' },
  { id: 'bia', display_name: 'Bia', email: 'bia@teste.test' },
  { id: 'caio', display_name: 'Caio', email: 'caio@teste.test' },
];
const msg = (id, user_id, created_at, extra = {}) => ({ id, user_id, created_at, admin_reply: null, replied_at: null, ...extra });

test('lista: quem espera resposta vai para o topo, a espera mais antiga primeiro', () => {
  const messages = [
    msg('m1', 'caio', '2026-12-20T10:00:00Z'),
    msg('m2', 'ana', '2026-12-10T10:00:00Z'),
    msg('m3', 'ana', '2026-12-25T10:00:00Z'),
    msg('m4', 'bia', '2026-12-01T10:00:00Z', { admin_reply: 'ok', replied_at: '2026-12-02T10:00:00Z' }),
  ];
  const { waiting, others } = splitPeople(users, messages, '');
  assert.deepEqual(waiting.map(r => [r.user.id, r.pending]), [['ana', 2], ['caio', 1]]);
  assert.deepEqual(others.map(r => [r.user.id, r.total, r.pending]), [['bia', 1, 0]]);
});

test('lista: sem mensagens, todos ficam na ordem em que vieram', () => {
  const { waiting, others } = splitPeople(users, [], '');
  assert.equal(waiting.length, 0);
  assert.deepEqual(others.map(r => r.user.id), ['ana', 'bia', 'caio']);
});

test('lista: a busca vale para nome e e-mail, sem distinguir maiúsculas', () => {
  const messages = [msg('m1', 'caio', '2026-12-20T10:00:00Z')];
  assert.deepEqual(splitPeople(users, messages, 'BIA@').others.map(r => r.user.id), ['bia']);
  assert.deepEqual(splitPeople(users, messages, 'cai').waiting.map(r => r.user.id), ['caio']);
  const none = splitPeople(users, messages, 'zzz');
  assert.equal(none.waiting.length + none.others.length, 0);
});

test('quem escreveu e não está na lista de usuários aparece mesmo assim', () => {
  const messages = [
    msg('m1', 'fora', '2026-12-20T10:00:00Z', { sender_name: 'De Fora', sender_email: 'fora@teste.test' }),
    msg('m2', 'fora', '2026-12-21T10:00:00Z', { sender_name: 'De Fora', sender_email: 'fora@teste.test' }),
  ];
  const people = peopleFromMessages(users, messages);
  assert.equal(people.length, 4);
  assert.deepEqual(people[3], { id: 'fora', display_name: 'De Fora', email: 'fora@teste.test', fromMessage: true });
  assert.deepEqual(splitPeople(users, messages, '').waiting.map(r => [r.user.id, r.pending]), [['fora', 2]]);
});

test('histórico: a resposta fica dentro da recomendação a que responde', () => {
  const recs = [
    { id: 'r1', created_at: '2026-12-01T10:00:00Z' },
    { id: 'r2', created_at: '2026-12-05T10:00:00Z' },
  ];
  const messages = [
    msg('m2', 'ana', '2026-12-08T10:00:00Z', { recommendation_id: 'r1' }),
    msg('m1', 'ana', '2026-12-03T10:00:00Z', { recommendation_id: 'r1', admin_reply: 'ok', replied_at: '2026-12-04T10:00:00Z' }),
  ];
  const t = buildThreads(recs, messages);
  assert.deepEqual(t.map(i => [i.kind, i.rec.id, i.pending]), [['rec', 'r1', 1], ['rec', 'r2', 0]]);
  // dentro da recomendação, da mais antiga para a mais nova
  assert.deepEqual(t[0].messages.map(m => m.id), ['m1', 'm2']);
});

test('histórico: mensagem avulsa e resposta a recomendação apagada viram itens próprios', () => {
  const recs = [{ id: 'r1', created_at: '2026-12-01T10:00:00Z' }];
  const messages = [
    msg('solta', 'ana', '2026-12-02T10:00:00Z', { admin_reply: 'ok', replied_at: '2026-12-09T10:00:00Z' }),
    msg('orfa', 'ana', '2026-12-03T10:00:00Z', { recommendation_id: null, rec_note: 'texto', admin_reply: 'ok', replied_at: '2026-12-03T11:00:00Z' }),
    msg('sumida', 'ana', '2026-12-04T10:00:00Z', { recommendation_id: 'nao-veio', admin_reply: 'ok', replied_at: '2026-12-04T11:00:00Z' }),
  ];
  const t = buildThreads(recs, messages);
  // o último movimento da "solta" é a resposta do admin, em 09/12
  assert.deepEqual(t.map(i => i.kind === 'msg' ? i.message.id : i.rec.id), ['solta', 'sumida', 'orfa', 'r1']);
});

test('histórico: o que espera resposta sobe, mesmo sendo mais antigo', () => {
  const recs = [
    { id: 'velha', created_at: '2026-11-01T10:00:00Z' },
    { id: 'nova', created_at: '2026-12-20T10:00:00Z' },
  ];
  const messages = [msg('m1', 'ana', '2026-11-02T10:00:00Z', { recommendation_id: 'velha' })];
  assert.deepEqual(buildThreads(recs, messages).map(i => i.rec.id), ['velha', 'nova']);
});

test('histórico: coletânea vira um bloco só e soma as pendências dos itens', () => {
  const recs = [
    { id: 'a', created_at: '2026-12-01T10:00:00Z', source_collection_id: 'c1', source_collection_name: 'Coletânea de teste' },
    { id: 'solta', created_at: '2026-12-15T10:00:00Z' },
    { id: 'b', created_at: '2026-12-01T10:00:00Z', source_collection_id: 'c1', source_collection_name: 'Coletânea de teste' },
  ];
  const messages = [msg('m1', 'ana', '2026-12-02T10:00:00Z', { recommendation_id: 'b' })];
  const t = buildThreads(recs, messages);
  assert.deepEqual(t.map(i => i.kind), ['group', 'rec']);
  assert.equal(t[0].name, 'Coletânea de teste');
  assert.equal(t[0].pending, 1);
  assert.deepEqual(t[0].items.map(i => [i.rec.id, i.messages.length]), [['a', 0], ['b', 1]]);
});

test('histórico: sem nada, devolve lista vazia', () => {
  assert.deepEqual(buildThreads([], []), []);
  assert.deepEqual(buildThreads(null, undefined), []);
});
