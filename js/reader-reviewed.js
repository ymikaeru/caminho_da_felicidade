// ============================================================
// TEXTO REVISADO (leitor, só admin) — mostra em cada Ensinamento se ele já
// passou pela revisão com o Claude e pelas notas do tradutor.
//
// isAdminUser() só evita a consulta; quem protege é o banco: claude_reviews
// só é entregue a administradores (política cr_admin_all).
// O selo não tem nó de texto (usa attr() no CSS), porque os grifos são
// contados em caracteres dentro do .topic-content.
// Depende de: access.js, translator-notes.js (TranslatorNotesPage)
// ============================================================
(function () {
  'use strict';
  const Page = window.TranslatorNotesPage;
  if (!Page || typeof isAdminUser !== 'function' || !isAdminUser()) return;

  const cache = new Map();   // "vol/file" → Promise<Map<topicIdx, estado>>
  const count = (n, one, many) => (n === 1 ? `1 ${one}` : `${n} ${many}`);

  // rows: leituras da mais nova para a mais antiga; notes: notas publicadas.
  function summarize(rows, notes) {
    const out = new Map();
    const at = i => out.get(i) || out.set(i, { fixes: 0, notes: 0, open: 0, last: null, terms: new Set() }).get(i);
    notes.forEach(n => { const t = at(n.topic_idx); t.notes++; t.terms.add((n.term || '').trim()); });
    rows.forEach(r => {
      const saved = r.items.filter(x => x.tipo !== 'nota' && x.estado === 'salva').length;
      // A Lista de Correções só conta depois de aprovada.
      if (r.model === 'lista') { if (saved) at(r.topic_idx).fixes += saved; return; }
      const t = at(r.topic_idx);
      t.fixes += saved;
      if (t.last) return;
      t.last = r.created_at;
      t.open = r.items.filter(x => x.estado === 'aberta' && !(x.tipo === 'nota' && t.terms.has((x.termo || '').trim()))).length;
    });
    out.forEach(t => {
      const made = [t.fixes && count(t.fixes, 'correção', 'correções'), t.notes && count(t.notes, 'nota', 'notas')].filter(Boolean).join(' e ');
      const open = t.open ? `${count(t.open, 'sugestão', 'sugestões')} em aberto` : '';
      t.done = !!made || !open;
      t.label = [t.done ? 'Revisado' : 'Lido pelo Claude', made || (t.done ? 'sem mudanças' : ''), open].filter(Boolean).join(' · ');
      if (t.last) t.title = `Última leitura em ${new Date(t.last).toLocaleDateString('pt-BR')}. Só administradores veem este aviso.`;
      else t.title = 'Só administradores veem este aviso.';
    });
    return out;
  }

  function load(vol, file) {
    const key = `${vol}/${file}`;
    if (!cache.has(key)) {
      cache.set(key, (async () => {
        const sb = await Page.client();
        if (!sb) throw new Error('sem cliente');
        const [r, n] = await Promise.all([
          sb.from('claude_reviews').select('topic_idx, model, items, created_at').eq('vol', vol).eq('file', file).order('created_at', { ascending: false }),
          sb.from('translator_notes').select('topic_idx, term').eq('vol', vol).eq('file', file).eq('status', 'published'),
        ]);
        if (r.error || n.error) throw new Error((r.error || n.error).message);
        return summarize(r.data || [], n.data || []);
      })().catch(e => { cache.delete(key); console.warn('[revisado]', e.message); return new Map(); }));
    }
    return cache.get(key);
  }

  async function apply() {
    const { vol, file } = Page.page();
    if (!vol || !file) return;
    const states = await load(vol, file);
    const now = Page.page();
    if (now.vol !== vol || now.file !== file || document.querySelector('.rev-badge')) return;
    states.forEach((t, idx) => {
      let topic = document.getElementById(`topic-${idx}`);
      while (topic && topic.classList.contains('topic-continuation-anchor')) topic = topic.previousElementSibling;
      if (!topic || topic.querySelector('.rev-badge')) return;
      const el = document.createElement('span');
      el.className = `rev-badge${t.done ? ' is-done' : ''}`;
      el.dataset.text = t.label;
      el.setAttribute('role', 'note');
      el.setAttribute('aria-label', t.label);
      el.title = t.title;
      topic.prepend(el);
      const link = document.querySelector(`#publicationToc a[href="#${topic.id}"]`);
      if (link) {
        link.classList.add('rev-toc');
        link.classList.toggle('is-done', t.done);
        link.title = t.label;
      }
    });
  }

  function start() {
    const box = document.getElementById('readerContainer');
    if (!box) return;
    new MutationObserver(apply).observe(box, { childList: true });
    if (box.querySelector('.topic-content')) apply();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
