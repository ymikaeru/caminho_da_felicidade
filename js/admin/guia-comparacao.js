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
const DIA = 86400000;
const SEMANA = 7 * DIA;
// Aba esquecida aberta não é leitura: limita o tempo de cada visita.
const TETO_VISITA_S = 3600;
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

// Endereço do texto (título atual ou antigo) → { id, titulo, aba, ordem, minutos }.
export function montarIndice(abas, aliases = {}) {
  const porId = {}, porSlug = {};
  for (const aba of abas) {
    let ordem = 0;
    for (const s of aba.sub_abas || []) for (const c of s.categorias || []) for (const a of c.artigos || []) {
      const titulo = a.title_pt || a.titulo || a.title || a.id;
      const corpo = a.content_pt || a.conteudo || a.content || '';
      const item = { id: a.id, titulo, aba: aba.id, ordem: ordem++,
        minutos: corpo.split(/\s+/).filter(Boolean).length / 180 };
      if (!porId[a.id]) porId[a.id] = item;
      const slug = slugDoTitulo(titulo);
      if (slug && !porSlug[slug]) porSlug[slug] = porId[a.id];
    }
  }
  for (const [slug, id] of Object.entries(aliases)) if (!porSlug[slug] && porId[id]) porSlug[slug] = porId[id];
  return { porId, porSlug };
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
      anon: l.anon_id, ms: new Date(l.inicio).getTime(),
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
