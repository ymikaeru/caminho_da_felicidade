// ============================================================
// Notas do tradutor — criar, editar, publicar e retirar
//
// Nascem quase sempre de um reporte (botão "Criar nota" no card de
// Relatórios); a aba "Notas do tradutor" lista as que já existem.
// No leitor, quem mostra é js/translator-notes.js. O trecho é achado pelos
// dois lados com js/translator-notes-core.js.
// ============================================================
import { supabase } from '../../supabase-config.js';
import { volumeCategories } from '../shared/state.js';
import { VOLUMES, VOL_SHORT } from '../shared/constants.js';
import { _escHtml, getFileTitle, logAdminAction } from '../shared/helpers.js';
import { FRESH, latest } from '../shared/storage-atual.js?v=2';

const Core = window.TranslatorNotesCore;
const STATUS = { draft: 'Rascunho', published: 'Publicada', removed: 'Retirada' };
const SHORT_MAX = 1000, ANCHOR_MAX = 600;
const PRESELECT_MAX = 60;   // reporte curto já vira o trecho da nota; longo só fica em amarelo

let _notes = [];
let _loadError = '';
let _filter = 'all';
let _ed = null;             // nota aberta no modal: { vol, file, topicIdx, topics, note, reportId, anchor, dirty }

const $ = id => document.getElementById(id);
const plain = html => { const d = document.createElement('div'); d.innerHTML = html || ''; return d.textContent.replace(/\s+/g, ' ').trim(); };

// ── Dados ────────────────────────────────────────────────────
async function fetchNotes() {
  const all = [];
  _loadError = '';
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from('translator_notes').select('*')
      .order('created_at', { ascending: false }).order('id').range(from, from + 999);
    if (error) { _loadError = error.message; break; }
    all.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  _notes = all;
}

async function ensureTitles() {
  if (!Object.keys(volumeCategories).length) {
    try { await window.loadVolumeFiles(); } catch (e) { console.warn('[notas] volumes:', e); }
  }
}

// ── Aba ──────────────────────────────────────────────────────
async function loadTranslatorNotes() {
  const box = $('tnList');
  if (!box) return;
  box.innerHTML = '<div class="loading">Carregando notas...</div>';
  await Promise.all([fetchNotes(), ensureTitles()]);
  fillVolumes();
  renderList();
}

// A mesma nota pode estar em vários Ensinamentos (mesmo group_id): um cartão só.
function groups(list) {
  const by = new Map();
  for (const n of list) {
    const k = n.group_id || n.id;
    if (!by.has(k)) by.set(k, []);
    by.get(k).push(n);
  }
  return [...by.values()];
}

function renderList() {
  const box = $('tnList');
  if (!box) return;
  if (_loadError) {
    box.innerHTML = `<div class="msg err" style="display:block">Não foi possível carregar as notas: ${_escHtml(_loadError)}</div>`;
    return;
  }
  const count = s => _notes.filter(n => n.status === s).length;
  const chips = [['all', 'Todas', _notes.length], ['draft', 'Rascunhos', count('draft')],
    ['published', 'Publicadas', count('published')], ['removed', 'Retiradas', count('removed')]];
  const list = _filter === 'all' ? _notes : _notes.filter(n => n.status === _filter);
  box.innerHTML = `
    <div class="tn-filters">${chips.map(([k, l, c]) =>
      `<button type="button" class="report-verify-btn${_filter === k ? ' tn-active' : ''}" aria-pressed="${_filter === k}" data-tn-filter="${k}">${l} (${c})</button>`).join('')}</div>
    ${list.length ? groups(list).map(card).join('') : `<p class="tn-empty">${_notes.length
      ? 'Nenhuma nota neste filtro.'
      : 'Ainda não há notas. Crie a primeira a partir de um reporte, em Relatórios, ou escolha um Ensinamento acima.'}</p>`}`;
}

const actBtn = (act, label, ids) => `<button type="button" class="report-verify-btn" data-tn-act="${act}" data-ids="${ids.join(',')}">${label}</button>`;
const where = n => `<span class="report-vol">${_escHtml(VOL_SHORT[n.vol] || n.vol)}</span>
  <span class="tn-title">${_escHtml(getFileTitle(n.vol, n.file))}</span>
  <span class="report-topic-idx">#${n.topic_idx}</span>
  <span class="tn-status tn-status-${n.status}">${STATUS[n.status]}</span>`;

