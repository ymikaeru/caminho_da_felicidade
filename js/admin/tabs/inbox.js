// ============================================================
// Inbox Tab — Caixa de Entrada do Reverendo
// ============================================================
// O inverso da aba Recomendações: aqui o admin LÊ as mensagens privadas
// que os usuários enviaram a partir de um ensinamento/poema, RESPONDE
// (o usuário vê a resposta + badge) e, se for edificante, REPASSA a todos
// reusando admin_create_recommendation_all (ensinamentos).
//
// Backend: study_messages.sql (admin_get_messages / admin_reply_message /
// admin_delete_message). Repassar: Ensinamento via admin_create_recommendation_all;
// poema via admin_create_poetry_recommendations_bulk (todos os ids; sem o texto
// do poema, que a mensagem não guarda — o link resolve ao abrir).
// ============================================================
import { supabase } from '../../supabase-config.js';
import { _escHtml } from '../shared/helpers.js';
import { VOL_SHORT } from '../shared/constants.js';

let _inboxMessages = [];

// ── Badge "Caixa de Entrada" no menu lateral ─────────────────────
// Nº de mensagens ainda SEM resposta, checado no boot do admin (checkAdmin)
// com um head-count barato (a RLS sm_read_own_or_admin já deixa o admin ler
// study_messages direto) — o admin vê que chegou coisa nova sem abrir a aba.
// No mobile a gaveta fica fechada, então o ☰ ganha uma bolinha junto.
function _setInboxBadge(n) {
  const badge = document.getElementById('inboxTabBadge');
  if (badge) {
    badge.textContent = n;
    badge.classList.toggle('empty', !n);
  }
  const burger = document.getElementById('adminHamburger');
  if (burger) burger.classList.toggle('has-badge', !!n);
}

async function refreshInboxBadge() {
  const { count, error } = await supabase
    .from('study_messages')
    .select('id', { count: 'exact', head: true })
    .is('admin_reply', null);
  if (error) return;
  _setInboxBadge(count || 0);
}

async function loadInboxTab() {
  const container = document.getElementById('inbox-list');
  if (!container) return;
  container.innerHTML = '<div class="loading" style="padding:16px;">Carregando...</div>';
  const { data, error } = await supabase.rpc('admin_get_messages');
  if (error) {
    container.innerHTML = `<div class="msg err" style="margin:12px;">Erro: ${_escHtml(error.message)}</div>`;
    return;
  }
  _inboxMessages = data || [];
  // Mantém o badge em dia ao abrir a aba / responder / apagar (sem 2ª query).
  _setInboxBadge(_inboxMessages.filter(m => !m.admin_reply).length);
  renderInbox();
}

function renderInbox() {
  const container = document.getElementById('inbox-list');
  if (!container) return;
  if (_inboxMessages.length === 0) {
    container.innerHTML = '<div style="padding:16px; color:var(--text-muted); font-size:0.85rem; text-align:center;">Nenhuma mensagem recebida ainda.</div>';
    return;
  }
  const now = new Date();
  container.innerHTML = '<div style="display:flex; flex-direction:column; gap:12px;">'
    + _inboxMessages.map(m => _renderCard(m, now)).join('')
    + '</div>';
}

