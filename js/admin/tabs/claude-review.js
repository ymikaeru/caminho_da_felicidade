// ============================================================
// Releitura com o Claude — sugestões de correção e de nota do tradutor
//
// O Claude lê o Ensinamento ao lado do japonês (Edge Function claude-review)
// e devolve sugestões. Nada muda sozinho: cada correção é aceita, ajustada ou
// descartada, e só entra no texto em "Salvar correções"; cada nota vira
// rascunho ou é publicada por aqui. As leituras ficam em claude_reviews, para
// não pagar duas vezes pela mesma.
// ============================================================
import { supabase, SUPABASE_URL, SUPABASE_ANON_KEY } from '../../supabase-config.js';
import { VOL_SHORT } from '../shared/constants.js';
import { _escHtml, getFileTitle, logAdminAction } from '../shared/helpers.js';
import { locate, applyCorrection, markChanges, markFirst } from '../shared/correcao-texto.js?v=2';
import { FRESH, latest } from '../shared/storage-atual.js?v=2';

const Core = window.TranslatorNotesCore;
const PESO = { sentido: 'Muda o sentido', perda: 'Algo se perdeu', polimento: 'Polimento' };
const PESO_ORDER = ['sentido', 'perda', 'polimento'];
const MODELS = { 'claude-opus-5-5': 'Opus 5.5', 'claude-fable-5-2': 'Fable 5.2 (mais atento, custa umas 4 vezes o Opus)' };
const modelName = m => (MODELS[m] || m || '').replace(/ \(.*/, '');
const PROBLEM = {
  ausente: 'Este trecho não está mais no texto.',
  repetido: 'Este trecho aparece mais de uma vez.',
  formatado: 'Há negrito ou quebra de linha no meio deste trecho.',
};

let _cr = null;   // { vol, file, topicIdx, topics, report, review, reading }
const $ = id => document.getElementById(id);
const plain = html => { const d = document.createElement('div'); d.innerHTML = html || ''; return d.textContent.replace(/\s+/g, ' ').trim(); };
const ptOf = t => t?.content_ptbr || t?.content_pt || '';
const usd = v => 'US$ ' + Number(v || 0).toFixed(2).replace('.', ',');

function build() {
  if ($('crModal')) return;
  const m = document.createElement('div');
  m.className = 'editor-modal';
  m.id = 'crModal';
  m.setAttribute('role', 'dialog');
  m.setAttribute('aria-modal', 'true');
  m.setAttribute('aria-labelledby', 'crTitle');
  m.innerHTML = `
    <div class="editor-card">
      <div class="editor-header">
        <div><h2 class="editor-title" id="crTitle">Revisar com o Claude (API)</h2><div class="tn-where" id="crWhere"></div></div>
        <button type="button" class="editor-btn-cancel" data-cr="close">Fechar</button>
      </div>
      <div class="tn-spread">
        <label class="tn-ed-topic">Ensinamento <select id="crTopic"></select></label>
        <div id="crBody"></div>
      </div>
      <div class="cr-foot" id="crFoot" hidden></div>
    </div>`;
  document.body.appendChild(m);
  m.addEventListener('click', onClick);
  m.addEventListener('input', e => {
    const card = e.target.closest('[data-i]');
    const field = e.target.dataset.field;
    if (card && field) _cr.review.items[card.dataset.i][field] = e.target.value;
    if (field && $('crSide')) { if (e.target.tagName === 'TEXTAREA') fit(e.target); placeCards(); }
  });
  m.addEventListener('change', e => {
    if (e.target.id === 'crModel') _cr.model = e.target.value;
    if (e.target.id === 'crJaOn') {
      try { localStorage.setItem(JA_KEY, e.target.checked ? '1' : '0'); } catch (_) { }
      $('crText').parentElement.classList.toggle('has-ja', e.target.checked);
      drawText();
    }
    if (e.target.id === 'crReading') {
      const n = accepted().length;
      if (n && !confirm('Há correções aceitas que ainda não foram salvas no texto. Mudar de leitura mesmo assim?')) { e.target.value = String(_cr.reviews.indexOf(_cr.review)); return; }
      [...accepted(), ...queued()].forEach(x => { x.estado = 'aberta'; });
      _cr.review = _cr.reviews[e.target.value];
      _cr.sel = null;
      render();
    }
  });
  $('crTopic').addEventListener('change', e => { _cr.topicIdx = Number(e.target.value); _cr.report = null; loadReview(); });
  m.addEventListener('keydown', e => {
    const ch = (e.key === 'Enter' || e.key === ' ') && e.target.closest('.tx-ch[role=button]');
    if (ch) { e.preventDefault(); select(Number(ch.dataset.ch)); }
    // J e K, como na conferência do Zenshu.
    if ($('crSide') && !e.metaKey && !e.ctrlKey && !e.altKey && !/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) && /^[jk]$/i.test(e.key)) step(e.key.toLowerCase() === 'j' ? 1 : -1);
  });
  window.addEventListener('resize', () => { if (_cr?.review && $('crSide')) { placeCards(); syncJa(); } });
  $('crBody').parentElement.addEventListener('scroll', syncJa, { passive: true });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && m.classList.contains('open')) close(); });
}

