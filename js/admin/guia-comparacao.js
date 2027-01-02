// ============================================================
// Guia do Johrei — cálculos da aba "Antes e depois".
// Só funções puras (sem DOM nem Supabase): testadas em
// tests/guia_comparacao.test.mjs. Entrada: linhas de guia_visitas.
// ============================================================

// Novo visual no ar (GitHub Pages, 16/12/2026 11h13 de Brasília).
export const LANCAMENTO_MS = Date.UTC(2026, 11, 16, 14, 13);
// Nomes das abas no Guia (js/ui-renderer.js#TAB_GROUPS do guia_do_johrei).
export const SECOES = {
  fundamentos: 'Fundamentos',
  pratica: 'Prática',
  por_regiao: 'Perguntas por Doença',
  critica_farmacologica: 'Medicamentos',
  estudo_detalhado: 'Pontos Focais',
  estudo_aprofundado: 'Pontos Vitais na Prática',
  mapa: 'Mapa Interativo',
  apostila: 'Apostila',
};
// Blocos da tela Início (js/home.js#BLOCOS do guia_do_johrei), na ordem da tela.
export const BLOCOS = {
  tamanho_texto: 'Tamanho do texto',
  frase: 'Frase de abertura',
  orientacoes: 'Orientações',
  pergunta: 'Pergunta do fiel',
  pontos: 'Pontos de Johrei',
  historico: 'Histórico',
  estudo: 'Estudo do Ponto Focal',
};
// Etapas do "Estudo do Ponto Focal" (js/home.js#STEPS do guia_do_johrei), na
// mesma ordem. Mudou a rota lá, mude aqui.
export const ROTA = [
  { id: 'formas', aba: 'pratica', cat: 1 },
  { id: 'ordem', aba: 'pratica', cat: 2 },
  { id: 'objetivo', aba: 'pratica', cat: 0 },
  { id: 'pontos_vitais', aba: 'estudo_aprofundado', subs: ['fundamentos'] },
  { id: 'regioes', aba: 'estudo_aprofundado', subs: ['ombros', 'cabeca_cerebro', 'pescoco', 'rins', 'coracao', 'coluna_lombar'] },
  { id: 'fundamentos', aba: 'fundamentos' },
  { id: 'purificacoes', aba: 'estudo_aprofundado', subs: ['por_purificacoes'] },
];
const DIA = 86400000;
const SEMANA = 7 * DIA;
// Aba esquecida aberta não é leitura: limita o tempo de cada visita.
const TETO_VISITA_S = 3600;
// Lido = aberto por pelo menos metade do tempo estimado de leitura. O registro é
// feito a cada 30 segundos: menos que isso não deixa marca, e é o mínimo aceito.
// Folhear (abrir um texto atrás do outro) fica de fora.
const LIDO_MIN_S = 30;
export const foiLido = (item, seg) => seg >= Math.max(LIDO_MIN_S, item.minutos * 60 / 2);
// Quem aparece nos primeiros 30 dias do registro pode já ser visitante antigo.
const CARENCIA_MS = 30 * DIA;

// Mesmas regras de js/utils.js (cleanTitle + toSlug) do guia_do_johrei.
export function slugDoTitulo(titulo) {
  return String(titulo || '')
    .replace(/^\s*#+\s*/, '').replace(/^\s*\*+\s*/, '').replace(/\s*\*+\s*$/, '')
    .replace(/^\s*(?:[IVX]+\.|[0-9]+[.)])\s*/i, '').trim()
    .toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, '-').replace(/[^\w-]+/g, '').replace(/--+/g, '-')
    .replace(/^-+/, '').replace(/-+$/, '');
}

const etapaDe = (aba, s, si, ci) => ROTA.findIndex(e => e.aba === aba.id
  && (e.cat == null || (si === 0 && ci === e.cat)) && (!e.subs || e.subs.includes(s.id)));

// Nome da etapa como a tela Início mostra: o da própria seção nos dados.
function nomeDaEtapa(e, aba) {
  if (e.cat != null) return (aba.sub_abas[0]?.categorias?.[e.cat]?.titulo || '').replace(/^[IVX]+\.\s*/, '');
  if (e.subs) return aba.sub_abas.filter(s => e.subs.includes(s.id)).map(s => s.titulo).join(' · ');
  return aba.aba || SECOES[aba.id];
}

