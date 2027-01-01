import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const src = read('js/poetry-order.js');

// Carrega o módulo do navegador com a ordem e o idioma já escolhidos.
function load(order, lang = 'pt') {
  const store = (o) => ({ getItem: (k) => o[k] ?? null, setItem() { } });
  const window = {};
  vm.runInNewContext(src, { window, Intl, sessionStorage: store({ poetry_section_order: order }), localStorage: store({ site_lang: lang }) });
  return window._poetryOrder;
}
const sections = (name) => JSON.parse(read(`data/poetry/${name}.json`)).sections;
const BOOKS = ['akimaro_kineishu', 'gosanka_kaitei', 'gosanka_shikiten', 'gosanka_shoban', 'yama_to_mizu'];

test('ordem do livro é o padrão e não mexe na lista', () => {
  const list = [{ title_pt: 'B' }, { title_pt: 'A' }];
  assert.equal(load(undefined).sortSections(list), list);
});

test('português: ignora artigo inicial, aspas e acento', () => {
  const titles = ['O Zênite', 'A Água', 'Árvore', 'Aurora', 'As Flores', '"O bambu"', 'Oásis', 'Uma Camélia'];
  assert.deepEqual([...load('alfa').sortSections(titles.map(title_pt => ({ title_pt })))].map(s => s.title_pt),
    ['A Água', 'Árvore', 'Aurora', '"O bambu"', 'Uma Camélia', 'As Flores', 'Oásis', 'O Zênite']);
});

test('japonês: segue a leitura, não o título em português', () => {
  const list = [
    { title_pt: 'A', title_jp: '黎明', title_furigana: 'れいめい' },
    { title_pt: 'B', title_jp: '熱海' },
    { title_pt: 'C', title_jp: '神の愛', title_romaji: 'Kami no Ai' },
  ];
  assert.deepEqual([...load('alfa', 'ja').sortSections(list)].map(s => s.title_jp), ['熱海', '神の愛', '黎明']);
});

test('romaji vira kana', () => {
  const { romajiToKana } = load()._test;
  assert.equal(romajiToKana('Kyō no matchi / kippu wo shinbun'), 'きょうのまっちきっぷをしんぶん');
});

test('só o Warai no Izumi mostra título no card', () => {
  for (const f of ['yama', 'akimaro', 'gosanka']) {
    assert.doesNotMatch(read(`js/poetry-${f}.js`), /poetry-card__title/, f);
  }
  assert.match(read('js/poetry-warai.js'), /poetry-card__title/);
});

test('seções: título japonês em japonês, título português em português', () => {
  for (const name of BOOKS) {
    for (const s of sections(name)) {
      assert.doesNotMatch(s.title_jp, /[a-záéíóúãõç]{3}/i, name);
      assert.doesNotMatch(s.title_pt, /[ぁ-ヿ㐀-鿿]/, name);
    }
  }
});

for (const name of BOOKS) {
  test(`${name}: toda seção tem leitura e nenhuma some ao ordenar`, () => {
    const list = sections(name);
    const { jaKey } = load()._test;
    for (const s of list) assert.match(jaKey(s), /^[ぁ-ゖゝゞー]+$/, s.title_jp);
    for (const lang of ['pt', 'ja']) {
      assert.equal(new Set(load('alfa', lang).sortSections(list)).size, list.length);
    }
  });
}
