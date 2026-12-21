// ============================================================
// Troca um trecho dentro do HTML de um Ensinamento.
// O trecho chega em texto corrido (como o Claude copiou); aqui ele é achado
// no HTML original ignorando tags e espaços. Na dúvida não troca: melhor
// mandar para o editor do que estragar o texto.
// ============================================================

function letters(html) {
  let s = '';
  const map = [];
  for (let i = 0; i < html.length; i++) {
    if (html[i] === '<') {
      const end = html.indexOf('>', i);
      if (end !== -1) { i = end; continue; }
    }
    if (/[\s\u200B-\u200D\uFEFF]/.test(html[i])) continue;
    s += html[i];
    map.push(i);
  }
  return { s, map };
}

// → { start, end } no HTML, ou { error: 'ausente' | 'repetido' | 'formatado' }
export function locate(html, excerpt) {
  const full = letters(html || '');
  const needle = String(excerpt || '').replace(/[\s\u200B-\u200D\uFEFF]/g, '');
  const i = needle ? full.s.indexOf(needle) : -1;
  if (i === -1) return { error: 'ausente' };
  if (full.s.indexOf(needle, i + 1) !== -1) return { error: 'repetido' };
  const start = full.map[i], end = full.map[i + needle.length - 1] + 1;
  if (/<[^>]*>/.test(html.slice(start, end))) return { error: 'formatado' };
  return { start, end };
}

export function applyCorrection(html, excerpt, proposal) {
  const at = locate(html, excerpt);
  if (at.error) return at;
  const text = String(proposal).trim().replace(/\s*\n\s*/g, ' ').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return { html: html.slice(0, at.start) + text + html.slice(at.end) };
}