// Endereço do texto (título atual ou antigo) → { id, titulo, aba, ordem, minutos,
// etapa (posição em ROTA ou -1), unico }. Textos com o mesmo título têm o mesmo
// endereço e não se distinguem no registro: só o primeiro é `unico`, e é ele que
// conta nos totais de "quantos textos tem".
export function montarIndice(abas, aliases = {}) {
  const porId = {}, porSlug = {};
  for (const aba of abas) {
    let ordem = 0;
    for (const [si, s] of (aba.sub_abas || []).entries()) for (const [ci, c] of (s.categorias || []).entries()) for (const a of c.artigos || []) {
      const titulo = a.title_pt || a.titulo || a.title || a.id;
      const corpo = a.content_pt || a.conteudo || a.content || '';
      const item = { id: a.id, titulo, aba: aba.id, ordem: ordem++,
        minutos: corpo.split(/\s+/).filter(Boolean).length / 180, etapa: etapaDe(aba, s, si, ci), unico: false };
      if (!porId[a.id]) porId[a.id] = item;
      const slug = slugDoTitulo(titulo);
      if (slug && !porSlug[slug]) { porSlug[slug] = porId[a.id]; porId[a.id].unico = true; }
    }
  }
  const unicos = Object.values(porId).filter(i => i.unico);
  const rota = ROTA.map((e, i) => {
    const aba = abas.find(x => x.id === e.aba);
    return { id: e.id, nome: aba ? nomeDaEtapa(e, aba) : e.id, textos: unicos.filter(t => t.etapa === i).length };
  });
  for (const [slug, id] of Object.entries(aliases)) if (!porSlug[slug] && porId[id]) porSlug[slug] = porId[id];
  return { porId, porSlug, rota };
}

export function prepararVisitas(linhas, indice) {
  return linhas.map(l => {
    const textos = new Map();
    for (const { s, t } of l.textos || []) {
      const item = indice.porSlug[s] || { id: 'slug:' + s, titulo: s.replace(/-/g, ' '), aba: null, minutos: 0 };
      const o = textos.get(item.id) || { item, seg: 0 };
      o.seg += Number(t) || 0;
      textos.set(item.id, o);
    }
    const v = {
      sessao: l.session_id, anon: l.anon_id, ms: new Date(l.inicio).getTime(),
      seg: Math.min(Number(l.segundos) || 0, TETO_VISITA_S),
      textos: [...textos.values()], secoes: l.secoes || [], condicoes: l.condicoes || [],
    };
    v.estudou = v.textos.length > 0 || v.condicoes.length > 0;
    v.soOrientacao = !!l.orientacoes && !v.estudou && v.secoes.length === 0;
    return v;
  }).sort((a, b) => a.ms - b.ms);
}

const media = a => (a.length ? a.reduce((s, n) => s + n, 0) / a.length : 0);
const pct = (n, d) => (d ? (n / d) * 100 : 0);
const pessoas = vs => new Set(vs.map(v => v.anon)).size;

// Médias por visita. Fora quem veio só pelas Orientações: são picos mensais
// que nada dizem sobre explorar os ensinamentos.
function porVisita(vs) {
  const e = vs.filter(v => !v.soOrientacao);
  return {
    base: e.length,
    textos: media(e.map(v => v.textos.length)),
    secoes: media(e.map(v => v.secoes.length)),
    minutos: media(e.map(v => v.seg)) / 60,
    abriuTexto: pct(e.filter(v => v.textos.length).length, e.length),
    consultou: pct(e.filter(v => v.condicoes.length).length, e.length),
  };
}

// Semanas de 7 dias contadas a partir do lançamento; só entram as completas.
export function semanas(visitas, agora) {
  if (!visitas.length) return { antes: [], depois: [], parcial: null };
  const bloco = (ini, fim) => {
    const vs = visitas.filter(v => v.ms >= ini && v.ms < fim);
    return { ini, fim, vs, pessoas: pessoas(vs), visitas: vs.length, estudaram: pessoas(vs.filter(v => v.estudou)) };
  };
  const antes = [], depois = [];
  for (let f = LANCAMENTO_MS; f - SEMANA >= visitas[0].ms; f -= SEMANA) antes.unshift(bloco(f - SEMANA, f));
  let i = LANCAMENTO_MS;
  for (; i + SEMANA <= agora; i += SEMANA) depois.push(bloco(i, i + SEMANA));
  return { antes, depois, parcial: agora > i ? bloco(i, agora) : null };
}

export function resumo(blocos) {
  if (!blocos.length) return null;
  return {
    semanas: blocos.length,
    pessoas: media(blocos.map(b => b.pessoas)),
    visitas: media(blocos.map(b => b.visitas)),
    estudaram: media(blocos.map(b => b.estudaram)),
    ...porVisita(blocos.flatMap(b => b.vs)),
  };
}