function card(g) {
  const n = g[0], many = g.length > 1;
  const ids = f => g.filter(f).map(x => x.id);
  const pub = ids(x => x.status === 'published'), rest = ids(x => x.status !== 'published');
  const all = many ? ' em todos' : '';
  return `<div class="tn-card">
    <div class="tn-card-top">${many ? `<strong>Em ${g.length} Ensinamentos</strong>` : where(n)}</div>
    <div class="tn-card-quote">“${_escHtml(n.anchor_text)}”</div>
    ${n.term || n.reading ? `<div><strong lang="ja">${_escHtml(n.term)}</strong> <em>${_escHtml(n.reading)}</em></div>` : ''}
    <div class="tn-card-text">${_escHtml(n.short_text)}</div>
    <div class="tn-card-actions">
      ${actBtn('edit', 'Editar', [n.id])}
      ${!many && n.status !== 'removed' ? actBtn('view', 'Ver no leitor', [n.id]) : ''}
      ${rest.length ? actBtn('publish', 'Publicar' + all, rest) : ''}
      ${pub.length ? actBtn('remove', 'Retirar do site' + (many ? ' (todos)' : ''), pub) : ''}
      ${!pub.length ? actBtn('delete', 'Excluir', rest) : ''}
      ${actBtn('spread', 'Procurar em outros Ensinamentos', [n.id])}
    </div>
    ${many ? `<details class="tn-places"><summary>Ver os ${g.length} Ensinamentos</summary>${g.map(x => `<div class="tn-place">
      ${where(x)}<span class="tn-place-act">${x.status !== 'removed' ? actBtn('view', 'Ver', [x.id]) : ''}${x.status === 'published'
        ? actBtn('remove', 'Retirar', [x.id]) : actBtn('publish', 'Publicar', [x.id]) + actBtn('delete', 'Excluir', [x.id])}</span></div>`).join('')}</details>` : ''}
  </div>`;
}

function viewUrl(n) {
  const q = new URLSearchParams({ vol: n.vol, file: n.file, topic: n.topic_idx, lang: 'pt' });
  if (n.status === 'draft') q.set('notas', 'rascunho');
  return 'reader.html?' + q;
}

// Em blocos: a lista de ids vai na URL, que tem tamanho máximo.
async function inChunks(ids, run) {
  const out = [];
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await run(ids.slice(i, i + 100));
    if (error) return { data: out, error };
    out.push(...(data || []));
  }
  return { data: out, error: null };
}

async function setStatus(list, status) {
  if (list.length > 1 && !confirm(`${status === 'published' ? 'Publicar' : 'Retirar'} a nota em ${list.length} Ensinamentos?`)) return;
  const { data, error } = await inChunks(list.map(n => n.id), ids =>
    supabase.from('translator_notes').update({ status }).in('id', ids).select());
  data.forEach(d => Object.assign(_notes.find(n => n.id === d.id) || {}, d));
  if (error || data.length < list.length) alert('Nem todas as notas foram atualizadas: ' + (error?.message || `${data.length} de ${list.length}`));
  logAdminAction('translator_note_' + status, { ids: data.map(d => d.id) });
  renderList();
}

async function removeForever(list) {
  if (!confirm(`Excluir a nota sobre “${list[0].anchor_text.slice(0, 80)}”${list.length > 1 ? ` em ${list.length} Ensinamentos` : ''}?\n\nIsto não pode ser desfeito.`)) return;
  const { data, error } = await inChunks(list.map(n => n.id), ids =>
    supabase.from('translator_notes').delete().in('id', ids).select('id'));
  const gone = new Set(data.map(d => d.id));
  _notes = _notes.filter(n => !gone.has(n.id));
  if (error) alert('Não foi possível excluir: ' + error.message);
  logAdminAction('translator_note_delete', { ids: [...gone] });
  renderList();
}

// ── "Nova nota" sem reporte ──────────────────────────────────
function fillVolumes() {
  const sel = $('tnVol');
  if (!sel || sel.options.length) return;
  sel.innerHTML = VOLUMES.map(v => `<option value="${v.key}">${_escHtml(v.name)}</option>`).join('');
  fillFiles();
}
function fillFiles() {
  const cats = volumeCategories[$('tnVol').value] || {};
  $('tnFile').innerHTML = Object.entries(cats).map(([sec, files]) =>
    `<optgroup label="${_escHtml(sec)}">${files.map(f => `<option value="${_escHtml(f.file)}">${_escHtml(f.title || f.file)}</option>`).join('')}</optgroup>`).join('');
}

