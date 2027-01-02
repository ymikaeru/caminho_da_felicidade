// ============================================================
// Guia do Johrei — aba "Antes e depois"
// Compara o site antigo com o novo (no ar desde 16/12/2026) e mostra onde as
// pessoas param. Lê guia_visitas (supabase/migrations/guia_visitas.sql), que
// guarda cada visita sem o prazo de 90 dias de site_events.
// Os cálculos ficam em ../guia-comparacao.js.
// ============================================================
import Chart from 'chart.js/auto';
import { supabase, SUPABASE_URL } from '../../supabase-config.js';
import { fetchAll } from '../fetch-all.js';
import { _escHtml as esc } from '../shared/helpers.js';
import * as C from '../guia-comparacao.js?v=6';

const ABAS = ['fundamentos', 'pratica', 'critica_farmacologica', 'por_regiao', 'estudo_aprofundado', 'estudo_detalhado'];
const GUIA_URL = 'https://www.cmu.org.br/guia_do_johrei';
const REGRA_LIDO = 'Lido é o texto que ficou aberto por pelo menos metade do tempo estimado de leitura (no mínimo 30 segundos), somando as visitas; quem só folheou fica em “abriram”.';
const MIN_PESSOAS = 10; // abaixo disto um percentual não diz nada
let _chart = null;
let _indice = null;

async function carregarIndice() {
  if (_indice) return _indice;
  const abas = await Promise.all(ABAS.map(async id => {
    const r = await fetch(`${SUPABASE_URL}/storage/v1/object/public/guia-data/tab_${id}.json`);
    if (!r.ok) throw new Error(`não foi possível ler os textos (${id})`);
    return r.json();
  }));
  // Endereços de antes da troca de títulos. Sem eles, esses textos só aparecem separados.
  let aliases = {};
  try {
    const js = await (await fetch(`${GUIA_URL}/js/slug-aliases.js`)).text();
    const ini = js.indexOf('{', js.indexOf('SLUG_ALIASES'));
    aliases = JSON.parse(js.slice(ini, js.lastIndexOf('}') + 1));
  } catch (e) { console.warn('[guia-antes-depois] títulos antigos indisponíveis', e); }
  return (_indice = C.montarIndice(abas, aliases));
}

const nf = (n, d = 0) => Number(n).toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });
const data = ms => new Date(ms).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
const vazio = t => `<div class="loading">${t}</div>`;
const quadro = (titulo, corpo, nota) => `<div class="jr-chart-wrap"><h3>${titulo}</h3><div style="overflow-x:auto;">${corpo}</div>${nota ? `<p class="gad-nota">${nota}</p>` : ''}</div>`;
const tabela = (cab, linhas) => `<table><thead><tr>${cab.map((c, i) => `<th${i ? ' class="num"' : ''}>${c}</th>`).join('')}</tr></thead><tbody>${linhas.join('')}</tbody></table>`;
const linha = (nome, ...cels) => `<tr><td>${nome}</td>${cels.map(c => `<td class="num">${c}</td>`).join('')}</tr>`;

function variacao(a, d) {
  if (!a) return '—';
  const p = Math.round((d / a - 1) * 100);
  return `<strong class="${p > 0 ? 'gad-mais' : p < 0 ? 'gad-menos' : ''}">${p > 0 ? '+' : ''}${p}%</strong>`;
}
const taxa = g => g.n < MIN_PESSOAS ? `<span class="gad-leve">poucos dados (${g.n})</span>`
  : `${Math.round(g.voltou / g.n * 100)}% <span class="gad-leve">de ${nf(g.n)}</span>`;

