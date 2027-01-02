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
const v = (anon, dias, o = {}) => ({ session_id: `${anon}@${dias}`, anon_id: anon, inicio: new Date(L + dias * DIA).toISOString(), segundos: 0, textos: [], secoes: [], condicoes: [], orientacoes: false, ...o });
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

// Dados com a forma da rota: 3 categorias em Prática, subabas em Pontos Vitais.
const art = (id, titulo) => ({ id, titulo, conteudo: 'a '.repeat(180) });
const rotaIdx = C.montarIndice([
  { id: 'fundamentos', aba: 'Fundamentos', sub_abas: [{ id: 'f', categorias: [{ artigos: [art('f1', 'Doença')] }] }] },
  { id: 'pratica', aba: 'Prática', sub_abas: [{ id: 'p', categorias: [
    { titulo: 'I. O Objetivo', artigos: [art('p1', 'Objetivo')] },
    { titulo: 'II. Formas', artigos: [art('p2', 'Força'), art('p3', 'Postura')] },
    { titulo: 'III. Ordem', artigos: [art('p4', 'Ordem')] }] }] },
  { id: 'por_regiao', aba: 'Por Região', sub_abas: [{ id: 'x', categorias: [{ artigos: [art('r1', 'Asma')] }] }] },
  { id: 'estudo_aprofundado', aba: 'Estudo', sub_abas: [
    { id: 'fundamentos', titulo: 'Base', categorias: [{ artigos: [art('e1', 'Ponto'), art('e2', 'Ponto')] }] },
    { id: 'ombros', titulo: 'Ombros', categorias: [{ artigos: [art('e3', 'Ombro')] }] },
    { id: 'rins', titulo: 'Rins', categorias: [{ artigos: [art('e4', 'Rim')] }] },
    { id: 'por_purificacoes', titulo: 'Purificações', categorias: [{ artigos: [art('e5', 'Febre')] }] }] },
]);
const prepRota = (...ls) => C.prepararVisitas(ls, rotaIdx);
const clique = (sessao, etapa, o = {}) => ({ session_id: sessao, props: { label: 'home', bloco: 'estudo', acao: 'item', ...(etapa ? { etapa } : {}), ...o } });

test('rota: etapas na ordem da tela, com nome e total dos dados', () => {
  assert.deepEqual(rotaIdx.rota.map(e => e.nome), ['Formas', 'Ordem', 'O Objetivo', 'Base', 'Ombros · Rins', 'Fundamentos', 'Purificações']);
  assert.deepEqual(rotaIdx.rota.map(e => e.textos), [2, 1, 1, 1, 2, 1, 1]); // 'Ponto' repetido conta uma vez
  assert.equal(rotaIdx.porId.r1.etapa, -1);
});

test('rota: só quem clicou nela, do primeiro clique em diante', () => {
  const vs = prepRota(
    v('a', 1, t('forca', 'postura')), v('a', 2, t('ordem')),      // avançou e voltou
    v('b', 1, t('ordem')), v('b', 2), v('b', 3, t('forca')),       // clicou no dia 2: o texto do dia 1 não conta
    v('c', 1, t('ordem', 'forca')),                                // só para trás: não avançou
    v('d', 1, t('asma')),                                          // clicou, mas o texto é de fora da rota
    v('e', 1, t('forca', 'ordem')));                               // nunca clicou na rota
  const r = C.rotaDeEstudo(vs, [clique('a@1'), clique('b@2'), clique('c@1'), clique('d@1'), clique('d@1'),
    { session_id: 'e@1', props: { bloco: 'pontos' } }, clique('sumiu@1')], rotaIdx);
  assert.equal(r.base, 4);
  assert.equal(r.temEtapa, false);
  assert.deepEqual(r.n, { semTexto: 1, soAbriu: 0, ficou: 2, avancou: 1, voltou: 2 });
  assert.deepEqual(r.etapas.map(e => e.abriram), [3, 2, 0, 0, 0, 0, 0]);
  assert.deepEqual(r.etapas.map(e => e.leram), [3, 2, 0, 0, 0, 0, 0]);
  assert.deepEqual([r.etapas[0].seguiram, r.etapas[1].seguiram], [1, 0]);
  assert.equal(r.etapas[0].porPessoa, 4 / 3);
  assert.equal(r.etapas[0].minutos, 4 / 3);
});

test('lido: metade do tempo estimado, com mínimo de 30 segundos', () => {
  const de = minutos => seg => C.foiLido({ minutos }, seg);
  assert.deepEqual([de(10)(299), de(10)(300)], [false, true]);
  assert.deepEqual([de(0.2)(0), de(0.2)(29), de(0.2)(30)], [false, false, true]);
});

test('rota: folhear não é ler nem avançar', () => {
  const f = (...ss) => ({ textos: ss.map(([s, seg]) => ({ s, t: seg })) });
  const vs = prepRota(
    v('a', 1, f(['forca', 0], ['ordem', 0], ['objetivo', 10])),       // só folheou
    v('b', 1, f(['forca', 60], ['ordem', 0])),                         // leu a 1, folheou a 2
    v('c', 1, f(['forca', 20], ['ordem', 60])), v('c', 2, f(['forca', 15]))); // 20 + 15 s = leu a 1, antes da 2
  const r = C.rotaDeEstudo(vs, [clique('a@1'), clique('b@1'), clique('c@1')], rotaIdx);
  assert.deepEqual(r.n, { semTexto: 0, soAbriu: 1, ficou: 1, avancou: 1, voltou: 1 });
  assert.deepEqual(r.etapas.slice(0, 3).map(e => [e.abriram, e.leram, e.seguiram]), [[3, 2, 1], [3, 1, 0], [1, 0, 0]]);
  assert.equal(r.etapas[0].porPessoa, 1);
});