// ── Modal ────────────────────────────────────────────────────
function buildModal() {
  if ($('tnModal')) return;
  const m = document.createElement('div');
  m.className = 'editor-modal';
  m.id = 'tnModal';
  m.setAttribute('role', 'dialog');
  m.setAttribute('aria-modal', 'true');
  m.setAttribute('aria-labelledby', 'tnModalTitle');
  m.innerHTML = `
    <div class="editor-card">
      <div class="editor-header">
        <div><h2 class="editor-title" id="tnModalTitle">Nota do tradutor</h2><div class="tn-where" id="tnWhere"></div></div>
        <button type="button" class="editor-btn-cancel" data-tn-ed="cancel">Fechar</button>
      </div>
      <div class="tn-spread" id="tnSpread" hidden></div>
      <div class="tn-ed" id="tnEd">
        <div class="tn-ed-text">
          <label class="tn-ed-topic">Ensinamento <select id="tnTopic"></select></label>
          <div id="tnText"></div>
        </div>
        <form class="tn-ed-form" id="tnForm">
          <div class="tn-ed-label">Trecho que fica sublinhado</div>
          <div class="tn-ed-anchor" id="tnAnchor"></div>
          <p class="tn-ed-hint" id="tnHint"></p>
          <div class="tn-ed-two">
            <label>Termo em japonês<input id="tnTerm" lang="ja" maxlength="80" placeholder="彼岸"></label>
            <label>Leitura<input id="tnReading" maxlength="80" placeholder="higan"></label>
          </div>
          <label>Nota curta<textarea id="tnShort" rows="4" maxlength="${SHORT_MAX}" placeholder="O que o leitor japonês já sabe ao ler esta palavra, em uma ou duas frases."></textarea></label>
          <label>Ler mais (opcional)<textarea id="tnMore" rows="5" placeholder="Detalhes: origem, costume, ideogramas."></textarea></label>
          <p class="tn-ed-hint">A nota explica a cultura, a palavra ou a história. Não interpreta o Ensinamento. Se a tradução está errada, corrija o texto em vez de criar uma nota.</p>
          <div class="msg" id="tnMsg"></div>
          <div class="tn-ed-actions">
            <button type="button" class="editor-btn-cancel" data-tn-ed="draft">Salvar rascunho</button>
            <button type="button" class="editor-btn-save" data-tn-ed="published">Publicar</button>
          </div>
        </form>
      </div>
    </div>`;
  document.body.appendChild(m);
  m.addEventListener('click', e => {
    const act = e.target.closest('[data-tn-ed]')?.dataset.tnEd;
    if (act === 'cancel') closeModal();
    else if (act === 'mark-all') markAll(e.target.closest('[data-tn-ed]').dataset.list);
    else if (act === 'spread-draft') applySpread('draft');
    else if (act === 'spread-published') applySpread('published');
    else if (act) save(act);
  });
  $('tnSpread').addEventListener('change', countSpread);
  $('tnForm').addEventListener('submit', e => e.preventDefault());
  $('tnForm').addEventListener('input', () => { if (_ed) _ed.dirty = true; });
  $('tnTopic').addEventListener('change', e => { _ed.topicIdx = Number(e.target.value); _ed.anchor = null; renderText(); });
  $('tnText').addEventListener('pointerup', () => setTimeout(takeSelection, 0));
  $('tnText').addEventListener('touchend', () => setTimeout(takeSelection, 50));
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && m.classList.contains('open')) closeModal(); });
}

function message(text, kind) {
  const el = $('tnMsg');
  el.textContent = text || '';
  el.className = 'msg' + (kind ? ' ' + kind : '');
  el.style.display = text ? 'block' : 'none';
}

// opts: { vol, file, topicIdx, reported: {text, lang}, reportId, note }
async function openNoteEditor(opts) {
  buildModal();
  const note = opts.note || null;
  const src = note || opts;
  _ed = {
    vol: src.vol, file: Core.normalizeFile(src.file), topicIdx: Number(note ? note.topic_idx : opts.topicIdx) || 0,
    note, reportId: note ? note.report_id : opts.reportId || null, reported: opts.reported || null,
    topics: [], anchor: null, dirty: false,
  };
  const mine = _ed;
  showSpread(false);
  $('tnTerm').value = note?.term || '';
  $('tnReading').value = note?.reading || '';
  $('tnShort').value = note?.short_text || '';
  $('tnMore').value = note?.more_text || '';
  $('tnModalTitle').textContent = note ? 'Editar nota do tradutor' : 'Nova nota do tradutor';
  $('tnWhere').textContent = `${VOL_SHORT[_ed.vol] || _ed.vol} · ${getFileTitle(_ed.vol, _ed.file)}`;
  $('tnTopic').innerHTML = '';
  $('tnText').innerHTML = '<div class="loading">Carregando o texto...</div>';
  setAnchorView();
  message('');
  $('tnModal').classList.add('open');

  const [file] = await Promise.all([
    supabase.storage.from('teachings').download(`${_ed.vol}/${_ed.file}.json`, latest(), FRESH),
    _notes.length ? null : fetchNotes(),
  ]);
  if (_ed !== mine) return;             // fechou ou abriu outra enquanto baixava
  try {
    if (file.error || !file.data) throw new Error(file.error?.message || 'arquivo não encontrado');
    _ed.topics = JSON.parse(await file.data.text()).themes.flatMap(t => t.topics || []);
  } catch (e) {
    $('tnText').innerHTML = `<div class="msg err" style="display:block">Não foi possível abrir o texto: ${_escHtml(e.message)}</div>`;
    return;
  }
  if (_ed.topicIdx >= _ed.topics.length) _ed.topicIdx = 0;
  $('tnTopic').innerHTML = _ed.topics.map((t, i) =>
    `<option value="${i}">${i}. ${_escHtml(plain(t.title_ptbr || t.title_pt || t.title || '').slice(0, 90) || 'Sem título')}</option>`).join('');
  $('tnTopic').value = String(_ed.topicIdx);
  renderText();
}