function quadroAjudou(visitas, agora) {
  const r = C.siteAjudou(visitas, agora);
  if (!r.antes || !r.depois) return '';
  const curto = { visitaram: 'quantos visitam', leram: 'quantos leem', voltaram: 'quantos voltam', leram5: 'quantos leem 5 textos', leram10: 'quantos leem 10 textos' };
  const nomes = resp => r.linhas.filter(l => l.resposta === resp).map(l => curto[l.id]).join(', ');
  const parte = (rotulo, resp) => nomes(resp) ? `<strong>${rotulo}:</strong> ${nomes(resp)}. ` : '';
  const frase = r.cedo
    ? `<strong>Ainda é cedo para responder.</strong> O site novo completou ${r.depois} de ${C.MIN_PERIODOS} períodos de 14 dias. A resposta sai em ${data(r.respostaEm)}.`
    : parte('Melhorou', 'melhorou') + parte('Piorou', 'piorou') + parte('Sem mudança clara', 'igual');
  const lado = { acima: 'Acima da média', abaixo: 'Abaixo da média', na: 'Na média' };
  const quebra = html => `<span style="white-space:normal;">${html}</span>`; // no celular a coluna é estreita
  const resposta = l => ({
    cedo: `<span class="gad-leve">${lado[l.lado]}</span>`,
    melhorou: '<strong class="gad-mais">Melhorou</strong>',
    piorou: '<strong class="gad-menos">Piorou</strong>',
    igual: '<span class="gad-leve">Sem mudança clara</span>',
  })[l.resposta];
  const periodos = n => `<small>${n === 1 ? '1 período' : `média de ${n} períodos`}</small>`;
  return quadro('O site novo ajudou?', `<p style="margin:0 0 14px; line-height:1.5;">${frase}</p>` + tabela(
    ['Pessoas em 14 dias', `Antes<br>${periodos(r.antes)}`, `Depois<br>${periodos(r.depois)}`, r.cedo ? 'Por enquanto' : 'Resposta'],
    r.linhas.map(l => linha(C.INDICADORES[l.id], quebra(`${nf(l.antes)} <small class="gad-leve" style="white-space:nowrap;">de ${nf(l.min)} a ${nf(l.max)}</small>`), nf(l.depois), quebra(resposta(l))))),
    `O site antigo já variava de um período para outro; ao lado da média está o pior e o melhor. “Melhorou” só aparece quando a média do site novo passa do melhor período antigo, e “Piorou” quando fica abaixo do pior: no meio, pode ser só o sobe e desce de sempre. Não conta quem veio só pelas Orientações. Lido é o texto que ficou aberto por pelo menos metade do tempo estimado de leitura (no mínimo 30 segundos). O primeiro período do site novo pegou Natal e Ano-Novo.`);
}

function quadroGeral(s) {
  const a = C.resumo(s.antes), d = C.resumo(s.depois);
  const p = !d && s.parcial ? C.resumo([s.parcial]) : null;
  const col = d || p;
  const l = (nome, k, casas, suf = '') => linha(nome,
    a ? nf(a[k], casas) + suf : '—',
    col ? nf(col[k], casas) + suf : '—',
    a && d ? variacao(a[k], d[k]) : '—');
  const dias = s.parcial ? Math.floor((s.parcial.fim - s.parcial.ini) / 86400000) : 0;
  return quadro('Mais pessoas? Explorando mais?', tabela(
    ['', `Antes<br><small>${a ? `média de ${a.semanas} semana${a.semanas > 1 ? 's' : ''}` : 'sem dados'}</small>`,
      `Depois<br><small>${d ? `média de ${d.semanas} semana${d.semanas > 1 ? 's' : ''}` : `parcial, ${dias} dia${dias === 1 ? '' : 's'}`}</small>`, 'Variação'],
    [
      l('Pessoas por semana', 'pessoas', 0),
      l('Visitas por semana', 'visitas', 0),
      l('Pessoas que abriram texto ou condição, por semana', 'estudaram', 0),
      l('Textos abertos por visita', 'textos', 1),
      l('Seções escolhidas por visita', 'secoes', 1),
      l('Minutos por visita', 'minutos', 1),
      l('Visitas que abriram algum texto', 'abriuTexto', 0, '%'),
      l('Visitas que consultaram pontos de uma condição', 'consultou', 0, '%'),
    ]),
    `${d ? '' : 'A variação aparece quando o site novo completar a primeira semana. '}As linhas “por visita” e “visitas que” deixam de fora quem veio só pelas Orientações. A tela de entrada não conta como seção escolhida, nem no site antigo nem no novo.`);
}

// l = { base, n }; k = posição ou id em n
const cel = (l, k) => l.base < MIN_PESSOAS ? '—' : `<span class="gad-barra"><i style="width:${Math.round(l.n[k] / l.base * 100)}%"></i></span> ${Math.round(l.n[k] / l.base * 100)}%`;

function quadroSecoes(visitas) {
  const s = C.secoesEscolhidas(visitas);
  return quadro('Seções escolhidas', tabela(
    ['Seção', `Antes<br><small>${nf(s.antes.base)} visitas</small>`, `Depois<br><small>${nf(s.depois.base)} visitas</small>`],
    Object.entries(C.SECOES).map(([id, nome]) => linha(nome, cel(s.antes, id), cel(s.depois, id)))),
    'Em quantas visitas a pessoa escolheu cada seção. O site antigo abria sempre em Fundamentos; essa entrada automática não conta, só quem voltou a ela por vontade própria.');
}

