// ============================================================
// Mapa dos Pontos Vitais — Analytics
// Lê access_logs com volume='mapa' (gravados por js/pontos-mapa.js). A ação é
// sempre 'view' (o banco recusa nomes novos); o tipo está no campo `file`:
//   'mapa-pontos-vitais'     → abriu a página
//   'd:<id da condição>'     → abriu uma doença
//   'p:<id do ponto>'        → abriu um ponto do corpo
//   't:<arquivo>#<índice>'   → abriu o texto ("Ler aqui")
//
// PRIVACIDADE: o que cada pessoa procurou (doença) não é mostrado com nome.
// Doenças, pontos e Ensinamentos saem só como totais; a tabela por pessoa
// traz apenas quantas vezes usou o Mapa e quando, e a lista de acessos,
// só o nome e a hora em que abriu a página.
// ============================================================
import Chart from 'chart.js/auto';
import { supabase } from '../../supabase-config.js';
import { fetchAll } from '../fetch-all.js';
import { _escHtml, _loadAdminIds } from '../shared/helpers.js';
import { _adminIds } from '../shared/state.js';

const TZ = 'America/Sao_Paulo';
const PAGE = 'mapa-pontos-vitais';
const TOP_N = 20;
const ACESSOS_N = 100;
let _mpChart = null;
let _mapaData = null;

// Nomes de doenças/pontos/tópicos: o mesmo arquivo de etiquetas da página.
// São ~240 KB, então só carrega quando a aba é aberta.
function _loadMapaData() {
  if (window.PONTOS_MAPA) return Promise.resolve(window.PONTOS_MAPA);
  if (!_mapaData) {
    _mapaData = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'site_data/pontos_mapa.js';
      s.onload = () => resolve(window.PONTOS_MAPA);
      s.onerror = () => { _mapaData = null; s.remove(); reject(new Error('Não foi possível carregar os nomes do Mapa.')); };
      document.head.appendChild(s);
    });
  }
  return _mapaData;
}

const _dayKey = d => new Date(d).toLocaleDateString('en-CA', { timeZone: TZ });
const _fmtDate = iso => iso
  ? new Date(iso).toLocaleString('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' })
  : '—';

// [{ id, n, people }] do mais consultado ao menos.
function _tally(logs, prefix) {
  const m = new Map();
  for (const l of logs) {
    if (!(l.file || '').startsWith(prefix)) continue;
    const id = l.file.slice(prefix.length);
    const o = m.get(id) || { id, n: 0, users: new Set() };
    o.n++; o.users.add(l.user_id);
    m.set(id, o);
  }
  return [...m.values()]
    .map(o => ({ id: o.id, n: o.n, people: o.users.size }))
    .sort((a, b) => b.n - a.n || b.people - a.people);
}

function _rankTable(title, head, rows, labelHtml) {
  const body = rows.length
    ? `<table><thead><tr><th>${head}</th><th style="text-align:right;">Consultas</th><th style="text-align:right;">Pessoas</th></tr></thead><tbody>${
        rows.slice(0, TOP_N).map(r => `<tr><td>${labelHtml(r.id)}</td><td class="num">${r.n.toLocaleString('pt-BR')}</td><td class="num">${r.people.toLocaleString('pt-BR')}</td></tr>`).join('')
      }</tbody></table>${rows.length > TOP_N ? `<p style="font-size:.75rem; color:var(--text-muted); margin:10px 0 0;">Os ${TOP_N} primeiros de ${rows.length}.</p>` : ''}`
    : '<div class="loading">Nada registrado no período.</div>';
  return `<div class="dc-tbl"><h3>${title}</h3>${body}</div>`;
}

