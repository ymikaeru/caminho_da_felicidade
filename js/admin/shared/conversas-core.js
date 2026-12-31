// ============================================================
// Conversas (núcleo) — junta o que o Reverendo recomendou com o que a
// pessoa escreveu de volta. Só contas e ordem, sem tela: quem desenha é
// tabs/recommendations.js. Fica separado para poder ser testado.
//
// A conversa nasce sempre de um Ensinamento (ou poema, ou áudio):
//   - resposta a uma recomendação  → fica presa a ela (recommendation_id);
//   - mensagem que a pessoa enviou pelo "Compartilhar com o Reverendo",
//     ou resposta cuja recomendação já foi apagada → vira um item próprio.
// Cada mensagem aceita uma resposta do admin; "pendente" = ainda sem ela.
// ============================================================

const _time = (v) => {
  const t = v ? new Date(v).getTime() : 0;
  return Number.isFinite(t) ? t : 0;
};

export const isPending = (m) => !m.admin_reply;

// Último movimento de uma mensagem: o envio ou a resposta do admin.
const _msgLast = (m) => Math.max(_time(m.created_at), _time(m.replied_at));

// Pessoas que escreveram mas não estão na lista de usuários (conta oculta,
// lista ainda sem ela): entram com o nome e o e-mail que a mensagem traz,
// para que uma mensagem sem resposta nunca fique invisível.
export function peopleFromMessages(users, messages) {
  const known = new Set((users || []).map(u => u.id));
  const extra = new Map();
  (messages || []).forEach(m => {
    if (!m.user_id || known.has(m.user_id) || extra.has(m.user_id)) return;
    extra.set(m.user_id, {
      id: m.user_id,
      display_name: m.sender_name || '',
      email: m.sender_email || '',
      fromMessage: true,
    });
  });
  return [...(users || []), ...extra.values()];
}

// Lista da esquerda: quem espera resposta primeiro (a espera mais antiga no
// topo), depois todos os outros na ordem em que vieram.
export function splitPeople(users, messages, query) {
  const stats = new Map();
  (messages || []).forEach(m => {
    if (!m.user_id) return;
    const s = stats.get(m.user_id) || { total: 0, pending: 0, oldestPending: Infinity };
    s.total++;
    if (isPending(m)) {
      s.pending++;
      s.oldestPending = Math.min(s.oldestPending, _time(m.created_at));
    }
    stats.set(m.user_id, s);
  });
  const q = (query || '').trim().toLowerCase();
  const waiting = [];
  const others = [];
  peopleFromMessages(users, messages).forEach(u => {
    if (q && !(u.display_name || '').toLowerCase().includes(q) && !(u.email || '').toLowerCase().includes(q)) return;
    const s = stats.get(u.id) || { total: 0, pending: 0, oldestPending: Infinity };
    const row = { user: u, total: s.total, pending: s.pending, oldestPending: s.oldestPending };
    (s.pending ? waiting : others).push(row);
  });
  waiting.sort((a, b) => a.oldestPending - b.oldestPending);
  return { waiting, others };
}

// Histórico de uma pessoa. Devolve itens de três tipos, já em ordem:
//   { kind: 'rec',   rec, messages }          recomendação e as respostas a ela
//   { kind: 'group', cid, name, items }       coletânea (items = itens 'rec')
//   { kind: 'msg',   message }                mensagem avulsa
// Todos trazem `pending` (mensagens sem resposta) e `last` (último movimento).
// Ordem: o que espera resposta primeiro; depois o movimento mais recente.
export function buildThreads(recs, messages) {
  const recIds = new Set((recs || []).map(r => r.id));
  const byRec = new Map();
  const loose = [];
  (messages || []).forEach(m => {
    if (m.recommendation_id && recIds.has(m.recommendation_id)) {
      if (!byRec.has(m.recommendation_id)) byRec.set(m.recommendation_id, []);
      byRec.get(m.recommendation_id).push(m);
    } else {
      loose.push(m);
    }
  });

  const recItem = (r) => {
    // Dentro da recomendação a conversa lê de cima para baixo.
    const msgs = (byRec.get(r.id) || []).slice().sort((a, b) => _time(a.created_at) - _time(b.created_at));
    return {
      kind: 'rec',
      rec: r,
      messages: msgs,
      pending: msgs.filter(isPending).length,
      last: Math.max(_time(r.created_at), ...msgs.map(_msgLast)),
    };
  };

  const items = [];
  const groups = new Map();
  (recs || []).forEach(r => {
    const it = recItem(r);
    const cid = r.source_collection_id;
    if (!cid) { items.push(it); return; }
    let g = groups.get(cid);
    if (!g) {
      g = { kind: 'group', cid, name: r.source_collection_name || 'Coletânea', items: [], pending: 0, last: 0 };
      groups.set(cid, g);
      items.push(g);
    }
    g.items.push(it);
    g.pending += it.pending;
    g.last = Math.max(g.last, it.last);
  });
  loose.forEach(m => items.push({ kind: 'msg', message: m, pending: isPending(m) ? 1 : 0, last: _msgLast(m) }));

  // sort é estável: quem empata mantém a ordem em que o banco devolveu.
  return items.sort((a, b) => (b.pending ? 1 : 0) - (a.pending ? 1 : 0) || b.last - a.last);
}