const isPtNode = n => !!n.parentElement.closest('.tn-cell-pt');
const ptText = () => Core.collectText($('tnText'), n => !isPtNode(n));

function paint(cls, hit, nodes) {
  Core.wrapRange(nodes, hit.start, hit.end, () => { const s = document.createElement('span'); s.className = cls; return s; });
}
function unpaint(cls) {
  $('tnText').querySelectorAll('.' + cls).forEach(el => {
    const p = el.parentNode;
    el.replaceWith(...el.childNodes);
    p.normalize();
  });
}

function renderText() {
  const t = _ed.topics[_ed.topicIdx];
  // Mesma preparação do leitor (reader-content.js), para o trecho bater lá.
  const split = raw => _stripHeader(raw || '').split(/<br\s*\/?>[\s\n]*/gi).filter(s => s.trim());
  let ja = split(t.content), pt = split(t.content_ptbr || t.content_pt);
  if (ja.length !== pt.length) { ja = [_stripHeader(t.content || '')]; pt = [_stripHeader(t.content_ptbr || t.content_pt || '')]; }
  $('tnText').innerHTML = pt.map((p, i) =>
    `<div class="tn-row"><div class="tn-cell-ja" lang="ja">${_normalizeContent(ja[i] || '')}</div><div class="tn-cell-pt">${_normalizeContent(p)}</div></div>`).join('');

  // Outras notas deste Ensinamento, só para ver o que já está coberto.
  _ed.taken = [];
  for (const n of _notes) {
    if (n === _ed.note || n.status === 'removed' || n.vol !== _ed.vol || n.file !== _ed.file || n.topic_idx !== _ed.topicIdx) continue;
    const { nodes, text } = ptText();
    const hit = Core.findAnchor(text, { text: n.anchor_text, before: n.anchor_before, after: n.anchor_after });
    if (hit) { _ed.taken.push(hit); paint('tn-other', hit, nodes); }
  }

  let hint = '';
  if (_ed.note && _ed.topicIdx === _ed.note.topic_idx) {
    const { text } = ptText();
    const n = _ed.note;
    const hit = Core.findAnchor(text, { text: n.anchor_text, before: n.anchor_before, after: n.anchor_after });
    if (hit) select(hit, text);
    else hint = `O trecho desta nota (“${n.anchor_text}”) não está mais no texto, e por isso ela não aparece no site. Selecione o novo trecho na coluna em português.`;
  } else if (_ed.reported?.text) {
    const ja_ = _ed.reported.lang === 'ja';
    const { nodes, text } = Core.collectText($('tnText'), n => isPtNode(n) === ja_);
    const hit = Core.findAnchor(text, { text: _ed.reported.text });
    if (hit) {
      paint('tn-reported', hit, nodes);
      if (!ja_ && hit.end - hit.start <= PRESELECT_MAX) select(hit, ptText().text);
      else hint = 'O trecho reportado está em amarelo. Selecione, na coluna em português, a palavra ou expressão que fica sublinhada.';
    } else if (Core.findAll(text, _ed.reported.text).length) {
      // Repetido: marca do fim para o começo, porque pintar divide os nós de texto.
      Core.findAll(text, _ed.reported.text).reverse().forEach(h =>
        paint('tn-reported', h, Core.collectText($('tnText'), n => isPtNode(n) === ja_).nodes));
      hint = 'O trecho reportado aparece mais de uma vez, em amarelo. Selecione, na coluna em português, onde a nota deve ficar.';
    } else hint = 'O trecho reportado não foi localizado. Selecione na coluna em português o que fica sublinhado.';
  }
  setAnchorView(hint);
  $('tnText').querySelector('.tn-sel, .tn-reported')?.scrollIntoView({ block: 'center' });
}

function select(hit, text) {
  unpaint('tn-sel');
  _ed.anchor = Core.makeAnchor(text, hit.start, hit.end);
  const { nodes } = ptText();
  paint('tn-sel', hit, nodes);
}