function quadroInicio(eventos) {
  const erro = eventos.find(r => r.error);
  if (erro) return quadro('Tela Início e busca', vazio(`Não foi possível ler os cliques: ${esc(erro.error.message)}`));
  const u = C.usoDaInicio(...eventos.map(r => r.data));
  if (!u.base && !u.busca.abrir) return quadro('Tela Início e busca', vazio('Ainda sem cliques registrados.'));
  const lado = { base: u.base, n: { ...u.blocos, nenhum: u.nenhum } };
  const l = (nome, id) => linha(nome, nf(lado.n[id]), cel(lado, id));
  const b = u.busca;
  const parte = n => b.abrir < MIN_PESSOAS ? '—' : `${Math.round(n / b.abrir * 100)}%`;
  return quadro('O que usam na tela Início', tabela(['Parte da tela', 'Visitas', `<small>de ${nf(u.base)} que viram a Início</small>`],
    [...Object.entries(C.BLOCOS).map(([id, nome]) => l(nome, id)), l('Nenhuma dessas', 'nenhum')]),
    'Uma visita pode usar várias partes. “Nenhuma dessas” inclui quem foi direto ao menu ou à busca. Só do site novo; alcança os últimos 90 dias.')
    + quadro('Busca', tabela(['O que fizeram', 'Visitas', `<small>das que abriram a busca</small>`],
      [linha('Abriram a busca', nf(b.abrir), ''), linha('Digitaram algo', nf(b.digitar), parte(b.digitar)),
        linha('Abriram um resultado', nf(b.resultado), parte(b.resultado)), linha('Não acharam nada em alguma busca', nf(b.vazia), parte(b.vazia))]),
      'O que a pessoa digita não é guardado.');
}

function quadroRota(visitas, cliques, indice) {
  const titulo = 'Estudo do Ponto Focal: quem segue a rota';
  if (cliques.error) return quadro(titulo, vazio(`Não foi possível ler os cliques: ${esc(cliques.error.message)}`));
  const r = C.rotaDeEstudo(visitas, cliques.data, indice);
  if (!r.base) return quadro(titulo, vazio('Ninguém clicou na rota ainda.'));
  const l = (nome, id) => linha(nome, nf(r.n[id]), cel(r, id));
  const leram = { base: r.base, n: r.etapas.map(e => e.leram) };
  const dosQueClicaram = `<small>de ${nf(r.base)} que clicaram na rota</small>`;
  return quadro(titulo, tabela(['O que fizeram', 'Pessoas', dosQueClicaram],
    [l('Não abriram nenhum texto dela', 'semTexto'), l('Abriram, mas não leram nenhum', 'soAbriu'),
      l('Leram textos, sem passar a uma etapa seguinte', 'ficou'), l('Leram e passaram a uma etapa seguinte', 'avancou'),
      l('Voltaram a ela em outro dia', 'voltou')]),
    `As quatro primeiras linhas somam o total; a última é à parte. ${REGRA_LIDO} Conta a partir da visita do primeiro clique na rota, e vale qualquer texto das etapas, mesmo aberto depois pelo menu, pela busca ou pelo “Próximo artigo”. Cada aparelho conta como uma pessoa. Só do site novo; alcança os últimos 90 dias.`)
    + quadro('Estudo do Ponto Focal: até onde vão', tabela(
      ['Etapa', ...(r.temEtapa ? ['Clicaram na etapa'] : []), 'Abriram texto', 'Leram texto', dosQueClicaram, 'Textos lidos por pessoa', 'Minutos por pessoa', 'Foram adiante'],
      r.etapas.map((e, i) => linha(`${i + 1}. ${esc(e.nome)}`, ...(r.temEtapa ? [nf(e.clicaram)] : []), nf(e.abriram), nf(e.leram), cel(leram, i),
        e.leram ? `${nf(e.porPessoa, 1)} <span class="gad-leve">de ${nf(e.textos)}</span>` : '—',
        e.leram ? nf(e.minutos, 1) : '—',
        e.leram && i < r.etapas.length - 1 ? nf(e.seguiram) : '—'))),
    `A barra, os textos, os minutos e “Foram adiante” contam só quem leu. “Foram adiante”: depois de ler um texto da etapa, leram algum de uma etapa posterior. ${r.temEtapa
      ? '“Clicaram na etapa” começou a ser registrado depois das outras colunas, então pode ser menor do que “Abriram texto”. A etapa 1 já vem aberta na tela; nela só contam os cliques nos textos e em “Todos”.'
      : 'Os cliques em cada etapa ainda não foram registrados.'} Textos com o mesmo título contam como um só.`);
}