function close() {
  const n = accepted().length;
  if (n && !confirm(`${n === 1 ? 'Há 1 correção aceita que ainda não foi salva' : `Há ${n} correções aceitas que ainda não foram salvas`} no texto. Fechar mesmo assim?`)) return;
  _cr = null;
  $('crModal').classList.remove('open');
}

// opts: { vol, file, topicIdx, report }
async function openClaudeReview(opts) {
  build();
  const mine = _cr = { vol: opts.vol, file: Core.normalizeFile(opts.file), topicIdx: Number(opts.topicIdx) || 0, report: opts.report || null, topics: [], reviews: [], review: null, model: 'claude-opus-5-5', view: 'texto', sel: null, reading: false };
  $('crWhere').textContent = `${VOL_SHORT[mine.vol] || mine.vol} · ${getFileTitle(mine.vol, mine.file)}`;
  $('crTopic').innerHTML = '';
  $('crFoot').hidden = true;
  $('crBody').innerHTML = '<div class="loading">Abrindo o texto...</div>';
  $('crModal').classList.add('open');
  try {
    mine.topics = topicsOf(await download(mine));
  } catch (e) {
    if (_cr === mine) $('crBody').innerHTML = `<div class="msg err" style="display:block">Não foi possível abrir o texto: ${_escHtml(e.message)}</div>`;
    return;
  }
  if (_cr !== mine) return;
  if (mine.topicIdx >= mine.topics.length) mine.topicIdx = 0;
  $('crTopic').innerHTML = mine.topics.map((t, i) =>
    `<option value="${i}">${i}. ${_escHtml(plain(t.title_ptbr || t.title_pt || t.title || '').slice(0, 90) || 'Sem título')}</option>`).join('');
  $('crTopic').value = String(mine.topicIdx);
  loadReview();
}

const topicsOf = json => json.themes.flatMap(t => t.topics || []);
async function download({ vol, file }) {
  const { data, error } = await supabase.storage.from('teachings').download(`${vol}/${file}.json`, latest(), FRESH);
  if (error || !data) throw new Error(error?.message || 'arquivo não encontrado');
  return JSON.parse(await data.text());
}

async function loadReview() {
  const mine = _cr, idx = mine.topicIdx;
  mine.review = null;
  mine.sel = null;
  mine.reviews = [];
  render();
  const { data, error } = await supabase.from('claude_reviews').select('*')
    .eq('vol', mine.vol).eq('file', mine.file).eq('topic_idx', idx).neq('model', 'lista')
    .order('created_at', { ascending: false }).limit(10);
  if (_cr !== mine || mine.topicIdx !== idx || mine.reading) return;
  if (error) console.warn('[claude-review]', error.message);
  mine.reviews = data || [];
  // Uma leitura antiga pode sugerir nota que foi criada depois dela.
  const noted = mine.reviews.length ? await window.tnNotedTerms(mine.vol, mine.file, idx).catch(() => new Set()) : new Set();
  if (_cr !== mine || mine.topicIdx !== idx || mine.reading) return;
  mine.reviews.forEach(r => r.items.forEach(x => {
    if (x.tipo !== 'nota' || !['aberta', 'jatem'].includes(x.estado)) return;
    x.estado = noted.has((x.termo || '').trim()) ? 'jatem' : 'aberta';
  }));
  mine.review = mine.reviews[0] || null;
  if (mine.review) render();
}

// ── Leitura ──────────────────────────────────────────────────
async function read() {
  const mine = _cr;
  if (mine.reading) return;
  if (mine.review && !confirm(`Ler de novo com o ${modelName(mine.model)} gasta crédito outra vez.${accepted().length ? ' As correções aceitas que ainda não foram salvas no texto voltam a ficar abertas.' : ''} Continuar?`)) return;
  [...accepted(), ...queued()].forEach(x => { x.estado = 'aberta'; });
  mine.reading = true;
  mine.sel = null;
  mine.review = null;
  $('crTopic').disabled = true;
  render();
  const t0 = Date.now();
  const clock = setInterval(() => {
    const el = $('crClock');
    if (el && _cr === mine) el.textContent = `${Math.round((Date.now() - t0) / 1000)} s`;
  }, 1000);
  let failed = '';
  try {
    mine.review = await callFunction({ vol: mine.vol, file: mine.file, topicIdx: mine.topicIdx, reportId: mine.report?.id || null, model: mine.model });
    mine.reviews.unshift(mine.review);
    logAdminAction('claude_review', { model: mine.model, vol: mine.vol, file: mine.file, topic: mine.topicIdx, cost_usd: mine.review.cost_usd });
  } catch (e) {
    mine.review = mine.reviews[0] || null;
    failed = e.message + (e.cost ? ` A tentativa custou cerca de ${usd(e.cost)}.` : '');
  }
  clearInterval(clock);
  mine.reading = false;
  if (_cr !== mine) return;
  $('crTopic').disabled = false;
  render(failed);
}

