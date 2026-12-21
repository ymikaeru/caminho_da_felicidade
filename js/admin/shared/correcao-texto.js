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

const clean = t => String(t).trim().replace(/\s*\n\s*/g, ' ').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function applyCorrection(html, excerpt, proposal) {
  const at = locate(html, excerpt);
  if (at.error) return at;
  return { html: html.slice(0, at.start) + clean(proposal) + html.slice(at.end) };
}

// Prévia: o texto inteiro com as mudanças no lugar. Só para mostrar, nunca para salvar.
// changes: [{ id, pt, proposta, estado, peso }]. "salva" já está no texto; as
// outras mostram o texto atual, e "aceita" mostra o novo (com o antigo riscado, se withOld).
// → { html, missing: ids que não foram achados }
export function markChanges(html, changes, withOld = false) {
  const found = [], missing = [];
  for (const c of changes) {
    const at = locate(html, c.estado === 'salva' ? c.proposta : c.pt);
    if (at.error || found.some(f => at.start < f.end && at.end > f.start)) { missing.push(c.id); continue; }
    found.push({ ...at, c });
  }
  let out = html;
  for (const { start, end, c } of found.sort((a, b) => b.start - a.start)) {
    const now = html.slice(start, end);
    const inside = c.estado === 'aceita' ? `${withOld ? `<del>${now}</del> ` : ''}<ins>${clean(c.proposta)}</ins>` : now;
    out = out.slice(0, start) + `<span class="tx-ch tx-${c.estado} tx-${c.peso}" data-ch="${c.id}">${inside}</span>` + out.slice(end);
  }
  return { html: out, missing };
}

// Grifa a primeira vez em que o trecho aparece sem formatação no meio. null se não aparece.
export function markFirst(html, excerpt, cls, id) {
  const full = letters(html);
  const needle = String(excerpt || '').replace(/[\s\u200B-\u200D\uFEFF]/g, '');
  if (!needle) return null;
  for (let i = full.s.indexOf(needle); i !== -1; i = full.s.indexOf(needle, i + 1)) {
    const start = full.map[i], end = full.map[i + needle.length - 1] + 1;
    if (/<[^>]*>/.test(html.slice(start, end))) continue;
    return html.slice(0, start) + `<span class="tx-ch ${cls}" data-ch="${id}">${html.slice(start, end)}</span>` + html.slice(end);
  }
  return null;
}