function quadroInteiras(visitas, indice) {
  const ls = C.secoesInteiras(visitas, indice);
  return quadro('Seções lidas por inteiro', tabela(
    ['Seção', 'Textos', 'Leram todos', 'Leram metade ou mais', 'Leram algum', 'Quem leu mais', 'Abriram todos', 'Abriram algum'],
    ls.map(s => linha(s.id === 'tudo' ? `<strong>${s.nome}</strong>` : s.nome, nf(s.total), `<strong>${nf(s.leramTodos)}</strong>`,
      nf(s.leramMetade), nf(s.leram), s.leram ? `${nf(s.maior)} <span class="gad-leve">de ${nf(s.total)}</span>` : '—', nf(s.abriramTodos), nf(s.abriram)))),
    `Número de pessoas, somando todas as visitas de cada uma desde ${data(visitas[0].ms)}, no site antigo e no novo. ${REGRA_LIDO} É uma estimativa pelo tempo, não uma prova de leitura. Textos com o mesmo título contam como um só. Cada aparelho conta como uma pessoa: quem lê em dois aparelhos aparece dividido, e pode ter lido mais do que se vê aqui.`);
}

function quadroFundamentos(visitas, indice) {
  const f = C.percursoFundamentos(visitas, indice);
  return quadro('Fundamentos: até onde vão', tabela(
    ['Texto', 'Leitura', `Antes<br><small>${nf(f.antes.base)} visitas</small>`, `Depois<br><small>${nf(f.depois.base)} visitas</small>`],
    f.itens.map((it, i) => linha(`${i + 1}. ${esc(it.titulo)}`, `${nf(Math.max(1, it.minutos))} min`, cel(f.antes, i), cel(f.depois, i)))),
    'Das visitas que abriram algum texto de Fundamentos, quantas abriram cada um. Uma queda forte de um texto para o seguinte mostra onde as pessoas param.');
}

function quadroRetorno(visitas, agora) {
  const r7 = C.retorno(visitas, agora, 7), r30 = C.retorno(visitas, agora, 30);
  const nomes = { fundamentos: 'Só textos de Fundamentos', outros: 'Outros textos ou pontos de uma condição', olhou: 'Não abriu nenhum texto', orientacao: 'Só Orientações' };
  return quadro('Quem volta', tabela(
    ['O que fez na primeira visita', 'Em 7 dias<br><small>antes</small>', 'Em 7 dias<br><small>depois</small>', 'Em 30 dias<br><small>antes</small>', 'Em 30 dias<br><small>depois</small>'],
    Object.keys(nomes).map(k => linha(nomes[k], taxa(r7.antes[k]), taxa(r7.depois[k]), taxa(r30.antes[k]), taxa(r30.depois[k])))),
    `Voltou = entrou de novo em outro dia. Do site antigo que não entravam havia 30 dias ou mais, <strong>${nf(C.reativados(visitas))}</strong> pessoa(s) já voltaram no novo. No iPhone, quem fica muitos dias sem entrar pode contar como pessoa nova; o retorno real tende a ser maior, nos dois sites.`);
}

function quadroUltimo(visitas, agora) {
  const u = C.ultimoTexto(visitas, agora);
  const lado = (nome, x) => `<div class="jr-tbl"><h3>${nome}</h3>${x.lista.length
    ? tabela(['Texto', 'Pessoas'], x.lista.map(r => linha(esc(r.item.titulo), nf(r.n))))
    : vazio('Ainda sem dados: é preciso esperar 30 dias.')}</div>`;
  return `<div class="jr-tables" style="margin-bottom:24px;">${lado('Último texto antes de sumir · antes', u.antes)}${lado('Último texto antes de sumir · depois', u.depois)}</div>`;
}

function quadroTextos(visitas) {
  const a = new Map(C.leituraDosTextos(visitas.filter(v => v.ms < C.LANCAMENTO_MS)).map(r => [r.item.id, r]));
  const d = new Map(C.leituraDosTextos(visitas.filter(v => v.ms >= C.LANCAMENTO_MS)).map(r => [r.item.id, r]));
  const cel = r => r ? `${nf(r.minutos, 1)} min <span class="gad-leve">${nf(r.n)}×</span>` : '—';
  const linhas = C.leituraDosTextos(visitas).slice(0, 20).map(r => linha(esc(r.item.titulo),
    r.item.minutos ? `${nf(Math.max(1, r.item.minutos))} min` : '—', cel(a.get(r.item.id)), cel(d.get(r.item.id))));
  return quadro('Abrem e leem?', linhas.length ? tabela(['Textos mais abertos', 'Leitura', 'Antes', 'Depois'], linhas) : vazio('Sem dados.'),
    'Tempo médio com o texto aberto, ao lado do tempo de leitura estimado, e quantas visitas o abriram. Tempo bem abaixo da leitura sugere que largaram o texto. O registro é feito a cada 30 segundos, então leituras curtas aparecem menores do que são.');
}