function setAnchorView(hint) {
  const a = _ed.anchor;
  $('tnAnchor').textContent = a ? `“${a.text}”` : 'Nenhum trecho escolhido';
  $('tnAnchor').classList.toggle('is-empty', !a);
  $('tnHint').textContent = hint || (a ? 'Para trocar, selecione outro trecho na coluna em português.' : 'Selecione na coluna em português a palavra ou expressão que fica sublinhada.');
}

function takeSelection() {
  const sel = window.getSelection();
  if (!_ed || !sel || sel.isCollapsed || !sel.rangeCount) return;
  const range = sel.getRangeAt(0);
  if (!$('tnText').contains(range.commonAncestorContainer)) return;
  const { nodes, text } = ptText();
  let start = -1, end = -1;
  for (const t of nodes) {
    if (!range.intersectsNode(t.node)) continue;
    const a = t.start + (t.node === range.startContainer ? range.startOffset : 0);
    const b = t.node === range.endContainer ? t.start + range.endOffset : t.end;
    if (b <= a) continue;
    if (start < 0) start = a;
    end = b;
  }
  if (start < 0 || !text.slice(start, end).trim()) {
    // Seleção na coluna japonesa: preenche o termo, se ainda estiver vazio.
    const ja = sel.toString().trim();
    if (ja && ja.length <= 30 && !$('tnTerm').value && range.commonAncestorContainer.parentElement?.closest('.tn-cell-ja')) {
      $('tnTerm').value = ja;
      _ed.dirty = true;
      return;
    }
    setAnchorView('Selecione na coluna em português: é nela que o leitor vê o sublinhado.'); return; }
  while (/\s/.test(text[start])) start++;
  while (/\s/.test(text[end - 1])) end--;
  if (end - start > ANCHOR_MAX) { setAnchorView('Trecho longo demais. Escolha só a palavra ou expressão.'); return; }
  if (_ed.taken.some(h => start < h.end && end > h.start)) { setAnchorView('Esse trecho já tem outra nota. Edite a que existe ou escolha outro trecho.'); return; }
  sel.removeAllRanges();
  select({ start, end }, text);
  _ed.dirty = true;
  setAnchorView();
}

async function save(status) {
  const short_text = $('tnShort').value.trim();
  if (!_ed.anchor) return message('Escolha o trecho que fica sublinhado.', 'err');
  if (!short_text) { $('tnShort').focus(); return message('Escreva a nota curta.', 'err'); }
  const row = {
    vol: _ed.vol, file: _ed.file, topic_idx: _ed.topicIdx,
    anchor_text: _ed.anchor.text, anchor_before: _ed.anchor.before, anchor_after: _ed.anchor.after,
    term: $('tnTerm').value.trim(), reading: $('tnReading').value.trim(),
    short_text, more_text: $('tnMore').value.trim(),
    status, report_id: _ed.reportId,
  };
  const mine = _ed;
  const btns = $('tnModal').querySelectorAll('.tn-ed-actions button');
  btns.forEach(b => { b.disabled = true; });
  message('Salvando...');
  const q = mine.note
    ? supabase.from('translator_notes').update(row).eq('id', mine.note.id)
    : supabase.from('translator_notes').insert(row);
  const { data, error } = await q.select();
  btns.forEach(b => { b.disabled = false; });
  if (error || !data?.length) { message('Não foi possível salvar: ' + (error?.message || 'nenhuma linha gravada'), 'err'); return; }

  if (mine.note) Object.assign(mine.note, data[0]);
  else _notes.unshift(data[0]);
  logAdminAction(mine.note ? 'translator_note_edit' : 'translator_note_create', { id: data[0].id, vol: row.vol, file: row.file, status });
  const saved = data[0];
  const textError = mine.note ? await syncGroupText(saved) : null;
  renderList();
  if (row.report_id) refreshReportChip(row.report_id);
  if (_ed !== mine) return;
  mine.dirty = false;
  if (textError) return message('Nota salva aqui, mas não nos outros Ensinamentos: ' + textError, 'err');
  closeModal();
}

// O texto da nota é um só para todos os Ensinamentos em que ela está.
async function syncGroupText(n) {
  const same = _notes.filter(x => x !== n && x.id !== n.id && x.group_id && x.group_id === n.group_id);
  if (!same.length) return null;
  const patch = { term: n.term, reading: n.reading, short_text: n.short_text, more_text: n.more_text };
  const { error } = await supabase.from('translator_notes').update(patch).eq('group_id', n.group_id);
  if (!error) same.forEach(x => Object.assign(x, patch));
  return error ? error.message : null;
}

// ── O mesmo termo em outros Ensinamentos ─────────────────────
let _sp = null;             // { note, list: [{ vol, file, topicIdx, title, hasJa, ... }] }
const SPREAD_MAX = 600;

function showSpread(on) {
  $('tnSpread').hidden = !on;
  $('tnEd').hidden = on;
  if (!on) _sp = null;
}