async function loadMapaAnalytics() {
  const dash = document.getElementById('mp-dashboard');
  const genAt = document.getElementById('mp-gen-at');
  if (!dash) return;
  const days = parseInt(document.getElementById('mp-range')?.value || '30', 10);
  dash.innerHTML = '<div class="loading">Carregando dados…</div>';

  try {
    await _loadAdminIds();
    const since = new Date(Date.now() - days * 86400000).toISOString();
    const [D, res] = await Promise.all([
      _loadMapaData(),
      fetchAll(() => supabase.from('access_logs')
        .select('user_id, file, created_at')
        .eq('volume', 'mapa')
        .gte('created_at', since))
    ]);
    if (res.error) throw res.error;

    const logs = (res.data || []).filter(l => !_adminIds.has(l.user_id));
    if (genAt) genAt.textContent = `Atualizado em ${new Date().toLocaleString('pt-BR', { timeZone: TZ })}`;
    if (!logs.length) {
      dash.innerHTML = '<div class="loading">Ainda não há uso do Mapa registrado no período. O uso de administradores não entra na conta.</div>';
      return;
    }

    const condById = new Map(D.conds.map(c => [c.id, c.pt]));
    const pontoById = new Map(D.pontos.map(p => [p.id, p.pt]));
    const topicByKey = new Map(D.topicos.map(t => [`${t.f}#${t.i}`, t]));

    const views = logs.filter(l => l.file === PAGE);
    const conds = _tally(logs, 'd:');
    const pontos = _tally(logs, 'p:');
    const leituras = _tally(logs, 't:');
    const total = rows => rows.reduce((s, r) => s + r.n, 0);

    // Por pessoa: só quantidades (ver PRIVACIDADE no topo).
    const people = new Map();
    for (const l of logs) {
      const o = people.get(l.user_id) || { id: l.user_id, opens: 0, consultas: 0, leituras: 0, lastAt: '' };
      if (l.file === PAGE) o.opens++;
      else if ((l.file || '').startsWith('t:')) o.leituras++;
      else o.consultas++;
      if (l.created_at > o.lastAt) o.lastAt = l.created_at;
      people.set(l.user_id, o);
    }
    const users = [...people.values()].sort((a, b) => b.lastAt.localeCompare(a.lastAt));
    const { data: profiles } = await supabase
      .from('user_profiles').select('id, display_name').in('id', users.map(u => u.id));
    const nameMap = Object.fromEntries((profiles || []).map(p => [p.id, p.display_name || 'Sem nome']));

    // Cada abertura da página: quem e quando, da mais nova à mais antiga.
    const acessos = [...views].sort((a, b) => b.created_at.localeCompare(a.created_at));

    // Série diária
    const dayMap = new Map();
    for (let i = days - 1; i >= 0; i--) dayMap.set(_dayKey(Date.now() - i * 86400000), { opens: 0, users: new Set() });
    for (const l of logs) {
      const e = dayMap.get(_dayKey(l.created_at));
      if (!e) continue;
      if (l.file === PAGE) e.opens++;
      e.users.add(l.user_id);
    }
    const daily = [...dayMap.entries()].map(([day, e]) => ({ day, opens: e.opens, uniques: e.users.size }));

    const card = (v, label) => `<div class="dc-card"><div class="v">${v.toLocaleString('pt-BR')}</div><div class="s">${label}</div></div>`;
    const leituraHtml = k => {
      const t = topicByKey.get(k);
      if (!t) return _escHtml(k);
      const href = `reader.html?vol=${encodeURIComponent(D.vol)}&file=${encodeURIComponent(t.f)}&topic=${t.i}`;
      return `<a href="${href}" target="_blank" rel="noopener" style="color:var(--accent); text-decoration:none;">${_escHtml(t.t)} ↗</a>`;
    };

    dash.innerHTML = `
      <div class="dc-cards">
        ${card(people.size, `Pessoas (${days} dias)`)}
        ${card(views.length, 'Aberturas do Mapa')}
        ${card(total(conds), 'Consultas a doenças')}
        ${card(total(pontos), 'Consultas a pontos')}
        ${card(total(leituras), 'Textos abertos')}
      </div>
      <div class="dc-chart-wrap">
        <h3>Aberturas por dia (últimos ${days} dias)</h3>
        <canvas id="mp-chart"></canvas>
      </div>
      <div class="dc-tables">
        ${_rankTable('Doenças mais consultadas', 'Doença', conds, id => _escHtml(condById.get(id) || id))}
        ${_rankTable('Pontos mais consultados', 'Ponto', pontos, id => _escHtml(pontoById.get(id) || id))}
      </div>
      <div class="dc-tables">
        ${_rankTable('Ensinamentos mais abertos no Mapa', 'Ensinamento', leituras, leituraHtml)}
        <div class="dc-tbl"><h3>Quem usou</h3>
          <table><thead><tr><th>Usuário</th><th style="text-align:right;">Aberturas</th><th style="text-align:right;">Consultas</th><th style="text-align:right;">Textos</th><th>Último uso</th></tr></thead><tbody>${
            users.slice(0, 50).map(u => `<tr>
              <td>${_escHtml(nameMap[u.id] || 'Desconhecido')}</td>
              <td class="num">${u.opens}</td><td class="num">${u.consultas}</td><td class="num">${u.leituras}</td>
              <td style="font-size:.78rem; color:var(--text-muted);">${_fmtDate(u.lastAt)}</td>
            </tr>`).join('')
          }</tbody></table>
          ${users.length > 50 ? `<p style="font-size:.75rem; color:var(--text-muted); margin:10px 0 0;">Os 50 mais recentes de ${users.length}.</p>` : ''}
          <p style="font-size:.75rem; color:var(--text-muted); margin:10px 0 0;">Por respeito à pessoa, as doenças consultadas aparecem só no total, nunca com nome.</p>
        </div>
      </div>
      <div class="dc-tbl">
        <h3>Acessos: quem e quando</h3>
        ${acessos.length ? `<table><thead><tr><th>Usuário</th><th>Data e hora (Brasília)</th></tr></thead><tbody>${
          acessos.slice(0, ACESSOS_N).map(l => `<tr>
            <td>${_escHtml(nameMap[l.user_id] || 'Desconhecido')}</td>
            <td style="color:var(--text-muted);">${_fmtDate(l.created_at)}</td>
          </tr>`).join('')
        }</tbody></table>${acessos.length > ACESSOS_N ? `<p style="font-size:.75rem; color:var(--text-muted); margin:10px 0 0;">Os ${ACESSOS_N} mais recentes de ${acessos.length}.</p>` : ''}` : '<div class="loading">Nenhuma abertura no período.</div>'}
      </div>`;

    if (_mpChart) _mpChart.destroy();
    const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#b8860b';
    _mpChart = new Chart(document.getElementById('mp-chart'), {
      type: 'line',
      data: {
        labels: daily.map(r => `${r.day.slice(8)}/${r.day.slice(5, 7)}`),
        datasets: [
          { label: 'Aberturas', data: daily.map(r => r.opens), borderColor: accent, backgroundColor: 'rgba(184,134,11,0.1)', fill: true, tension: 0.3, pointRadius: 2 },
          { label: 'Pessoas', data: daily.map(r => r.uniques), borderColor: '#6b7280', backgroundColor: 'transparent', borderDash: [4, 4], tension: 0.3, pointRadius: 2 }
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
  } catch (err) {
    console.error('[mapa-analytics] load failed:', err);
    dash.innerHTML = `<div class="loading" style="color:#e05252;">Erro: ${_escHtml(err.message || String(err))}</div>`;
  }
}

Object.assign(window, { loadMapaAnalytics });
