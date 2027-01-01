/**
 * poetry-order.js — ordem dos poemas nas 6 coletâneas.
 *
 *   livro = ordem da publicação (padrão)
 *   pt    = A–Z pelo título em português, sem contar o artigo inicial
 *           (no Warai no Izumi o título é o tema, então vale a tradução)
 *   ja    = 五十音順 pela leitura em kana
 *
 * No site em japonês o título em português não aparece: 'pt' vale como 'ja'.
 * A escolha dura a sessão e acompanha o leitor de uma coletânea para outra.
 */
(function () {
  'use strict';

  const STORE_KEY = 'poetry_order';
  const MODES = ['livro', 'pt', 'ja'];
  const _ptCollator = new Intl.Collator('pt', { sensitivity: 'base', numeric: true, ignorePunctuation: true });
  const _jaCollator = new Intl.Collator('ja');

  // ─── Chave em português ─────────────────────────────────────
  function ptKey(p) {
    const text = String(p.translation_pt || p.title || p.translation || '');
    const clean = text.replace(/^[^\p{L}\p{N}]+/u, '');
    return clean.replace(/^(?:os?|as?|um|uma|uns|umas)\s+[^\p{L}\p{N}]*(?=[\p{L}\p{N}])/iu, '');
  }

  // ─── Chave em japonês ───────────────────────────────────────
  const _toHira = (s) => s.replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60));
  const _onlyKana = (s) => _toHira(s).replace(/[○〇◯]/g, 'まる').replace(/[^ぁ-ゖゝゞー]/g, '');

  const ROMAJI = {};
  const _row = (cons, kana) => 'aiueo'.split('').forEach((v, i) => {
    const k = kana.split(' ')[i];
    if (k && k !== '-') ROMAJI[cons + v] = k;
  });
  _row('', 'あ い う え お'); _row('k', 'か き く け こ'); _row('g', 'が ぎ ぐ げ ご');
  _row('s', 'さ し す せ そ'); _row('z', 'ざ じ ず ぜ ぞ'); _row('t', 'た ち つ て と');
  _row('d', 'だ ぢ づ で ど'); _row('n', 'な に ぬ ね の'); _row('h', 'は ひ ふ へ ほ');
  _row('b', 'ば び ぶ べ ぼ'); _row('p', 'ぱ ぴ ぷ ぺ ぽ'); _row('m', 'ま み む め も');
  _row('y', 'や - ゆ - よ'); _row('r', 'ら り る れ ろ'); _row('w', 'わ ゐ - ゑ を');
  _row('f', 'ふぁ ふぃ ふ ふぇ ふぉ'); _row('j', 'じゃ じ じゅ じぇ じょ'); _row('v', 'ゔぁ ゔぃ ゔ ゔぇ ゔぉ');
  _row('sh', 'しゃ し しゅ しぇ しょ'); _row('ch', 'ちゃ ち ちゅ ちぇ ちょ'); _row('ts', '- - つ - -');
  for (const [c, k] of Object.entries({ k: 'き', g: 'ぎ', n: 'に', h: 'ひ', b: 'び', p: 'ぴ', m: 'み', r: 'り' })) {
    _row(c + 'y', `${k}ゃ - ${k}ゅ - ${k}ょ`);
  }

  function romajiToKana(text) {
    const s = String(text || '').toLowerCase()
      .replace(/ā/g, 'aa').replace(/ī/g, 'ii').replace(/ū/g, 'uu').replace(/ē/g, 'ee').replace(/ō/g, 'ou')
      .replace(/[^a-z]/g, ' ');
    let out = '';
    for (let i = 0; i < s.length;) {
      const syl = [3, 2, 1].map(n => s.substr(i, n)).find(x => ROMAJI[x]);
      if (syl) { out += ROMAJI[syl]; i += syl.length; continue; }
      if (s[i] === 'n') out += 'ん';
      else if (s[i] !== ' ' && (s[i] === s[i + 1] || s.substr(i, 3) === 'tch')) out += 'っ';
      i++;
    }
    return out;
  }

  // Inicial sem dakuten nem kana pequeno: が → か, っ → つ.
  const SMALL = { ぁ: 'あ', ぃ: 'い', ぅ: 'う', ぇ: 'え', ぉ: 'お', っ: 'つ', ゃ: 'や', ゅ: 'ゆ', ょ: 'よ', ゎ: 'わ' };
  const _kanaInitial = (s) => {
    const c = (s || '').normalize('NFD').charAt(0);
    return SMALL[c] || c;
  };

  function jaKey(p) {
    if (p.reading_hira) return _onlyKana(p.reading_hira);
    // Warai no Izumi só tem romaji, com falhas. Quando o verso já começa em
    // kana, o próprio texto manda se o romaji disser outra coisa.
    const fromRomaji = romajiToKana(p.reading);
    const head = String(p.original || '').replace(/^[^\p{L}○〇◯]+/u, '').match(/^[ぁ-ゖァ-ヶー○〇◯]+/u);
    if (head) {
      const own = _onlyKana(head[0]);
      if (_kanaInitial(own) !== _kanaInitial(fromRomaji)) return own;
    }
    return fromRomaji;
  }

  // ─── Estado ─────────────────────────────────────────────────
  let _mode = 'livro';
  try {
    const saved = sessionStorage.getItem(STORE_KEY);
    if (MODES.includes(saved)) _mode = saved;
  } catch (_) { }

  const _lang = () => { try { return localStorage.getItem('site_lang') || 'pt'; } catch (_) { return 'pt'; } };
  const mode = () => (_mode === 'pt' && _lang() === 'ja' ? 'ja' : _mode);
  const isSorted = () => mode() !== 'livro';

  // ─── Ordenar e agrupar por letra ────────────────────────────
  const _cache = { pt: new WeakMap(), ja: new WeakMap() };
  function _key(p, m) {
    if (!_cache[m].has(p)) _cache[m].set(p, m === 'pt' ? ptKey(p) : jaKey(p));
    return _cache[m].get(p);
  }

  function sort(poems) {
    const m = mode();
    if (m === 'livro') return poems;
    const col = m === 'pt' ? _ptCollator : _jaCollator;
    return poems.slice().sort((a, b) => {
      const ka = _key(a, m), kb = _key(b, m);
      if (!ka !== !kb) return ka ? -1 : 1;   // sem chave vai para o fim
      return col.compare(ka, kb);
    });
  }

  function letterOf(p) {
    const m = mode();
    const k = _key(p, m);
    if (m === 'ja') return _kanaInitial(k) || '他';
    const c = k.normalize('NFD').charAt(0).toUpperCase();
    return /[A-Z]/.test(c) ? c : '#';
  }

  // → [{ letter, poems }], no mesmo formato das seções do livro.
  function groups(poems) {
    const out = [];
    for (const p of sort(poems)) {
      const letter = letterOf(p);
      const last = out[out.length - 1];
      if (last && last.letter === letter) last.poems.push(p);
      else out.push({ letter, poems: [p] });
    }
    return out;
  }

  const headingHtml = (group) =>
    `<h2 class="poetry-letter-heading"${mode() === 'ja' ? ' lang="ja"' : ''}>${group.letter}</h2>`;

  // ─── Controle acima da lista ────────────────────────────────
  function mount(listEl, onChange) {
    if (!listEl) return;
    const bar = document.createElement('div');
    bar.className = 'poetry-order';
    bar.setAttribute('role', 'group');
    bar.innerHTML = `
      <span class="poetry-order__label" id="poetryOrderLabel">
        <span class="lang-pt">Ordem</span><span class="lang-ja">並び順</span>
      </span>
      <div class="poetry-order__options">
        <button type="button" class="poetry-order__btn" data-order="livro">
          <span class="lang-pt">Do livro</span><span class="lang-ja">掲載順</span>
        </button>
        <button type="button" class="poetry-order__btn lang-pt" data-order="pt"
                title="Ordem alfabética em português, sem contar o artigo inicial" aria-label="Alfabética em português, A a Z">A–Z</button>
        <button type="button" class="poetry-order__btn" data-order="ja"
                title="Ordem alfabética japonesa, pela leitura (五十音順)">
          <span class="lang-pt" lang="ja">あいうえお</span><span class="lang-ja">五十音順</span>
        </button>
      </div>`;
    bar.setAttribute('aria-labelledby', 'poetryOrderLabel');
    listEl.insertAdjacentElement('beforebegin', bar);

    let shown = mode();
    const sync = () => {
      shown = mode();
      bar.querySelectorAll('.poetry-order__btn').forEach(b => {
        b.setAttribute('aria-pressed', String(b.dataset.order === shown));
      });
    };
    bar.addEventListener('click', (e) => {
      const btn = e.target.closest('.poetry-order__btn');
      if (!btn || btn.dataset.order === mode()) return;
      _mode = btn.dataset.order;
      try { sessionStorage.setItem(STORE_KEY, _mode); } catch (_) { }
      sync();
      onChange();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
    // Trocar o idioma pode trocar a ordem em vigor (A–Z ↔ 五十音順). O setLanguage
    // regrava o lang a cada render, por isso só reage quando a ordem muda mesmo.
    new MutationObserver(() => {
      if (mode() === shown) return;
      sync();
      onChange();
    }).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
    sync();
  }

  window._poetryOrder = { mount, isSorted, sort, groups, headingHtml, _test: { ptKey, jaKey, romajiToKana } };
})();
