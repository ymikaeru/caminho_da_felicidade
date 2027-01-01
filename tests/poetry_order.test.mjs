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
  vm.runInNewContext(src, { window, Intl, sessionStorage: store({ poetry_order: order }), localStorage: store({ site_lang: lang }) });
  return window._poetryOrder;
}
const poems = (name) => {
  const d = JSON.parse(read(`data/poetry/${name}.json`));
  return d.poems || d.sections.flatMap(s => s.poems);
};
const BOOKS = ['akimaro_kineishu', 'gosanka_kaitei', 'gosanka_shikiten', 'gosanka_shoban', 'yama_to_mizu', 'warai_no_izumi'];

test('ordem do livro é o padrão e não mexe na lista', () => {
  const O = load(undefined);
  const list = [{ title: 'B' }, { title: 'A' }];
  assert.equal(O.isSorted(), false);
  assert.equal(O.sort(list), list);
});

test('português: ignora artigo inicial, aspas e acento', () => {
  const O = load('pt');
  const titles = ['O Zênite', 'A Água', 'Árvore', 'Aurora', 'As Flores', '"O bambu"', 'Oásis', 'Uma Camélia'];
  assert.deepEqual([...O.sort(titles.map(title => ({ title })))].map(p => p.title),
    ['A Água', 'Árvore', 'Aurora', '"O bambu"', 'Uma Camélia', 'As Flores', 'Oásis', 'O Zênite']);
  assert.equal(O.groups([{ title: 'A Água' }])[0].letter, 'A');
});

test('japonês: 五十音順, com katakana e dakuten junto da letra base', () => {
  const O = load('ja');
  const r = ['さくら', 'ガラスどに', 'かみ', 'いわと', 'イタリーの', '○○という'];
  const g = O.groups(r.map(reading_hira => ({ reading_hira })));
  assert.equal(g.map(x => x.letter).join(''), 'いかさま');
  assert.deepEqual([...g[0].poems].map(p => p.reading_hira), ['イタリーの', 'いわと']);
});

test('no site em japonês, A–Z vale como 五十音順', () => {
  const O = load('pt', 'ja');
  assert.equal(O.groups([{ title: 'A Água', reading_hira: 'みず' }])[0].letter, 'み');
});

test('romaji vira kana, e o kana do verso corrige romaji errado', () => {
  const { romajiToKana, jaKey } = load('ja')._test;
  assert.equal(romajiToKana('Kyō no matchi / kippu wo shinbun'), 'きょうのまっちきっぷをしんぶん');
  assert.equal(jaKey({ original: 'ガラクタ共よ', reading: 'Kanchuu' }), 'かんちゅう');
  assert.equal(jaKey({ original: '（ヘソの緒', reading: 'Kanchuu' }), 'へその');
});

for (const name of BOOKS) {
  test(`${name}: nenhum poema some e cada letra aparece uma vez só`, () => {
    const list = poems(name);
    for (const mode of ['pt', 'ja']) {
      const g = load(mode).groups(list);
      const letters = g.map(x => x.letter);
      assert.equal(new Set(g.flatMap(x => x.poems)).size, list.length);
      assert.equal(new Set(letters).size, letters.length, `${mode}: ${letters.join('')}`);
      if (mode === 'ja') assert.match(letters.join(''), /^[あ-ん]+$/);
      else assert.match(letters.join(''), /^#?[A-Z]+$/);
    }
  });
}