async function callFunction(payload) {
  const { data: { session } } = await supabase.auth.getSession();
  const res = await fetch(`${SUPABASE_URL}/functions/v1/claude-review`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${session?.access_token || ''}` },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const e = await res.json().catch(() => null);
    throw new Error(e?.error || e?.message || `O servidor respondeu ${res.status}.`);
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { done, value } = await reader.read();
    buf += done ? dec.decode() : dec.decode(value, { stream: true });
    const lines = buf.split('\n');
    buf = lines.pop();
    for (const l of lines) {
      if (!l.trim()) continue;
      const ev = JSON.parse(l);
      if (ev.t === 'done') return ev.review;
      if (ev.t === 'error') throw Object.assign(new Error(ev.error), { cost: ev.cost });
    }
    if (done) throw new Error('A leitura foi interrompida. Abra de novo em alguns minutos: se ela terminou, o resultado estará guardado.');
  }
}

// ── Tela ─────────────────────────────────────────────────────
function render(failed) {
  const { review, reading, report, topics, topicIdx } = _cr;
  const t = topics[topicIdx];
  const canRead = plain(t?.content) && plain(ptOf(t));
  let html = '';
  if (report?.selected_text && !review) {
    html += `<p class="tn-ed-hint">Trecho reportado: “${_escHtml(report.selected_text)}”${report.description ? `. Comentário: ${_escHtml(report.description)}` : ''}</p>`;
  }
  if (failed) html += `<div class="msg err" style="display:block">${_escHtml(failed)}</div>`;
  if (reading) {
    html += `<p><strong>O Claude está lendo frase por frase.</strong> <span id="crClock"></span></p>
      <p class="tn-ed-hint">Pode levar alguns minutos.</p>`;
  } else if (!canRead) {
    html += '<p class="tn-ed-hint">Este Ensinamento não tem os dois textos, japonês e português, para comparar.</p>';
  } else if (!review) {
    html += `<p class="tn-ed-hint">O Claude compara o português com o original e sugere correções e notas do tradutor. Nada muda no site sem a sua escolha. Cada leitura gasta crédito da API; o valor aparece no fim.</p>
      <div class="cr-again">${modelPicker('Ler com o')} <button type="button" class="editor-btn-save" data-cr="read">Ler este Ensinamento</button></div>`;
  } else {
    html += results(review);
  }
  $('crBody').innerHTML = html;
  $('crBody').querySelectorAll('textarea').forEach(fit);
  foot();
  if ($('crText')) drawText();
}

function fit(el) { el.style.height = 'auto'; el.style.height = el.scrollHeight + 2 + 'px'; }

const modelPicker = label => `<label class="cr-pick-model">${label} <select id="crModel">${Object.entries(MODELS).map(([id, name]) =>
  `<option value="${id}"${id === _cr.model ? ' selected' : ''}>${name}</option>`).join('')}</select></label>`;
const whenOf = r => new Date(r.created_at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

function results(review) {
  const list = review.items.map((x, i) => ({ x, i }));
  const fixes = list.filter(o => o.x.tipo === 'correcao').sort((a, b) => PESO_ORDER.indexOf(a.x.peso) - PESO_ORDER.indexOf(b.x.peso));
  const notes = list.filter(o => o.x.tipo === 'nota');
  return `
    <p class="cr-summary">${_escHtml(review.summary)}</p>
    <p class="tn-ed-hint">Lido pelo ${_escHtml(modelName(review.model))} em ${whenOf(review)}, por cerca de ${usd(review.cost_usd)}.</p>
    ${_cr.reviews.length > 1 ? `<div class="cr-again"><label class="cr-pick-model">Mostrar a leitura do <select id="crReading">${_cr.reviews.map((r, i) =>
        `<option value="${i}"${r === review ? ' selected' : ''}>${_escHtml(modelName(r.model))}, de ${whenOf(r)}</option>`).join('')}</select></label></div>` : ''}
    <div class="cr-again">${modelPicker('Fazer outra leitura com o')} <button type="button" class="report-verify-btn" data-cr="read">Ler de novo</button>
    </div>
    <div class="cr-views" role="group" aria-label="Como ver as sugestões">
      <button type="button" data-cr="view" data-view="texto" aria-pressed="${_cr.view === 'texto'}">No texto inteiro</button>
      <button type="button" data-cr="view" data-view="lista" aria-pressed="${_cr.view === 'lista'}">Em lista</button>
    </div>
    ${_cr.view === 'texto' ? wholeText() : `
    <h3 class="cr-h">Correções (${fixes.length})</h3>
    ${fixes.length ? fixes.map(o => fixCard(o.x, o.i)).join('') : '<p class="tn-ed-hint">Nenhuma correção sugerida.</p>'}
    <h3 class="cr-h">Pontos para aprofundar (${notes.length})</h3>
    ${notes.length ? notes.map(o => noteCard(o.x, o.i)).join('') : '<p class="tn-ed-hint">Nenhuma nota sugerida.</p>'}`}`;
}

// ── Texto inteiro ────────────────────────────────────────────
// Como na conferência do Mioshie Zenshu: o Ensinamento inteiro, os trechos com
// sugestão grifados, e o cartão de cada um ao lado, na altura do trecho.
function wholeText() {
  return `<div class="tx-bar">
      <p class="tn-ed-hint">Clique num trecho grifado para ver a sugestão. O que você aceitar já aparece no texto, mas o site só muda quando você salvar.</p>
      <label class="tx-ja-on"><input type="checkbox" id="crJaOn"${jaOn() ? ' checked' : ''}> Japonês ao lado</label>
      <span class="tx-nav"><button type="button" class="report-verify-btn" data-cr="prev" title="Atalho: K">‹ Anterior</button>
      <span id="crCount" aria-live="polite"></span>
      <button type="button" class="editor-btn-save" data-cr="next" title="Atalho: J">Próxima ›</button></span>
    </div>
    <div class="tx-doc${jaOn() ? ' has-ja' : ''}"><div class="tx-ja" lang="ja"><div id="crJa"></div></div><div class="tx-text" id="crText"></div><div class="tx-side" id="crSide"></div></div>`;
}

const JA_KEY = 'cr_japones';
const jaOn = () => localStorage.getItem(JA_KEY) !== '0';

const marksIn = () => [...$('crText').querySelectorAll('.tx-ch')];

function drawText() {
  const items = _cr.review.items, spread = $('crBody').parentElement, top = spread.scrollTop;
  const fixes = items.map((x, i) => ({ ...x, id: i })).filter(x => x.tipo === 'correcao');
  let { html } = markChanges(ptOf(_cr.topics[_cr.topicIdx]), fixes);
  const host = {};   // nota cujo trecho só existe na sugestão de uma correção: fica ao lado dela
  items.forEach((x, i) => {
    if (x.tipo !== 'nota') return;
    const out = markFirst(html, x.pt, `tx-nota tx-${x.estado}`, i);
    if (out) html = out;
    else host[i] = fixes.find(f => f.proposta.includes(x.pt))?.id;
  });
  $('crText').innerHTML = html;
  // Trecho com itálico ou negrito no meio não dá para trocar por aqui, mas dá para mostrar.
  const ja = squash(plain(_cr.topics[_cr.topicIdx].content));
  items.forEach((x, i) => {
    if (host[i] !== undefined || $('crText').querySelector(`[data-ch="${i}"]`)) return;
    markDom($('crText'), i, [squash(x.estado === 'salva' ? x.proposta : x.pt)], Math.max(0, ja.indexOf(squash(x.ja))) / (ja.length || 1));
  });
  const pos = {};
  marksIn().forEach((el, n) => {
    pos[el.dataset.ch] ??= n;
    el.setAttribute('role', 'button');
    el.tabIndex = 0;
  });
  const rank = i => pos[i] ?? (pos[host[i]] !== undefined ? pos[host[i]] + 0.5 : Infinity);
  _cr.host = host;
  _cr.order = items.map((_, i) => i).sort((a, b) => rank(a) - rank(b) || a - b);
  $('crSide').innerHTML = _cr.order.map(i => `<div class="tx-card tx-${items[i].tipo === 'nota' ? 'nota' : items[i].peso}" data-card="${i}"></div>`).join('');
  _cr.order.forEach(drawCard);
  drawJa();
  select(_cr.sel);
  spread.scrollTop = top;
}

// ── Japonês ao lado ──────────────────────────────────────────
// O original com o trecho de cada sugestão grifado. Quando o termo aparece mais
// de uma vez, vale o que está na mesma altura do trecho português.
function drawJa() {
  const box = $('crJa'), items = _cr.review.items;
  box.innerHTML = _cr.topics[_cr.topicIdx].content || '';
  const text = $('crText'), total = text.offsetHeight || 1, top = text.getBoundingClientRect().top;
  items.map((x, i) => ({ i, ja: squash(x.ja) })).sort((a, b) => b.ja.length - a.ja.length).forEach(({ i, ja }) => {
    const el = markOf(i);
    markDom(box, i, [ja, ...ja.split(/…+|\.{3,}/).filter(p => p.length > 3).sort((a, b) => b.length - a.length)],
      el ? (el.getBoundingClientRect().top - top) / total : 0);
  });
}

const squash = s => String(s || '').replace(/[\s\u200B-\u200D\uFEFF]/g, '');

// Grifa no DOM o primeiro dos trechos que existir, mesmo com formatação no meio.
// want (0 a 1): altura esperada no texto, para escolher quando ele se repete.
function markDom(box, i, pieces, want) {
  const { nodes, text } = Core.collectText(box);
  let s = '';
  const map = [];
  for (let k = 0; k < text.length; k++) if (squash(text[k])) { s += text[k]; map.push(k); }
  const needle = pieces.find(p => p && s.includes(p));
  if (!needle) return;
  let best = -1;
  for (let k = s.indexOf(needle); k !== -1; k = s.indexOf(needle, k + 1)) {
    if (best < 0 || Math.abs(k / s.length - want) < Math.abs(best / s.length - want)) best = k;
  }
  const x = _cr.review.items[i], kind = x.tipo === 'nota' ? 'nota' : x.peso;
  Core.wrapRange(nodes, map[best], map[best + needle.length - 1] + 1, () => {
    const m = document.createElement('span');
    m.className = `tx-ch tx-${kind} tx-${x.estado === 'descartada' ? 'descartada' : 'aberta'}`;
    m.dataset.ch = i;
    m.setAttribute('role', 'button');
    return m;
  });
}

// Pares de alturas (português, japonês): os trechos grifados amarram um texto ao outro.
function measureJa() {
  const ja = $('crJa'), text = $('crText');
  if (!ja || !ja.offsetParent) { _cr.ties = null; return; }
  const bar = $('crBody').querySelector('.tx-bar').offsetHeight;
  ja.parentElement.style.top = `${bar - 16}px`;   // 16 = respiro do .tn-spread
  ja.parentElement.style.height = `${$('crBody').parentElement.clientHeight - bar}px`;
  const jaTop = ja.getBoundingClientRect().top, ptTop = text.getBoundingClientRect().top;
  const all = _cr.order.map(i => {
    const p = markOf(i), j = ja.querySelector(`[data-ch="${i}"]`);
    return p && j ? { i, pt: p.getClientRects()[0].top - ptTop, ja: j.getClientRects()[0].top - jaTop } : null;
  }).filter(Boolean);
  const sel = all.find(t => t.i === _cr.sel);
  const ties = [{ pt: 0, ja: 0 }];
  for (const t of all) {
    const last = ties.at(-1);
    if (sel && t !== sel && (t.pt < sel.pt ? t.ja > sel.ja : t.ja < sel.ja)) continue;
    if (t.pt > last.pt && t.ja >= last.ja) ties.push(t);
    else if (t === sel) { while (ties.length > 1 && ties.at(-1).pt >= t.pt) ties.pop(); ties.push(t); }
  }
  ties.push({ pt: Math.max(text.offsetHeight, ties.at(-1).pt + 1), ja: Math.max(ja.offsetHeight, ties.at(-1).ja) });
  _cr.ties = ties;
}

// O japonês acompanha a rolagem do português, com o trecho aberto na mesma altura.
function syncJa() {
  const ties = _cr?.ties, ja = $('crJa');
  if (!ties || !ja) return;
  const pane = ja.parentElement.getBoundingClientRect(), text = $('crText').getBoundingClientRect();
  const mark = _cr.sel === null ? null : markOf(_cr.sel)?.getClientRects()[0];
  const line = mark && mark.top >= pane.top && mark.top <= pane.bottom - 20 ? mark.top : pane.top + pane.height * 0.3;
  const y = Math.max(0, line - text.top);
  const k = Math.max(1, ties.findIndex(t => t.pt >= y)), a = ties[k - 1], b = ties[k] || ties.at(-1);
  const jaY = b.pt > a.pt ? a.ja + (b.ja - a.ja) * Math.min(1, (y - a.pt) / (b.pt - a.pt)) : a.ja;
  ja.style.transform = `translateY(${Math.round(line - pane.top - jaY)}px)`;
}

function drawCard(i) {
  const x = _cr.review.items[i], el = $('crSide').querySelector(`[data-card="${i}"]`);
  if (i === _cr.sel) {
    el.innerHTML = DONE[x.estado] ? doneCard(x, i) : x.tipo === 'nota' ? noteCard(x, i) : fixCard(x, i);
    el.querySelectorAll('textarea').forEach(fit);
    return;
  }
  const state = x.estado === 'aceita' ? 'Aceita' : DONE[x.estado];
  el.innerHTML = `<button type="button" class="tx-mini${DONE[x.estado] ? ' is-done' : ''}" data-cr="pick" data-pick="${i}">
      <span class="tx-kind">${x.tipo === 'nota' ? 'Nota do tradutor' : PESO[x.peso] || 'Correção'}${state ? ` · ${state}` : ''}</span>
      <span class="tx-short">${x.tipo === 'nota' ? `<b lang="ja">${_escHtml(x.termo)}</b> ${_escHtml(x.curta)}` : _escHtml(x.proposta)}</span></button>
    ${BACK[x.estado] ? `<div data-i="${i}">${btn('reopen', BACK[x.estado])}</div>` : ''}`;
}

// Abre o cartão sem rolar a página: quem clicou não pode perder o lugar.
function select(i, follow) {
  const old = _cr.sel;
  _cr.sel = i;
  if (old !== null && old !== i) drawCard(old);
  if (i !== null) drawCard(i);
  const at = i === null ? -1 : _cr.order.indexOf(i);
  $('crSide').querySelectorAll('.tx-card').forEach(c => c.classList.toggle('is-sel', c.dataset.card === String(i)));
  $('crSide').querySelectorAll('.is-sel textarea').forEach(fit);   // em tela estreita o cartão só aparece agora
  const here = i === null ? null : markOf(i);   // a nota sem trecho próprio realça a correção que a traz
  marksIn().forEach(m => m.classList.toggle('is-sel', !!here && m.dataset.ch === here.dataset.ch));
  $('crJa').querySelectorAll('.tx-ch').forEach(m => m.classList.toggle('is-sel', m.dataset.ch === String(i)));
  $('crCount').textContent = _cr.order.length ? `${at < 0 ? '–' : at + 1} de ${_cr.order.length}` : 'Nenhuma sugestão';
  placeCards();
  if (follow && i !== null) {
    // Perto do alto, para o cartão aberto caber abaixo.
    const spread = $('crBody').parentElement, el = markOf(i) || $('crSide').querySelector('.is-sel');
    spread.scrollTop += el.getBoundingClientRect().top - $('crBody').querySelector('.tx-bar').getBoundingClientRect().bottom - 70;
    // A barra só fica presa no alto depois de rolar: acerta com ela já no lugar.
    spread.scrollTop += el.getBoundingClientRect().top - $('crBody').querySelector('.tx-bar').getBoundingClientRect().bottom - 70;
  }
  syncJa();
}

const markOf = i => $('crText').querySelector(`[data-ch="${i}"]`) || (_cr.host[i] !== undefined ? $('crText').querySelector(`[data-ch="${_cr.host[i]}"]`) : null);

// Cada cartão na altura do seu trecho; o aberto tem a vez, os outros abrem espaço.
function placeCards() {
  const side = $('crSide');
  if (!side) return;
  measureJa();
  const cards = [...side.children], gap = 10;
  if (getComputedStyle(side).position === 'sticky') { cards.forEach(c => { c.style.top = ''; }); side.style.minHeight = ''; return; }
  const base = side.getBoundingClientRect().top;
  const want = cards.map(c => { const m = markOf(Number(c.dataset.card)); return m ? m.getClientRects()[0].top - base - 6 : Infinity; });
  const h = cards.map(c => c.offsetHeight), tops = [];
  const sel = cards.findIndex(c => c.classList.contains('is-sel'));
  const down = (from, floor) => { for (let k = from; k < cards.length; k++) { tops[k] = Math.max(floor, want[k] === Infinity ? floor : want[k]); floor = tops[k] + h[k] + gap; } };
  down(0, 0);
  if (sel > 0 && want[sel] !== Infinity && tops[sel] > want[sel]) {
    tops[sel] = Math.max(want[sel], h.slice(0, sel).reduce((a, x) => a + x + gap, 0));
    for (let k = sel - 1; k >= 0; k--) tops[k] = Math.min(tops[k], tops[k + 1] - h[k] - gap);
    down(sel + 1, tops[sel] + h[sel] + gap);
  }
  cards.forEach((c, k) => { c.style.top = `${tops[k]}px`; });
  side.style.minHeight = cards.length ? `${tops.at(-1) + h.at(-1)}px` : '';
}

function step(d) {
  const n = _cr.order.length;
  if (!n) return;
  const at = _cr.order.indexOf(_cr.sel);
  select(_cr.order[at < 0 ? (d > 0 ? 0 : n - 1) : (at + d + n) % n], true);
}

const DONE = { descartada: 'Descartada', salva: 'Salva no texto', rascunho: 'Nota salva como rascunho', publicada: 'Nota publicada', jatem: 'Este termo já tem nota aqui', junto: 'Vai junto ao salvar a correção' };
// Estados fechados que ainda dá para voltar atrás.
const BACK = { descartada: 'Rever', junto: 'Desfazer' };
const btn = (act, label, cls = 'report-verify-btn') => `<button type="button" class="${cls}" data-cr="${act}">${label}</button>`;

function closedCard(x, i) {
  return `<div class="tn-card cr-closed" data-i="${i}"><span>“${_escHtml(x.pt.length > 90 ? x.pt.slice(0, 90) + '…' : x.pt)}”</span>
    <span class="tn-status">${DONE[x.estado]}</span>${BACK[x.estado] ? btn('reopen', BACK[x.estado]) : ''}</div>`;
}

// Já resolvida: abre por inteiro, só para ler.
function doneCard(x, i) {
  const text = (label, t) => (t ? `<div class="tn-ed-label">${label}</div><div class="cr-text">${_escHtml(t).replace(/\n/g, '<br>')}</div>` : '');
  const body = x.tipo === 'nota'
    ? `<div class="tn-card-quote">“${_escHtml(x.pt)}”</div><p class="cr-why"><b lang="ja">${_escHtml(x.termo)}</b> ${_escHtml(x.leitura)}</p>
      ${text('Nota curta', x.curta)}${text('Ler mais', x.mais)}`
    : `${text(x.estado === 'salva' ? 'Como era' : 'Como está', x.pt)}${text(x.estado === 'salva' ? 'Como ficou' : 'Sugestão', x.proposta)}
      <div class="cr-ja" lang="ja">${_escHtml(x.ja)}</div><p class="cr-why">${_escHtml(x.motivo)}</p>`;
  return `<div class="tn-card" data-i="${i}"><div class="cr-peso">${DONE[x.estado]}</div>${body}
    <div class="tn-card-actions">${BACK[x.estado] ? btn('reopen', BACK[x.estado]) : ''}${x.tipo === 'nota' ? '' : btn('editor', 'Abrir no editor')}</div></div>`;
}

function fixCard(x, i) {
  if (DONE[x.estado]) return closedCard(x, i);
  const on = x.estado === 'aceita';
  const at = locate(ptOf(_cr.topics[_cr.topicIdx]), x.pt);
  return `<div class="tn-card${on ? ' cr-on' : ''}" data-i="${i}">
    <div class="cr-peso cr-${x.peso}">${PESO[x.peso] || ''}</div>
    <div class="cr-two">
      <div><div class="tn-ed-label">Como está</div><div class="cr-text">${_escHtml(x.pt)}</div></div>
      <label class="tn-ed-label">Sugestão<textarea data-field="proposta" rows="2"${on ? ' disabled' : ''}>${_escHtml(x.proposta)}</textarea></label>
    </div>
    <div class="cr-ja" lang="ja">${_escHtml(x.ja)}</div>
    <p class="cr-why">${_escHtml(x.motivo)}</p>
    ${at.error ? `<p class="cr-warn">${PROBLEM[at.error]} Corrija pelo editor.</p>` : ''}
    <div class="tn-card-actions">
      ${on ? btn('undo', 'Desfazer') : `${at.error ? '' : btn('accept', 'Aceitar')}${btn('discard', 'Descartar')}`}
      ${btn('editor', 'Abrir no editor')}
    </div></div>`;
}

function noteCard(x, i) {
  if (DONE[x.estado]) return closedCard(x, i);
  return `<div class="tn-card" data-i="${i}">
    <div class="tn-card-quote">“${_escHtml(x.pt)}”</div>
    ${x.verbete ? '<p class="tn-ed-hint">Texto do verbete que você já aprovou para este termo.</p>' : ''}
    <div class="cr-ja" lang="ja">${_escHtml(x.ja)}</div>
    <div class="cr-fields">
      <label class="tn-ed-label">Termo em japonês<input data-field="termo" lang="ja" maxlength="80" value="${_escHtml(x.termo)}"></label>
      <label class="tn-ed-label">Leitura<input data-field="leitura" maxlength="80" value="${_escHtml(x.leitura)}"></label>
    </div>
    <label class="tn-ed-label">Nota curta<textarea data-field="curta" rows="2" maxlength="1000">${_escHtml(x.curta)}</textarea></label>
    <label class="tn-ed-label">Ler mais<textarea data-field="mais" rows="2">${_escHtml(x.mais)}</textarea></label>
    <p class="cr-warn" hidden></p>
    <div class="tn-card-actions">${btn('publish', 'Publicar')}${btn('draft', 'Salvar rascunho')}${btn('discard', 'Descartar')}</div>
  </div>`;
}

const accepted = () => (_cr?.review?.items || []).filter(x => x.estado === 'aceita');
const queued = () => (_cr?.review?.items || []).filter(x => x.estado === 'junto');
function foot(msg) {
  const n = accepted().length, k = queued().length, el = $('crFoot');
  el.hidden = !n && !msg;
  el.innerHTML = `<span class="${msg?.err ? 'cr-warn' : ''}">${msg ? _escHtml(msg.text) : k ? 'As correções aceitas, e as notas que vão com elas, só entram no site quando você salvar.' : 'As correções aceitas só entram no texto quando você salvar.'}</span>
    ${n ? btn('save', `Salvar ${n === 1 ? '1 correção' : `${n} correções`}${k ? ` e ${k === 1 ? '1 nota' : `${k} notas`}` : ' no texto'}`, 'editor-btn-save') : ''}`;
}

// Redesenha só um cartão: os outros podem estar com texto em edição.
function redraw(i) {
  if (_cr.view === 'texto') return drawText();
  const old = $('crBody').querySelector(`[data-i="${i}"]`);
  const x = _cr.review.items[i];
  const box = document.createElement('div');
  box.innerHTML = x.tipo === 'nota' ? noteCard(x, i) : fixCard(x, i);
  const el = box.firstElementChild;
  old.replaceWith(el);
  el.querySelectorAll('textarea').forEach(fit);
}

async function persist(review = _cr.review) {
  if (!review.id) return;
  // "aceita" e "junto" ainda não foram para o site: guardadas como abertas, para não enganar quem reabrir.
  const items = review.items.map(({ junto, ...x }) => (['aceita', 'junto'].includes(x.estado) ? { ...x, estado: 'aberta' } : x));
  const { error } = await supabase.from('claude_reviews').update({ items }).eq('id', review.id);
  if (error) console.warn('[claude-review] estado não guardado:', error.message);
}

async function onClick(e) {
  const ch = e.target.closest('.tx-ch[role=button]');
  if (ch) return select(Number(ch.dataset.ch), !!ch.closest('#crJa'));
  const b = e.target.closest('[data-cr]');
  if (!b) return;
  const act = b.dataset.cr;
  if (act === 'close') return close();
  if (act === 'read') return read();
  if (act === 'view') { _cr.view = b.dataset.view; return render(); }
  if (act === 'pick') {
    // Só rola se o trecho do cartão estiver fora da vista.
    const i = Number(b.dataset.pick), m = markOf(i)?.getBoundingClientRect(), v = $('crBody').parentElement.getBoundingClientRect();
    return select(i, !!m && (m.top < v.top + 60 || m.bottom > v.bottom - 40));
  }
  if (act === 'prev' || act === 'next') return step(act === 'next' ? 1 : -1);
  if (act === 'save') return saveFixes(b);
  const card = b.closest('[data-i]');
  const i = Number(card.dataset.i), x = _cr.review.items[i];
  if (act === 'editor') {
    return window.openEditor(_cr.vol, _cr.file, { text: x.estado === 'salva' ? x.proposta : x.pt, lang: 'pt' });
  }
  if (act === 'publish' || act === 'draft') return saveNote(card, i, act === 'publish' ? 'published' : 'draft');
  x.estado = { accept: 'aceita', undo: 'aberta', reopen: 'aberta', discard: 'descartada' }[act];
  redraw(i);
  // Sem a correção que traz o trecho, a nota não tem onde entrar.
  if (act === 'undo') _cr.review.items.forEach((n, j) => {
    if (n.estado === 'junto' && !hosts(n).some(f => f.estado === 'aceita')) { n.estado = 'aberta'; redraw(j); }
  });
  foot();
  if (act !== 'accept' && act !== 'undo') persist();
}

// Correções ainda não salvas que trazem o trecho da nota.
const hosts = note => _cr.review.items.filter(f => f.tipo === 'correcao' && ['aberta', 'aceita'].includes(f.estado) && f.proposta.includes(note.pt));

const saveSuggested = (cr, x, status) => window.tnSaveSuggested({
  vol: cr.vol, file: cr.file, topicIdx: cr.topicIdx, topic: cr.topics[cr.topicIdx], text: x.pt,
  term: x.termo, reading: x.leitura, short_text: x.curta, more_text: x.mais, status, reportId: cr.report?.id || null,
});

async function saveNote(card, i, status) {
  const mine = _cr, x = mine.review.items[i], review = mine.review;
  const warn = card.querySelector('.cr-warn');
  if (!x.curta.trim()) { warn.hidden = false; warn.textContent = 'Escreva a nota curta.'; return; }
  // O trecho só existe na sugestão: a nota espera e entra logo depois da correção.
  const from = plain(ptOf(mine.topics[mine.topicIdx])).includes(x.pt) ? [] : hosts(x);
  if (from.length) {
    if (!from.some(f => f.estado === 'aceita')) {
      warn.hidden = false;
      warn.textContent = 'Este trecho só existe na correção sugerida ao lado. Aceite a correção, e a nota pode ir junto.';
      if ($('crSide')) placeCards();
      return;
    }
    x.estado = 'junto';
    x.junto = status;
    redraw(i);
    return foot();
  }
  card.querySelectorAll('button').forEach(b => { b.disabled = true; });
  const error = await saveSuggested(mine, x, status);
  if (!error) {
    x.estado = status === 'published' ? 'publicada' : 'rascunho';
    persist(review);
  }
  if (_cr !== mine || mine.review !== review) return;
  if (!error) return redraw(i);
  card.querySelectorAll('button').forEach(b => { b.disabled = false; });
  warn.hidden = false;
  warn.textContent = error;
}

async function saveFixes(b) {
  const mine = _cr, review = mine.review, list = accepted(), notes = queued();
  b.disabled = true;
  b.textContent = 'Salvando...';
  const failed = [];
  try {
    // Baixa de novo: alguém pode ter corrigido o mesmo arquivo nesse meio-tempo.
    const json = await download(mine);
    const topic = topicsOf(json)[mine.topicIdx];
    const field = topic.content_ptbr ? 'content_ptbr' : 'content_pt';
    let html = topic[field];
    const done = [];
    for (const x of list) {
      const r = x.proposta.trim() ? applyCorrection(html, x.pt, x.proposta) : { error: 'vazia' };
      if (r.error) { failed.push(x); continue; }
      html = r.html;
      done.push(x);
    }
    if (done.length) {
      topic[field] = html;
      const { error } = await supabase.storage.from('teachings').upload(`${mine.vol}/${mine.file}.json`,
        new Blob([JSON.stringify(json, null, 2)], { type: 'application/json' }),
        { upsert: true, contentType: 'application/json', cacheControl: '0' });
      if (error) throw new Error(error.message);
      mine.topics = topicsOf(json);
      done.forEach(x => { x.estado = 'salva'; });
      logAdminAction('claude_review_apply', { vol: mine.vol, file: mine.file, topic: mine.topicIdx, count: done.length });
    }
    failed.forEach(x => { x.estado = 'aberta'; });
    const lost = [];
    let noted = 0;
    for (const x of notes) {
      const error = await saveSuggested(mine, x, x.junto).catch(e => e.message);
      x.estado = error ? 'aberta' : x.junto === 'published' ? 'publicada' : 'rascunho';
      if (error) lost.push(`A nota “${x.termo}” não entrou: ${error}`);
      else noted++;
    }
    await persist(review);
    if (_cr !== mine) return;
    render();
    const ok = [
      done.length ? `${done.length === 1 ? '1 correção salva' : `${done.length} correções salvas`} no texto.` : '',
      noted ? `${noted === 1 ? '1 nota salva' : `${noted} notas salvas`}.` : '',
      failed.length ? `${failed.length === 1 ? '1 correção não entrou' : `${failed.length} correções não entraram`}, porque o trecho mudou ou a sugestão está vazia.` : '',
      ...lost,
    ];
    foot({ text: ok.filter(Boolean).join(' '), err: !!(failed.length || lost.length) });
  } catch (e) {
    if (_cr === mine) foot({ text: 'Não foi possível salvar: ' + e.message, err: true });
  }
}

Object.assign(window, { openClaudeReview });
