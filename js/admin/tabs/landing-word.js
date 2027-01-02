// ============================================================
// Palavra do mês da landing (public.landing_config.palavras_mes)
// Lista as palavras candidatas; ao clicar, mostra o significado como aparece na
// landing e deixa escolher a partir de que mês ela entra. O banco guarda só as
// escolhas: { '2027-01': 'sunao' }. A palavra fica no ar até o mês em que entra a
// próxima; antes da primeira, a landing mostra o poema.
//
// O texto das palavras fica só em js/palavras-data.js, no repo da landing
// (ymikaeru.github.io); esta aba carrega aquele arquivo.
//
// Cliques no "Leia mais": a landing grava cada um em site_events com o rótulo
// 'leia-mais 2027-01 sunao' (mês mostrado e palavra) e o anon_id do navegador.
// Aqui se somam os cliques e se contam os anon_id diferentes ("Pessoas").
// ============================================================
import { supabase } from '../../supabase-config.js';
import { fetchAll } from '../fetch-all.js';
import { _escapeCmu } from '../shared/helpers.js';

const PALAVRAS_URL = 'https://www.cmu.org.br/js/palavras-data.js';
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho',
  'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

let _meses = {};         // { '2027-01': 'sunao' } — as escolhas salvas
let _cliques = null;     // { '2027-01 sunao': { total: 12, pessoas: Set } } (null = não deu para ler)
let _escolhida = null;   // id da palavra aberta
let _arquivo = null;     // promessa do palavras-data.js (carrega uma vez só)
let _salvando = false;