async function openSpread(note) {
  buildModal();
  _ed = null;
  showSpread(true);
  const mine = _sp = { note, list: [] };
  $('tnModalTitle').textContent = 'O mesmo termo em outros Ensinamentos';
  $('tnWhere').textContent = `“${note.anchor_text}”${note.term ? ' · ' + note.term : ''}`;
  $('tnSpread').innerHTML = '<div class="loading">Procurando nos quatro volumes...</div>';
  $('tnModal').classList.add('open');
  await ensureTitles();

  const like = '%' + note.anchor_text.replace(/\s+/g, ' ').replace(/[\\%_]/g, '\\$&') + '%';
  const rows = [];
  let failed = '';
  for (let from = 0; from < SPREAD_MAX; from += 200) {
    const { data, error } = await supabase.from('teachings_topics')
      .select('vol, file, topic_idx, title_pt, content_pt, content_ja')
      .ilike('content_pt', like)
      .order('vol').order('file').order('topic_idx').range(from, from + 199);
    if (error) { failed = error.message; break; }
    rows.push(...(data || []));
    if (!data || data.length < 200) break;
  }
  if (_sp !== mine) return;
  if (failed) {
    $('tnSpread').innerHTML = `<div class="msg err" style="display:block">Não foi possível procurar: ${_escHtml(failed)}</div>`;
    return;
  }

  const covered = new Set(_notes.filter(n => n.status !== 'removed' && (n.group_id === note.group_id || sameText(n.anchor_text, note.anchor_text)))
    .map(n => `${n.vol}/${n.file}/${n.topic_idx}`));
  covered.add(`${note.vol}/${note.file}/${note.topic_idx}`);
  let had = 0;
  for (const r of rows) {
    const file = Core.normalizeFile(r.file);
    const text = plain(r.content_pt).replace(/\*\*/g, '');
    const hit = Core.findAll(text, note.anchor_text)[0];
    if (!hit) continue;
    if (covered.has(`${r.vol}/${file}/${r.topic_idx}`)) { had++; continue; }
    mine.list.push({
      vol: r.vol, file, topicIdx: r.topic_idx, title: plain(r.title_pt) || getFileTitle(r.vol, file),
      hasJa: !note.term || plain(r.content_ja).replace(/\s+/g, '').includes(note.term.replace(/\s+/g, '')),
      before: text.slice(Math.max(0, hit.start - 70), hit.start), quote: text.slice(hit.start, hit.end), after: text.slice(hit.end, hit.end + 70),
    });
  }

  const section = (key, title, list) => list.length ? `
    <div class="tn-sp-head"><h3>${title} (${list.length})</h3>
      <button type="button" class="report-verify-btn" data-tn-ed="mark-all" data-list="${key}">Marcar todos</button></div>
    ${list.map(x => `<label class="tn-sp-row"><input type="checkbox" data-list="${key}" value="${mine.list.indexOf(x)}">
      <span><span class="tn-sp-title"><span class="report-vol">${_escHtml(VOL_SHORT[x.vol] || x.vol)}</span> ${_escHtml(x.title)}</span>
      <span class="tn-sp-quote">…${_escHtml(x.before)}<mark>${_escHtml(x.quote)}</mark>${_escHtml(x.after)}…</span></span></label>`).join('')}` : '';
  const sure = mine.list.filter(x => x.hasJa), other = mine.list.filter(x => !x.hasJa);
  $('tnSpread').innerHTML = `
    <p class="tn-ed-hint">${mine.list.length
      ? 'Marque onde a mesma nota deve aparecer. Em cada Ensinamento ela fica na primeira ocorrência.'
      : 'Nenhum outro Ensinamento usa este termo.'}
      ${had > 1 ? ` ${had - 1} já ${had === 2 ? 'tem' : 'têm'} nota sobre ele.` : ''}
      ${rows.length >= SPREAD_MAX ? ` A busca parou nos primeiros ${SPREAD_MAX}.` : ''}
      ${!note.term && mine.list.length ? ' Esta nota não tem o termo em japonês, então não deu para conferir o original.' : ''}</p>
    <div class="tn-sp-list">
      ${section('ja', note.term ? `Com ${_escHtml(note.term)} no original` : 'Encontrados', sure)}
      ${section('pt', `Sem ${_escHtml(note.term)} no original: pode ser outro termo`, other)}
    </div>
    <div class="msg" id="tnSpMsg"></div>
    <div class="tn-ed-actions">
      <button type="button" class="editor-btn-cancel" data-tn-ed="cancel">${mine.list.length ? 'Não acrescentar' : 'Concluir'}</button>
      ${mine.list.length ? `<button type="button" class="editor-btn-cancel" data-tn-ed="spread-draft" disabled>Salvar rascunhos</button>
      <button type="button" class="editor-btn-save" data-tn-ed="spread-published" disabled>Publicar</button>` : ''}
    </div>`;
}