// "O site novo ajudou?": pessoas em períodos de 14 dias, antes e depois do
// lançamento, sem quem veio só pelas Orientações. O site antigo variava muito de um
// período para outro, então só é mudança o que sai dessa faixa: melhorou se a média
// do site novo passa do melhor período antigo, piorou se fica abaixo do pior. Com
// menos de MIN_PERIODOS completos no site novo, ainda é cedo.
const PERIODO = 14 * DIA;
export const MIN_PERIODOS = 4;
export const INDICADORES = {
  visitaram: 'Visitaram o Guia',
  leram: 'Leram algum texto',
  voltaram: 'Entraram em 2 dias ou mais',
  leram5: 'Leram 5 textos ou mais',
  leram10: 'Leram 10 textos ou mais',
};
export function siteAjudou(visitas, agora) {
  const periodo = ini => {
    const gente = new Map(); // anon → dias em que entrou e segundos em cada texto
    for (const v of visitas) {
      if (v.soOrientacao || v.ms < ini || v.ms >= ini + PERIODO) continue;
      const p = gente.get(v.anon) || gente.set(v.anon, { dias: new Set(), textos: new Map() }).get(v.anon);
      p.dias.add(diaBrasilia(v.ms));
      for (const { item, seg } of v.textos) p.textos.set(item, (p.textos.get(item) || 0) + Math.min(seg, TETO_VISITA_S));
    }
    const ps = [...gente.values()];
    const lidos = ps.map(p => [...p.textos].filter(([item, seg]) => foiLido(item, seg)).length);
    const com = n => lidos.filter(l => l >= n).length;
    return { visitaram: ps.length, leram: com(1), voltaram: ps.filter(p => p.dias.size > 1).length, leram5: com(5), leram10: com(10) };
  };
  const antes = [], depois = [];
  if (visitas.length) for (let i = LANCAMENTO_MS - PERIODO; i >= visitas[0].ms; i -= PERIODO) antes.push(periodo(i));
  for (let i = LANCAMENTO_MS; i + PERIODO <= agora; i += PERIODO) depois.push(periodo(i));
  const cedo = depois.length < MIN_PERIODOS;
  return {
    antes: antes.length, depois: depois.length, cedo, respostaEm: LANCAMENTO_MS + MIN_PERIODOS * PERIODO,
    linhas: Object.keys(INDICADORES).map(id => {
      const a = antes.map(p => p[id]), l = { id, antes: media(a), min: Math.min(...a), max: Math.max(...a), depois: media(depois.map(p => p[id])) };
      l.lado = l.depois > l.antes * 1.1 ? 'acima' : l.depois < l.antes * 0.9 ? 'abaixo' : 'na';
      l.resposta = cedo || !a.length ? 'cedo' : l.depois > l.max ? 'melhorou' : l.depois < l.min ? 'piorou' : 'igual';
      return l;
    }),
  };
}

// O que a pessoa fez na primeira visita.
export function grupoDaVisita(v) {
  if (v.soOrientacao) return 'orientacao';
  if (!v.estudou) return 'olhou';
  if (!v.condicoes.length && v.textos.every(t => t.item.aba === 'fundamentos')) return 'fundamentos';
  return 'outros';
}

const diaBrasilia = ms => Math.floor((ms - 3 * 3600000) / DIA);

// Retorno: voltou em OUTRO dia, até N dias depois da primeira visita. Só conta
// quem já teve os N dias inteiros; no site antigo, inteiros antes do lançamento.
export function retorno(visitas, agora, dias) {
  const porPessoa = new Map();
  for (const v of visitas) (porPessoa.get(v.anon) || porPessoa.set(v.anon, []).get(v.anon)).push(v);
  const novo = () => ({ fundamentos: { n: 0, voltou: 0 }, outros: { n: 0, voltou: 0 }, olhou: { n: 0, voltou: 0 }, orientacao: { n: 0, voltou: 0 } });
  const out = { antes: novo(), depois: novo() };
  const inicioRegistro = visitas.length ? visitas[0].ms : 0;
  for (const vs of porPessoa.values()) {
    const p = vs[0];
    if (p.ms < inicioRegistro + CARENCIA_MS) continue;
    const lado = p.ms < LANCAMENTO_MS ? 'antes' : 'depois';
    const limite = p.ms + dias * DIA;
    if (limite > (lado === 'antes' ? LANCAMENTO_MS : agora)) continue;
    const g = out[lado][grupoDaVisita(p)];
    g.n++;
    if (vs.some(v => v.ms <= limite && diaBrasilia(v.ms) > diaBrasilia(p.ms))) g.voltou++;
  }
  return out;
}

