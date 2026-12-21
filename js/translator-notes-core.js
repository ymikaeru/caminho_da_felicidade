// ============================================================
// TRANSLATOR NOTES (núcleo) — âncora das notas do tradutor
// Usado pelo leitor (translator-notes.js) e pelo admin (tabs/translator-notes.js),
// para os dois acharem o trecho exatamente do mesmo jeito.
//
// A nota guarda o trecho + ~40 caracteres de cada lado, nunca uma posição.
// A comparação ignora espaços e quebras: o leitor e o admin montam os
// parágrafos com HTML diferente, mas as letras são as mesmas.
// ============================================================
(function (root) {
  'use strict';

  const CONTEXT = 40;

  // Texto sem espaços + mapa de volta para a posição original.
  function compact(text) {
    let s = '';
    const map = [];
    for (let i = 0; i < text.length; i++) {
      if (/[\s\u200B-\u200D\uFEFF]/.test(text[i])) continue;
      s += text[i];
      map.push(i);
    }
    return { s, map };
  }

  function commonSuffix(a, b) {
    let n = 0;
    while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++;
    return n;
  }
  function commonPrefix(a, b) {
    let n = 0;
    while (n < a.length && n < b.length && a[n] === b[n]) n++;
    return n;
  }

  // → { start, end } em fullText, ou null. Com o trecho repetido, decide pelo
  // texto em volta; se nada em volta bate, não arrisca o lugar errado.
  function findAnchor(fullText, anchor) {
    const full = compact(fullText || '');
    const needle = compact(anchor.text || '').s;
    if (!needle) return null;
    const before = compact(anchor.before || '').s;
    const after = compact(anchor.after || '').s;

    const hits = [];
    for (let i = full.s.indexOf(needle); i !== -1; i = full.s.indexOf(needle, i + 1)) hits.push(i);
    if (!hits.length) return null;

    let best = hits[0], bestScore = -1;
    for (const i of hits) {
      const end = i + needle.length;
      const score = commonSuffix(full.s.slice(Math.max(0, i - before.length), i), before)
        + commonPrefix(full.s.slice(end, end + after.length), after);
      if (score > bestScore) { best = i; bestScore = score; }
    }
    if (hits.length > 1 && bestScore <= 0) return null;
    return { start: full.map[best], end: full.map[best + needle.length - 1] + 1 };
  }

  // Todas as ocorrências de `needle`, sem distinguir maiúsculas e só como
  // palavra inteira ("Buda" não casa com "budista").
  function findAll(fullText, needle) {
    const low = t => { const c = compact(t || ''); return { s: Array.from(c.s, ch => (ch.toLowerCase().length === ch.length ? ch.toLowerCase() : ch)).join(''), map: c.map }; };
    const full = low(fullText), n = low(needle).s;
    const letter = ch => !!ch && /[\p{L}\p{N}]/u.test(ch);
    const out = [];
    if (!n) return out;
    for (let i = full.s.indexOf(n); i !== -1; i = full.s.indexOf(n, i + n.length)) {
      const start = full.map[i], end = full.map[i + n.length - 1] + 1;
      if (!letter(fullText[start - 1]) && !letter(fullText[end])) out.push({ start, end });
    }
    return out;
  }

  function makeAnchor(fullText, start, end) {
    while (start < end && /\s/.test(fullText[start])) start++;
    while (end > start && /\s/.test(fullText[end - 1])) end--;
    return {
      text: fullText.slice(start, end),
      before: fullText.slice(Math.max(0, start - CONTEXT), start),
      after: fullText.slice(end, end + CONTEXT),
    };
  }

  // Nós de texto de `el` (menos os que `skip` recusa), com a posição de cada um.
  function collectText(el, skip) {
    const nodes = [];
    let pos = 0, text = '';
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (skip && skip(n)) continue;
      const v = n.nodeValue;
      nodes.push({ node: n, start: pos, end: pos + v.length });
      pos += v.length;
      text += v;
    }
    return { nodes, text };
  }

  // Embrulha [start, end) sem acrescentar texto nenhum: os grifos do leitor
  // são contados em caracteres e não podem se deslocar.
  function wrapRange(nodes, start, end, makeEl) {
    const made = [];
    for (let i = nodes.length - 1; i >= 0; i--) {
      const t = nodes[i];
      const a = Math.max(t.start, start), b = Math.min(t.end, end);
      if (a >= b || !t.node.nodeValue.slice(a - t.start, b - t.start).trim()) continue;
      const r = document.createRange();
      r.setStart(t.node, a - t.start);
      r.setEnd(t.node, b - t.start);
      const el = makeEl();
      r.surroundContents(el);
      made.unshift(el);
    }
    return made;
  }

  function normalizeFile(file) {
    const f = String(file || '').split('/').pop().replace(/\.json$/i, '');
    return !f || /\.html$/i.test(f) ? f : f + '.html';
  }

  root.TranslatorNotesCore = { findAnchor, findAll, makeAnchor, collectText, wrapRange, normalizeFile };
})(globalThis);
