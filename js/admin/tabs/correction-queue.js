// ============================================================
// Lista de correções — mesma correção em vários Ensinamentos
//
// Mostra as linhas de claude_reviews com model = 'lista': trechos achados numa
// busca no acervo (ex.: ditado japonês trocado por um equivalente brasileiro),
// agrupados por termo. O admin revê, ajusta e aprova por grupo. Só então o
// texto muda e a nota do tradutor é criada, uma para todos os lugares.
// ============================================================
import { supabase } from '../../supabase-config.js';
import { VOL_SHORT } from '../shared/constants.js';
import { _escHtml, getFileTitle, logAdminAction } from '../shared/helpers.js';
import { locate, applyCorrection, markChanges } from '../shared/correcao-texto.js?v=2';
import { FRESH, latest } from '../shared/storage-atual.js?v=2';

export const LIST_MODEL = 'lista';
let _rows = [];
let _busy = false;
const $ = id => document.getElementById(id);
const topicsOf = json => json.themes.flatMap(t => t.topics || []);
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

async function loadCorrectionQueue() {
  if (_busy) return;
  const box = $('cqList');
  if (!box.dataset.ready) {
    box.dataset.ready = '1';
    box.addEventListener('click', onClick);
  }
  const { data, error } = await supabase.from('claude_reviews').select('*').eq('model', LIST_MODEL).order('vol').order('file').order('topic_idx');
  if (error) { box.innerHTML = `<div class="msg err" style="display:block">Não foi possível abrir a lista: ${_escHtml(error.message)}</div>`; return; }
  _rows = data || [];
  render();
}

function groups() {
  const map = new Map();
  _rows.forEach(row => row.items.forEach((x, i) => {
    if (!map.has(x.grupo)) map.set(x.grupo, []);
    map.get(x.grupo).push({ row, i, x });
  }));
  return [...map].map(([term, all]) => ({ term, all, open: all.filter(p => p.x.estado === 'aberta') }))
    .sort((a, b) => b.open.length - a.open.length);
}

function render(openTerm) {
  const gs = groups(), pending = gs.filter(g => g.open.length);
  const total = gs.reduce((n, g) => n + g.all.length, 0), left = gs.reduce((n, g) => n + g.open.length, 0);
  $('cqList').innerHTML = !total ? '<div class="report-empty">Nenhuma correção na lista.</div>'
    : `<p class="tn-ed-hint">${left ? `Faltam ${left} de ${plural(total, 'trecho', 'trechos')}.` : 'Tudo decidido.'}</p>
      ${pending.map(g => card(g, g.term === openTerm)).join('')}`;
}

function card({ term, open }, isOpen) {
  const n = open[0].x.nota;
  return `<details class="tn-card cq-group" data-term="${_escHtml(term)}"${isOpen ? ' open' : ''}>
    <summary><strong lang="ja">${_escHtml(term)}</strong> <span>${_escHtml(n.leitura)}</span> <span class="tn-status">${plural(open.length, 'lugar', 'lugares')}</span></summary>
    <label class="tn-ed-label">Nota curta<textarea data-n="curta" rows="2" maxlength="1000">${_escHtml(n.curta)}</textarea></label>
    <label class="tn-ed-label">Ler mais<textarea data-n="mais" rows="3">${_escHtml(n.mais)}</textarea></label>
    ${open.map(p => place(p)).join('')}
    <p class="cr-warn" hidden></p>
    <div class="tn-card-actions">
      <button type="button" class="editor-btn-save" data-cq="approve">Aprovar os marcados</button>
      <button type="button" class="report-verify-btn" data-cq="discard">Descartar os marcados</button>
    </div>
  </details>`;
}