function _renderCard(m, now) {
  const isPoem = m.vol === 'poetry';
  // vol 'audio': resposta a uma recomendação de áudio (não há página para abrir).
  const isAudio = m.vol === 'audio';
  const title = isPoem
    ? (m.title_snapshot || '(poema)')
    : isAudio ? (m.title_snapshot || 'Áudio')
    : (m.title_pt || m.title_snapshot || '(sem título)');
  const refLine = isPoem
    ? `Poesia · ${_escHtml(m.file)}`
    : isAudio ? 'Áudio recomendado'
    : `${_escHtml(VOL_SHORT[m.vol] || m.vol)} · ${_escHtml(m.file)}#${m.topic_idx}`;
  const openHref = isPoem
    ? `${encodeURIComponent(m.file)}.html?poem=${encodeURIComponent(m.poem_topic_id || '')}&hl_scroll=1`
    : `reader.html?vol=${encodeURIComponent(m.vol)}&file=${encodeURIComponent(m.file)}&topic=${encodeURIComponent(m.topic_idx)}`;
  // Resposta a uma recomendação: rec_note é o texto enviado, copiado na hora
  // (a recomendação pode ter sido apagada depois; aí recommendation_id é null).
  const isReply = !!(m.recommendation_id || m.rec_note);
  const replyTag = isReply
    ? `<span style="display:inline-block; font-size:0.65rem; font-weight:600; padding:1px 7px; border-radius:3px; background:var(--border); color:var(--text-muted); margin-left:6px;">↩ resposta a uma recomendação</span>`
    : '';
  const recNoteBlock = m.rec_note
    ? `<div style="margin-top:8px; padding-left:10px; border-left:2px solid var(--border);">
        <div style="font-size:0.66rem; font-weight:600; letter-spacing:.05em; text-transform:uppercase; color:var(--text-muted);">Texto da recomendação</div>
        <div style="font-size:0.84rem; color:var(--text-muted); font-style:italic; line-height:1.5; white-space:pre-line;">"${_escHtml(m.rec_note)}"</div>
      </div>`
    : '';

  const sender = _escHtml(m.sender_name || 'Sem nome');
  const email = _escHtml(m.sender_email || '—');
  const created = new Date(m.created_at).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  const answered = !!m.admin_reply;

  const stateTag = answered
    ? `<span style="display:inline-block; font-size:0.65rem; font-weight:600; padding:1px 7px; border-radius:3px; background:rgba(44,138,62,0.15); color:#2c8a3e; margin-left:8px;">✓ respondida</span>`
    : `<span style="display:inline-block; font-size:0.65rem; font-weight:600; padding:1px 7px; border-radius:3px; background:rgba(184,134,11,0.18); color:var(--accent); margin-left:8px;">● nova</span>`;

  // Resposta já dada, ou caixa de resposta.
  let replyBlock;
  if (answered) {
    const repliedAt = m.replied_at ? new Date(m.replied_at).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : '';
    replyBlock = `
      <div style="margin-top:10px; padding:10px 12px; background:rgba(44,138,62,0.07); border-left:3px solid #2c8a3e; border-radius:4px;">
        <div style="font-size:0.68rem; font-weight:600; letter-spacing:.05em; text-transform:uppercase; color:#2c8a3e; margin-bottom:4px;">Sua resposta${repliedAt ? ' · ' + repliedAt : ''}</div>
        <div style="font-size:0.86rem; color:var(--text-main); line-height:1.5;">${_escHtml(m.admin_reply)}</div>
      </div>`;
  } else {
    replyBlock = `
      <div style="margin-top:10px; display:flex; flex-direction:column; gap:6px;">
        <textarea id="inbox-reply-${_escHtml(m.id)}" rows="2" placeholder="Escreva uma resposta ao usuário..." style="width:100%; padding:8px 10px; font-size:0.85rem; border:1px solid var(--border); border-radius:5px; resize:vertical; font-family:inherit; background:var(--bg,#fff); color:inherit; box-sizing:border-box;"></textarea>
        <div style="display:flex; justify-content:flex-end;">
          <button onclick="inboxReply('${_escHtml(m.id)}')" style="padding:5px 14px; font-size:0.78rem; background:var(--accent); color:#fff; border:none; border-radius:5px; cursor:pointer; font-weight:600;">Responder</button>
        </div>
      </div>`;
  }

  // Repassar a todos — Ensinamento e poema (ver cabeçalho).
  const repassarBtn = isAudio ? '' : `<button onclick="inboxRepassar('${_escHtml(m.id)}')" style="background:none; border:1px solid var(--accent); color:var(--accent); padding:4px 10px; font-size:0.7rem; border-radius:3px; cursor:pointer; white-space:nowrap;" title="Repassar a todos os ministros (vira recomendação)">↗ Repassar a todos</button>`;

  return `
    <div style="padding:12px 14px; background:var(--surface, var(--bg)); border:1px solid var(--border); border-radius:6px;">
      <div style="display:flex; align-items:flex-start; gap:8px;">
        <div style="flex:1; min-width:0;">
          <div style="font-size:0.82rem; font-weight:600;">${sender} ${stateTag}${replyTag}</div>
          <div style="font-size:0.7rem; color:var(--text-muted); margin-top:1px;">${email} · ${created}</div>
        </div>
        <div style="display:flex; gap:6px; flex-shrink:0;">
          ${isAudio ? '' : `<a href="${openHref}" target="_blank" rel="noopener" style="background:none; border:1px solid var(--border); color:var(--text-muted); padding:4px 10px; font-size:0.7rem; border-radius:3px; cursor:pointer; text-decoration:none; white-space:nowrap;" title="Abrir o ensinamento/poema numa nova aba">↗ Abrir</a>`}
          ${repassarBtn}
          <button onclick="inboxDelete('${_escHtml(m.id)}')" style="background:none; border:1px solid var(--border); color:var(--text-muted); padding:4px 10px; font-size:0.7rem; border-radius:3px; cursor:pointer;" title="Apagar permanentemente">✕</button>
        </div>
      </div>
      <div style="margin-top:8px; padding-top:8px; border-top:1px dashed var(--border);">
        <div style="font-size:0.82rem; font-weight:600; color:var(--text-main);">${_escHtml(title)}</div>
        <div style="font-size:0.68rem; color:var(--text-muted); margin-top:1px;">${refLine}</div>
        ${recNoteBlock}
        <div style="font-size:0.9rem; color:var(--text-main); margin-top:8px; font-style:italic; line-height:1.5;">"${_escHtml(m.body)}"</div>
      </div>
      ${replyBlock}
    </div>`;
}

