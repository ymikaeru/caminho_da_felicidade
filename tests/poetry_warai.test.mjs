// Warai no Izumi: cada verso com o seu próprio romaji.
// A fonte digital repete a numeração 670–699, e uma junção por número já pôs o
// romaji do segundo verso de cada par no primeiro.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const { poems } = JSON.parse(fs.readFileSync(new URL('../data/poetry/warai_no_izumi.json', import.meta.url), 'utf8'));

const repetidos = (campo) => {
  const vistos = new Map();
  for (const p of poems) vistos.set(p[campo], (vistos.get(p[campo]) || 0) + 1);
  return [...vistos].filter(([, n]) => n > 1).map(([v]) => v);
};

test('nenhum verso traz o romaji de outro', () => {
  assert.deepEqual(repetidos('reading'), []);
});

test('o romaji tem as mesmas linhas do original', () => {
  const fora = poems.filter(p => p.original.split('\n').length !== p.reading.split('\n').length).map(p => p.id);
  assert.deepEqual(fora, []);
});