function place({ row, i, x }) {
  return `<div class="cq-place" data-row="${row.id}" data-i="${i}">
    <label class="cq-pick"><input type="checkbox" checked> ${_escHtml(VOL_SHORT[row.vol] || row.vol)} · ${_escHtml(getFileTitle(row.vol, row.file))}</label>
    <div class="cr-ja" lang="ja">${_escHtml(x.ja)}</div>
    <p class="cq-now">…${_escHtml(x.antes)}<del>${_escHtml(x.pt)}</del>${_escHtml(x.depois)}…</p>
    <label class="tn-ed-label">No lugar do trecho riscado<textarea data-field="proposta" rows="1">${_escHtml(x.proposta)}</textarea></label>
    <button type="button" class="report-verify-btn cq-see" data-cq="see" aria-expanded="false">Ver no texto inteiro</button>
    <div class="tx-box" tabindex="0" hidden></div>
  </div>`;
}

async function saveRow(row) {
  if (!row.id) return;
  const { error } = await supabase.from('claude_reviews').update({ items: row.items }).eq('id', row.id);
  if (error) throw new Error('a lista não foi atualizada: ' + error.message);
}

async function onClick(e) {
  const b = e.target.closest('[data-cq]');
  if (!b || _busy) return;
  if (b.dataset.cq === 'see') return seeInText(b);
  const el = b.closest('.cq-group'), term = el.dataset.term, warn = el.querySelector('.cr-warn');
  const picked = [...el.querySelectorAll('.cq-place')].filter(p => p.querySelector('input').checked).map(p => {
    const row = _rows.find(r => String(r.id) === p.dataset.row);
    return { row, x: row.items[p.dataset.i], proposta: p.querySelector('[data-field]').value };
  });
  const say = t => { warn.hidden = !t; warn.textContent = t; };
  if (!picked.length) return say('Marque pelo menos um lugar.');
  const nota = { curta: el.querySelector('[data-n=curta]').value, mais: el.querySelector('[data-n=mais]').value };
  if (b.dataset.cq === 'approve') {
    if (picked.some(p => !p.proposta.trim())) return say('Há uma sugestão vazia.');
    if (!confirm(`Mudar ${plural(picked.length, 'trecho', 'trechos')} no texto do site agora?`)) return;
  }
  _busy = true;
  el.querySelectorAll('button, textarea, input').forEach(c => { c.disabled = true; });
  const problems = [];
  try {
    if (b.dataset.cq === 'discard') {
      picked.forEach(p => { p.x.estado = 'descartada'; });
      for (const row of new Set(picked.map(p => p.row))) await saveRow(row);
    } else {
      const files = new Map();
      picked.forEach(p => { const k = `${p.row.vol}/${p.row.file}`; files.set(k, [...(files.get(k) || []), p]); });
      let n = 0;
      for (const [path, list] of files) {
        b.textContent = `Salvando ${++n} de ${files.size}...`;
        await approveFile(path, list, nota, problems);
      }
    }
  } catch (err) { problems.push(err.message); }
  _busy = false;
  render(term);
  if (problems.length) {
    const now = [...document.querySelectorAll('.cq-group')].find(g => g.dataset.term === term);
    const box = now?.querySelector('.cr-warn');
    if (box) { box.hidden = false; box.textContent = problems.join(' '); } else alert(problems.join('\n'));
  }
}

