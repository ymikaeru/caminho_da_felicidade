import test from 'node:test';
import assert from 'node:assert/strict';
import '../js/translator-notes-core.js';

const { findAnchor, findAll, makeAnchor, normalizeFile } = globalThis.TranslatorNotesCore;
const cut = (t, r) => r && t.slice(r.start, r.end);

test('acha o trecho mesmo com espaços e quebras diferentes', () => {
  const t = 'Um texto\n  com  a palavra\nexemplo aqui.';
  assert.equal(cut(t, findAnchor(t, { text: 'palavra exemplo' })), 'palavra\nexemplo');
});

test('trecho repetido: decide pelo texto em volta, mesmo após edição em outro ponto', () => {
  const t = 'Primeiro termo no começo. Depois outro termo no fim.';
  const a = makeAnchor(t, t.lastIndexOf('termo'), t.lastIndexOf('termo') + 5);
  const edited = 'Frase nova. ' + t;
  assert.equal(findAnchor(edited, a).start, edited.lastIndexOf('termo'));
});

test('repetido sem contexto ou ausente: não arrisca o lugar errado', () => {
  assert.equal(findAnchor('termo e termo', { text: 'termo' }), null);
  assert.equal(findAnchor('nada aqui', { text: 'termo' }), null);
});

test('findAll: palavra inteira, sem distinguir maiúsculas', () => {
  const t = 'Buda, budista, os Budas e BUDA.';
  assert.deepEqual(findAll(t, 'buda').map(r => cut(t, r)), ['Buda', 'BUDA']);
  assert.deepEqual(findAll('coração órfão', 'cora'), []);
});

test('makeAnchor tira espaços das pontas; normalizeFile iguala os nomes', () => {
  assert.equal(makeAnchor('a  termo  b', 1, 10).text, 'termo');
  for (const f of ['x', 'x.html', 'x.html.json', 'pasta/x.html']) assert.equal(normalizeFile(f), 'x.html');
});
