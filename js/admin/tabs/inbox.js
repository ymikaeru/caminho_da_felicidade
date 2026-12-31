// ============================================================
// Mensagens recebidas — a metade "o que a pessoa escreveu" da aba Conversas
// ============================================================
// Já foi uma aba própria (Caixa de Entrada). Hoje a tela é uma só, por
// pessoa, em tabs/recommendations.js; este módulo guarda as mensagens, o
// aviso de pendências do menu, o desenho de uma mensagem e as três ações:
// RESPONDER (a pessoa vê a resposta e um aviso), REPASSAR o Ensinamento a
// todos e APAGAR.
//
// Backend: study_messages.sql + study_messages_v2.sql (admin_get_messages /
// admin_reply_message / admin_delete_message). Repassar: Ensinamento via
// admin_create_recommendation_all; poema via
// admin_create_poetry_recommendations_bulk (o link resolve ao abrir).
// ============================================================
import { supabase } from '../../supabase-config.js';
import { _escHtml } from '../shared/helpers.js';
import { VOL_SHORT } from '../shared/constants.js';

let _inboxMessages = [];

export const getInboxMessages = () => _inboxMessages;

// ── Aviso de pendências no item "Conversas" do menu ──────────────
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

// Busca todas as mensagens (de todas as pessoas) e acerta o aviso do menu.
// Devolve o erro, se houver; a lista fica em getInboxMessages().
export async function loadInboxMessages() {
  const { data, error } = await supabase.rpc('admin_get_messages');
  if (error) return error;
  _inboxMessages = data || [];
  _setInboxBadge(_inboxMessages.filter(m => !m.admin_reply).length);
  return null;
}

const _fmtWhen = (v) => new Date(v).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });
const _fmtDay = (v) => new Date(v).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });

// Uma mensagem dentro do histórico da pessoa.
//   nested: true  → resposta a uma recomendação que está logo acima (o
//                   cartão da recomendação já mostra título, texto e "Abrir").
//   nested: false → mensagem avulsa: leva o Ensinamento junto.
export function renderMessage(m, opts = {}) {
  const nested = !!opts.nested;
  const id = _escHtml(m.id);
  const isPoem = m.vol === 'poetry';
  // vol 'audio': resposta a uma recomendação de áudio (não há página para abrir).
  const isAudio = m.vol === 'audio';
  const answered = !!m.admin_reply;

  const stateTag = answered
    ? '<span class="conv-tag conv-tag-ok">✓ respondida</span>'
    : '<span class="conv-tag conv-tag-wait">● aguardando resposta</span>';

  let replyBlock;
  if (answered) {
    replyBlock = `
      <div class="conv-reply">
        <div class="conv-reply-label">Sua resposta${m.replied_at ? ' · ' + _fmtDay(m.replied_at) : ''}</div>
        <div class="conv-reply-text">${_escHtml(m.admin_reply)}</div>
      </div>`;
  } else {
    replyBlock = `
      <div class="conv-compose">
        <textarea id="inbox-reply-${id}" rows="2" aria-label="Sua resposta" placeholder="Escreva uma resposta..."></textarea>
        <div style="display:flex; justify-content:flex-end;">
          <button class="conv-send" onclick="inboxReply('${id}')">Responder</button>
        </div>
      </div>`;
  }

  // Repassar a todos — Ensinamento e poema (ver cabeçalho).
  const repassarBtn = isAudio ? '' : `<button class="conv-act conv-act-accent" onclick="inboxRepassar('${id}')" title="Recomendar este ${isPoem ? 'poema' : 'Ensinamento'} a todos">📢 Repassar</button>`;
  const deleteBtn = `<button class="conv-act" onclick="inboxDelete('${id}')" title="Apagar mensagem" aria-label="Apagar mensagem">✕</button>`;

  const block = `
    <div class="conv-msg${answered ? '' : ' is-pending'}">
      <div class="conv-msg-head">
        <div class="conv-msg-who">${nested ? '↩ Resposta' : '💬 Mensagem'} · ${_fmtWhen(m.created_at)} ${stateTag}</div>
        <div class="conv-acts">${repassarBtn}${deleteBtn}</div>
      </div>
      <div class="conv-msg-body">"${_escHtml(m.body)}"</div>
      ${replyBlock}
    </div>`;
  if (nested) return block;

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
  const openBtn = isAudio ? '' : `<a class="conv-act" href="${openHref}" target="_blank" rel="noopener" title="Abrir em nova aba">Abrir ↗</a>`;
  // Resposta a uma recomendação que já foi apagada: rec_note é o texto
  // enviado, copiado na hora, e é o que sobra dela.
  const recNoteBlock = m.rec_note
    ? `<div class="conv-quote">
        <div class="conv-quote-label">Texto da recomendação (já apagada)</div>
        <div class="conv-quote-text">"${_escHtml(m.rec_note)}"</div>
      </div>`
    : '';

  return `
    <div class="conv-card">
      <div style="display:flex; align-items:flex-start; gap:8px;">
        <div style="flex:1; min-width:0;">
          <div style="font-size:0.88rem; font-weight:500;">${_escHtml(title)}</div>
          <div style="font-size:0.7rem; color:var(--text-muted); margin-top:2px;">${refLine}</div>
        </div>
        <div class="conv-acts">${openBtn}</div>
      </div>
      ${recNoteBlock}
      ${block}
    </div>`;
}

// Depois de responder ou apagar: busca de novo e manda a tela se redesenhar.
async function _afterChange() {
  await loadInboxMessages();
  if (typeof window.conversasRefresh === 'function') window.conversasRefresh();
}

async function inboxReply(id) {
  const ta = document.getElementById(`inbox-reply-${id}`);
  if (!ta) return;
  const reply = ta.value.trim();
  if (!reply) { alert('Escreva uma resposta.'); return; }
  ta.disabled = true;
  const { error } = await supabase.rpc('admin_reply_message', { p_id: id, p_reply: reply });
  if (error) { alert('Erro: ' + error.message); ta.disabled = false; return; }
  _afterChange();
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
  _afterChange();
}

Object.assign(window, {
  refreshInboxBadge,
  inboxReply,
  inboxRepassar,
  inboxDelete,
});
