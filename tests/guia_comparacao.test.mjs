// Cálculos da aba "Antes e depois" do Guia do Johrei (js/admin/guia-comparacao.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// O package.json é commonjs e o arquivo é módulo de navegador: carrega pelo texto.
const fonte = fs.readFileSync(new URL('../js/admin/guia-comparacao.js', import.meta.url), 'utf8');
const C = await import('data:text/javascript,' + encodeURIComponent(fonte));

const DIA = 86400000, L = C.LANCAMENTO_MS;
const aba = (id, ...titulos) => ({ id, sub_abas: [{ categorias: [{ artigos: titulos.map((t, i) => ({ id: `${id}_${i + 1}`, titulo: t, conteudo: 'a '.repeat(360) })) }] }] });
const indice = C.montarIndice([aba('fundamentos', 'O que é a Doença', 'A Verdade', 'O Princípio'), aba('pratica', '1. A Força')], { 'titulo-antigo': 'fundamentos_2' });
const v = (anon, dias, o = {}) => ({ anon_id: anon, inicio: new Date(L + dias * DIA).toISOString(), segundos: 0, textos: [], secoes: [], condicoes: [], orientacoes: false, ...o });
const t = (...ss) => ({ textos: ss.map(s => ({ s, t: 60 })) });
const prep = (...ls) => C.prepararVisitas(ls, indice);

test('endereço do texto: regras do Guia e títulos antigos', () => {
  assert.equal(C.slugDoTitulo('1. O que é a **Doença?**'), 'o-que-e-a-doenca');
  assert.equal(indice.porSlug['o-que-e-a-doenca'].id, 'fundamentos_1');
  assert.equal(indice.porSlug['titulo-antigo'].id, 'fundamentos_2');
  assert.equal(indice.porId.fundamentos_1.minutos, 2);
});

test('título antigo e novo do mesmo texto contam uma vez', () => {
  const [x] = prep(v('a', 0, t('titulo-antigo', 'a-verdade')));
  assert.equal(x.textos.length, 1);
  assert.equal(x.textos[0].seg, 120);
});

test('semanas: só completas, separadas pelo lançamento', () => {
  const s = C.semanas(prep(v('z', -15), v('a', -6), v('a', -5), v('b', -1), v('c', 1), v('d', 8)), L + 9 * DIA);
  assert.equal(s.antes.length, 2);
  assert.deepEqual([s.antes[1].pessoas, s.antes[1].visitas], [2, 3]);
  assert.equal(s.depois.length, 1);
  assert.equal(s.depois[0].pessoas, 1);
  assert.equal(s.parcial.pessoas, 1);
  assert.deepEqual(C.semanas([], L), { antes: [], depois: [], parcial: null });
});

test('quem veio só pelas Orientações não baixa a média por visita', () => {
  const s = C.semanas(prep(v('a', 1, t('a-verdade', 'a-forca')), v('b', 1, { orientacoes: true })), L + 7 * DIA);
  const r = C.resumo(s.depois);
  assert.equal(r.pessoas, 2);
  assert.equal(r.estudaram, 1);
  assert.equal(r.textos, 2);
  assert.equal(r.abriuTexto, 100);
});

test('retorno: outro dia, prazo inteiro, sem misturar os dois sites', () => {
  const f = t('a-verdade');
  const ls = prep(v('velho', -80), v('velho', -10, f),        // já era visitante
    v('a', -40, f), v('a', -36),                               // voltou em 7 dias
    v('b', -40, f), v('b', -40 + 1 / 24),                      // mesmo dia: não voltou
    v('c', -3, f), v('c', 1),                                  // prazo cruza o lançamento: fora
    v('d', 1, t('a-forca')), v('d', 3), v('e', 8, f));         // e: prazo não fechou
  const r = C.retorno(ls, L + 10 * DIA, 7);
  assert.deepEqual(r.antes.fundamentos, { n: 2, voltou: 1 });
  assert.deepEqual(r.depois.outros, { n: 1, voltou: 1 });
  assert.equal(r.depois.fundamentos.n, 0);
});

test('percurso de Fundamentos e último texto', () => {
  const ls = prep(v('a', -50, t('o-que-e-a-doenca', 'a-verdade')), v('b', -50, t('o-que-e-a-doenca')), v('b', -49, t('a-forca')), v('c', -2, t('a-forca')));
  const f = C.percursoFundamentos(ls, indice);
  assert.deepEqual(f.antes, { base: 2, n: [2, 1, 0] });
  const u = C.ultimoTexto(ls, L);
  assert.equal(u.antes.total, 2);                              // c ainda não completou 30 dias
  assert.deepEqual(u.antes.lista.map(r => r.item.id).sort(), ['fundamentos_2', 'pratica_1']);
});

test('seções escolhidas: por visita, sem quem veio só pelas Orientações', () => {
  const s = C.secoesEscolhidas(prep(v('a', -2, { secoes: ['mapa', 'pratica'] }), v('b', -2), v('c', -2, { orientacoes: true }), v('d', 1, { secoes: ['mapa'] })));
  assert.equal(s.antes.base, 2);
  assert.equal(s.antes.n.mapa, 1);
  assert.equal(s.antes.n.fundamentos, 0);
  assert.deepEqual([s.depois.base, s.depois.n.mapa], [1, 1]);
});

test('uso da Início: por visita, só sobre visitas que registram cliques', () => {
  const e = (session_id, props = {}) => ({ session_id, props });
  const u = C.usoDaInicio([e(1), e(1), e(2), e(3)],
    [e(1, { bloco: 'pontos' }), e(1, { bloco: 'pontos' }), e(1, { bloco: 'estudo' }), e(2, { bloco: 'pontos' }), e(9, { bloco: 'frase' })],
    [e(1, { fase: 'abrir' }), e(1, { fase: 'abrir' }), e(1, { fase: 'vazia' }), e(4, { fase: 'abrir' })]);
  assert.equal(u.base, 3);
  assert.deepEqual([u.blocos.pontos, u.blocos.estudo, u.blocos.frase, u.nenhum], [2, 1, 0, 1]);
  assert.deepEqual(u.busca, { abrir: 2, digitar: 0, resultado: 0, vazia: 1 });
});

test('reativados: ausentes havia 30 dias que voltaram no site novo', () => {
  assert.equal(C.reativados(prep(v('a', -40), v('a', 1), v('b', -5), v('b', 1), v('c', 2))), 1);
});