test('rota: clique por etapa conta pessoas e ignora quem só recolheu', () => {
  const vs = prepRota(v('a', 1), v('b', 1));
  const r = C.rotaDeEstudo(vs, [clique('a@1', 'ordem', { acao: 'step', abriu: true }), clique('a@1', 'ordem'),
    clique('b@1', 'formas', { acao: 'step', abriu: false })], rotaIdx);
  assert.equal(r.temEtapa, true);
  assert.deepEqual(r.etapas.map(e => e.clicaram), [0, 1, 0, 0, 0, 0, 0]);
  assert.equal(r.base, 2);
});

test('seções inteiras: soma as visitas da pessoa, título repetido conta uma vez', () => {
  const s = C.secoesInteiras(prepRota(v('a', -5, t('forca', 'postura')), v('a', 2, t('ordem', 'objetivo', 'forca')),
    v('b', 1, t('forca', 'titulo-que-nao-existe')), v('c', 1, t('ponto'))), rotaIdx);
  const de = id => { const { nome, ...x } = s.find(l => l.id === id); return x; };
  assert.deepEqual(de('pratica'), { id: 'pratica', total: 4, abriram: 2, abriramTodos: 1, leram: 2, leramMetade: 1, leramTodos: 1, maior: 4 });
  assert.deepEqual(de('estudo_aprofundado'), { id: 'estudo_aprofundado', total: 4, abriram: 1, abriramTodos: 0, leram: 1, leramMetade: 0, leramTodos: 0, maior: 1 });
  assert.deepEqual(de('fundamentos'), { id: 'fundamentos', total: 1, abriram: 0, abriramTodos: 0, leram: 0, leramMetade: 0, leramTodos: 0, maior: 0 });
  assert.deepEqual(de('tudo'), { id: 'tudo', total: 10, abriram: 3, abriramTodos: 0, leram: 3, leramMetade: 0, leramTodos: 0, maior: 4 });
  assert.ok(!s.some(l => l.id === 'mapa'));
  const folheou = C.secoesInteiras(prepRota(v('z', 1, { textos: ['forca', 'postura', 'ordem', 'objetivo'].map(s => ({ s, t: 0 })) })), rotaIdx).find(l => l.id === 'pratica');
  assert.deepEqual([folheou.abriramTodos, folheou.leramTodos, folheou.leram, folheou.maior], [1, 0, 0, 0]);
});

test('o site novo ajudou? períodos de 14 dias, faixa do site antigo e resposta', () => {
  const ler = { textos: [{ s: 'forca', t: 60 }] };
  // Antes: 2 períodos, com 1 e 3 leitores. Depois: k leitores em cada um dos 4 períodos.
  const base = [v('p', -28), v('a', -20, ler), v('b', -5, ler), v('c', -5, ler), v('d', -4, ler), v('o', -4, { orientacoes: true })];
  const com = (k, n = 4) => C.siteAjudou(prepRota(...base, ...Array.from({ length: n }, (_, q) =>
    Array.from({ length: k }, (_, i) => v(`n${i}`, q * 14 + 1, ler))).flat()), L + n * 14 * DIA);
  const leram = r => r.linhas.find(l => l.id === 'leram');
  const cedo = com(4, 3);
  assert.deepEqual([cedo.antes, cedo.depois, cedo.cedo, cedo.respostaEm], [2, 3, true, L + 56 * DIA]);
  const { id, ...l } = leram(cedo);
  assert.deepEqual(l, { antes: 2, min: 1, max: 3, depois: 4, lado: 'acima', resposta: 'cedo' });
  assert.deepEqual([4, 3, 1, 0].map(k => leram(com(k)).resposta), ['melhorou', 'igual', 'igual', 'piorou']);
  assert.equal(cedo.linhas.find(x => x.id === 'visitaram').max, 3); // quem veio só pelas Orientações não conta
});

test('o site novo ajudou? voltar em outro dia e ler 5 somam as visitas do período', () => {
  const r = C.siteAjudou(prepRota(v('z', -14), v('a', 1, t('forca', 'postura', 'ordem')), v('a', 2, t('objetivo', 'ombro')), v('b', 1), v('b', 1.01),
    v('c', 13, t('forca', 'postura', 'ordem')), v('c', 15, t('objetivo', 'ombro'))), L + 14 * DIA);
  assert.deepEqual(r.linhas.map(l => [l.id, l.depois]), [['visitaram', 3], ['leram', 2], ['voltaram', 1], ['leram5', 1], ['leram10', 0]]);
});

test('reativados: ausentes havia 30 dias que voltaram no site novo', () => {
  assert.equal(C.reativados(prep(v('a', -40), v('a', 1), v('b', -5), v('b', 1), v('c', 2))), 1);
});