// Mostra o Ensinamento inteiro embaixo do trecho, com esta mudança e as outras
// que ainda esperam aprovação no mesmo texto.
async function seeInText(b) {
  const place = b.closest('.cq-place'), box = place.querySelector('.tx-box');
  const show = on => { box.hidden = !on; b.setAttribute('aria-expanded', String(on)); b.textContent = on ? 'Esconder o texto' : 'Ver no texto inteiro'; };
  if (!box.hidden) return show(false);
  const row = _rows.find(r => String(r.id) === place.dataset.row), me = Number(place.dataset.i);
  b.disabled = true;
  b.textContent = 'Abrindo o texto...';
  const { data, error } = await supabase.storage.from('teachings').download(`${row.vol}/${row.file}.json`, latest(), FRESH);
  b.disabled = false;
  const t = !error && data && topicsOf(JSON.parse(await data.text()))[row.topic_idx];
  if (!t) { box.textContent = 'Não foi possível abrir o texto.'; return show(true); }
  const el = i => b.closest('.cq-group').querySelector(`.cq-place[data-row="${row.id}"][data-i="${i}"] [data-field]`);
  box.innerHTML = markChanges(t.content_ptbr || t.content_pt, row.items.map((x, i) => ({ ...x, id: i, proposta: el(i)?.value ?? x.proposta, estado: x.estado === 'aberta' && i === me ? 'aceita' : x.estado }))
    .filter(x => x.estado !== 'descartada'), true).html;
  // A nota que o leitor verá, como está escrita no cartão agora.
  const nota = row.items[me].nota, field = k => b.closest('.cq-group').querySelector(`[data-n=${k}]`).value.trim();
  if (field('curta')) box.insertAdjacentHTML('beforeend', `<div class="cq-note"><b lang="ja">${_escHtml(nota.termo)}</b> ${_escHtml(nota.leitura)}
    <p>${_escHtml(field('curta'))}</p>${field('mais') ? `<details><summary>Ler mais</summary><p>${_escHtml(field('mais'))}</p></details>` : ''}
    ${nota.ancora ? '' : '<small>A nota fica no primeiro lugar em que a palavra aparece neste Ensinamento.</small>'}</div>`);
  show(true);
  const at = box.querySelector(`[data-ch="${me}"]`);
  if (at) box.scrollTop += at.getBoundingClientRect().top - box.getBoundingClientRect().top - box.clientHeight / 3;
  else box.insertAdjacentHTML('afterbegin', '<p class="cr-warn">Este trecho mudou e não foi achado no texto.</p>');
}

async function approveFile(path, list, nota, problems) {
  const name = `${VOL_SHORT[list[0].row.vol] || list[0].row.vol} · ${getFileTitle(list[0].row.vol, list[0].row.file)}`;
  // Sempre a versão atual: o arquivo pode ter sido corrigido depois da busca.
  const { data, error } = await supabase.storage.from('teachings').download(`${path}.json`, latest(), FRESH);
  if (error || !data) { problems.push(`${name}: não foi possível abrir o texto.`); return; }
  const json = JSON.parse(await data.text());
  const topics = topicsOf(json), done = [];
  for (const p of list) {
    const t = topics[p.row.topic_idx], field = t?.content_ptbr ? 'content_ptbr' : 'content_pt';
    const r = t ? applyCorrection(t[field], p.x.pt, p.proposta) : { error: 'ausente' };
    if (r.error) { problems.push(`${name}: o trecho mudou e não foi trocado.`); continue; }
    t[field] = r.html;
    done.push(p);
  }
  if (!done.length) return;
  const up = await supabase.storage.from('teachings').upload(`${path}.json`,
    new Blob([JSON.stringify(json, null, 2)], { type: 'application/json' }),
    { upsert: true, contentType: 'application/json', cacheControl: '0' });
  if (up.error) { problems.push(`${name}: não foi possível salvar (${up.error.message}).`); return; }
  done.forEach(p => { p.x.estado = 'salva'; p.x.proposta = p.proposta; });
  for (const row of new Set(done.map(p => p.row))) await saveRow(row);
  logAdminAction('correction_queue_apply', { path, term: done[0].x.grupo, count: done.length });
  for (const p of done) {
    if (!p.x.nota.ancora || !nota.curta.trim()) continue;
    const t = topics[p.row.topic_idx];
    const anchor = locate(p.proposta, p.x.nota.ancora).error ? p.proposta : p.x.nota.ancora;
    const err = await window.tnSaveSuggested({
      vol: p.row.vol, file: p.row.file, topicIdx: p.row.topic_idx, topic: t, text: anchor,
      term: p.x.nota.termo, reading: p.x.nota.leitura, short_text: nota.curta, more_text: nota.mais,
      status: 'published', reportId: null, shared: true,
    });
    if (err) problems.push(`${name}: o texto foi corrigido, mas a nota não foi criada. ${err}`);
  }
}

Object.assign(window, { loadCorrectionQueue });