const _TAB_MARKUP = `
  <style>
    .pm-grade { display:grid; grid-template-columns:minmax(260px, 1fr) minmax(0, 2fr); grid-template-rows:auto 1fr; gap:28px; align-items:start; }
    .pm-lista { max-height:72vh; overflow-y:auto; border:1px solid var(--border); border-radius:10px; }
    .pm-item { display:grid; grid-template-columns:1fr auto; gap:2px 10px; align-items:baseline; width:100%; padding:9px 16px;
      background:none; border:0; border-left:3px solid transparent; color:var(--text); font-family:inherit; font-size:.92rem; text-align:left; cursor:pointer; }
    .pm-item:hover { background:rgba(128,128,128,.08); }
    .pm-item:focus-visible { outline:2px solid var(--accent); outline-offset:-2px; }
    .pm-item[aria-pressed="true"] { border-left-color:var(--accent); background:rgba(184,134,11,.1); }
    .pm-item .mes { grid-column:1 / -1; font-size:.8rem; color:var(--accent); }
    .pm-item .nome { font-weight:600; }
    .pm-item .kanji { font-family:'Noto Serif JP', serif; font-size:.85rem; color:var(--text-muted); }
    .pm-lista { grid-row:1 / span 2; }
    .pm-detalhe { scroll-margin-top:72px; }
    .pm-cliques h3 { margin:0 0 10px; font-size:.92rem; font-weight:600; color:var(--text); }
    .pm-cliques p { margin:0 0 12px; font-size:.84rem; color:var(--text-muted); }
    .pm-cliques table { width:100%; max-width:460px; border-collapse:collapse; font-size:.9rem; }
    .pm-cliques td { padding:7px 0; border-top:1px solid var(--border); color:var(--text); }
    .pm-cliques td:first-child { color:var(--text-muted); }
    .pm-cliques th { padding:0 0 6px; vertical-align:bottom; font-size:.78rem; font-weight:400; text-align:left; color:var(--text-muted); }
    .pm-cliques :is(th, td):nth-child(n+3) { padding-left:16px; text-align:right; font-variant-numeric:tabular-nums; }
    .pm-cliques table + p { margin-top:12px; }
    .pm-quadro { border:1px solid var(--border); border-radius:10px; padding:24px 26px; background:var(--surface, #fff); }
    .pm-corpo { display:grid; grid-template-columns:2fr 3fr; gap:26px; }
    .pm-cabeca, .pm-verbete { display:flex; flex-direction:column; gap:14px; }
    .pm-verbete { border-left:1px solid rgba(184,134,11,.35); padding-left:26px; }
    .pm-quadro p, .pm-quadro dl, .pm-quadro dd { margin:0; }
    .pm-titulo { display:flex; flex-wrap:wrap; align-items:baseline; gap:2px 12px; }
    .pm-titulo .nome { font-family:'Crimson Pro', Georgia, serif; font-size:2.3rem; font-weight:600; line-height:1; color:var(--text); }
    .pm-titulo .kanji { font-family:'Noto Serif JP', serif; word-break:keep-all; color:var(--text-muted); }
    .pm-letras div { display:flex; gap:10px; font-size:.84rem; line-height:1.6; color:var(--text-muted); }
    .pm-letras dt { flex:none; font-family:'Noto Serif JP', serif; }
    .pm-sentido { font-family:'Crimson Pro', Georgia, serif; font-size:1.25rem; line-height:1.45; color:var(--text); }
    .pm-traducao { font-size:.84rem; color:var(--text-muted); }
    .pm-mais { margin-top:22px; padding-top:18px; border-top:1px solid var(--border); font-size:.9rem; line-height:1.5; color:var(--text); }
    .pm-mais > p { margin:0 0 10px; font-size:.8rem; color:var(--text-muted); }
    .pm-mais div { display:grid; grid-template-columns:7.5rem 1fr; gap:0 14px; padding:3px 0; }
    .pm-mais dt { font-weight:600; }
    .pm-escolha { display:flex; flex-wrap:wrap; gap:10px 12px; align-items:center; margin-top:18px; }
    .pm-escolha select { padding:9px 10px; border:1px solid var(--border); border-radius:8px; background:var(--surface, #fff); color:var(--text); font-family:inherit; font-size:.9rem; }
    .pm-escolha button { padding:10px 22px; background:var(--accent); color:#fff; border:1px solid var(--accent); border-radius:8px; font-family:inherit; font-size:.9rem; font-weight:600; cursor:pointer; }
    .pm-escolha button.tirar { background:none; color:var(--accent); }
    .pm-escolha button:disabled { opacity:.45; cursor:default; }
    .pm-troca { margin:10px 0 0; font-size:.84rem; color:var(--text-muted); }
    .pm-agora { margin:0 0 18px; font-size:.95rem; color:var(--text); }
    .pm-aviso { margin:0 0 18px; padding:10px 14px; border:1px solid var(--accent); border-radius:8px; font-size:.86rem; color:var(--text); }
    @media (max-width: 900px) {
      .pm-grade { grid-template-columns:1fr; grid-template-rows:none; }
      .pm-detalhe { order:-1; }
      .pm-lista { grid-row:auto; max-height:none; }
    }
    @media (max-width: 560px) {
      .pm-corpo { grid-template-columns:1fr; gap:18px; }
      .pm-mais div { grid-template-columns:1fr; padding:5px 0; }
      .pm-verbete { border-left:0; border-top:1px solid rgba(184,134,11,.35); padding:18px 0 0; }
    }
  </style>
  <div style="margin-bottom:24px;">
    <h2 style="margin:0 0 4px; font-size:1rem; font-weight:600; color:var(--accent); letter-spacing:1px; text-transform:uppercase;">Palavra do mês</h2>
    <p style="font-size:0.85rem; color:var(--text-muted); margin:0;">A palavra japonesa no alto da landing (cmu.org.br). Clique numa palavra para ver o significado, escolha o mês em que ela entra e publique. Ela fica até entrar a próxima.</p>
  </div>
  <p class="pm-agora" id="pm-agora"></p>
  <p class="pm-aviso" id="pm-aviso" hidden></p>
  <div id="pm-msg" class="msg" role="status" style="margin:0 0 14px;"></div>
  <div class="pm-grade">
    <div class="pm-lista" id="pm-lista"></div>
    <div class="pm-detalhe" id="pm-detalhe"></div>
    <div class="pm-cliques" id="pm-cliques"></div>
  </div>
`;
{
  const el = document.getElementById('tab-landing-word');
  if (el && !el.firstElementChild) {
    el.innerHTML = _TAB_MARKUP;
    el.addEventListener('click', e => {
      const item = e.target.closest('[data-palavra]');
      if (item) abrir(item.dataset.palavra);
      else if (e.target.closest('#pm-salvar')) salvar();
    });
    el.addEventListener('change', e => { if (e.target.id === 'pm-mes') mostrarTroca(); });
  }
}

const _maiuscula = s => s.charAt(0).toUpperCase() + s.slice(1);

function carregarArquivo() {
  if (!_arquivo) {
    _arquivo = new Promise((ok, falha) => {
      const s = document.createElement('script');
      s.src = PALAVRAS_URL + '?t=' + Date.now(); // sempre o texto publicado agora
      s.onload = () => window.PALAVRAS_DO_MES ? ok() : falha(new Error('arquivo sem as palavras'));
      s.onerror = () => falha(new Error('arquivo fora do ar'));
      document.head.appendChild(s);
    });
    _arquivo.catch(() => { _arquivo = null; }); // o botão Atualizar tenta de novo
  }
  return _arquivo;
}