function desenharGrafico(s) {
  const ctx = document.getElementById('gad-chart');
  if (!ctx) return;
  if (_chart) _chart.destroy();
  const blocos = [...s.antes, ...s.depois, ...(s.parcial ? [s.parcial] : [])];
  const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#b8860b';
  const serie = (nome, teste, cor) => ({ label: nome, data: blocos.map(b => teste(b) ? b.pessoas : null), backgroundColor: cor, borderRadius: 3 });
  _chart = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: blocos.map(b => data(b.ini).slice(0, 5)),
      datasets: [
        serie('Site antigo', b => b.ini < C.LANCAMENTO_MS, '#8a8f98'),
        serie('Site novo', b => b.ini >= C.LANCAMENTO_MS && b !== s.parcial, accent),
        serie('Semana em andamento', b => b === s.parcial, accent + '66'),
      ],
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: { legend: { position: 'top', labels: { boxWidth: 12, font: { size: 11 } } } },
      scales: { x: { stacked: true, grid: { display: false }, ticks: { font: { size: 10 } } }, y: { stacked: true, beginAtZero: true, ticks: { precision: 0, font: { size: 10 } } } },
    },
  });
}

async function loadGuiaAntesDepois() {
  const dash = document.getElementById('gad-dashboard');
  const status = document.getElementById('gad-status');
  if (!dash) return;
  dash.innerHTML = vazio('Carregando dados…');
  try {
    // Inclui as visitas de hoje; se falhar, segue com o resumo da última noite.
    const at = await supabase.rpc('admin_guia_visitas_atualizar');
    const eventos = (tipo, props) => fetchAll(() => {
      const q = supabase.from('site_events').select('session_id,props').eq('site', 'johrei').eq('event_type', tipo)
        .gte('created_at', new Date(C.LANCAMENTO_MS).toISOString());
      return (props ? q.contains('props', props) : q).order('id');
    }, null);
    const [res, indice, ...uso] = await Promise.all([
      fetchAll(() => supabase.from('guia_visitas')
        .select('session_id,anon_id,inicio,segundos,textos,secoes,condicoes,orientacoes')
        .order('inicio').order('session_id'), null),
      carregarIndice(),
      eventos('section', { tab: 'home', cliques: 1 }), eventos('cta', { label: 'home' }), eventos('search'),
    ]);
    if (res.error) {
      const falta = ['42P01', 'PGRST205'].includes(res.error.code);
      dash.innerHTML = vazio(falta
        ? 'Falta criar o registro no banco: rode <code>supabase/migrations/guia_visitas.sql</code> no SQL Editor do Supabase.'
        : `Erro: ${esc(res.error.message)}`);
      if (status) status.textContent = '';
      return;
    }
    const agora = Date.now();
    const visitas = C.prepararVisitas(res.data, indice);
    if (!visitas.length) { dash.innerHTML = vazio('Ainda não há visitas guardadas.'); if (status) status.textContent = ''; return; }
    if (status) status.textContent = `Site novo no ar desde ${data(C.LANCAMENTO_MS)}. Visitas guardadas desde ${data(visitas[0].ms)}.${at.error ? ' As de hoje podem faltar.' : ''}`;
    const s = C.semanas(visitas, agora);
    dash.innerHTML = quadroAjudou(visitas, agora) + quadroGeral(s)
      + '<div class="jr-chart-wrap"><h3>Pessoas por semana</h3><canvas id="gad-chart"></canvas></div>'
      + quadroInicio(uso) + quadroRota(visitas, uso[1], indice) + quadroSecoes(visitas) + quadroInteiras(visitas, indice) + quadroFundamentos(visitas, indice) + quadroRetorno(visitas, agora) + quadroUltimo(visitas, agora) + quadroTextos(visitas);
    desenharGrafico(s);
  } catch (e) {
    console.error('[guia-antes-depois]', e);
    dash.innerHTML = vazio(`Erro: ${esc(e.message)}`);
  }
}

Object.assign(window, { loadGuiaAntesDepois });