const sameText = (a, b) => a.replace(/\s+/g, ' ').toLowerCase() === b.replace(/\s+/g, ' ').toLowerCase();
const spreadBoxes = () => [...$('tnSpread').querySelectorAll('input[type=checkbox]')];

function markAll(key) {
  const list = spreadBoxes().filter(b => b.dataset.list === key);
  const on = list.some(b => !b.checked);
  list.forEach(b => { b.checked = on; });
  countSpread();
}
function countSpread() {
  const n = spreadBoxes().filter(b => b.checked).length;
  $('tnSpread').querySelectorAll('[data-tn-ed^="spread-"]').forEach(b => { b.disabled = !n; });
  const pub = $('tnSpread').querySelector('[data-tn-ed="spread-published"]');
  if (pub) pub.textContent = n ? `Publicar em ${n}` : 'Publicar';
}

async function applySpread(status) {
  const mine = _sp, { note } = mine;
  const chosen = spreadBoxes().filter(b => b.checked).map(b => mine.list[Number(b.value)]);
  if (!chosen.length) return;
  const say = (t, kind) => { const el = $('tnSpMsg'); if (_sp === mine && el) { el.textContent = t; el.className = 'msg ' + (kind || ''); el.style.display = 'block'; } };
  $('tnSpread').querySelectorAll('button, input').forEach(b => { b.disabled = true; });
  say('Preparando...');

  // A âncora sai do texto do Storage, o mesmo que o leitor abre.
  const byFile = new Map();
  chosen.forEach(x => { const k = `${x.vol}/${x.file}`; byFile.set(k, [...(byFile.get(k) || []), x]); });
  const rows = [], skipped = [];
  const queue = [...byFile];
  const work = async () => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      const [path, items] = job;
      let topics = null;
      try {
        const { data } = await supabase.storage.from('teachings').download(path + '.json', latest(), FRESH);
        topics = JSON.parse(await data.text()).themes.flatMap(t => t.topics || []);
      } catch (_) { }
      for (const x of items) {
        const t = topics?.[x.topicIdx];
        const text = t ? topicText(t) : '';
        const taken = _notes.filter(n => n.status !== 'removed' && n.vol === x.vol && n.file === x.file && n.topic_idx === x.topicIdx)
          .map(n => Core.findAnchor(text, { text: n.anchor_text, before: n.anchor_before, after: n.anchor_after })).filter(Boolean);
        const hit = Core.findAll(text, note.anchor_text).find(h => !taken.some(o => h.start < o.end && h.end > o.start));
        if (!hit) { skipped.push(x); continue; }
        const a = Core.makeAnchor(text, hit.start, hit.end);
        rows.push({
          vol: x.vol, file: x.file, topic_idx: x.topicIdx,
          anchor_text: a.text, anchor_before: a.before, anchor_after: a.after,
          term: note.term, reading: note.reading, short_text: note.short_text, more_text: note.more_text,
          status, group_id: note.group_id,
        });
      }
    }
  };
  await Promise.all(Array.from({ length: 5 }, work));

  let saved = 0, failed = '';
  for (let i = 0; i < rows.length; i += 100) {
    const { data, error } = await supabase.from('translator_notes').insert(rows.slice(i, i + 100)).select();
    if (error) { failed = error.message; break; }
    _notes.unshift(...data);
    saved += data.length;
  }
  if (saved) logAdminAction('translator_note_spread', { id: note.id, count: saved, status });
  renderList();
  if (_sp !== mine) return;
  const done = `${status === 'published' ? 'Publicada' : 'Rascunho salvo'} em ${saved} ${saved === 1 ? 'Ensinamento' : 'Ensinamentos'}.`;
  if (!failed && !skipped.length) { closeModal(); return; }
  say(done + (failed ? ` O restante falhou: ${failed}` : '')
    + (skipped.length ? ` Sem lugar para a nota em: ${skipped.map(x => x.title).join('; ')}.` : ''), 'err');
  $('tnSpread').querySelectorAll('[data-tn-ed="cancel"]').forEach(b => { b.disabled = false; b.textContent = 'Concluir'; });
}

function topicText(t) {
  const d = document.createElement('div');
  d.innerHTML = _normalizeContent(_stripHeader(t.content_ptbr || t.content_pt || ''));
  return d.textContent;
}