const _palavra = id => window.PALAVRAS_DO_MES.find(p => p.id === id);
// *asteriscos* viram itálico, como na landing.
const _italico = t => _escapeCmu(t).replace(/\*([^*]+)\*/g, '<em>$1</em>');
const _nome = id => _maiuscula(_palavra(id)?.leitura || id);

function _nomeDoMes(chave) {
  const [ano, mes] = chave.split('-').map(Number);
  return `${MESES[mes - 1]} de ${ano}`;
}

// As chaves AAAA-MM deste mês e dos próximos onze.
function proximosMeses() {
  const hoje = new Date();
  return Array.from({ length: 12 }, (_, i) => {
    const d = new Date(hoje.getFullYear(), hoje.getMonth() + i, 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  });
}

// A palavra que a landing mostra num mês: a última escolhida até ele.
function palavraEm(mes, meses = _meses) {
  return meses[Object.keys(meses).filter(m => m <= mes).sort().pop()];
}

// O que está no ar e o que vem depois, sem precisar procurar na lista.
function desenharAgora() {
  const [agora] = proximosMeses();
  const atual = palavraEm(agora);
  const proximo = Object.keys(_meses).filter(m => m > agora && _meses[m] !== atual).sort()[0];
  document.getElementById('pm-agora').innerHTML = atual
    ? `No ar agora: <strong lang="ja-Latn">${_escapeCmu(_nome(atual))}</strong>${proximo
      ? `. Em ${_nomeDoMes(proximo)} entra <strong lang="ja-Latn">${_escapeCmu(_nome(_meses[proximo]))}</strong>.`
      : ', até você escolher outra.'}`
    : 'No ar agora: o poema. Nenhuma palavra foi escolhida para este mês.';
}

function mensagem(texto, tipo = '') {
  const el = document.getElementById('pm-msg');
  if (el) { el.className = ('msg ' + tipo).trim(); el.textContent = texto; }
}

function desenharLista() {
  const palavras = [...window.PALAVRAS_DO_MES].sort((a, b) => a.leitura.localeCompare(b.leitura, 'pt-BR'));
  document.getElementById('pm-lista').innerHTML = palavras.map(p => {
    const meses = Object.keys(_meses).filter(m => _meses[m] === p.id).sort().map(_nomeDoMes).join(', ');
    return `<button type="button" class="pm-item" data-palavra="${_escapeCmu(p.id)}" aria-pressed="${p.id === _escolhida}">
      <span class="nome" lang="ja-Latn">${_escapeCmu(_maiuscula(p.leitura))}</span>
      <span class="kanji" lang="ja">${_escapeCmu(p.termo)}</span>
      ${meses ? `<span class="mes">${meses}</span>` : ''}
    </button>`;
  }).join('');
}

function desenharDetalhe() {
  const p = _palavra(_escolhida);
  const meses = proximosMeses();
  // Já abre no mês em que ela entra; se não tem, no primeiro mês sem troca marcada.
  const mes = meses.find(m => _meses[m] === p.id) || meses.find(m => !_meses[m]) || meses[0];
  document.getElementById('pm-detalhe').innerHTML = `
    <div class="pm-quadro">
      <div class="pm-corpo">
        <div class="pm-cabeca">
          <p class="pm-titulo"><span class="nome" lang="ja-Latn">${_escapeCmu(_maiuscula(p.leitura))}</span>
            <span class="kanji" lang="ja">${_escapeCmu(p.termo)}</span></p>
          ${p.letras ? `<dl class="pm-letras">${p.letras.map(([l, s]) =>
            `<div><dt lang="ja">${_escapeCmu(l)}</dt><dd>${_escapeCmu(s)}</dd></div>`).join('')}</dl>` : ''}
        </div>
        <div class="pm-verbete">
          <p class="pm-sentido">${_italico(p.sentido)}</p>
          <p class="pm-traducao">Em geral se traduz por <em>${_escapeCmu(p.traducao)}</em></p>
        </div>
      </div>
      ${p.sentidos ? `<div class="pm-mais">
        <p>No “Leia mais”</p>
        <dl>${p.sentidos.map(([curto, explicacao]) =>
          `<div><dt>${_escapeCmu(curto)}</dt><dd>${_italico(explicacao)}</dd></div>`).join('')}</dl>
      </div>` : ''}
    </div>
    <div class="pm-escolha">
      <label for="pm-mes">Entra em</label>
      <select id="pm-mes">${meses.map(m =>
        `<option value="${m}"${m === mes ? ' selected' : ''}>${_nomeDoMes(m)}${_meses[m] ? ` (${_escapeCmu(_nome(_meses[m]))})` : ''}</option>`).join('')}</select>
      <button type="button" id="pm-salvar"></button>
    </div>
    <p class="pm-troca" id="pm-troca"></p>`;
  mostrarTroca();
}

const _sem = mes => Object.fromEntries(Object.entries(_meses).filter(([m]) => m !== mes));

// Diz, antes de publicar, o que a escolha muda na landing.
function mostrarTroca() {
  const mes = document.getElementById('pm-mes').value;
  const atual = _meses[mes];
  const tirar = atual === _escolhida;
  const botao = document.getElementById('pm-salvar');
  botao.textContent = tirar ? 'Tirar deste mês' : 'Publicar';
  botao.classList.toggle('tirar', tirar);
  const antes = palavraEm(mes, _sem(mes)); // o que fica no ar sem esta escolha
  const jaContinua = !atual && antes === _escolhida;
  botao.disabled = _salvando || jaContinua;
  document.getElementById('pm-troca').textContent = tirar
    ? `${_nome(atual)} entra em ${_nomeDoMes(mes)}. Se tirar, a landing ${antes ? `continua com ${_nome(antes)}` : 'volta a mostrar o poema'}.`
    : jaContinua ? `${_nome(antes)} já continua no ar em ${_nomeDoMes(mes)}.`
    : `Entra no lugar ${atual || antes ? `de ${_nome(atual || antes)}` : 'do poema'} e fica até a próxima palavra escolhida.`;
}

function abrir(id) {
  _escolhida = id;
  mensagem('');
  document.querySelectorAll('#pm-lista [data-palavra]').forEach(b =>
    b.setAttribute('aria-pressed', String(b.dataset.palavra === id)));
  desenharDetalhe();
  if (window.matchMedia('(max-width: 900px)').matches) {
    document.getElementById('pm-detalhe').scrollIntoView({ block: 'start' });
  }
}

const _erro = (error, inicio) => /palavras_mes/.test(error?.message || '')
  ? 'Falta rodar a migração landing_palavra_do_mes.sql no Supabase. Até lá, a landing mostra o poema.'
  : `${inicio}: ${error.message}`;

async function lerMeses() {
  const { data, error } = await supabase.from('landing_config')
    .select('palavras_mes').eq('id', 1).maybeSingle();
  if (error) throw error;
  return data?.palavras_mes || {};
}

async function salvar() {
  if (_salvando) return;
  const id = _escolhida;
  const mes = document.getElementById('pm-mes').value;
  const tirar = _meses[mes] === id;
  _salvando = true;
  document.getElementById('pm-salvar').disabled = true;
  mensagem('Publicando…');
  try {
    // Relê antes de gravar: outra pessoa pode ter escolhido outro mês nesse meio-tempo.
    const meses = await lerMeses();
    const saiu = meses[mes];
    if (tirar) delete meses[mes];
    else meses[mes] = id;
    const { error } = await supabase.from('landing_config')
      .upsert({ id: 1, palavras_mes: meses, updated_at: new Date().toISOString() }, { onConflict: 'id' });
    if (error) throw error;
    _meses = meses;
    _salvando = false;
    desenharAgora();
    desenharLista();
    desenharDetalhe();
    desenharEscolhidas();
    const fica = palavraEm(mes);
    mensagem(tirar
      ? `✓ ${_nome(id)} não entra mais em ${_nomeDoMes(mes)}. A landing ${fica ? `continua com ${_nome(fica)}` : 'volta a mostrar o poema'}.`
      : `✓ ${_nome(id)} entra em ${_nomeDoMes(mes)}${saiu && saiu !== id ? `, no lugar de ${_nome(saiu)}` : ''}.`, 'ok');
  } catch (error) {
    _salvando = false;
    mostrarTroca();
    mensagem(_erro(error, 'Não foi publicado'), 'err');
  }
}

// Um poema fixado na aba Poema passa na frente da palavra: avisa aqui, para a
// landing não parecer estar ignorando a escolha.
async function avisarPoemaFixado() {
  const aviso = document.getElementById('pm-aviso');
  const { data } = await supabase.from('landing_config')
    .select('poema_ativo, poema_original, poema_romaji, poema_translation, month_overrides').eq('id', 1).maybeSingle();
  const fixo = data?.poema_ativo && (data.poema_original || data.poema_romaji || data.poema_translation);
  const doMes = data?.month_overrides?.[proximosMeses()[0]];
  aviso.hidden = !(fixo || doMes);
  aviso.textContent = fixo
    ? 'Há um poema fixo ativado na aba Poema. Enquanto estiver ativo, a landing mostra o poema, e não a palavra.'
    : 'Há um poema fixado neste mês na aba Poema. Até o fim do mês, a landing mostra o poema, e não a palavra.';
}

async function lerCliques() {
  const { data, error } = await fetchAll(() => supabase.from('site_events')
    .select('created_at, anon_id, rotulo:props->>label')
    .eq('site', 'landing').eq('event_type', 'cta').like('props->>label', 'leia-mais %'));
  _cliques = null;
  if (error) return;
  _cliques = {};
  data.forEach(({ rotulo, anon_id }) => {
    const chave = rotulo.slice('leia-mais '.length); // '2027-01 sunao'
    const c = _cliques[chave] ||= { total: 0, pessoas: new Set() };
    c.total++;
    c.pessoas.add(anon_id);
  });
}

// Mês a mês, do mais novo para o mais antigo: a palavra que esteve no ar (ou vai
// entrar), os cliques no "Leia mais" e quantas pessoas clicaram. Palavra trocada
// no meio do mês continua na lista se alguém clicou nela.
function desenharEscolhidas() {
  const chaves = new Set(Object.entries(_meses).map(([mes, id]) => `${mes} ${id}`));
  Object.keys(_cliques || {}).forEach(c => chaves.add(c));
  const [agora] = proximosMeses();
  let [ano, mes] = (Object.keys(_meses).sort()[0] || '9999-01').split('-').map(Number);
  for (let chave; (chave = `${ano}-${String(mes).padStart(2, '0')}`) <= agora; mes === 12 ? (ano++, mes = 1) : mes++) {
    chaves.add(`${chave} ${palavraEm(chave)}`);
  }
  const linhas = [...chaves].sort().reverse().map(chave => {
    const [mes, id] = chave.split(' ');
    const p = _palavra(id);
    if (!p) return '';
    const c = _cliques?.[chave];
    const n = !_cliques ? '<td>?</td><td>?</td>'
      : c ? `<td>${c.total.toLocaleString('pt-BR')}</td><td>${c.pessoas.size.toLocaleString('pt-BR')}</td>`
      : p.sentidos ? '<td>0</td><td>0</td>' : '<td>não tem</td><td>–</td>';
    return `<tr><td>${_nomeDoMes(mes)}</td><td lang="ja-Latn">${_escapeCmu(_nome(id))}</td>${n}</tr>`;
  }).join('');
  document.getElementById('pm-cliques').innerHTML = `<h3>Mês a mês</h3>
    ${linhas ? `<table><thead><tr><th>Mês</th><th>Palavra</th><th>Cliques no “Leia mais”</th><th>Pessoas</th></tr></thead><tbody>${linhas}</tbody></table>
      <p>Pessoas é um número aproximado: quem abre no celular e no computador conta como duas.</p>`
      : '<p>Nenhuma ainda. A landing mostra o poema.</p>'}
    ${_cliques ? '' : '<p>Não consegui ler os cliques. Clique em Atualizar para tentar de novo.</p>'}`;
}

async function loadPalavraDoMes() {
  mensagem('');
  try {
    await carregarArquivo();
  } catch (e) {
    ['pm-agora', 'pm-lista', 'pm-detalhe', 'pm-cliques'].forEach(id => { document.getElementById(id).innerHTML = ''; });
    mensagem('Não consegui carregar as palavras da landing. Clique em Atualizar para tentar de novo.', 'err');
    return;
  }
  const [meses] = await Promise.allSettled([lerMeses(), lerCliques()]);
  if (meses.status === 'fulfilled') _meses = meses.value;
  else mensagem(_erro(meses.reason, 'Não consegui ler as escolhas'), 'err');
  if (!_palavra(_escolhida)) _escolhida = palavraEm(proximosMeses()[0]) || window.PALAVRAS_DO_MES[0].id;
  if (!_palavra(_escolhida)) _escolhida = window.PALAVRAS_DO_MES[0].id;
  desenharAgora();
  desenharLista();
  desenharDetalhe();
  desenharEscolhidas();
  avisarPoemaFixado().catch(() => { /* só o aviso fica de fora */ });
}

Object.assign(window, { loadPalavraDoMes });
