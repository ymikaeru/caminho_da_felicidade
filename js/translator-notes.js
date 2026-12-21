// ============================================================
// TRANSLATOR NOTES (leitor) — notas do tradutor sobre o texto
// Sublinha o trecho; mouse por cima, toque ou Enter abre a nota.
// Só no português (inclui a coluna PT da comparação JP | PT).
//
// Observa #readerContainer: cada render do leitor troca os filhos dele, e as
// notas são postas de novo. Nenhum nó de texto é criado dentro do
// .topic-content (deslocaria os grifos, que são contados em caracteres).
// Depende de: translator-notes-core.js, window._supabaseClient (reader.html)
// ============================================================
(function () {
  'use strict';
  const Core = window.TranslatorNotesCore;
  const params = () => new URLSearchParams(location.search);
  if (!Core || params().get('pub') === 'disciples') return;

  const OFF_KEY = 'translator_notes_off';
  const UI_SELECTOR = '.topic-save-bar, .topic-read-anchor, .topic-partial-cta, .topic-read-badge';
  const cache = new Map();          // "vol/file" → Promise<notes[]>
  const byId = new Map();
  let pop = null, current = null, pinned = false, openT = 0, closeT = 0;

  const isOff = () => localStorage.getItem(OFF_KEY) === '1';
  const isPt = () => (localStorage.getItem('site_lang') || 'pt') !== 'ja';
  const isComparison = () => localStorage.getItem('reader_comparison') === 'true';
  const inTapMode = () => !!document.querySelector('#hlTapModeBtn.active');
  // O admin abre o leitor com &notas=rascunho para conferir antes de publicar
  // (o banco só entrega rascunhos a administradores).
  const withDrafts = () => params().get('notas') === 'rascunho';

  function page() {
    const q = params();
    let vol = q.get('vol') || q.get('v');
    let file = q.get('file') || q.get('f');
    const m = location.hash.replace(/^#+/, '').match(/^v(\d+)\/(.+)$/i);
    if (m) { vol = vol || m[1]; file = file || m[2]; }
    if (vol && !vol.startsWith('mioshiec')) vol = 'mioshiec' + vol;
    return { vol, file: Core.normalizeFile(file) };
  }

  async function client() {
    for (let i = 0; i < 100 && !window._supabaseClient; i++) await new Promise(r => setTimeout(r, 100));
    return window._supabaseClient;
  }

  window.TranslatorNotesPage = { page, client };   // usado por reader-reviewed.js

  function fetchNotes(vol, file) {
    const key = `${vol}/${file}`;
    if (!cache.has(key)) {
      cache.set(key, (async () => {
        const sb = await client();
        if (!sb) throw new Error('sem cliente');
        const { data, error } = await sb.from('translator_notes')
          .select('id, topic_idx, anchor_text, anchor_before, anchor_after, term, reading, short_text, more_text, status')
          .eq('vol', vol).eq('file', file)
          .in('status', withDrafts() ? ['published', 'draft'] : ['published']);
        if (error) throw new Error(error.message);
        return data || [];
      })().catch(e => { cache.delete(key); console.warn('[notas]', e.message); return []; }));
    }
    return cache.get(key);
  }

  // ── Marcas no texto ─────────────────────────────────────────
  function mark(note, scope, skip) {
    const { nodes, text } = Core.collectText(scope, skip);
    const hit = Core.findAnchor(text, { text: note.anchor_text, before: note.anchor_before, after: note.anchor_after });
    if (!hit) return false;
    const els = Core.wrapRange(nodes, hit.start, hit.end, () => {
      const s = document.createElement('span');
      s.className = 'tn-mark';
      s.dataset.tnId = note.id;
      return s;
    });
    // Um só ponto de parada do teclado, mesmo quando o trecho cruza <b>/<p>.
    if (els[0]) {
      els[0].tabIndex = 0;
      els[0].setAttribute('role', 'button');
      els[0].setAttribute('aria-haspopup', 'dialog');
    }
    return els.length > 0;
  }

  async function apply() {
    close();
    const { vol, file } = page();
    if (!vol || !file || !isPt()) return;
    const notes = await fetchNotes(vol, file);
    const now = page();
    if (!notes.length || now.vol !== vol || now.file !== file || !isPt()) return;
    if (document.querySelector('.tn-mark')) return;   // outro render já aplicou

    let shown = 0;
    for (const n of notes) {
      let topic = document.getElementById(`topic-${n.topic_idx}`);
      // Fragmento reanexado: o texto dele é exibido no Ensinamento anterior.
      while (topic && topic.classList.contains('topic-continuation-anchor')) topic = topic.previousElementSibling;
      if (!topic) continue;
      byId.set(n.id, n);
      let ok = false;
      if (isComparison()) {
        // Grade e intercalado têm o mesmo texto; o CSS mostra um dos dois.
        topic.querySelectorAll('.comparison-grid, .comparison-interleaved').forEach(box => {
          ok = mark(n, box, t => !t.parentElement.closest('.comparison-cell.pt')) || ok;
        });
      } else {
        ok = mark(n, topic, t => !!t.parentElement.closest(UI_SELECTOR));
      }
      if (ok) shown++;
    }
    if (shown) renderBar(shown);
    document.documentElement.classList.toggle('tn-off', isOff());
  }

  // ── Linha "Notas do tradutor · Ocultar" (fora dos tópicos) ──
  function renderBar(n) {
    const box = document.querySelector('#readerContainer .reader-container');
    if (!box || box.querySelector('.tn-bar')) return;
    const bar = document.createElement('div');
    bar.className = 'tn-bar';
    const label = document.createElement('span');
    label.textContent = n === 1 ? '1 nota do tradutor nesta página' : `${n} notas do tradutor nesta página`;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'tn-toggle';
    btn.addEventListener('click', () => setOff(!isOff()));
    bar.append(label, btn);
    box.prepend(bar);
    syncToggle();
  }
  function syncToggle() {
    document.querySelectorAll('.tn-toggle').forEach(b => { b.textContent = isOff() ? 'Mostrar' : 'Ocultar'; });
    document.querySelectorAll('.tn-mark[role]').forEach(m => { m.tabIndex = isOff() ? -1 : 0; });
  }
  function setOff(off) {
    try { localStorage.setItem(OFF_KEY, off ? '1' : '0'); } catch (_) { }
    document.documentElement.classList.toggle('tn-off', off);
    close();
    syncToggle();
  }

  // ── Balão ───────────────────────────────────────────────────
  function build() {
    pop = document.createElement('div');
    pop.className = 'tn-pop';
    pop.id = 'tnPop';
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', 'Nota do tradutor');
    pop.tabIndex = -1;
    pop.innerHTML = '<button type="button" class="tn-close" aria-label="Fechar">&times;</button>'
      + '<div class="tn-kicker">Nota do tradutor</div><div class="tn-head"></div>'
      + '<div class="tn-short"></div><button type="button" class="tn-more-btn">Ler mais</button>'
      + '<div class="tn-more"></div>';
    document.body.appendChild(pop);
    pop.querySelector('.tn-close').addEventListener('click', () => close(true));
    pop.querySelector('.tn-more-btn').addEventListener('click', () => {
      pinned = true;
      pop.classList.add('is-open-more');
      place();
    });
    pop.addEventListener('pointerenter', () => clearTimeout(closeT));
    pop.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') closeSoon(); });
  }

  function open(el, pin) {
    const note = byId.get(el.dataset.tnId);
    if (!note || isOff()) return;
    clearTimeout(closeT);
    if (!pop) build();
    if (current !== note.id) {
      unlight();
      current = note.id;
      const head = pop.querySelector('.tn-head');
      head.textContent = '';
      if (note.term) {
        const t = document.createElement('span');
        t.lang = 'ja';
        t.textContent = note.term;
        head.append(t);
      }
      if (note.reading) {
        const r = document.createElement('i');
        r.textContent = note.reading;
        head.append(note.term ? ' ' : '', r);
      }
      head.hidden = !note.term && !note.reading;
      pop.querySelector('.tn-kicker').textContent = note.status === 'draft' ? 'Nota do tradutor (rascunho)' : 'Nota do tradutor';
      pop.querySelector('.tn-short').textContent = note.short_text;
      pop.querySelector('.tn-more').textContent = note.more_text || '';
      pop.querySelector('.tn-more-btn').hidden = !note.more_text;
      pop.classList.remove('is-open-more');
      document.querySelectorAll('.tn-mark').forEach(m => m.classList.toggle('is-on', m.dataset.tnId === note.id));
    }
    pinned = !!pin;
    pop._anchor = el;
    pop.classList.add('is-visible');
    place();
  }

  // No celular o CSS prende o balão ao pé da tela; aqui só o desktop/tablet.
  function place() {
    if (!pop || !pop._anchor) return;
    if (matchMedia('(max-width: 640px)').matches) { pop.style.left = pop.style.top = ''; return; }
    const r = pop._anchor.getClientRects()[0];
    if (!r) return;
    const w = pop.offsetWidth, h = pop.offsetHeight, gap = 8;
    const header = document.querySelector('.header')?.offsetHeight || 0;
    const last = pop._anchor.getBoundingClientRect();
    const below = last.bottom + gap;
    const above = last.top - gap - h;
    const top = below + h > innerHeight - gap && above > header ? above : below;
    pop.style.left = Math.round(Math.max(gap, Math.min(r.left, innerWidth - w - gap)) + scrollX) + 'px';
    pop.style.top = Math.round(top + scrollY) + 'px';
  }

  function unlight() { document.querySelectorAll('.tn-mark.is-on').forEach(m => m.classList.remove('is-on')); }
  function close(refocus) {
    clearTimeout(openT); clearTimeout(closeT);
    if (!pop || !current) return;
    const anchor = pop._anchor;
    pop.classList.remove('is-visible', 'is-open-more');
    unlight();
    current = null; pinned = false;
    if (refocus && anchor && pop.contains(document.activeElement)) {
      (document.querySelector(`.tn-mark[role][data-tn-id="${anchor.dataset.tnId}"]`) || anchor).focus({ preventScroll: true });
    }
  }
  function closeSoon() {
    clearTimeout(closeT);
    if (!pinned) closeT = setTimeout(() => close(), 280);
  }

  // ── Eventos (delegados: as marcas são refeitas a cada render) ──
  const markOf = t => (t && t.closest ? t.closest('.tn-mark') : null);

  document.addEventListener('pointerover', e => {
    if (e.pointerType !== 'mouse' || e.buttons) return;
    const m = markOf(e.target);
    if (!m || inTapMode() || (pinned && current)) return;
    clearTimeout(closeT); clearTimeout(openT);
    openT = setTimeout(() => open(m, false), 140);
  });
  document.addEventListener('pointerout', e => {
    if (e.pointerType !== 'mouse') return;
    const m = markOf(e.target);
    if (!m || markOf(e.relatedTarget)?.dataset.tnId === m.dataset.tnId) return;
    clearTimeout(openT);
    closeSoon();
  });
  // Captura: um grifo do leitor dentro da nota interrompe o clique na bolha.
  document.addEventListener('click', e => {
    if (pop && pop.contains(e.target)) return;
    const m = markOf(e.target);
    if (!m || isOff() || inTapMode()) { close(); return; }
    const sel = getSelection();
    if (sel && !sel.isCollapsed) return;      // está selecionando para grifar
    if (e.target.closest('a')) return;
    // Trecho também grifado: no mouse a nota já abriu ao passar por cima, e o
    // clique fica para o grifo. No toque, abrem os dois.
    if (e.target.closest('mark.user-highlight') && matchMedia('(hover: hover)').matches) { close(); return; }
    open(m, true);
  }, true);
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') { close(true); return; }
    if ((e.key === 'Enter' || e.key === ' ') && e.target.classList?.contains('tn-mark')) {
      e.preventDefault();
      open(e.target, true);
      pop?.focus({ preventScroll: true });
    }
  });
  addEventListener('resize', place);

  function start() {
    const box = document.getElementById('readerContainer');
    if (!box) return;
    new MutationObserver(() => apply()).observe(box, { childList: true });
    if (box.querySelector('.topic-content')) apply();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