// Em quantas visitas cada seção foi escolhida (fora quem veio só pelas Orientações).
export function secoesEscolhidas(visitas) {
  const lado = vs => {
    const e = vs.filter(v => !v.soOrientacao);
    return { base: e.length, n: Object.fromEntries(Object.keys(SECOES).map(id => [id, e.filter(v => v.secoes.includes(id)).length])) };
  };
  return { antes: lado(visitas.filter(v => v.ms < LANCAMENTO_MS)), depois: lado(visitas.filter(v => v.ms >= LANCAMENTO_MS)) };
}

// Uso da tela Início e da busca. Linhas de site_events: entradas = `section`
// com props.cliques, cliques = `cta` com label 'home', buscas = `search`.
export function usoDaInicio(entradas, cliques, buscas) {
  const base = new Set(entradas.map(e => e.session_id));
  const usados = cliques.filter(c => base.has(c.session_id));
  const visitas = es => new Set(es.map(e => e.session_id)).size;
  const fase = f => visitas(buscas.filter(b => (b.props || {}).fase === f));
  return {
    base: base.size,
    blocos: Object.fromEntries(Object.keys(BLOCOS).map(id => [id, visitas(usados.filter(c => c.props.bloco === id))])),
    nenhum: base.size - visitas(usados),
    busca: { abrir: fase('abrir'), digitar: fase('digitar'), resultado: fase('resultado'), vazia: fase('vazia') },
  };
}

// Rota de estudo da tela Início ("Estudo do Ponto Focal"). Só quem clicou nela,
// e só o que abriu da visita desse primeiro clique em diante, por qualquer
// caminho (rota, menu, busca, "Próximo artigo"). O tempo de cada texto soma
// todas essas visitas; avançar de etapa exige ter lido. Devolve apenas totais.
export function rotaDeEstudo(visitas, cliques, indice) {
  const porSessao = new Map(visitas.map(v => [v.sessao, v]));
  const gente = new Map(); // anon → { ms da primeira visita com clique, etapas clicadas }
  let temEtapa = false;
  for (const { session_id, props } of cliques) {
    const v = porSessao.get(session_id);
    if (!v || props.bloco !== 'estudo') continue;
    const p = gente.get(v.anon) || { ms: v.ms, clicou: new Set(), seq: [], textos: new Map(), voltou: false };
    p.ms = Math.min(p.ms, v.ms);
    if (props.etapa) {
      temEtapa = true;
      if (props.abriu !== false) p.clicou.add(props.etapa); // recolher a etapa não conta
    }
    gente.set(v.anon, p);
  }
  for (const v of visitas) {
    const p = gente.get(v.anon);
    if (!p || v.ms < p.ms) continue;
    for (const { item, seg } of v.textos) {
      if (!(item.etapa >= 0)) continue;
      p.seq.push(item);
      p.textos.set(item, (p.textos.get(item) || 0) + Math.min(seg, TETO_VISITA_S));
      if (diaBrasilia(v.ms) > diaBrasilia(p.ms)) p.voltou = true;
    }
  }
  const todos = [...gente.values()];
  for (const p of todos) p.lidas = p.seq.filter(item => foiLido(item, p.textos.get(item))).map(item => item.etapa);
  // Seguiu adiante: depois de um texto lido da etapa, leu um de etapa posterior.
  const seguiu = (p, i) => p.lidas.includes(i) && p.lidas.slice(p.lidas.indexOf(i) + 1).some(j => j > i);
  const avancou = todos.filter(p => p.lidas.some(i => seguiu(p, i))).length;
  const semTexto = todos.filter(p => !p.seq.length).length;
  const soAbriu = todos.filter(p => p.seq.length && !p.lidas.length).length;
  return {
    base: todos.length, temEtapa,
    n: { semTexto, soAbriu, ficou: todos.length - semTexto - soAbriu - avancou, avancou, voltou: todos.filter(p => p.voltou).length },
    etapas: indice.rota.map((e, i) => {
      const leram = todos.filter(p => p.lidas.includes(i));
      const lidos = leram.map(p => [...p.textos].filter(([item, seg]) => item.etapa === i && foiLido(item, seg)));
      return { ...e, clicaram: todos.filter(p => p.clicou.has(e.id)).length,
        abriram: todos.filter(p => p.seq.some(item => item.etapa === i)).length, leram: leram.length,
        porPessoa: media(lidos.map(l => l.length)),
        minutos: media(lidos.map(l => l.reduce((s, [, seg]) => s + seg, 0))) / 60,
        seguiram: leram.filter(p => seguiu(p, i)).length };
    }),
  };
}

