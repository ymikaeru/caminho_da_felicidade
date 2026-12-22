// ============================================================
// Johrei Analytics — visitas, engajamento, Culto Mensal,
// Essência (modal boas-vindas), Apostila (impressões).
// (aba "Análise · Johrei" do admin)
// ============================================================
import Chart from 'chart.js/auto';
import { supabase } from '../../supabase-config.js';
import { fetchAll } from '../fetch-all.js';
import { _escHtml } from '../shared/helpers.js';
import { LANCAMENTO_MS, SECOES } from '../guia-comparacao.js?v=3';

let _jrChart = null;

async function loadJohreiAnalytics() {
  const dash = document.getElementById('jr-dashboard');
  const genAt = document.getElementById('jr-gen-at');
  // "Todo o período" (padrão) vira um nº de dias real desde a gênese do guia —
  // a RPC (days_back) e os .gte(since) funcionam sem caso especial.
  const JR_GENESIS_MS = Date.UTC(2026, 3, 22); // 22/04/2026 — antes do 1º site_event (24/04)
  const rangeVal = document.getElementById('jr-range')?.value || 'all';
  const days = rangeVal === 'all'
    ? Math.ceil((Date.now() - JR_GENESIS_MS) / 86400000)
    : parseInt(rangeVal, 10);
  if (!dash) return;
  dash.innerHTML = '<div class="loading">Carregando dados…</div>';

  const since = new Date(Date.now() - days * 86400000).toISOString();
  const secoesDesde = new Date(Math.max(new Date(since).getTime(), LANCAMENTO_MS)).toISOString();
  // A contagem de condições é por DIA (fuso de São Paulo), sem horário.
  const condDesde = new Date(since).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });

  // Fetch RPC and extra raw data in parallel.
  // TODOS os selects de site_events passam por fetchAll — em 30d o site já
  // passa de 1000 eventos e o PostgREST truncaria silenciosamente.
  const [rpcRes, rawRes, cmOpensRes, cmHeartbeatsRes, cmAudioRes, cmDownloadsRes, essShownRes, essSuppRes, essSkippedRes, apostilaPrintRes, secoesRes, condContagemRes] = await Promise.all([
    supabase.rpc('admin_get_site_analytics', { p_site: 'johrei', days_back: days }),
    fetchAll(() => supabase.from('site_events').select('props,created_at').eq('site','johrei').eq('event_type','pageview').gte('created_at', since)),
    // Culto Mensal: aberturas. Fetcha todos os cta de johrei e
    // filtra client-side por props.label — evita depender da sintaxe
    // de JSON path do PostgREST, que varia entre versões.
    fetchAll(() => supabase.from('site_events')
      .select('anon_id,session_id,props,created_at')
      .eq('site','johrei')
      .eq('event_type','cta')
      .gte('created_at', since)),
    // Culto Mensal: heartbeats enquanto o modal estava aberto (dwell time)
    fetchAll(() => supabase.from('site_events')
      .select('session_id,props,created_at')
      .eq('site','johrei')
      .eq('event_type','heartbeat')
      .ilike('path','%modal=culto-mensal%')
      .gte('created_at', since)),
    // Culto Mensal: eventos de áudio (play/pause/ended)
    fetchAll(() => supabase.from('site_events')
      .select('event_type,session_id,anon_id,props,created_at')
      .eq('site','johrei')
      .in('event_type', ['audio_play','audio_pause','audio_ended'])
      .gte('created_at', since)),
    // Culto Mensal: downloads (ZIP com PDF + MP3)
    fetchAll(() => supabase.from('site_events')
      .select('anon_id,session_id,props,created_at')
      .eq('site','johrei')
      .eq('event_type','download_zip')
      .gte('created_at', since)),
    // Essência: modal de boas-vindas exibido
    fetchAll(() => supabase.from('site_events')
      .select('anon_id,props')
      .eq('site','johrei')
      .eq('event_type','essencia_shown')
      .gte('created_at', since)),
    // Essência: usuário marcou "não exibir mais"
    fetchAll(() => supabase.from('site_events')
      .select('anon_id,props')
      .eq('site','johrei')
      .eq('event_type','essencia_suppressed')
      .gte('created_at', since)),
    // Essência: visita chegou com modal já suprimido (não exibiu)
    fetchAll(() => supabase.from('site_events')
      .select('anon_id,props')
      .eq('site','johrei')
      .eq('event_type','essencia_skipped')
      .gte('created_at', since)),
    // Apostila: impressões
    fetchAll(() => supabase.from('site_events')
      .select('anon_id,props,created_at')
      .eq('site','johrei')
      .eq('event_type','apostila_print')
      .gte('created_at', since)),
    // Acessos por aba: uma linha por visita, só do site novo em diante.
    // (Pontos focais reusam o fetch de cta acima — cmOpensRes — filtrando
    // client-side por props.label === 'focal_point'.)
    supabase.rpc('admin_guia_visitas_atualizar').then(() => fetchAll(() => supabase.from('guia_visitas')
      .select('anon_id,secoes')
      .gte('inicio', secoesDesde)
      .order('inicio').order('session_id'), null)),
    // Condições consultadas: soma por dia e condição, SEM identificador de
    // aparelho ou visita (guia_do_johrei: supabase/migrations/guia_condicao_contagem.sql).
    fetchAll(() => supabase.from('guia_condicao_contagem')
      .select('dia,condicao,origem,consultas')
      .gte('dia', condDesde)
      .order('dia').order('condicao').order('origem'), null)
  ]);

  if (rpcRes.error) {
    const msg = /Not authorized|42501/i.test(rpcRes.error.message)
      ? 'Sem permissão de admin para ver esta seção.'
      : `Erro: ${_escHtml(rpcRes.error.message)}`;
    dash.innerHTML = `<div class="loading" style="color:#e05252;">${msg}</div>`;
    return;
  }

  const data = rpcRes.data;
  const raw = rawRes.data || [];
  const t = data.totals || {};
  const daily = data.daily || [];
  const refs = (data.top_referrers || []).filter(r => {
    const ref = (r.referrer || '').toLowerCase();
    return !ref.startsWith('localhost') && !ref.startsWith('127.') && !ref.startsWith('0.0.0.0');
  });
  const eng = data.engagement || {};
  const items = data.top_items || [];

  console.log('[jr-analytics] totals:', t, 'daily.length:', daily.length, 'daily[0..2]:', daily.slice(0, 3));

  if (genAt) genAt.textContent = `Atualizado em ${new Date(data.generated_at).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}`;

  if (!(t.all_time_visits > 0)) {
    dash.innerHTML = '<div class="loading">Ainda não há visitas registradas.</div>';
    return;
  }

  // ── Aggregate extra fields ──────────────────────────────────
  const devices = { Mobile: 0, Tablet: 0, Desktop: 0 };
  const langMap = {};
  const hours = new Array(24).fill(0);

  raw.forEach(r => {
    const p = r.props || {};
    const w = parseInt((p.viewport || '').split('x')[0], 10);
    if (w > 0) {
      if (w < 768) devices.Mobile++;
      else if (w < 1024) devices.Tablet++;
      else devices.Desktop++;
    }
    const l = ((p.lang || '').split('-')[0].toLowerCase()) || '?';
    langMap[l] = (langMap[l] || 0) + 1;
    hours[(new Date(r.created_at).getUTCHours() + 24 - 3) % 24]++; // hora de São Paulo (UTC-3 fixo)
  });

  const deviceTotal = Object.values(devices).reduce((a, b) => a + b, 0) || 1;
  const topLangs = Object.entries(langMap).sort((a, b) => b[1] - a[1]).slice(0, 6);
  const langTotal = topLangs.reduce((s, e) => s + e[1], 0) || 1;
  const hourMax = Math.max(...hours, 1);

  // ── Culto Mensal aggregates ─────────────────────────────────
  // Registro de versões (fronteiras por publicação) separa a gravação ATUAL da
  // anterior. Bucket público guia-data; se faltar/der erro → cmCutoffMs = null =
  // sem split (comporta como antes, todo o período). Reseta a cada culto novo.
  let cmVersions = [];
  try {
    const vr = await fetch(`https://succhmnbajvbpmoqrktq.supabase.co/storage/v1/object/public/guia-data/culto_mensal_versions.json?t=${Date.now()}`);
    if (vr.ok) cmVersions = await vr.json();
  } catch (e) { /* sem registro → sem split */ }
  cmVersions = (Array.isArray(cmVersions) ? cmVersions : []).slice()
    .sort((a, b) => new Date(a.published_at) - new Date(b.published_at));
  const cmLatest = cmVersions[cmVersions.length - 1] || null;
  const cmPrev   = cmVersions[cmVersions.length - 2] || null;
  const cmCutoffMs    = cmLatest ? new Date(cmLatest.published_at).getTime() : null;
  const cmPrevStartMs = cmPrev   ? new Date(cmPrev.published_at).getTime()   : null;
  const cmInCurrent = r => cmCutoffMs == null || (r.created_at && new Date(r.created_at).getTime() >= cmCutoffMs);
  const cmInPrev = r => cmCutoffMs != null && r.created_at && new Date(r.created_at).getTime() < cmCutoffMs
    && (cmPrevStartMs == null || new Date(r.created_at).getTime() >= cmPrevStartMs);

  // Opens (cta label) e heartbeats do período; depois fatia a gravação ATUAL.
  const cmOpensAll = (cmOpensRes.data || []).filter(r => (r.props || {}).label === 'culto_mensal_open');
  const cmOpens = cmOpensAll.filter(cmInCurrent);
  const cmHeartbeats = (cmHeartbeatsRes.data || []).filter(cmInCurrent);
  // Discriminador entre os áudios do Guia, via props.audio (string definida nos
  // players: orientacao-dirigente.js e culto-mensal.js variante especial). Eventos
  // antigos do Culto Mensal não têm props.audio → caem no Mensal (filtro !==), sem
  // regressão. O Mensal exclui Dirigente, Especial E Finados pra não inflar com eles.
  // Finados ainda não tem card próprio: só não pode cair no Mensal.
  const DIR_AUDIO_KEY = 'orientacao_dirigente_1983';
  const ESP_AUDIO_KEY = 'culto_especial';
  const FIN_AUDIO_KEY = 'culto_finados';
  const cmAudioAll = cmAudioRes.data || [];
  const cmAudioMensal = cmAudioAll.filter(r => { const a = (r.props || {}).audio; return a !== DIR_AUDIO_KEY && a !== ESP_AUDIO_KEY && a !== FIN_AUDIO_KEY; });
  const cmAudio  = cmAudioMensal.filter(cmInCurrent);
  const dirAudio = cmAudioAll.filter(r => (r.props || {}).audio === DIR_AUDIO_KEY);

  console.log('[jr-culto-mensal]', {
    opens: cmOpens.length,
    ctaTotal: (cmOpensRes.data || []).length,
    heartbeats: cmHeartbeats.length,
    audio: cmAudio.length,
    errs: {
      opens: cmOpensRes.error?.message,
      hb: cmHeartbeatsRes.error?.message,
      audio: cmAudioRes.error?.message
    }
  });

  const cmOpenCount = cmOpens.length;
  const cmOpenUniques = new Set(cmOpens.map(r => r.anon_id)).size;

  // Dwell time: soma delta_seconds dos heartbeats no path do modal.
  // Por sessão (anon pode ter várias sessões); média é por sessão lida.
  const cmDwellBySession = {};
  cmHeartbeats.forEach(r => {
    const sec = Number((r.props || {}).delta_seconds) || 0;
    if (sec <= 0) return;
    cmDwellBySession[r.session_id] = (cmDwellBySession[r.session_id] || 0) + sec;
  });
  const cmSessionsRead = Object.keys(cmDwellBySession).length;
  const cmTotalDwell = Object.values(cmDwellBySession).reduce((a, b) => a + b, 0);
  const cmAvgDwell = cmSessionsRead ? cmTotalDwell / cmSessionsRead : 0;

  // Áudio: tocaram = sessões com pelo menos um audio_play.
  // Escuta máxima por sessão = maior total_played_seconds visto em
  // audio_pause/audio_ended. audio_play não traz total_played.
  const cmPlayedBySession = {};
  const cmDurBySession = {};   // duração do áudio vista na sessão (p/ capar re-escutas)
  const cmPlaySessions = new Set();
  const cmPlayAnons = new Set();
  let cmCompletedCount = 0;
  const cmCompletedByAnon = {};
  // Só conta 'audio_ended' como escuta completa se a maior parte do áudio foi
  // de fato ouvida. Sem isso, um navegador que dispara 'ended' em rajada
  // (arrastar a barra até o fim, ou bug de browser) inflava a contagem — ex.:
  // em 2026-06 o anon 04f7… gerou 99 de 148 "completas" com <50% ouvido e
  // ended(99) >> play(18). Eventos sem duration_seconds são mantidos (não dá
  // pra aferir; melhor não descartar dados legítimos antigos).
  const CM_COMPLETE_MIN_RATIO = 0.8;
  cmAudio.forEach(r => {
    if (r.event_type === 'audio_play') {
      cmPlaySessions.add(r.session_id);
      cmPlayAnons.add(r.anon_id);
      return;
    }
    const total = Number((r.props || {}).total_played_seconds) || 0;
    const prev = cmPlayedBySession[r.session_id] || 0;
    if (total > prev) cmPlayedBySession[r.session_id] = total;
    const durSeen = Number((r.props || {}).duration_seconds) || 0;
    if (durSeen > (cmDurBySession[r.session_id] || 0)) cmDurBySession[r.session_id] = durSeen;
    if (r.event_type === 'audio_ended') {
      const dur = Number((r.props || {}).duration_seconds) || 0;
      if (dur && total < dur * CM_COMPLETE_MIN_RATIO) return; // ouviu pouco: não é escuta completa
      cmCompletedCount++;
      cmCompletedByAnon[r.anon_id] = (cmCompletedByAnon[r.anon_id] || 0) + 1;
    }
  });
  const cmAudioSessions = cmPlaySessions.size;
  const cmCompletedCounts = Object.values(cmCompletedByAnon);
  const cmCompletedUniques = cmCompletedCounts.length;
  const cmComp1x     = cmCompletedCounts.filter(n => n === 1).length;
  const cmComp2to5   = cmCompletedCounts.filter(n => n >= 2 && n <= 5).length;
  const cmComp6plus  = cmCompletedCounts.filter(n => n >= 6).length;
  const cmComp6plusListens = cmCompletedCounts.filter(n => n >= 6).reduce((a, b) => a + b, 0);
  const cmComp6plusPct = cmCompletedCount ? Math.round(cmComp6plusListens / cmCompletedCount * 100) : 0;
  // Média sobre as sessões que TÊM tempo medido (pause/ended) — dividir o
  // somatório delas pela contagem de sessões com play (conjuntos diferentes)
  // inflava a média. total_played acumula RE-ESCUTAS, então o tempo de cada
  // sessão é CAPADO na duração do áudio daquela sessão ("quanto do áudio foi
  // ouvido", teto 100%) — sem o cap a manchete marcava 112% e parecia bug.
  // duration_seconds vem nos eventos; fallback = qualquer duração válida.
  const cmDuration = Number(cmAudio.find(r => (r.props || {}).duration_seconds)?.props?.duration_seconds) || 0;
  const cmMeasuredTotals = Object.entries(cmPlayedBySession).map(([sid, total]) => {
    const dur = cmDurBySession[sid] || cmDuration || 0;
    return dur ? Math.min(total, dur) : total;
  });
  const cmAvgListenedSec = cmMeasuredTotals.length
    ? cmMeasuredTotals.reduce((a, b) => a + b, 0) / cmMeasuredTotals.length
    : 0;
  const cmMedianListenedSec = cmMeasuredTotals.length
    ? [...cmMeasuredTotals].sort((a, b) => a - b)[Math.floor(cmMeasuredTotals.length / 2)]
    : 0;
  const cmAvgListenedPct = cmDuration ? Math.round((cmAvgListenedSec / cmDuration) * 100) : null;
  const cmMedianListenedPct = cmDuration ? Math.round((cmMedianListenedSec / cmDuration) * 100) : null;

  // Downloads do ZIP (PDF + MP3) — 1 evento por clique no botão "Baixar".
  // Exclui os do Especial e de Finados (mesmo event_type download_zip, separados por props.audio).
  const cmDownloadsMensal = (cmDownloadsRes.data || []).filter(r => { const a = (r.props || {}).audio; return a !== ESP_AUDIO_KEY && a !== FIN_AUDIO_KEY; });
  const cmDownloads = cmDownloadsMensal.filter(cmInCurrent);
  const cmDownloadCount = cmDownloads.length;
  const cmDownloadUniques = new Set(cmDownloads.map(r => r.anon_id)).size;

  // Histórico por gravação: fatia os eventos do período pela janela de cada versão
  // do registro (cada culto = [published_at[i], published_at[i+1])).
  function cmStatsWindow(startMs, endMs) {
    const inW = r => {
      if (!r.created_at) return false;
      const t = new Date(r.created_at).getTime();
      return t >= startMs && (endMs == null || t < endMs);
    };
    const plays = new Set();
    let completed = 0;
    cmAudioMensal.filter(inW).forEach(r => {
      if (r.event_type === 'audio_play') { plays.add(r.session_id); return; }
      if (r.event_type === 'audio_ended') {
        const total = Number((r.props || {}).total_played_seconds) || 0;
        const dur = Number((r.props || {}).duration_seconds) || 0;
        if (dur && total < dur * CM_COMPLETE_MIN_RATIO) return;
        completed++;
      }
    });
    return {
      opens: cmOpensAll.filter(inW).length,
      sessions: plays.size,
      completed,
      downloads: cmDownloadsMensal.filter(inW).length
    };
  }
  const cmHistory = cmVersions.map((v, i) => {
    const startMs = new Date(v.published_at).getTime();
    const endMs = i + 1 < cmVersions.length ? new Date(cmVersions[i + 1].published_at).getTime() : null;
    return Object.assign({ title: v.title }, cmStatsWindow(startMs, endMs));
  }).reverse(); // mais recente primeiro
  const cmHasHistory = cmCutoffMs != null && cmHistory.length > 0;

  // ── Orientação do Dirigente Espiritual (áudio só-player) ────
  // Mesmo modelo do Culto, mas só pra dirAudio. Abrir/baixar são cta no Guia
  // (data-track) e reusam cmOpensRes — labels orientacao_dirigente_open/_download.
  const dirOpens = (cmOpensRes.data || []).filter(r => (r.props || {}).label === 'orientacao_dirigente_open');
  const dirOpenCount = dirOpens.length;
  const dirOpenUniques = new Set(dirOpens.map(r => r.anon_id)).size;
  const dirDownloads = (cmOpensRes.data || []).filter(r => (r.props || {}).label === 'orientacao_dirigente_download');
  const dirDownloadCount = dirDownloads.length;
  const dirDownloadUniques = new Set(dirDownloads.map(r => r.anon_id)).size;

  const dirPlayedBySession = {};
  const dirDurBySession = {};
  const dirPlaySessions = new Set();
  let dirCompletedCount = 0;
  const dirCompletedByAnon = {};
  dirAudio.forEach(r => {
    if (r.event_type === 'audio_play') { dirPlaySessions.add(r.session_id); return; }
    const total = Number((r.props || {}).total_played_seconds) || 0;
    const prev = dirPlayedBySession[r.session_id] || 0;
    if (total > prev) dirPlayedBySession[r.session_id] = total;
    const durSeen = Number((r.props || {}).duration_seconds) || 0;
    if (durSeen > (dirDurBySession[r.session_id] || 0)) dirDurBySession[r.session_id] = durSeen;
    if (r.event_type === 'audio_ended') {
      const dur = Number((r.props || {}).duration_seconds) || 0;
      if (dur && total < dur * CM_COMPLETE_MIN_RATIO) return; // ouviu pouco: não conta
      dirCompletedCount++;
      dirCompletedByAnon[r.anon_id] = (dirCompletedByAnon[r.anon_id] || 0) + 1;
    }
  });
  const dirAudioSessions = dirPlaySessions.size;
  const dirPlayCount = dirAudio.filter(r => r.event_type === 'audio_play').length; // total bruto de plays
  const dirCompletedUniques = Object.keys(dirCompletedByAnon).length;
  // Tempo por sessão capado na duração (re-escutas contam como 100%).
  const dirDuration = Number(dirAudio.find(r => (r.props || {}).duration_seconds)?.props?.duration_seconds) || 0;
  const dirMeasuredTotals = Object.entries(dirPlayedBySession).map(([sid, total]) => {
    const dur = dirDurBySession[sid] || dirDuration || 0;
    return dur ? Math.min(total, dur) : total;
  });
  const dirAvgListenedSec = dirMeasuredTotals.length
    ? dirMeasuredTotals.reduce((a, b) => a + b, 0) / dirMeasuredTotals.length
    : 0;
  const dirMedianListenedSec = dirMeasuredTotals.length
    ? [...dirMeasuredTotals].sort((a, b) => a - b)[Math.floor(dirMeasuredTotals.length / 2)]
    : 0;
  const dirAvgListenedPct = dirDuration ? Math.round((dirAvgListenedSec / dirDuration) * 100) : null;
  const dirMedianListenedPct = dirDuration ? Math.round((dirMedianListenedSec / dirDuration) * 100) : null;

  // ── Cultos avulsos com transcrição (karaokê): Paraíso Terrestre e Finados ──
  // Mesmo modelo do Mensal/Dirigente. Abrir = cta com o label do item do menu;
  // escuta = audio_play/pause/ended com props.audio === audioKey; download =
  // download_zip com o mesmo props.audio (PDF + MP3). Para um novo culto avulso,
  // basta mais uma chamada aqui e um oneOffCultoBlock() no render.
  function oneOffCultoStats(openLabel, audioKey) {
    const opens = (cmOpensRes.data || []).filter(r => (r.props || {}).label === openLabel);
    const downloads = (cmDownloadsRes.data || []).filter(r => (r.props || {}).audio === audioKey);
    const audio = cmAudioAll.filter(r => (r.props || {}).audio === audioKey);

    const playedBySession = {};
    const durBySession = {};
    const playSessions = new Set();
    let completedCount = 0;
    const completedByAnon = {};
    audio.forEach(r => {
      if (r.event_type === 'audio_play') { playSessions.add(r.session_id); return; }
      const total = Number((r.props || {}).total_played_seconds) || 0;
      const prev = playedBySession[r.session_id] || 0;
      if (total > prev) playedBySession[r.session_id] = total;
      const durSeen = Number((r.props || {}).duration_seconds) || 0;
      if (durSeen > (durBySession[r.session_id] || 0)) durBySession[r.session_id] = durSeen;
      if (r.event_type === 'audio_ended') {
        const dur = Number((r.props || {}).duration_seconds) || 0;
        if (dur && total < dur * CM_COMPLETE_MIN_RATIO) return; // ouviu pouco: não conta
        completedCount++;
        completedByAnon[r.anon_id] = (completedByAnon[r.anon_id] || 0) + 1;
      }
    });
    // Tempo por sessão capado na duração (re-escutas contam como 100%).
    const duration = Number(audio.find(r => (r.props || {}).duration_seconds)?.props?.duration_seconds) || 0;
    const measured = Object.entries(playedBySession).map(([sid, total]) => {
      const dur = durBySession[sid] || duration || 0;
      return dur ? Math.min(total, dur) : total;
    });
    const avgListenedSec = measured.length ? measured.reduce((a, b) => a + b, 0) / measured.length : 0;
    const medianListenedSec = measured.length
      ? [...measured].sort((a, b) => a - b)[Math.floor(measured.length / 2)]
      : 0;
    return {
      openCount: opens.length,
      openUniques: new Set(opens.map(r => r.anon_id)).size,
      downloadCount: downloads.length,
      downloadUniques: new Set(downloads.map(r => r.anon_id)).size,
      playCount: audio.filter(r => r.event_type === 'audio_play').length,
      audioSessions: playSessions.size,
      completedCount,
      completedUniques: Object.keys(completedByAnon).length,
      avgListenedSec,
      medianListenedSec,
      avgListenedPct: duration ? Math.round((avgListenedSec / duration) * 100) : null,
      medianListenedPct: duration ? Math.round((medianListenedSec / duration) * 100) : null,
    };
  }
  const esp = oneOffCultoStats('culto_especial_open', ESP_AUDIO_KEY);
  const fin = oneOffCultoStats('culto_finados_open', FIN_AUDIO_KEY);

  // ── Helpers ─────────────────────────────────────────────────
  // Rótulo do período dos cards de gravação (lidos de site_events bruto). O início
  // real é o MAIS TARDE entre: o início do filtro; o limite de retenção (a
  // site_events_retention apaga eventos > 90 dias e guarda só totais diários por
  // tipo, sem props — então não dá pra separar por gravação); e quando a gravação
  // entrou no ar. Se esse início cai dentro do filtro, mostra "desde dd/mm/aaaa";
  // senão, o nº de dias do filtro. (Margem de 1h: o filtro de 90 dias e a
  // retenção caem praticamente no mesmo instante.)
  const RAW_RETENTION_MS = 90 * 86400000;
  const periodStartMs = new Date(since).getTime();
  const periodLabel = liveSinceMs => {
    const startMs = Math.max(periodStartMs, Date.now() - RAW_RETENTION_MS, liveSinceMs ?? -Infinity);
    return startMs > periodStartMs + 3600000
      ? `desde ${new Date(startMs).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })}`
      : `${data.days_back}d`;
  };
  const esc = s => String(s ?? '').replace(/[<>&"']/g, c => ({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&#39;'}[c]));
  const card = (v, label, uniques) => `<div class="jr-card">
    <div class="v">${(Number(v) || 0).toLocaleString('pt-BR')}</div>
    <div class="s">${label}</div>
    ${uniques != null ? `<div class="u">${(Number(uniques) || 0).toLocaleString('pt-BR')} únicos</div>` : ''}
  </div>`;
  const engCard = (v, label, suffix, sub) => `<div class="jr-card">
    <div class="v">${v == null ? '—' : (typeof v === 'number' ? v.toLocaleString('pt-BR') : esc(v))}${suffix || ''}</div>
    <div class="s">${label}</div>
    ${sub ? `<div class="u">${sub}</div>` : ''}
  </div>`;
  const fmtTime = s => {
    const n = Number(s);
    if (!n || n <= 0) return '0s';
    if (n < 60) return `${Math.round(n)}s`;
    const m = Math.floor(n / 60), sec = Math.round(n % 60);
    return sec ? `${m}m ${sec}s` : `${m}m`;
  };
  const tbl = (rows, keyCol, valCol) => {
    if (!rows.length) return '<div class="loading">Sem dados.</div>';
    return `<table><thead><tr><th>${keyCol === 'path' ? 'Caminho' : 'Origem'}</th><th style="text-align:right;">Visitas</th></tr></thead><tbody>${
      rows.map(r => `<tr><td class="ell">${esc(r[keyCol])}</td><td class="num">${(r[valCol]??0).toLocaleString('pt-BR')}</td></tr>`).join('')
    }</tbody></table>`;
  };
  // Slug "a-ordem-do-johrei" → "A ordem do johrei". Slug original fica no title pra debugging.
  const prettySlug = s => {
    const str = String(s || '').replace(/[-_]+/g, ' ').trim();
    return str ? str.charAt(0).toUpperCase() + str.slice(1) : '(sem título)';
  };
  const itemsTbl = items.length
    ? `<table><thead><tr><th>Ensinamento</th><th style="text-align:right;">Visitas</th></tr></thead><tbody>${
        items.map(it => `<tr><td class="ell" title="${esc(it.item)}">${esc(prettySlug(it.item))}</td><td class="num">${(it.visits??0).toLocaleString('pt-BR')}</td></tr>`).join('')
      }</tbody></table>`
    : '<div class="loading">Sem dados ainda. (Aguardando primeiras navegações com tracking SPA ativo.)</div>';

  // Dispositivos bar
  const deviceColors = { Mobile: '#34c759', Tablet: '#007aff', Desktop: '#b8860b' };
  const deviceBars = Object.entries(devices).map(([name, n]) => {
    const pct = Math.round(n / deviceTotal * 100);
    return `<div style="margin-bottom:10px;">
      <div style="display:flex;justify-content:space-between;font-size:.78rem;margin-bottom:3px;">
        <span>${name}</span><span style="color:${deviceColors[name]};font-weight:600;">${pct}% <span style="color:var(--text-muted);font-weight:400;">(${n})</span></span>
      </div>
      <div style="height:7px;background:var(--border);border-radius:4px;overflow:hidden;">
        <div style="height:100%;width:${pct}%;background:${deviceColors[name]};border-radius:4px;transition:width .4s;"></div>
      </div>
    </div>`;
  }).join('');

  // Idiomas pills
  const langPills = topLangs.map(([l, n]) => {
    const pct = Math.round(n / langTotal * 100);
    return `<div style="display:flex;align-items:center;gap:8px;margin-bottom:8px;">
      <span style="font-size:.82rem;min-width:32px;font-weight:600;">${esc(l)}</span>
      <div style="flex:1;height:7px;background:var(--border);border-radius:4px;overflow:hidden;">
        <div style="height:100%;width:${pct}%;background:var(--accent);border-radius:4px;"></div>
      </div>
      <span style="font-size:.75rem;color:var(--text-muted);min-width:36px;text-align:right;">${pct}%</span>
    </div>`;
  }).join('');

  // Horário sparkline (SVG)
  const bw = 16, gap = 2, svgW = 24 * (bw + gap), svgH = 56;
  const hourBars = hours.map((v, h) => {
    const bh = Math.round((v / hourMax) * svgH);
    const x = h * (bw + gap);
    const isNight = h < 6 || h >= 22;
    return `<rect x="${x}" y="${svgH - bh}" width="${bw}" height="${bh}" rx="2" fill="${isNight ? '#6b7280' : 'var(--accent)'}" opacity="${v === 0 ? 0.15 : 0.85}"/>
      <title>${h}h: ${v} visita${v !== 1 ? 's' : ''}</title>`;
  }).join('');
  const hourPeakIdx = hours.indexOf(Math.max(...hours));
  const hourSvg = `<svg viewBox="0 0 ${svgW} ${svgH}" width="100%" height="${svgH}" style="margin-top:10px;">${hourBars}</svg>
    <div style="display:flex;justify-content:space-between;font-size:.68rem;color:var(--text-muted);margin-top:3px;"><span>0h</span><span>6h</span><span>12h</span><span>18h</span><span>23h</span></div>
    <p style="font-size:.78rem;color:var(--text-muted);margin:6px 0 0;">Pico: <strong>${hourPeakIdx}h</strong> (${hours[hourPeakIdx]} visitas)</p>`;

  // ── Apostila (impressões) ─────────────────────────────────
  const apRows = apostilaPrintRes.data || [];
  const apPrintCount = apRows.length;
  const apUniques = new Set(apRows.map(r => r.anon_id)).size;
  const apTotalArticles = apRows.reduce((s, r) => s + (Number(r.props?.items_count) || 0), 0);
  const apArticleFreq = {};
  apRows.forEach(r => {
    const ids = (r.props?.items || '').split(',').filter(Boolean);
    ids.forEach(id => { apArticleFreq[id] = (apArticleFreq[id] || 0) + 1; });
  });
  const apTopArticles = Object.entries(apArticleFreq).sort((a, b) => b[1] - a[1]).slice(0, 10);
  const apTopRows = apTopArticles.map(([id, n]) => {
    const slug = id.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
    return `<tr><td class="ell" title="${esc(id)}">${esc(slug)}</td><td class="num">${n}</td></tr>`;
  }).join('') || '<tr><td colspan="2" style="color:var(--text-muted);">Sem dados ainda.</td></tr>';
  const apBlock = `
    <div class="jr-chart-wrap" style="margin-bottom:24px;">
      <h3>🖨️ Apostila — Impressões (${data.days_back}d)</h3>
      <div class="jr-cards" style="margin-bottom:0;">
        ${card(apPrintCount, 'Impressões', apUniques)}
        ${engCard(apTotalArticles, 'Artigos impressos')}
        ${engCard(apPrintCount > 0 ? (apTotalArticles / apPrintCount).toFixed(1) : '—', 'Artigos / impressão')}
      </div>
      <div style="margin-top:16px;">
        <table style="width:100%;border-collapse:collapse;font-size:.85rem;">
          <thead><tr><th style="text-align:left;font-size:.65rem;text-transform:uppercase;letter-spacing:.1em;color:var(--text-muted);padding:6px 12px 6px 0;border-bottom:1px solid var(--border);font-weight:500;">Artigo</th><th style="text-align:right;font-size:.65rem;text-transform:uppercase;letter-spacing:.1em;color:var(--text-muted);padding:6px 0 6px 0;border-bottom:1px solid var(--border);font-weight:500;">Vezes</th></tr></thead>
          <tbody>${apTopRows}</tbody>
        </table>
      </div>
    </div>`;

  // Bloco de Culto Mensal: sempre renderiza (mesmo zerado) pra ficar
  // explícito que o tracking está ativo e que estamos esperando dados.
  const cmHasData = cmOpenCount > 0 || cmAudioSessions > 0 || cmSessionsRead > 0 || cmDownloadCount > 0;
  const cmBlock = `
    <div class="jr-chart-wrap" style="margin-bottom:24px;">
      <h3>📖 Orientação do Culto Mensal${cmCutoffMs != null ? ' · gravação atual' : ''} (${periodLabel(cmCutoffMs)})</h3>
      <div class="jr-cards" style="margin-bottom:0;">
        ${card(cmOpenCount, 'Aberturas', cmOpenUniques)}
        ${engCard(cmAvgDwell > 0 ? fmtTime(cmAvgDwell) : '—', 'Permanência média')}
        ${engCard(cmAudioSessions, 'Sessões que ouviram')}
        ${engCard(cmAvgListenedSec > 0 ? fmtTime(cmAvgListenedSec) : '—',
          'Escuta média' + (cmAvgListenedPct != null && cmAvgListenedPct > 0 ? ` (${cmAvgListenedPct}%)` : ''),
          null,
          cmMedianListenedSec > 0 ? `mediana ${fmtTime(cmMedianListenedSec)}${cmMedianListenedPct != null ? ` (${cmMedianListenedPct}%)` : ''}` : null)}
        ${card(cmCompletedCount, 'Escutas completas', cmCompletedUniques)}
        ${card(cmDownloadCount, 'Downloads (ZIP)', cmDownloadUniques)}
      </div>
      ${cmHasHistory ? `<div style="margin-top:14px;overflow-x:auto;">
        <table style="width:100%;border-collapse:collapse;font-size:.74rem;">
          <thead><tr style="color:var(--text-muted);text-align:left;">
            <th style="padding:5px 8px;">Gravação</th>
            <th style="padding:5px 8px;text-align:right;">Aberturas</th>
            <th style="padding:5px 8px;text-align:right;">Sessões</th>
            <th style="padding:5px 8px;text-align:right;">Completas</th>
            <th style="padding:5px 8px;text-align:right;">Downloads</th>
          </tr></thead>
          <tbody>${cmHistory.map((h, i) => `<tr style="border-top:1px solid var(--border);${i === 0 ? 'font-weight:600;' : ''}">
            <td style="padding:5px 8px;">${esc(h.title)}${i === 0 ? ' <span style="color:var(--accent);">· atual</span>' : ''}</td>
            <td style="padding:5px 8px;text-align:right;">${h.opens}</td>
            <td style="padding:5px 8px;text-align:right;">${h.sessions}</td>
            <td style="padding:5px 8px;text-align:right;">${h.completed}</td>
            <td style="padding:5px 8px;text-align:right;">${h.downloads}</td>
          </tr>`).join('')}</tbody>
        </table>
        <p style="font-size:.68rem;color:var(--text-muted);margin:6px 0 0;">Histórico por gravação. Meses fora do período selecionado aparecem parciais — escolha "1 ano" acima pra ver completo.</p>
      </div>` : ''}
      ${cmCompletedUniques > 0 ? `<p style="font-size:.74rem;color:var(--text);margin:14px 0 0;">Das <strong>${cmCompletedUniques}</strong> pessoa(s) que ouviram até o fim: <strong>${cmComp1x}</strong> ouviram 1×, <strong>${cmComp2to5}</strong> voltaram (2–5×), <strong>${cmComp6plus}</strong> recorrente(s) (6+×)${cmComp6plus > 0 ? ` — que concentram <strong>${cmComp6plusListens}</strong> das <strong>${cmCompletedCount}</strong> escutas (${cmComp6plusPct}%)` : ''}.</p>` : ''}
      <p style="font-size:.72rem;color:var(--text-muted);margin:14px 0 0;">
        ${cmHasData
          ? `Permanência captada via heartbeats (granularidade ~30s, leituras curtas podem não aparecer). Escuta média = média do total ouvido por sessão com tempo medido, capado na duração do áudio (quem deixa repetindo conta como 100%, não mais). Escutas completas = áudio ouvido até o fim (conta repetições, por isso pode passar de "sessões que ouviram"). Downloads = cliques no botão "Baixar" que geraram o ZIP com PDF + MP3.`
          : 'Sem dados ainda no período selecionado. Confirme que o tracking foi deployado em <code>guia_johrei</code> e que alguém abriu o modal.'}
      </p>
    </div>`;

  // Bloco da Orientação do Dirigente Espiritual: sempre renderiza (mesmo zerado).
  const dirHasData = dirOpenCount > 0 || dirAudioSessions > 0 || dirDownloadCount > 0;
  const dirBlock = `
    <div class="jr-chart-wrap" style="margin-bottom:24px;">
      <h3>🎧 Orientação do Dirigente Espiritual · 14/04/1983 (${periodLabel(null)})</h3>
      <div class="jr-cards" style="margin-bottom:0;">
        ${card(dirOpenCount, 'Aberturas', dirOpenUniques)}
        ${engCard(dirPlayCount, 'Plays')}
        ${engCard(dirAudioSessions, 'Sessões que ouviram')}
        ${engCard(dirAvgListenedSec > 0 ? fmtTime(dirAvgListenedSec) : '—',
          'Escuta média' + (dirAvgListenedPct != null && dirAvgListenedPct > 0 ? ` (${dirAvgListenedPct}%)` : ''),
          null,
          dirMedianListenedSec > 0 ? `mediana ${fmtTime(dirMedianListenedSec)}${dirMedianListenedPct != null ? ` (${dirMedianListenedPct}%)` : ''}` : null)}
        ${card(dirCompletedCount, 'Escutas completas', dirCompletedUniques)}
        ${card(dirDownloadCount, 'Downloads (MP3)', dirDownloadUniques)}
      </div>
      <p style="font-size:.72rem;color:var(--text-muted);margin:14px 0 0;">
        ${dirHasData
          ? 'Áudio só-player (sem transcrição). Aberturas = cliques no item do menu. Sessões que ouviram = apertaram play. Escuta média = total ouvido por sessão. Escutas completas = ouviu ≥80% até o fim. Downloads = cliques em "Baixar áudio".'
          : 'Sem dados ainda no período. Confirme que o tracking (guia_johrei) e este painel (caminho) foram deployados e que alguém abriu o áudio pelo menu "Orientações".'}
      </p>
    </div>`;

  // Blocos dos cultos avulsos com transcrição: sempre renderizam.
  // liveSinceMs = quando o culto entrou no ar (meio-dia UTC, pra data não virar
  // a véspera no fuso de Brasília).
  function oneOffCultoBlock(s, heading, liveSinceMs, emptyNote) {
    const hasData = s.openCount > 0 || s.audioSessions > 0 || s.downloadCount > 0;
    return `
    <div class="jr-chart-wrap" style="margin-bottom:24px;">
      <h3>${heading} (${periodLabel(liveSinceMs)})</h3>
      <div class="jr-cards" style="margin-bottom:0;">
        ${card(s.openCount, 'Aberturas', s.openUniques)}
        ${engCard(s.playCount, 'Plays')}
        ${engCard(s.audioSessions, 'Sessões que ouviram')}
        ${engCard(s.avgListenedSec > 0 ? fmtTime(s.avgListenedSec) : '—',
          'Escuta média' + (s.avgListenedPct != null && s.avgListenedPct > 0 ? ` (${s.avgListenedPct}%)` : ''),
          null,
          s.medianListenedSec > 0 ? `mediana ${fmtTime(s.medianListenedSec)}${s.medianListenedPct != null ? ` (${s.medianListenedPct}%)` : ''}` : null)}
        ${card(s.completedCount, 'Escutas completas', s.completedUniques)}
        ${card(s.downloadCount, 'Downloads (ZIP)', s.downloadUniques)}
      </div>
      <p style="font-size:.72rem;color:var(--text-muted);margin:14px 0 0;">
        ${hasData
          ? 'Culto avulso com transcrição (karaokê). Aberturas = cliques no item do menu. Sessões que ouviram = apertaram play. Escuta média = total ouvido por sessão. Escutas completas = ouviu ≥80% até o fim. Downloads = "Baixar" (ZIP com PDF + MP3).'
          : emptyNote}
      </p>
    </div>`;
  }
  const finBlock = oneOffCultoBlock(fin, '🕯️ Culto de Finados · 02/11/2026', Date.UTC(2026, 10, 9, 12),
    'Sem dados ainda no período. A gravação entrou no ar em 09/11/2026, pelo menu "Orientações" do Guia.');
  const espBlock = oneOffCultoBlock(esp, '✨ Culto Paraíso Terrestre', Date.UTC(2026, 5, 16, 12),
    'Sem dados no período. Desde nov/2026 este culto não aparece mais no menu "Orientações", então novas aberturas não são esperadas.');

  // ── Essência (modal de boas-vindas) aggregates ──────────────
  const essShown = essShownRes.data || [];
  const essSupp = essSuppRes.data || [];
  const essSkipped = essSkippedRes.data || [];
  const essShownCount = essShown.length;
  const essShownUniques = new Set(essShown.map(r => r.anon_id)).size;
  const essSuppCount = essSupp.length;
  const essSuppUniques = new Set(essSupp.map(r => r.anon_id)).size;
  const essSkippedCount = essSkipped.length;
  const essSkippedUniques = new Set(essSkipped.map(r => r.anon_id)).size;
  const essSuppRate = essShownCount > 0
    ? Math.round((essSuppCount / essShownCount) * 100)
    : null;

  const essHasData = essShownCount > 0 || essSuppCount > 0 || essSkippedCount > 0;
  const essBlock = `
    <div class="jr-chart-wrap" style="margin-bottom:24px;">
      <h3>🪷 Essência — Modal de Boas-vindas (${data.days_back}d)</h3>
      <div class="jr-cards" style="margin-bottom:0;">
        ${card(essShownCount, 'Exibições', essShownUniques)}
        ${card(essSkippedCount, 'Já ocultaram', essSkippedUniques)}
        ${engCard(essSuppCount, '"Não mostrar mais"')}
        ${engCard(essSuppUniques, 'Únicos que suprimiram')}
        ${engCard(essSuppRate != null ? essSuppRate + '%' : '—', 'Taxa de supressão')}
      </div>
      <p style="font-size:.72rem;color:var(--text-muted);margin:14px 0 0;">
        ${essHasData
          ? 'Exibições = vezes que o modal apareceu. Já ocultaram = visitas que chegaram com o modal previamente suprimido. Supressão = quantas vezes o checkbox "Não exibir nas próximas visitas" foi marcado ao fechar.'
          : 'Sem dados ainda. Os eventos <code>essencia_shown</code>, <code>essencia_skipped</code> e <code>essencia_suppressed</code> aparecem quando o modal é exibido/oculto/suprimido no guia_johrei.'}
      </p>
    </div>`;

  // ── Acessos por aba: seções ESCOLHIDAS, só no site novo ─────────────
  // Até 16/12/2026 o Guia abria sempre em Fundamentos e cada entrada contava
  // como acesso a ela. guia_visitas já descarta a tela de entrada (Fundamentos
  // antes, Início agora); o histórico fica na aba "Antes e depois".
  const tabVisits = secoesRes.data || [];
  const tabAgg = {};
  tabVisits.forEach(r => (r.secoes || []).forEach(tab => {
    if (!tabAgg[tab]) tabAgg[tab] = { views: 0, anons: new Set() };
    tabAgg[tab].views++;
    tabAgg[tab].anons.add(r.anon_id);
  }));
  const tabRows = Object.entries(tabAgg)
    .map(([tab, a]) => ({ label: SECOES[tab] || prettySlug(tab), views: a.views, uniques: a.anons.size }))
    .sort((a, b) => b.views - a.views);
  const tabViewsMax = Math.max(...tabRows.map(r => r.views), 1);
  const tabBars = tabRows.map(r => {
    const pct = Math.round(r.views / tabViewsMax * 100);
    return `<div style="margin-bottom:11px;">
      <div style="display:flex;justify-content:space-between;font-size:.82rem;margin-bottom:3px;gap:8px;">
        <span class="ell">${esc(r.label)}</span>
        <span style="font-weight:600;white-space:nowrap;">${r.views.toLocaleString('pt-BR')} <span style="color:var(--text-muted);font-weight:400;">· ${r.uniques.toLocaleString('pt-BR')} únicos</span></span>
      </div>
      <div style="height:7px;background:var(--border);border-radius:4px;overflow:hidden;">
        <div style="height:100%;width:${pct}%;background:var(--accent);border-radius:4px;transition:width .4s;"></div>
      </div>
    </div>`;
  }).join('');
  const tabsBlock = `
    <div class="jr-chart-wrap" style="margin-bottom:24px;">
      <h3>📑 Acessos por aba (desde ${new Date(secoesDesde).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })})</h3>
      ${tabRows.length
        ? `<div style="margin-top:8px;">${tabBars}</div>
           <p style="font-size:.72rem;color:var(--text-muted);margin:12px 0 0;">Visitas em que a pessoa escolheu a seção, entre ${tabVisits.length.toLocaleString('pt-BR')} visitas ao site novo. A tela de entrada não conta. O site antigo está na aba “Antes e depois”.</p>`
        : `<div class="loading">${secoesRes.error ? 'Não foi possível ler as visitas: ' + esc(secoesRes.error.message) : 'Ninguém escolheu uma seção ainda no site novo.'}</div>`}
    </div>`;

  // ── Pontos focais consultados (cta com props.label='focal_point') ────
  // Reusa cmOpensRes (todos os cta de johrei) com um segundo filtro.
  const focalRows = (cmOpensRes.data || []).filter(r => (r.props || {}).label === 'focal_point');
  const focalCount = focalRows.length;
  const focalUniques = new Set(focalRows.map(r => r.anon_id)).size;
  // Quais condições: vêm da tabela de contagem anônima (soma por dia, sem
  // identificador). O evento `cta` acima não leva mais o nome da condição.
  // Se a tabela ainda não existir (SQL não rodado), cai no jeito antigo.
  const focalByCond = {};
  if (!condContagemRes.error) {
    (condContagemRes.data || []).forEach(r => {
      focalByCond[r.condicao] = (focalByCond[r.condicao] || 0) + (Number(r.consultas) || 0);
    });
  } else {
    focalRows.forEach(r => {
      const c = (r.props || {}).condicao;
      if (c) focalByCond[c] = (focalByCond[c] || 0) + 1;
    });
  }
  const focalCondCount = Object.keys(focalByCond).length;
  const focalTop = Object.entries(focalByCond).sort((a, b) => b[1] - a[1]).slice(0, 15);
  const focalTopRows = focalTop.map(([c, n]) =>
    `<tr><td class="ell" title="${esc(c)}">${esc(c)}</td><td class="num">${n.toLocaleString('pt-BR')}</td></tr>`
  ).join('') || '<tr><td colspan="2" style="color:var(--text-muted);">Sem dados ainda.</td></tr>';
  const focalBlock = `
    <div class="jr-chart-wrap" style="margin-bottom:24px;">
      <h3>📍 Pontos Focais consultados no mapa (${data.days_back}d)</h3>
      <div class="jr-cards" style="margin-bottom:0;">
        ${card(focalCount, 'Consultas de pontos focais', focalUniques)}
        ${engCard(focalCondCount, 'Condições diferentes')}
        ${engCard(focalCount > 0 ? (focalCount / Math.max(focalUniques, 1)).toFixed(1) : '—', 'Consultas / usuário')}
      </div>
      <div style="margin-top:16px;">
        <table style="width:100%;border-collapse:collapse;font-size:.85rem;">
          <thead><tr><th style="text-align:left;font-size:.65rem;text-transform:uppercase;letter-spacing:.1em;color:var(--text-muted);padding:6px 12px 6px 0;border-bottom:1px solid var(--border);font-weight:500;">Condição / Purificação</th><th style="text-align:right;font-size:.65rem;text-transform:uppercase;letter-spacing:.1em;color:var(--text-muted);padding:6px 0;border-bottom:1px solid var(--border);font-weight:500;">Consultas</th></tr></thead>
          <tbody>${focalTopRows}</tbody>
        </table>
      </div>
      <p style="font-size:.72rem;color:var(--text-muted);margin:14px 0 0;">
        ${focalCount > 0
          ? 'Cada vez que o ministrante seleciona uma condição no mapa (pela lista, busca de purificação ou cross-link da aba Estudo), os pontos focais daquela condição são revelados — e contados aqui. Mostra o que os ministrantes mais precisam tratar.'
          : 'Sem dados ainda. O evento é emitido quando alguém seleciona uma condição no mapa interativo do guia_johrei (requer o tracking atualizado deployado).'}
      </p>
    </div>`;

  dash.innerHTML = `
    <div class="jr-cards">
      ${card(t.today_visits,'Hoje',t.today_uniques)}
      ${card(t.week_visits,'7 dias',t.week_uniques)}
      ${card(t.period_visits,`${data.days_back} dias`,t.period_uniques)}
      ${card(t.all_time_visits,'Total',t.all_time_uniques)}
    </div>
    <div class="jr-cards" style="margin-bottom:24px;">
      ${engCard(fmtTime(eng.avg_session_seconds), 'Tempo médio / sessão')}
      ${engCard(eng.avg_max_scroll_pct, 'Scroll médio máx.', '%')}
      ${engCard(eng.bounce_rate_pct, 'Bounce rate', '%')}
      ${engCard(t.period_sessions, `Sessões (${data.days_back}d)`)}
    </div>
    ${tabsBlock}
    ${focalBlock}
    ${cmBlock}
    ${finBlock}
    ${espBlock}
    ${dirBlock}
    ${essBlock}
    ${apBlock}
    <div class="jr-chart-wrap">
      <h3>Visitas por dia (últimos ${data.days_back} dias)</h3>
      <canvas id="jr-chart"></canvas>
    </div>
    <div class="jr-tables jr-tables--full" style="margin-bottom:16px;">
      <div class="jr-tbl"><h3>Top ensinamentos</h3>${itemsTbl}</div>
    </div>
    <div class="jr-tables" style="margin-bottom:16px;">
      <div class="jr-tbl"><h3>Top referrers</h3>${tbl(refs,'referrer','visits')}</div>
      <div class="jr-tbl"><h3>Dispositivos</h3>${deviceTotal > 1 ? deviceBars : '<div class="loading">Sem dados.</div>'}</div>
    </div>
    <div class="jr-tables">
      <div class="jr-tbl"><h3>Idiomas</h3>${topLangs.length ? langPills : '<div class="loading">Sem dados.</div>'}</div>
      <div class="jr-tbl"><h3>Horário de pico (últimos ${data.days_back} dias)</h3>${hourSvg}</div>
    </div>`;

  const ctx = document.getElementById('jr-chart');
  console.log('[jr-analytics] canvas ctx:', ctx, 'size:', ctx?.clientWidth, 'x', ctx?.clientHeight);
  if (ctx) {
    if (_jrChart) _jrChart.destroy();
    const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#b8860b';
    try {
      _jrChart = new Chart(ctx, {
        type: 'line',
        data: {
          labels: daily.map(r => r.day.slice(5)),
          datasets: [
            { label: 'Visitas', data: daily.map(r => r.visits), borderColor: accent, backgroundColor: 'rgba(184,134,11,0.1)', fill: true, tension: 0.3, pointRadius: 2 },
            { label: 'Únicos', data: daily.map(r => r.uniques), borderColor: '#6b7280', backgroundColor: 'transparent', borderDash: [4,4], tension: 0.3, pointRadius: 2 }
          ]
        },
        options: {
          responsive: true, maintainAspectRatio: false,
          plugins: { legend: { position: 'top', labels: { boxWidth: 12, font: { size: 11 } } } },
          scales: {
            x: { ticks: { font: { size: 10 } }, grid: { display: false } },
            y: { beginAtZero: true, ticks: { font: { size: 10 }, precision: 0 } }
          }
        }
      });
      console.log('[jr-analytics] chart created OK');
    } catch (e) {
      console.error('[jr-analytics] chart failed:', e);
    }
  } else {
    console.error('[jr-analytics] canvas #jr-chart not found in DOM');
  }
}

Object.assign(window, {
  loadJohreiAnalytics
});
