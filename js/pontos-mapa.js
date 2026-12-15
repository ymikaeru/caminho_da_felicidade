// ============================================================
// pontos-mapa.js — "Mapa dos Pontos Vitais do Johrei"
// Concordância do Vol. 2, tópico a tópico: de que condição cada Ensinamento
// trata e que locais do corpo ele indica. Entram os capítulos 72–98 inteiros
// (Pontos Vitais do Johrei 1–26 + Ordem dos Pontos Vitais) e, dos outros
// capítulos (t.x), os tópicos em que Meishu-Sama diz onde ministrar.
//
// Lê window.PONTOS_MAPA (gerado por scripts/build_pontos_mapa.mjs).
// O arquivo de dados só tem etiquetas; o TEXTO do Ensinamento é buscado no
// Storage (com a sessão do leitor) quando a pessoa abre um tópico.
//
// DISCIPLINA: o mapa indexa e aponta para o Ensinamento; não prescreve.
// ============================================================
(function () {
  'use strict';

  const D = window.PONTOS_MAPA;
  const VOL = (D && D.vol) || 'mioshiec2';
  const $ = (sel, ctx = document) => ctx.querySelector(sel);
  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const bi = (pt, ja) => `<span class="lang-pt">${esc(pt)}</span>` +
    `<span class="lang-ja" style="display:none">${esc(ja || pt)}</span>`;

  function applyLang() {
    const lang = localStorage.getItem('site_lang') || 'pt';
    if (typeof window.setLanguage === 'function') window.setLanguage(lang);
    const q = $('#pm-q');
    if (q) q.placeholder = lang === 'ja' ? '病名・症状を探す…' : 'Procurar uma doença ou sintoma…';
  }

  // ---- Estado -----------------------------------------------------------------
  const state = {
    tab: 'doencas',      // 'doencas' | 'corpo' | 'principios'
    cond: null,          // id da condição aberta
    ponto: null,         // id do ponto aberto
    cat: null,           // filtro de categoria na lista de doenças
    causa: null,         // filtro por causa citada, dentro de uma doença ou ponto: 'e' | 'm'
    q: '',               // busca na lista de doenças
    open: new Set(),     // tópicos com o texto aberto
    more: false,         // "mostrar todos" na lista de um ponto
  };

  // ---- Índices ----------------------------------------------------------------
  let TOPICS = [];    // o que este leitor pode ver
  const pontoById = new Map();
  const condById = new Map();
  const catById = new Map();
  const topicsByCond = new Map();
  const topicsByPonto = new Map();
  const key = (t) => `${t.f}#${t.i}`;

  function buildIndexes() {
    // Respeita a restrição de acesso por arquivo (usuário limitado).
    let blocked = null;
    try {
      if (typeof isLimitedUser === 'function' && isLimitedUser()) {
        const cfg = getAccessConfig();
        const v = cfg && cfg[VOL];
        if (Array.isArray(v)) blocked = new Set(v);
      }
    } catch (e) { /* sem restrição */ }
    TOPICS = D.topicos.filter((t) => !(blocked && blocked.has(t.f)));

    D.pontos.forEach((p) => pontoById.set(p.id, p));
    D.conds.forEach((c) => condById.set(c.id, c));
    D.cats.forEach((c) => catById.set(c.id, c));
    TOPICS.forEach((t) => {
      (t.c || []).forEach((cid) => {
        if (!topicsByCond.has(cid)) topicsByCond.set(cid, []);
        topicsByCond.get(cid).push(t);
      });
      (t.p || []).forEach(([pid]) => {
        if (!topicsByPonto.has(pid)) topicsByPonto.set(pid, []);
        topicsByPonto.get(pid).push(t);
      });
    });
  }

  const condCount = (id) => (topicsByCond.get(id) || []).length;
  const pontoCount = (id) => (topicsByPonto.get(id) || []).length;

  // Num tópico que trata de mais de uma condição, cada ponto pode valer só para
  // algumas delas: p = [ponto, principal, [índices em t.c]] (sem o 3º = vale para todas).
  function pontoValePara(t, entry, cid) {
    const only = entry[2];
    if (!only) return true;
    return only.includes((t.c || []).indexOf(cid));
  }

  // Pontos de um conjunto de tópicos: [{id, n, main}] do mais citado ao menos.
  // Com `cid`, conta só os pontos que o Ensinamento liga àquela condição.
  function tallyPontos(topics, cid) {
    const m = new Map();
    topics.forEach((t) => (t.p || []).forEach((entry) => {
      const [pid, main] = entry;
      if (cid && !pontoValePara(t, entry, cid)) return;
      const o = m.get(pid) || { id: pid, n: 0, main: 0 };
      o.n += 1; if (main) o.main += 1;
      m.set(pid, o);
    }));
    return [...m.values()].sort((a, b) => b.n - a.n || b.main - a.main);
  }
  // Condições de um conjunto de tópicos; com `pid`, só as que o Ensinamento liga àquele ponto.
  function tallyConds(topics, pid) {
    const m = new Map();
    topics.forEach((t) => {
      const entry = pid && (t.p || []).find((e) => e[0] === pid);
      (t.c || []).forEach((cid) => {
        if (entry && !pontoValePara(t, entry, cid)) return;
        m.set(cid, (m.get(cid) || 0) + 1);
      });
    });
    return [...m.entries()].map(([id, n]) => ({ id, n }))
      .sort((a, b) => b.n - a.n || condById.get(a.id).pt.localeCompare(condById.get(b.id).pt, 'pt'));
  }

  // ---- Causa citada -------------------------------------------------------------
  // t.e / t.m: causa que Meishu-Sama cita no Ensinamento (pode citar as duas, ou nenhuma).
  const CAUSAS = [
    { id: 'e', pt: 'Causa espiritual', ja: '霊的原因' },
    { id: 'm', pt: 'Remédios ou tratamento médico', ja: '薬毒・医療処置' },
  ];
  const porCausa = (list) => (state.causa ? list.filter((t) => t[state.causa]) : list);

  // Botões do filtro; nada, se só há um Ensinamento ou nenhum deles cita causa.
  function causaFilter(all) {
    const opts = CAUSAS.map((c) => ({ ...c, n: all.filter((t) => t[c.id]).length })).filter((c) => c.n);
    if (all.length < 2 || !opts.length) return '';
    const btn = (id, pt, ja, n) => `<button type="button" class="pm-cat${(state.causa || '') === id ? ' is-active' : ''}" ` +
      `data-causa="${id}" aria-pressed="${(state.causa || '') === id}">${bi(pt, ja)} <span class="pm-cat__n">${n}</span></button>`;
    return `<div class="pm-causa"><span class="pm-causa__label" id="pm-causa-label">${bi('Causa citada', '示された原因')}</span>` +
      `<div class="pm-cats" role="group" aria-labelledby="pm-causa-label">` +
      btn('', 'Todos', 'すべて', all.length) + opts.map((c) => btn(c.id, c.pt, c.ja, c.n)).join('') + `</div>` +
      (state.causa
        ? `<p class="pm-block__note">${bi('Quando o Ensinamento trata de mais de uma doença, confira no texto a qual delas a causa se refere.',
          '一篇で複数の病気が扱われている場合、その原因がどの病気を指すかは本文でお確かめください。')}</p>`
        : '') + `</div>`;
  }

  // ---- Figura -----------------------------------------------------------------
  // viewBox 0 0 360 630. Linha de cima: cabeça ampliada (frente / costas).
  // Linha de baixo: corpo (frente / costas). Cada ponto: lista de [x, y].
  const POS = {
    // cabeça — frente (centro 90,84)
    topo: [[90, 30], [270, 30]],
    fronte: [[90, 54]],
    temporas: [[51, 68], [129, 68]],
    olhos: [[73, 84], [107, 84]],
    ouvidos: [[41, 92], [139, 92], [221, 92], [319, 92]],
    nariz: [[90, 98]],
    face: [[64, 110], [116, 110]],
    boca: [[90, 120]],
    garganta: [[90, 156]],
    linfa_pescoco: [[68, 152], [112, 152]],
    // cabeça — costas (centro 270,84)
    occipital: [[270, 84]],
    bulbo: [[270, 132]],
    pescoco: [[270, 158]],
    // corpo — frente (eixo x=90)
    ombros: [[58, 262], [122, 262], [238, 262], [302, 262]],
    axila: [[62, 290], [118, 290]],
    peito: [[80, 292]],
    coracao: [[102, 304]],
    figado: [[72, 330]],
    estomago: [[90, 326]],
    baco: [[109, 332]],
    abdomen: [[90, 356]],
    apendice: [[73, 376]],
    baixo_ventre: [[90, 388]],
    virilha: [[73, 404], [107, 404]],
    genitais: [[90, 412]],
    bracos: [[38, 350], [142, 350], [218, 350], [322, 350]],
    pernas: [[74, 492], [106, 492], [254, 492], [286, 492]],
    pes: [[72, 604], [108, 604], [252, 604], [288, 604]],
    // corpo — costas (eixo x=270)
    costas: [[270, 290]],
    coluna: [[270, 322]],
    rins: [[254, 352], [286, 352]],
    lombar: [[270, 382]],
    anus: [[270, 412]],
  };
  // Pontos sem lugar fixo na figura — viram etiquetas abaixo dela.
  const LIVRES = ['calor', 'local', 'corpo'];

  function bodyShape(cx) {
    // Silhueta por formas sobrepostas de mesma cor (opacidade no grupo).
    const L = (x1, y1, x2, y2, w) =>
      `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke-width="${w}"/>`;
    return `<g class="pm-fig__body">` +
      `<rect x="${cx - 7}" y="236" width="14" height="18" rx="5"/>` +
      `<path d="M${cx - 33} 258 L${cx + 33} 258 L${cx + 25} 346 L${cx + 30} 402 L${cx - 30} 402 L${cx - 25} 346 Z" stroke-width="12"/>` +
      L(cx - 40, 264, cx - 50, 344, 15) + L(cx - 50, 344, cx - 54, 414, 13) +
      L(cx + 40, 264, cx + 50, 344, 15) + L(cx + 50, 344, cx + 54, 414, 13) +
      L(cx - 17, 404, cx - 16, 498, 25) + L(cx - 16, 498, cx - 17, 596, 19) +
      L(cx + 17, 404, cx + 16, 498, 25) + L(cx + 16, 498, cx + 17, 596, 19) +
      `<ellipse cx="${cx - 19}" cy="607" rx="12" ry="7"/>` +
      `<ellipse cx="${cx + 19}" cy="607" rx="12" ry="7"/>` +
      `</g>`;
  }
  function headShape(cx, back) {
    return `<g class="pm-fig__body">` +
      `<ellipse cx="${cx - 47}" cy="92" rx="7" ry="13"/><ellipse cx="${cx + 47}" cy="92" rx="7" ry="13"/>` +
      `<ellipse cx="${cx}" cy="84" rx="46" ry="60"/>` +
      `<path d="M${cx - 20} 132 L${cx + 20} 132 L${cx + 24} 166 L${cx + 62} 178 L${cx - 62} 178 L${cx - 24} 166 Z" stroke-width="8"/>` +
      `</g>` +
      (back
        ? `<path class="pm-fig__line" d="M${cx - 40} 112 Q${cx} 140 ${cx + 40} 112"/>`
        : '');
  }

  function hotspot(pid) {
    const p = pontoById.get(pid);
    const pts = POS[pid] || [];
    const dots = pts.map(([x, y]) =>
      `<circle class="pm-hot__hit" cx="${x}" cy="${y}" r="13"/>` +
      `<circle class="pm-hot__ring" cx="${x}" cy="${y}" r="11"/>` +
      `<circle class="pm-hot__dot" cx="${x}" cy="${y}" r="5"/>`).join('');
    return `<g class="pm-hot" data-p="${pid}" tabindex="0" role="button" aria-label="${esc(p.pt)}">` +
      `<title>${esc(p.pt)}</title>${dots}</g>`;
  }

  function buildFigure() {
    const cab = pontoById.get('cabeca');
    // "Cabeça (em geral)": o contorno da cabeça ampliada + a cabeça pequena dos corpos.
    const cabeca = `<g class="pm-hot pm-hot--area" data-p="cabeca" tabindex="0" role="button" aria-label="${esc(cab.pt)}">` +
      `<title>${esc(cab.pt)}</title>` +
      `<ellipse class="pm-hot__area" cx="90" cy="84" rx="46" ry="60"/>` +
      `<ellipse class="pm-hot__area" cx="270" cy="84" rx="46" ry="60"/>` +
      `<circle class="pm-hot__area" cx="90" cy="222" r="15"/>` +
      `<circle class="pm-hot__area" cx="270" cy="222" r="15"/>` +
      `</g>`;
    const hots = Object.keys(POS).filter((id) => pontoById.has(id)).map(hotspot).join('');
    return `<svg class="pm-fig__svg" viewBox="0 0 360 630" role="group" aria-label="Figura do corpo com os pontos">` +
      // dentro do SVG o par PT/JA precisa ser <tspan> (um <span> HTML encerra o SVG)
      `<text class="pm-fig__cap" x="90" y="14" text-anchor="middle"><tspan class="lang-pt">Frente</tspan><tspan class="lang-ja" style="display:none">前面</tspan></text>` +
      `<text class="pm-fig__cap" x="270" y="14" text-anchor="middle"><tspan class="lang-pt">Costas</tspan><tspan class="lang-ja" style="display:none">背面</tspan></text>` +
      headShape(90, false) + headShape(270, true) +
      `<line class="pm-fig__sep" x1="14" y1="194" x2="346" y2="194"/>` +
      `<g class="pm-fig__body"><circle cx="90" cy="222" r="15"/><circle cx="270" cy="222" r="15"/></g>` +
      bodyShape(90) + bodyShape(270) +
      `<line class="pm-fig__line" x1="270" y1="262" x2="270" y2="400"/>` +
      cabeca + hots +
      `</svg>`;
  }

  // Pinta a figura conforme a seleção.
  function paintFigure() {
    const fig = $('#pm-figure');
    if (!fig) return;
    let weights = null;     // Map pid -> {w: 0..1, main: bool}
    let mode = 'idle';
    if (state.tab === 'doencas' && state.cond) {
      mode = 'cond';
      const tally = tallyPontos(porCausa(topicsByCond.get(state.cond) || []), state.cond);
      const max = tally.length ? tally[0].n : 1;
      weights = new Map(tally.map((o) => [o.id, { w: o.n / max, main: o.main > 0 }]));
    } else if (state.tab === 'corpo' && state.ponto) {
      mode = 'ponto';
      weights = new Map([[state.ponto, { w: 1, main: true }]]);
    }
    fig.dataset.mode = mode;
    fig.querySelectorAll('.pm-hot').forEach((g) => {
      const pid = g.dataset.p;
      const w = weights && weights.get(pid);
      g.classList.toggle('is-on', !!w);
      g.classList.toggle('is-main', !!(w && w.main));
      g.classList.toggle('is-empty', !pontoCount(pid));
      const r = w ? (5 + 5 * w.w) : 5;
      g.querySelectorAll('.pm-hot__dot').forEach((c) => c.setAttribute('r', r.toFixed(1)));
      g.querySelectorAll('.pm-hot__ring').forEach((c) => c.setAttribute('r', (r + 5).toFixed(1)));
      g.style.setProperty('--pm-w', w ? (0.45 + 0.55 * w.w).toFixed(2) : '1');
    });
    // Etiquetas dos pontos sem lugar fixo
    const livres = $('#pm-livres');
    if (livres) {
      livres.innerHTML = LIVRES.filter((id) => pontoById.has(id)).map((id) => {
        const p = pontoById.get(id);
        const w = weights && weights.get(id);
        return `<button type="button" class="pm-livre${w ? ' is-on' : ''}" data-p="${id}">` +
          `${bi(p.pt, p.ja)}</button>`;
      }).join('');
    }
    setFigHint(null);
  }

  function setFigHint(pid) {
    const el = $('#pm-fig-hint');
    if (!el) return;
    if (pid && pontoById.has(pid)) {
      const p = pontoById.get(pid);
      const n = pontoCount(pid);
      el.innerHTML = `<strong>${bi(p.pt, p.ja)}</strong> · ${n} ${bi(n === 1 ? 'ensinamento' : 'ensinamentos', '篇')}`;
    } else if (state.tab === 'doencas' && state.cond) {
      el.innerHTML = bi('Pontos indicados nos Ensinamentos sobre esta condição. O anel marca os citados como principais.',
        'この症状について御教えが示す急所。輪は主な急所として挙げられたもの。');
    } else {
      el.innerHTML = bi('Toque em um ponto para ver os Ensinamentos que o indicam.',
        '点をタップすると、その急所を示す御教えが表示されます。');
    }
    applyLang();
  }

  // ---- Peças de interface -------------------------------------------------------
  const capNum = (f) => {
    const m = /^JK(\d+)\.html$/.exec(f);
    if (m) return 71 + parseInt(m[1], 10);
    return D.caps && D.caps[f] ? D.caps[f].n : 98;
  };
  const capLabel = (f) => {
    if (D.caps && D.caps[f]) return D.caps[f];
    const m = /^JK(\d+)\.html$/.exec(f);
    return m
      ? { pt: `Pontos Vitais do Johrei ${m[1]}`, ja: `浄霊の急所 ${m[1]}` }
      : { pt: 'Ordem dos Pontos Vitais', ja: '浄霊の急所の順序' };
  };

  // `outra` = nomes das condições a que o ponto se refere, quando não é a que está aberta.
  // { pt, ja }, vazios quando o ponto não se refere a nenhuma das condições do tópico.
  function pontoChip(pid, main, outra) {
    const p = pontoById.get(pid);
    if (!p) return '';
    if (outra != null) {
      return `<button type="button" class="pm-chip is-other" data-goto-ponto="${pid}" ` +
        `title="${esc(outra.pt ? `Neste Ensinamento, indicado para: ${outra.pt}` : 'Neste Ensinamento, não se refere a esta condição')}">` +
        `${bi(p.pt, p.ja)}${outra.pt ? `<span class="pm-chip__for">${bi(outra.pt, outra.ja)}</span>` : ''}</button>`;
    }
    return `<button type="button" class="pm-chip${main ? ' is-main' : ''}" data-goto-ponto="${pid}">` +
      `${bi(p.pt, p.ja)}</button>`;
  }
  function condChip(cid, n) {
    const c = condById.get(cid);
    if (!c) return '';
    return `<button type="button" class="pm-chip pm-chip--cond" data-goto-cond="${cid}">` +
      `${bi(c.pt, c.ja)}${n ? `<span class="pm-chip__n">${n}</span>` : ''}</button>`;
  }

  // Cartão de um tópico (Ensinamento). ctx: 'cond' | 'ponto' | 'geral'
  function topicCard(t, ctx) {
    const k = key(t);
    const isOpen = state.open.has(k);
    const cap = capLabel(t.f);
    const url = `reader.html?vol=${VOL}&file=${encodeURIComponent(t.f)}&topic=${t.i}`;
    const meta = [
      t.a ? esc(t.a) : '',
      t.k === 'c' ? bi('Caso relatado', '事例') : bi('Ensinamento', '御教え'),
      `${bi(cap.pt, cap.ja)} · nº ${capNum(t.f)}`,
    ].filter(Boolean).join('<span class="pm-dot">·</span>');
    const chips = (t.p || []).map((entry) => {
      const [pid, main, only] = entry;
      if (ctx === 'cond' && state.cond && !pontoValePara(t, entry, state.cond)) {
        const alvo = (only || []).map((ix) => condById.get(t.c[ix])).filter(Boolean);
        return pontoChip(pid, main, {
          pt: alvo.map((c) => c.pt).join(', '), ja: alvo.map((c) => c.ja || c.pt).join('、'),
        });
      }
      return pontoChip(pid, main);
    }).join('');
    const conds = ctx !== 'cond' ? (t.c || []).map((cid) => condChip(cid)).join('') : '';
    const flags =
      (t.e ? `<span class="pm-flag">${bi('causa espiritual citada', '霊的原因に言及')}</span>` : '') +
      (t.m ? `<span class="pm-flag">${bi('remédios ou tratamento médico citados', '薬毒・医療処置に言及')}</span>` : '');
    return `<article class="pm-topic${isOpen ? ' is-open' : ''}" data-k="${esc(k)}">` +
      `<h3 class="pm-topic__title">${bi(t.t, t.tj)}</h3>` +
      `<div class="pm-topic__meta">${meta}</div>` +
      (conds ? `<div class="pm-topic__chips">${conds}</div>` : '') +
      (chips ? `<div class="pm-topic__chips"><span class="pm-topic__chips-label">${bi('Aponta', '急所')}</span>${chips}</div>`
        : `<div class="pm-topic__chips"><span class="pm-topic__none">${bi('Não indica um local específico', '特定の部位の指示なし')}</span></div>`) +
      (flags ? `<div class="pm-topic__flags">${flags}</div>` : '') +
      `<div class="pm-topic__actions">` +
      `<button type="button" class="pm-btn" data-toggle-text="${esc(k)}" aria-expanded="${isOpen}">` +
      (isOpen ? bi('Fechar o texto', '本文を閉じる') : bi('Ler aqui', 'ここで読む')) + `</button>` +
      `<a class="pm-link" href="${url}">${bi('Abrir no leitor', 'リーダーで開く')} →</a>` +
      `</div>` +
      `<div class="pm-topic__text" data-text="${esc(k)}"${isOpen ? '' : ' hidden'}></div>` +
      `</article>`;
  }

  // Primeiro os capítulos 72–98; depois, os outros do volume.
  const sortTopics = (list) => list.slice().sort((a, b) =>
    (a.x || 0) - (b.x || 0) || capNum(a.f) - capNum(b.f) || a.i - b.i);

  // ---- Aba: Doenças -------------------------------------------------------------
  function renderCondList() {
    const q = norm(state.q.trim());
    const cats = D.cats.filter((c) => c.id !== 'geral');
    const catChips = `<div class="pm-cats" role="group" aria-label="Filtrar por área">` +
      `<button type="button" class="pm-cat${state.cat ? '' : ' is-active'}" data-cat="">${bi('Todas', 'すべて')}</button>` +
      cats.map((c) => `<button type="button" class="pm-cat${state.cat === c.id ? ' is-active' : ''}" data-cat="${c.id}">` +
        `${bi(c.pt, c.ja)}</button>`).join('') + `</div>`;

    const blocks = cats
      .filter((c) => !state.cat || state.cat === c.id)
      .map((c) => {
        const items = D.conds
          .filter((x) => x.cat === c.id && condCount(x.id) > 0)
          .filter((x) => !q || norm(x.pt).includes(q) || (x.ja || '').includes(state.q.trim()))
          .sort((a, b) => a.pt.localeCompare(b.pt, 'pt'));
        if (!items.length) return '';
        return `<section class="pm-catblock">` +
          `<h3 class="pm-catblock__title">${bi(c.pt, c.ja)}</h3>` +
          `<div class="pm-condgrid">` +
          items.map((x) => `<button type="button" class="pm-cond" data-goto-cond="${x.id}">` +
            `<span class="pm-cond__name">${bi(x.pt, x.ja)}</span>` +
            `<span class="pm-cond__n">${condCount(x.id)}</span></button>`).join('') +
          `</div></section>`;
      }).join('');

    return `<div class="pm-search">` +
      `<input type="search" id="pm-q" class="pm-search__input" value="${esc(state.q)}" ` +
      `placeholder="Procurar uma doença ou sintoma…" aria-label="Procurar uma doença ou sintoma" autocomplete="off">` +
      `</div>` + catChips +
      (blocks || `<div class="dm-empty">${bi('Nada encontrado com esse nome.', '該当する項目がありません。')}</div>`);
  }

  function renderCondDetail(cid) {
    const c = condById.get(cid);
    const all = topicsByCond.get(cid) || [];
    const topics = sortTopics(porCausa(all));
    const cat = catById.get(c.cat);
    const tally = tallyPontos(topics, cid);
    const total = topics.length;

    const rows = tally.map((o) => {
      const p = pontoById.get(o.id);
      const pct = Math.round((o.n / total) * 100);
      return `<button type="button" class="pm-rank" data-goto-ponto="${o.id}" data-hover-ponto="${o.id}">` +
        `<span class="pm-rank__name">${bi(p.pt, p.ja)}</span>` +
        `<span class="pm-rank__bar"><span style="width:${Math.max(pct, 4)}%"></span></span>` +
        `<span class="pm-rank__n">${bi(`em ${o.n} de ${total}`, `${total}篇中${o.n}篇`)}` +
        (o.main ? ` <em>${bi(`principal em ${o.main}`, `主 ${o.main}`)}</em>` : '') + `</span>` +
        `</button>`;
    }).join('');

    return `<button type="button" class="pm-back" data-back="doencas">← ${bi('Todas as doenças', '一覧へ')}</button>` +
      `<header class="pm-detail__head">` +
      `<span class="pm-detail__kicker">${bi(cat.pt, cat.ja)}</span>` +
      `<h2 class="pm-detail__title">${bi(c.pt, c.ja)}</h2>` +
      `<p class="pm-detail__sub">${all.length} ${bi(all.length === 1 ? 'ensinamento trata desta condição' : 'ensinamentos tratam desta condição', '篇の御教え')}</p>` +
      `</header>` +
      causaFilter(all) +
      (rows
        ? `<section class="pm-block"><h3 class="pm-block__title">${bi('Onde os Ensinamentos apontam', '御教えが示す急所')}</h3>` +
          `<div class="pm-ranks">${rows}</div>` +
          `<p class="pm-block__note">${bi('Cada caso tem o seu ponto: a contagem só mostra o que se repete. Leia o Ensinamento antes de concluir.',
            '急所は症例ごとに異なります。数は繰り返し示された箇所を表すだけです。必ず御教え本文をお読みください。')}</p></section>`
        : '') +
      `<section class="pm-block"><h3 class="pm-block__title">${bi('Os Ensinamentos', '御教え')}</h3>` +
      `<div class="pm-topics">${topics.map((t) => topicCard(t, 'cond')).join('')}</div></section>`;
  }

  // ---- Aba: Pelo corpo ----------------------------------------------------------
  const GRUPOS = [
    { id: 'cabeca', pt: 'Cabeça e pescoço', ja: '頭部・頸部' },
    { id: 'tronco_f', pt: 'Tronco — frente', ja: '体幹・前面' },
    { id: 'tronco_c', pt: 'Tronco — costas', ja: '体幹・背面' },
    { id: 'membros', pt: 'Membros', ja: '手足' },
    { id: 'livre', pt: 'Sem lugar fixo', ja: '部位を定めないもの' },
  ];

  function renderPontoList() {
    const blocks = GRUPOS.map((g) => {
      const items = D.pontos.filter((p) => p.g === g.id && pontoCount(p.id) > 0);
      if (!items.length) return '';
      const max = Math.max(...D.pontos.map((p) => pontoCount(p.id)), 1);
      return `<section class="pm-catblock"><h3 class="pm-catblock__title">${bi(g.pt, g.ja)}</h3>` +
        `<div class="pm-ranks">` +
        items.map((p) => {
          const n = pontoCount(p.id);
          return `<button type="button" class="pm-rank" data-goto-ponto="${p.id}" data-hover-ponto="${p.id}">` +
            `<span class="pm-rank__name">${bi(p.pt, p.ja)}</span>` +
            `<span class="pm-rank__bar"><span style="width:${Math.max(Math.round((n / max) * 100), 3)}%"></span></span>` +
            `<span class="pm-rank__n">${n} ${bi(n === 1 ? 'ensinamento' : 'ensinamentos', '篇')}</span></button>`;
        }).join('') + `</div></section>`;
    }).join('');
    return `<p class="pm-lead">${bi('Escolha um ponto na figura ou na lista para ver em que condições os Ensinamentos o indicam.',
      '図または一覧から急所を選ぶと、その急所が示される症状と御教えが表示されます。')}</p>` + blocks;
  }

  function renderPontoDetail(pid) {
    const p = pontoById.get(pid);
    const all = topicsByPonto.get(pid) || [];
    const topics = sortTopics(porCausa(all));
    const conds = tallyConds(topics, pid);
    const LIMIT = 24;   // ensinamentos mostrados de início
    const TOPC = 24;    // condições mostradas de início
    const shown = state.more ? topics : topics.slice(0, LIMIT);
    return `<button type="button" class="pm-back" data-back="corpo">← ${bi('Todos os pontos', '一覧へ')}</button>` +
      `<header class="pm-detail__head">` +
      `<span class="pm-detail__kicker">${bi('Ponto', '急所')}</span>` +
      `<h2 class="pm-detail__title">${bi(p.pt, p.ja)}</h2>` +
      (p.d ? `<p class="pm-detail__desc">${bi(p.d, p.ja)}</p>` : '') +
      `<p class="pm-detail__sub">${bi(`Indicado em ${all.length} ${all.length === 1 ? 'ensinamento' : 'ensinamentos'}`, `${all.length}篇の御教えで示される`)}</p>` +
      `</header>` +
      causaFilter(all) +
      (conds.length
        ? `<section class="pm-block"><h3 class="pm-block__title">${bi('Condições em que este ponto é indicado', 'この急所が示される症状')}</h3>` +
          `<div class="pm-chips">${conds.slice(0, TOPC).map((o) => condChip(o.id, o.n)).join('')}</div>` +
          (conds.length > TOPC
            ? `<details class="pm-more"><summary>${bi(`e mais ${conds.length - TOPC} condições`, `他 ${conds.length - TOPC} 件`)}</summary>` +
              `<div class="pm-chips">${conds.slice(TOPC).map((o) => condChip(o.id, o.n)).join('')}</div></details>`
            : '') + `</section>`
        : '') +
      `<section class="pm-block"><h3 class="pm-block__title">${bi('Os Ensinamentos', '御教え')}</h3>` +
      `<div class="pm-topics">${shown.map((t) => topicCard(t, 'ponto')).join('')}</div>` +
      (topics.length > shown.length
        ? `<button type="button" class="pm-btn pm-btn--more" data-more="1">${bi(`Mostrar os ${topics.length} ensinamentos`, `全${topics.length}篇を表示`)}</button>`
        : '') +
      `</section>`;
  }

  // ---- Aba: Como procurar (princípios gerais) -----------------------------------
  function renderPrincipios() {
    // Os capítulos de teoria geral (nº 72, 73 e 98) inteiros + o que for princípio nos demais.
    const TEORIA = new Set(['JK1.html', 'JK2.html', 'JKzyunzyo.html']);
    const gerais = sortTopics(TOPICS.filter((t) => t.cat === 'geral' || TEORIA.has(t.f)));
    const used = new Set();
    const pick = (fn) => gerais.filter((t) => !used.has(key(t)) && fn(t)).map((t) => { used.add(key(t)); return t; });
    const has = (t, pid) => (t.p || []).some(([id]) => id === pid);
    const grupos = [
      { pt: 'A ordem dos pontos', ja: '急所の順序',
        list: pick((t) => t.f === 'JKzyunzyo.html' || /ordem|prioridade/i.test(t.t)) },
      { pt: 'Onde há calor, onde está duro', ja: '熱のある所・固い所',
        list: pick((t) => has(t, 'calor')) },
      { pt: 'No local do sofrimento', ja: '苦痛のある所',
        list: pick((t) => has(t, 'local')) },
      { pt: 'A causa pode estar em outro lugar', ja: '原因は別の所に',
        list: pick((t) => (t.p || []).length > 0) },
      { pt: 'Outros princípios', ja: 'その他',
        list: pick(() => true) },
    ];
    return `<p class="pm-lead">${bi('Antes de procurar por doença, os Ensinamentos gerais: como se descobre o ponto vital e em que ordem se ministra.',
      '病名から探す前に、総論の御教え — 急所の見つけ方と浄霊の順序。')}</p>` +
      grupos.filter((g) => g.list.length).map((g) =>
        `<section class="pm-block"><h3 class="pm-block__title">${bi(g.pt, g.ja)} ` +
        `<span class="pm-block__n">${g.list.length}</span></h3>` +
        `<div class="pm-topics">${g.list.map((t) => topicCard(t, 'geral')).join('')}</div></section>`).join('');
  }

  // ---- Estatísticas de uso (aba "Pontos Vitais" do admin) -------------------------
  // Grava em access_logs com volume 'mapa'. O banco só aceita certas ações, então
  // tudo vai como 'view' e o tipo fica no prefixo de `file`: 'd:' doença, 'p:' ponto,
  // 't:' texto aberto; 'mapa-pontos-vitais' é a abertura da página. Espera a sessão do Supabase: logAccess
  // descarta em silêncio o que chega antes dela. Falhar aqui nunca afeta a página.
  let _sessao = null;
  function sessaoPronta() {
    if (!_sessao) {
      _sessao = (async () => {
        for (let i = 0; i < 40; i++) {
          try {
            const supa = window.supabaseAuth && window.supabaseAuth.supabase;
            if (supa && (await supa.auth.getSession()).data.session) return true;
          } catch (e) { /* tenta de novo */ }
          await new Promise((r) => setTimeout(r, 300));
        }
        _sessao = null;   // login demorado: o próximo registro volta a esperar
        return false;
      })();
    }
    return _sessao;
  }
  function registrar(file) {
    sessaoPronta()
      .then((ok) => ok && window.supabaseAuth.logAccess('mapa', file))
      .catch(() => {});
  }
  // Uma consulta = abrir a ficha de uma doença ou de um ponto (por clique, link
  // ou figura). Filtros e "mostrar todos" refazem o painel, mas não contam de novo.
  let _ultimaFicha = '';
  function registrarFicha() {
    const ficha = state.tab === 'doencas' && state.cond ? `d:${state.cond}`
      : state.tab === 'corpo' && state.ponto ? `p:${state.ponto}` : '';
    if (ficha && ficha !== _ultimaFicha) registrar(ficha);
    _ultimaFicha = ficha;
  }

  // ---- Render geral -------------------------------------------------------------
  function render(opts = {}) {
    const panel = $('#pm-panel');
    if (!panel) return;
    let html;
    if (state.tab === 'doencas') html = state.cond ? renderCondDetail(state.cond) : renderCondList();
    else if (state.tab === 'corpo') html = state.ponto ? renderPontoDetail(state.ponto) : renderPontoList();
    else html = renderPrincipios();
    panel.innerHTML = html;

    document.querySelectorAll('.pm-tab').forEach((b) => {
      const on = b.dataset.tab === state.tab;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    const wrap = $('#pm-app');
    if (wrap) wrap.dataset.tab = state.tab;
    paintFigure();
    applyLang();
    registrarFicha();
    state.open.forEach((k) => loadText(k));
    if (!opts.keepHash) writeHash();
    if (opts.scroll) {
      const top = $('#pm-app');
      if (top && top.getBoundingClientRect().top < 0) top.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    if (opts.focusSearch) { const i = $('#pm-q'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }
  }

  function writeHash() {
    let h = '';
    if (state.tab === 'doencas' && state.cond) h = `#d=${state.cond}`;
    else if (state.tab === 'corpo') h = state.ponto ? `#p=${state.ponto}` : '#corpo';
    else if (state.tab === 'principios') h = '#principios';
    if (h !== location.hash) history.replaceState(null, '', h || location.pathname + location.search);
  }
  function readHash() {
    const h = decodeURIComponent(location.hash.replace(/^#/, ''));
    if (h.startsWith('d=') && condById.has(h.slice(2))) { state.tab = 'doencas'; state.cond = h.slice(2); }
    else if (h.startsWith('p=') && pontoById.has(h.slice(2))) { state.tab = 'corpo'; state.ponto = h.slice(2); }
    else if (h === 'corpo') state.tab = 'corpo';
    else if (h === 'principios') state.tab = 'principios';
  }

  function gotoCond(cid) {
    if (!condById.has(cid)) return;
    state.tab = 'doencas'; state.cond = cid; state.open.clear(); state.more = false; state.causa = null;
    render({ scroll: true });
  }
  function gotoPonto(pid) {
    if (!pontoById.has(pid)) return;
    state.tab = 'corpo'; state.ponto = pid; state.open.clear(); state.more = false; state.causa = null;
    render({ scroll: true });
  }

  // ---- Texto do Ensinamento (Storage) -------------------------------------------
  let _storage = null;
  const _files = new Map();
  function fetchFile(f) {
    if (!_files.has(f)) {
      if (!_storage) _storage = import('./storage.js').then((m) => m.storageFetch);
      _files.set(f, _storage.then((fn) => fn(`${VOL}/${f}.json`)).then((data) =>
        (data.themes || []).flatMap((th) => th.topics || [])));
      _files.get(f).catch(() => _files.delete(f));
    }
    return _files.get(f);
  }

  // HTML do acervo -> parágrafos seguros (só texto + rótulos em negrito).
  function toParagraphs(html, dropTitle) {
    let s = String(html || '');
    if (dropTitle) s = s.replace(/^\s*<b>\s*<font[^>]*size="\+2"[^>]*>[\s\S]*?<\/font>\s*<\/b>/i, '');
    s = s.replace(/<br\s*\/?>/gi, '\n').replace(/<hr\s*\/?>/gi, '\n')
      .replace(/<b>/gi, '\u0001').replace(/<\/b>/gi, '\u0002')
      .replace(/<[^>]+>/g, '');
    const ta = document.createElement('textarea');
    ta.innerHTML = s;
    s = ta.value;
    return s.split(/\n+/).map((p) => p.trim()).filter(Boolean);
  }
  function paraHtml(p, re) {
    let h = esc(p);
    if (re) h = h.replace(re, (m) => `<mark class="pm-mark">${m}</mark>`);
    h = h.replace(/\u0001/g, '<strong>').replace(/\u0002/g, '</strong>');
    // negrito sem fechamento não pode vazar para o resto da página
    const opens = (h.match(/<strong>/g) || []).length;
    const closes = (h.match(/<\/strong>/g) || []).length;
    if (opens > closes) h += '</strong>'.repeat(opens - closes);
    const isLabel = /^<strong>[^<]{1,60}<\/strong>$/.test(h);
    return `<p class="${isLabel ? 'pm-text__label' : ''}">${h}</p>`;
  }
  // Termos a realçar no texto, por ponto indicado no tópico.
  function markRegex(t) {
    const parts = [];
    (t.p || []).forEach(([pid]) => {
      const p = pontoById.get(pid);
      if (p && p.kw) parts.push(p.kw);
    });
    if (!parts.length) return null;
    try { return new RegExp(`(?<![\\p{L}])(?:${parts.join('|')})(?![\\p{L}])`, 'giu'); }
    catch (e) { return null; }
  }

  function loadText(k) {
    const box = document.querySelector(`.pm-topic__text[data-text="${CSS.escape(k)}"]`);
    if (!box || box.dataset.loaded) return;
    const t = TOPICS.find((x) => key(x) === k);
    if (!t) return;
    box.innerHTML = `<p class="pm-text__status">${bi('Carregando o Ensinamento…', '御教えを読み込み中…')}</p>`;
    applyLang();
    fetchFile(t.f).then((topics) => {
      const live = document.querySelector(`.pm-topic__text[data-text="${CSS.escape(k)}"]`);
      if (!live) return;
      const src = topics[t.i];
      if (!src) throw new Error('tópico não encontrado');
      const re = markRegex(t);
      const pt = toParagraphs(src.content_pt || src.content_ptbr || '', true).map((p) => paraHtml(p, re)).join('');
      const ja = toParagraphs(src.content || '', true).map((p) => paraHtml(p, null)).join('');
      live.innerHTML = `<div class="lang-pt">${pt}</div><div class="lang-ja" style="display:none">${ja || pt}</div>`;
      live.dataset.loaded = '1';
      applyLang();
    }).catch(() => {
      const live = document.querySelector(`.pm-topic__text[data-text="${CSS.escape(k)}"]`);
      if (!live) return;
      const url = `reader.html?vol=${VOL}&file=${encodeURIComponent(t.f)}&topic=${t.i}`;
      live.innerHTML = `<p class="pm-text__status">${bi('Não foi possível carregar o texto aqui.', '本文を読み込めませんでした。')} ` +
        `<a class="pm-link" href="${url}">${bi('Abrir no leitor', 'リーダーで開く')} →</a></p>`;
      applyLang();
    });
  }

  // ---- Eventos ------------------------------------------------------------------
  function bind() {
    document.querySelectorAll('.pm-tab').forEach((b) => b.addEventListener('click', () => {
      if (state.tab === b.dataset.tab && !state.cond && !state.ponto) return;
      state.tab = b.dataset.tab; state.cond = null; state.ponto = null; state.open.clear(); state.more = false; state.causa = null;
      render();
    }));

    const app = $('#pm-app');
    app.addEventListener('click', (e) => {
      const hot = e.target.closest('.pm-hot, .pm-livre');
      if (hot) { gotoPonto(hot.dataset.p); return; }
      const gp = e.target.closest('[data-goto-ponto]');
      if (gp) { gotoPonto(gp.dataset.gotoPonto); return; }
      const gc = e.target.closest('[data-goto-cond]');
      if (gc) { gotoCond(gc.dataset.gotoCond); return; }
      const ca = e.target.closest('[data-causa]');
      if (ca) {
        state.causa = ca.dataset.causa || null; state.open.clear(); state.more = false;
        render();
        const b = $(`[data-causa="${state.causa || ''}"]`);   // o painel foi refeito: devolve o foco
        if (b) b.focus({ preventScroll: true });
        return;
      }
      const cat = e.target.closest('.pm-cat');
      if (cat) { state.cat = cat.dataset.cat || null; render(); return; }
      const back = e.target.closest('[data-back]');
      if (back) { state.tab = back.dataset.back; state.cond = null; state.ponto = null; state.open.clear(); state.more = false; state.causa = null; render({ scroll: true }); return; }
      const more = e.target.closest('[data-more]');
      if (more) { state.more = true; render(); return; }
      const tg = e.target.closest('[data-toggle-text]');
      if (tg) {
        const k = tg.dataset.toggleText;
        const art = tg.closest('.pm-topic');
        const box = art.querySelector('.pm-topic__text');
        const open = !state.open.has(k);
        if (open) state.open.add(k); else state.open.delete(k);
        art.classList.toggle('is-open', open);
        box.hidden = !open;
        tg.setAttribute('aria-expanded', open ? 'true' : 'false');
        tg.innerHTML = open ? bi('Fechar o texto', '本文を閉じる') : bi('Ler aqui', 'ここで読む');
        applyLang();
        if (open) { loadText(k); registrar(`t:${k}`); }
      }
    });
    app.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const hot = e.target.closest && e.target.closest('.pm-hot');
      if (hot) { e.preventDefault(); gotoPonto(hot.dataset.p); }
    });
    // Realce cruzado: passar sobre um ponto (figura ou lista) mostra o nome e acende o ponto.
    const hover = (pid, on) => {
      document.querySelectorAll(`.pm-hot[data-p="${pid}"]`).forEach((g) => g.classList.toggle('is-hover', on));
      setFigHint(on ? pid : null);
    };
    ['mouseover', 'focusin'].forEach((ev) => app.addEventListener(ev, (e) => {
      const el = e.target.closest && e.target.closest('.pm-hot, [data-hover-ponto], .pm-livre');
      if (el) hover(el.dataset.p || el.dataset.hoverPonto, true);
    }));
    ['mouseout', 'focusout'].forEach((ev) => app.addEventListener(ev, (e) => {
      const el = e.target.closest && e.target.closest('.pm-hot, [data-hover-ponto], .pm-livre');
      if (el) hover(el.dataset.p || el.dataset.hoverPonto, false);
    }));
    app.addEventListener('input', (e) => {
      if (e.target.id !== 'pm-q') return;
      state.q = e.target.value;
      render({ focusSearch: true, keepHash: true });
    });
    window.addEventListener('hashchange', () => {
      state.cond = null; state.ponto = null; state.open.clear(); state.more = false; state.causa = null;
      readHash(); render({ keepHash: true });
    });
  }

  function renderStat() {
    const stat = $('#pm-stat');
    if (!stat) return;
    const nC = D.conds.filter((c) => condCount(c.id) > 0).length;
    const nP = D.pontos.filter((p) => pontoCount(p.id) > 0).length;
    stat.innerHTML = bi(`${TOPICS.length} ensinamentos · ${nC} condições · ${nP} pontos`,
      `御教え ${TOPICS.length}篇 · 症状 ${nC} · 急所 ${nP}`);
  }

  function init() {
    const panel = $('#pm-panel');
    if (!D || !Array.isArray(D.topicos)) {
      if (panel) panel.innerHTML = `<div class="dm-empty">Dados não carregados.</div>`;
      return;
    }
    // Volume inteiro bloqueado para este usuário → volta ao início.
    try {
      if (typeof isLimitedUser === 'function' && isLimitedUser()) {
        const cfg = getAccessConfig();
        if (cfg && cfg[VOL] === 'all') { window.location.replace('index.html'); return; }
      }
    } catch (e) { /* segue */ }

    buildIndexes();
    const fig = $('#pm-figure');
    if (fig) fig.innerHTML = buildFigure();
    renderStat();
    bind();
    registrar('mapa-pontos-vitais');
    readHash();
    render({ keepHash: true });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