// Quantas pessoas abriram e quantas leram (foiLido) cada seção inteira, e o Guia
// inteiro, somando todas as visitas guardadas (site antigo e novo).
export function secoesInteiras(visitas, indice) {
  const unicos = Object.values(indice.porId).filter(i => i.unico);
  const abertos = new Map(); // anon → texto → segundos, em todas as visitas
  for (const v of visitas) for (const { item, seg } of v.textos) {
    if (!item.unico) continue;
    const m = abertos.get(v.anon) || abertos.set(v.anon, new Map()).get(v.anon);
    m.set(item, (m.get(item) || 0) + Math.min(seg, TETO_VISITA_S));
  }
  const conta = (id, nome, pertence) => {
    const total = unicos.filter(pertence).length;
    const quantos = teste => [...abertos.values()].map(m => [...m].filter(([i, seg]) => pertence(i) && teste(i, seg)).length).filter(Boolean);
    const abriu = quantos(() => true), leu = quantos(foiLido);
    return { id, nome, total, abriram: abriu.length, abriramTodos: abriu.filter(n => n === total).length,
      leram: leu.length, leramMetade: leu.filter(n => n * 2 >= total).length,
      leramTodos: leu.filter(n => n === total).length, maior: Math.max(0, ...leu) };
  };
  return [
    ...Object.entries(SECOES).map(([id, nome]) => conta(id, nome, i => i.aba === id)).filter(s => s.total),
    conta('tudo', 'O Guia inteiro', () => true),
  ];
}

// Das visitas que abriram algum texto de Fundamentos, quantas abriram cada um.
export function percursoFundamentos(visitas, indice) {
  const itens = Object.values(indice.porId).filter(i => i.aba === 'fundamentos').sort((a, b) => a.ordem - b.ordem);
  const lado = vs => {
    const com = vs.filter(v => v.textos.some(t => t.item.aba === 'fundamentos'));
    return { base: com.length, n: itens.map(i => com.filter(v => v.textos.some(t => t.item.id === i.id)).length) };
  };
  return { itens, antes: lado(visitas.filter(v => v.ms < LANCAMENTO_MS)), depois: lado(visitas.filter(v => v.ms >= LANCAMENTO_MS)) };
}

// Último texto aberto por quem está há 30 dias ou mais sem voltar.
export function ultimoTexto(visitas, agora) {
  const ultima = new Map();
  for (const v of visitas) {
    const o = ultima.get(v.anon) || {};
    o.ms = v.ms;
    if (v.textos.length) o.item = v.textos[v.textos.length - 1].item;
    ultima.set(v.anon, o);
  }
  const out = { antes: new Map(), depois: new Map() };
  for (const { ms, item } of ultima.values()) {
    if (!item || ms + 30 * DIA > agora) continue;
    const m = out[ms < LANCAMENTO_MS ? 'antes' : 'depois'];
    const r = m.get(item.id) || { item, n: 0 };
    r.n++; m.set(item.id, r);
  }
  const top = m => { const a = [...m.values()].sort((x, y) => y.n - x.n); return { total: a.reduce((s, r) => s + r.n, 0), lista: a.slice(0, 8) }; };
  return { antes: top(out.antes), depois: top(out.depois) };
}

// Textos abertos e tempo médio neles, ao lado do tempo de leitura.
export function leituraDosTextos(visitas) {
  const m = new Map();
  for (const v of visitas) for (const { item, seg } of v.textos) {
    const r = m.get(item.id) || { item, n: 0, seg: 0 };
    r.n++; r.seg += Math.min(seg, TETO_VISITA_S); m.set(item.id, r);
  }
  return [...m.values()].map(r => ({ item: r.item, n: r.n, minutos: r.seg / r.n / 60 })).sort((a, b) => b.n - a.n);
}

// Visitantes do site antigo, ausentes havia 30 dias ou mais, que voltaram no novo.
export function reativados(visitas) {
  const ultimaAntes = new Map(), volta = new Map();
  for (const v of visitas) {
    if (v.ms < LANCAMENTO_MS) ultimaAntes.set(v.anon, v.ms);
    else if (!volta.has(v.anon)) volta.set(v.anon, v.ms);
  }
  let n = 0;
  for (const [anon, ms] of volta) if (ultimaAntes.has(anon) && ms - ultimaAntes.get(anon) >= 30 * DIA) n++;
  return n;
}