async function inboxReply(id) {
  const ta = document.getElementById(`inbox-reply-${id}`);
  if (!ta) return;
  const reply = ta.value.trim();
  if (!reply) { alert('Escreva uma resposta.'); return; }
  ta.disabled = true;
  const { error } = await supabase.rpc('admin_reply_message', { p_id: id, p_reply: reply });
  if (error) { alert('Erro: ' + error.message); ta.disabled = false; return; }
  loadInboxTab();
}

// Repassa o ensinamento/poema reusando o modal do aviãozinho
// (reader-recommend.js): lista de ministros já pré-selecionados, nota e
// auto-arquivar — em vez de prompt/confirm nativos. A nota é do Reverendo
// (curada); o texto privado do usuário NÃO é compartilhado.
function inboxRepassar(id) {
  const m = _inboxMessages.find(x => x.id === id);
  if (!m) return;
  if (typeof window.openRecommendPicker !== 'function') {
    alert('O modal de recomendação não carregou nesta página. Recarregue e tente de novo.');
    return;
  }
  const titulo = m.title_pt || m.title_snapshot || (m.vol === 'poetry' ? 'este poema' : 'este Ensinamento');
  if (m.vol === 'poetry') {
    window.openRecommendPicker({
      vol: 'poetry',
      file: m.file,
      title: titulo,
      poemTopicId: m.poem_topic_id,
      poemTitle: m.title_snapshot || titulo,
      preselectAll: true,
    });
  } else {
    window.openRecommendPicker({
      vol: m.vol,
      file: m.file,
      topic_idx: m.topic_idx || 0,
      title: titulo,
      preselectAll: true,
    });
  }
}

async function inboxDelete(id) {
  if (!confirm('Apagar esta mensagem?')) return;
  const { error } = await supabase.rpc('admin_delete_message', { p_id: id });
  if (error) { alert('Erro: ' + error.message); return; }
  loadInboxTab();
}

Object.assign(window, {
  loadInboxTab,
  refreshInboxBadge,
  inboxReply,
  inboxRepassar,
  inboxDelete,
});
