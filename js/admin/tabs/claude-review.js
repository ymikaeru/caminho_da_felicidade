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
import { locate, applyCorrection } from '../shared/correcao-texto.js';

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
  });
  m.addEventListener('change', e => {
    if (e.target.id === 'crModel') _cr.model = e.target.value;
    if (e.target.id === 'crReading') {
      const n = accepted().length;
      if (n && !confirm('Há correções aceitas que ainda não foram salvas no texto. Mudar de leitura mesmo assim?')) { e.target.value = String(_cr.reviews.indexOf(_cr.review)); return; }
      accepted().forEach(x => { x.estado = 'aberta'; });
      _cr.review = _cr.reviews[e.target.value];
      render();
    }
  });
  $('crTopic').addEventListener('change', e => { _cr.topicIdx = Number(e.target.value); _cr.report = null; loadReview(); });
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
  const mine = _cr = { vol: opts.vol, file: Core.normalizeFile(opts.file), topicIdx: Number(opts.topicIdx) || 0, report: opts.report || null, topics: [], reviews: [], review: null, model: 'claude-opus-5-5', reading: false };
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
  const { data, error } = await supabase.storage.from('teachings').download(`${vol}/${file}.json`);
  if (error || !data) throw new Error(error?.message || 'arquivo não encontrado');
  return JSON.parse(await data.text());
}

async function loadReview() {
  const mine = _cr, idx = mine.topicIdx;
  mine.review = null;
  mine.reviews = [];
  render();
  const { data, error } = await supabase.from('claude_reviews').select('*')
    .eq('vol', mine.vol).eq('file', mine.file).eq('topic_idx', idx).neq('model', 'lista')
    .order('created_at', { ascending: false }).limit(10);
  if (_cr !== mine || mine.topicIdx !== idx || mine.reading) return;
  if (error) console.warn('[claude-review]', error.message);
  mine.reviews = data || [];
  mine.review = mine.reviews[0] || null;
  if (mine.review) render();
}

// ── Leitura ──────────────────────────────────────────────────
async function read() {
  const mine = _cr;
  if (mine.reading) return;
  if (mine.review && !confirm(`Ler de novo com o ${modelName(mine.model)} gasta crédito outra vez.${accepted().length ? ' As correções aceitas que ainda não foram salvas no texto voltam a ficar abertas.' : ''} Continuar?`)) return;
  accepted().forEach(x => { x.estado = 'aberta'; });
  mine.reading = true;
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
    <h3 class="cr-h">Correções (${fixes.length})</h3>
    ${fixes.length ? fixes.map(o => fixCard(o.x, o.i)).join('') : '<p class="tn-ed-hint">Nenhuma correção sugerida.</p>'}
    <h3 class="cr-h">Pontos para aprofundar (${notes.length})</h3>
    ${notes.length ? notes.map(o => noteCard(o.x, o.i)).join('') : '<p class="tn-ed-hint">Nenhuma nota sugerida.</p>'}`;
}

const DONE = { descartada: 'Descartada', salva: 'Salva no texto', rascunho: 'Nota salva como rascunho', publicada: 'Nota publicada' };
const btn = (act, label, cls = 'report-verify-btn') => `<button type="button" class="${cls}" data-cr="${act}">${label}</button>`;

function closedCard(x, i) {
  return `<div class="tn-card cr-closed" data-i="${i}"><span>“${_escHtml(x.pt.length > 90 ? x.pt.slice(0, 90) + '…' : x.pt)}”</span>
    <span class="tn-status">${DONE[x.estado]}</span>${x.estado === 'descartada' ? btn('reopen', 'Rever') : ''}</div>`;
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
function foot(msg) {
  const n = accepted().length, el = $('crFoot');
  el.hidden = !n && !msg;
  el.innerHTML = `<span class="${msg?.err ? 'cr-warn' : ''}">${msg ? _escHtml(msg.text) : 'As correções aceitas só entram no texto quando você salvar.'}</span>
    ${n ? btn('save', n === 1 ? 'Salvar 1 correção no texto' : `Salvar ${n} correções no texto`, 'editor-btn-save') : ''}`;
}

// Redesenha só um cartão: os outros podem estar com texto em edição.
function redraw(i) {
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
  // "aceita" ainda não foi para o texto: guardada como aberta, para não enganar quem reabrir.
  const items = review.items.map(x => (x.estado === 'aceita' ? { ...x, estado: 'aberta' } : x));
  const { error } = await supabase.from('claude_reviews').update({ items }).eq('id', review.id);
  if (error) console.warn('[claude-review] estado não guardado:', error.message);
}

async function onClick(e) {
  const b = e.target.closest('[data-cr]');
  if (!b) return;
  const act = b.dataset.cr;
  if (act === 'close') return close();
  if (act === 'read') return read();
  if (act === 'save') return saveFixes(b);
  const card = b.closest('[data-i]');
  const i = Number(card.dataset.i), x = _cr.review.items[i];
  if (act === 'editor') {
    return window.openEditor(_cr.vol, _cr.file, { text: x.pt, lang: 'pt' });
  }
  if (act === 'publish' || act === 'draft') return saveNote(card, i, act === 'publish' ? 'published' : 'draft');
  x.estado = { accept: 'aceita', undo: 'aberta', reopen: 'aberta', discard: 'descartada' }[act];
  redraw(i);
  foot();
  if (act !== 'accept' && act !== 'undo') persist();
}

async function saveNote(card, i, status) {
  const mine = _cr, x = mine.review.items[i], review = mine.review;
  const warn = card.querySelector('.cr-warn');
  if (!x.curta.trim()) { warn.hidden = false; warn.textContent = 'Escreva a nota curta.'; return; }
  card.querySelectorAll('button').forEach(b => { b.disabled = true; });
  const error = await window.tnSaveSuggested({
    vol: mine.vol, file: mine.file, topicIdx: mine.topicIdx, topic: mine.topics[mine.topicIdx], text: x.pt,
    term: x.termo, reading: x.leitura, short_text: x.curta, more_text: x.mais, status, reportId: mine.report?.id || null,
  });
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
  const mine = _cr, review = mine.review, list = accepted();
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
    await persist(review);
    if (_cr !== mine) return;
    render();
    const ok = done.length ? `${done.length === 1 ? '1 correção salva' : `${done.length} correções salvas`} no texto.` : '';
    foot({ text: ok + (failed.length ? ` ${failed.length} não entraram, porque o trecho mudou ou a sugestão está vazia.` : ''), err: !!failed.length });
  } catch (e) {
    if (_cr === mine) foot({ text: 'Não foi possível salvar: ' + e.message, err: true });
  }
}

Object.assign(window, { openClaudeReview });