// Nota sugerida pelo Claude (claude-review.js). Devolve o erro, ou null.
async function saveSuggested(s) {
  if (!_notes.length) await fetchNotes();
  const text = topicText(s.topic);
  const taken = _notes.filter(n => n.status !== 'removed' && n.vol === s.vol && n.file === s.file && n.topic_idx === s.topicIdx)
    .map(n => ({ n, ...Core.findAnchor(text, { text: n.anchor_text, before: n.anchor_before, after: n.anchor_after }) })).filter(o => o.end);
  const hits = Core.findAll(text, s.text);
  if (!hits.length) return 'O trecho não está no texto. Se ele faz parte de uma correção desta lista, salve a correção primeiro.';
  const hit = hits.find(h => !taken.some(o => h.start < o.end && h.end > o.start));
  if (!hit) {
    const { n } = taken.find(o => hits[0].start < o.end && hits[0].end > o.start);
    return `Esse trecho já tem a nota “${n.term || n.anchor_text}” (${STATUS[n.status].toLowerCase()}). Para mudar o texto dela, use a seção Notas do Tradutor.`;
  }
  const a = Core.makeAnchor(text, hit.start, hit.end);
  // shared: a mesma nota em vários lugares fica num grupo só (um cartão, uma edição).
  const twin = s.shared && _notes.find(n => n.status !== 'removed' && n.group_id && n.term === s.term.trim()
    && n.short_text === s.short_text.trim() && (n.more_text || '') === s.more_text.trim());
  const { data, error } = await supabase.from('translator_notes').insert({
    ...(twin ? { group_id: twin.group_id } : {}),
    vol: s.vol, file: s.file, topic_idx: s.topicIdx,
    anchor_text: a.text, anchor_before: a.before, anchor_after: a.after,
    term: s.term.trim(), reading: s.reading.trim(), short_text: s.short_text.trim(), more_text: s.more_text.trim(),
    status: s.status, report_id: s.reportId,
  }).select();
  if (error || !data?.length) return 'Não foi possível salvar: ' + (error?.message || 'nenhuma linha gravada');
  _notes.unshift(data[0]);
  logAdminAction('translator_note_create', { id: data[0].id, vol: s.vol, file: s.file, status: s.status, from: 'claude' });
  renderList();
  if (s.reportId) refreshReportChip(s.reportId);
  return null;
}

// Termos que já têm nota neste Ensinamento (publicada ou rascunho).
async function notedTerms(vol, file, topicIdx) {
  if (!_notes.length) await fetchNotes();
  return new Set(_notes.filter(n => n.status !== 'removed' && n.vol === vol && n.file === file && n.topic_idx === topicIdx).map(n => (n.term || '').trim()));
}

function closeModal() {
  if (_ed?.dirty && !confirm('Fechar sem salvar a nota?')) return;
  _ed = null;
  _sp = null;
  $('tnModal').classList.remove('open');
}

// ── Ligação com os Relatórios ────────────────────────────────
function chipHtml(reportId) {
  const list = _notes.filter(n => n.report_id === reportId && n.status !== 'removed');
  return list.map(n => `<button type="button" class="tn-status tn-status-${n.status}" data-tn-act="edit" data-ids="${n.id}">Nota do tradutor: ${STATUS[n.status].toLowerCase()}</button>`).join(' ');
}
function refreshReportChip(reportId) {
  document.querySelectorAll(`[data-tn-report="${CSS.escape(String(reportId))}"]`).forEach(el => { el.innerHTML = chipHtml(reportId); });
}

document.addEventListener('click', e => {
  const f = e.target.closest('[data-tn-filter]');
  if (f) { _filter = f.dataset.tnFilter; renderList(); return; }
  const b = e.target.closest('[data-tn-act]');
  const ids = b ? b.dataset.ids.split(',') : [];
  const list = _notes.filter(x => ids.includes(x.id)), n = list[0];
  if (!n) return;
  const act = b.dataset.tnAct;
  if (act === 'edit') openNoteEditor({ note: n });
  else if (act === 'view') window.open(viewUrl(n), '_blank');
  else if (act === 'publish') setStatus(list, 'published');
  else if (act === 'remove') setStatus(list, 'removed');
  else if (act === 'delete') removeForever(list);
  else if (act === 'spread') openSpread(n);
});

Object.assign(window, {
  loadTranslatorNotes,
  tnFillFiles: fillFiles,
  tnNewNote: () => { if ($('tnFile').value) openNoteEditor({ vol: $('tnVol').value, file: $('tnFile').value }); },
  tnReview: () => { if ($('tnFile').value) window.openClaudeReview({ vol: $('tnVol').value, file: $('tnFile').value }); },
  tnSaveSuggested: saveSuggested,
  tnNotedTerms: notedTerms,
  // Relatórios
  tnFetchNotes: fetchNotes,
  tnReportChip: chipHtml,
  tnNoteFromReport: r => openNoteEditor({
    vol: r.vol, file: r.file, reportId: r.id,
    topicIdx: String(r.topic_id ?? '').match(/\d+/)?.[0] || 0,
    reported: { text: r.selected_text, lang: r.lang },
  }),
});
