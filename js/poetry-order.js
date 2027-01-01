/**
 * poetry-order.js — ordem da lista de seções nas 6 coletâneas.
 *
 *   livro = ordem da publicação (padrão)
 *   alfa  = alfabética no idioma do site: A–Z pelo título em português, sem
 *           contar o artigo inicial, ou 五十音順 pela leitura em kana
 *
 * Os poemas ficam sempre na ordem do livro. A escolha dura a sessão e
 * acompanha o leitor de uma coletânea para outra.
 */
(function () {
  'use strict';

  const STORE_KEY = 'poetry_section_order';
  const _ptCollator = new Intl.Collator('pt', { sensitivity: 'base', numeric: true, ignorePunctuation: true });
  const _jaCollator = new Intl.Collator('ja');

  // ─── Chave em português ─────────────────────────────────────
  function ptKey(s) {
    const clean = String(s.title_pt || s.title_jp || '').replace(/^[^\p{L}\p{N}]+/u, '');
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

  // Leitura das seções que vêm sem ela nos dados (Yama to Mizu, Cerimônias e
  // o apêndice da edição revisada). Serve só para ordenar: não é da fonte e
  // não deve aparecer na tela.
  const SECTION_KANA = Object.fromEntries(`
    春すぎぬ:はるすぎぬ 日月:にちげつ 富士:ふじ 光:ひかり 乾坤山:けんこんざん 安房歌紀行:あわうたきこう 恋:こい 梅雨:つゆ 水郷めぐり:すいごうめぐり 五月雨:さみだれ
    ハルナ登山:はるなとざん 稲妻:いなずま 蛍:ほたる 月の光:つきのひかり 海:うみ 更生:こうせい 七夕:たなばた 雁:かり 虫:むし 或人達へ:あるひとたちへ 秋:あき
    社会と思想:しゃかいとしそう 社会:しゃかい 日本よ:にほんよ 月:つき 日光の秋:にっこうのあき 紅葉:もみじ 偶像:ぐうぞう 世界の今:せかいのいま 古池:ふるいけ
    武蔵野の秋:むさしののあき 筑波紀行:つくばきこう 筑波根の秋:つくばねのあき 初冬:しょとう 落葉:おちば 雀:すずめ 新春:しんしゅん 暁の鶏声:あかつきのけいせい 寒夜:かんや 暮:くれ
    彼:かれ 雪:ゆき 憤る:いきどおる 感情:かんじょう 動く:うごく 春:はる 陽炎:かげろう 梵鐘:ぼんしょう 梅花:ばいか 春の山:はるのやま 塵埃:じんあい 釣:つり 星:ほし
    霞:かすみ 自分の今:じぶんのいま 熱海:あたみ 鐘の音:かねのね 苔:こけ 桜:さくら 桜ちり:さくらちり 春の風:はるのかぜ 二子の桃:ふたこのもも 能登近く:のとちかく 夜汽車:よぎしゃ
    初秋:しょしゅう 秋草:あきくさ 自動車は走る:じどうしゃははしる 新宿:しんじゅく 炭火:すみび 秋晴れ:あきばれ 蜻蛉:とんぼ 寒月:かんげつ 冬庭:ふゆにわ 銀座の夜:ぎんざのよる
    冬木立:ふゆこだち 霜:しも 大森:おおもり 品川:しながわ 豊島:としま 目黒:めぐろ 淀橋:よどばし 滝:たき 杉並:すぎなみ 城東:じょうとう 足立:あだち 江戸川:えどがわ
    荏原:えばら 葛飾:かつしか 王子:おうじ 渋谷:しぶや 荒川:あらかわ 蒲田:かまた 中野:なかの 板橋:いたばし 向島:むこうじま 冬の夜:ふゆのよる 浅春:せんしゅん
    時局と日本:じきょくとにほん 春の空:はるのそら 冬の街:ふゆのまち 生む:うむ 子:こ わが性:わがさが 代議政体:だいぎせいたい 世界:せかい 桜の頃:さくらのころ
    浅春を惜しむ:せんしゅんをおしむ 庭めぐむ:にわめぐむ 世を観る:よをみる 摘草:つみくさ 雨の日:あめのひ 青:あお 朝:あさ 世相:せそう 蝶:ちょう 快よき:こころよき 初夏:しょか
    浴後:よくご 長瀞:ながとろ 人の心:ひとのこころ 藤:ふじ 桐の花:きりのはな 朝月:あさづき 夕月:ゆうづき 蛙:かえる 夏の月:なつのつき 夏の女:なつのおんな 河原撫子:かわらなでしこ
    奥日光:おくにっこう 吾:われ 夏来る:なつきたる 山寺の夏:やまでらのなつ 白雨:はくう 日盛り:ひざかり 虹:にじ 夏の多摩川:なつのたまがわ 小春日:こはるび 秋うごく:あきうごく
    蜩:ひぐらし 萩:はぎ 吾と人:われとひと 五・一五事件:ごいちごじけん 蝉:せみ 秋風:あきかぜ 赤蜻蛉:あかとんぼ 秋空:あきぞら 武蔵野をゆく:むさしのをゆく 今:いま
    冬近し:ふゆちかし 晩秋:ばんしゅう 武蔵野探秋:むさしのたんしゅう 折にふれて:おりにふれて 非常時:ひじょうじ 待つ:まつ 松茸:まつたけ 冬枯:ふゆがれ 冬静か:ふゆしずか
    白鷺:しらさぎ 小雀:こすずめ 日本:にほん 初春:はつはる わが家:わがや 冬晴:ふゆばれ 追羽子:おいばね 水仙:すいせん 年の始め:としのはじめ 対座:たいざ 時局:じきょく
    鶯:うぐいす 世紀末:せいきまつ 冬陽:ふゆび 柳:やなぎ 夜桜:よざくら 鳩:はと 思ふ:おもう 春の山路:はるのやまじ 希望:きぼう 燕:つばめ 温泉:おんせん 五月の街:ごがつのまち
    この頃:このごろ 金:かね 心:こころ 縁日:えんにち 天国:てんごく 公園の秋:こうえんのあき 秋陽:あきび 世外:せがい 秋の町:あきのまち 秋たけぬ:あきたけぬ 吾を観る:われをみる
    夕鴉:ゆうがらす 野分:のわき 夢:ゆめ 人の道:ひとのみち 冬の月:ふゆのつき 春立つ:はるたつ 女:おんな 雨後:うご 春の水:はるのみず 身辺詠（一）:しんぺんえいいち
    身辺詠（二）:しんぺんえいに 新居:しんきょ 新芽:しんめ 六月の空:ろくがつのそら 玉川:たまがわ 昭和九年四月:しょうわくねんしがつ 春の大御祭:はるのおおみまつり
    万照殿仮地鎮祭:ばんしょうでんかりじちんさい 新年の御歌:しんねんのみうた 立春の日の御歌:りっしゅんのひのみうた 立春の御歌:りっしゅんのみうた
    昭和２４年４月４日:しょうわにじゅうよねんしがつよっか 新年御歌:しんねんみうた 立春御歌:りっしゅんみうた 五六七祭御歌:みろくさいみうた 光宝会大祭御歌:こうほうかいたいさいみうた
    春の大祭:はるのたいさい 秋季大祭御詠:しゅうきたいさいぎょえい 御聖誕祭御歌:ごせいたんさいみうた 立春祭御歌:りっしゅんさいみうた 春季大祭御詠:しゅんきたいさいぎょえい
    日光殿落成記念祭御歌:にっこうでんらくせいきねんさいみうた 御生誕祭御歌:ごせいたんさいみうた 美術館開館兼神仙郷完成記念祝賀式典御歌昭和２７年６月１５日:びじゅつかんかいかん
    春季大祭御歌:しゅんきたいさいみうた 箱根地上天国完成記念祭御歌:はこねちじょうてんごく 秋季大祭御歌:しゅうきたいさいみうた 付録:ふろく 勅題「朝の海」:ちょくだいあさのうみ
  `.trim().split(/\s+/).map(x => x.split(':')));

  function jaKey(s) {
    if (s.title_furigana) return _onlyKana(s.title_furigana);
    // Uma seção do Yama to Mizu tem os títulos PT/JP trocados, outra traz o
    // português entre parênteses no campo japonês.
    for (const t of [s.title_jp, s.title_pt]) {
      const kana = SECTION_KANA[String(t || '').replace(/\s+/g, '').split('(')[0]];
      if (kana) return _onlyKana(kana);
    }
    return romajiToKana(s.title_romaji) || _onlyKana(String(s.title_jp || ''));
  }

  // ─── Estado ─────────────────────────────────────────────────
  let _alfa = false;
  try { _alfa = sessionStorage.getItem(STORE_KEY) === 'alfa'; } catch (_) { }

  const _lang = () => { try { return localStorage.getItem('site_lang') || 'pt'; } catch (_) { return 'pt'; } };

  // Seções com título repetido ficam na ordem do livro entre si.
  function sortSections(sections) {
    if (!_alfa) return sections;
    const ja = _lang() === 'ja';
    const key = ja ? jaKey : ptKey;
    const col = ja ? _jaCollator : _ptCollator;
    return sections.map(s => ({ s, k: key(s) }))
      .sort((a, b) => (!a.k !== !b.k ? (a.k ? -1 : 1) : col.compare(a.k, b.k)))
      .map(x => x.s);
  }

  // ─── Controle ao lado do rótulo "Seções" ────────────────────
  // `first` troca o nome do primeiro botão onde a ordem padrão não é a do
  // livro (Warai no Izumi).
  function mountSections(listEl, onChange, first) {
    const label = listEl && listEl.previousElementSibling;
    if (!label) return;
    const f = first || { pt: 'Livro', ja: '掲載順', tip: 'Seções na ordem do livro' };
    const bar = document.createElement('div');
    bar.className = 'poetry-order';
    bar.setAttribute('role', 'group');
    bar.setAttribute('aria-label', 'Ordem da lista');
    bar.innerHTML = `
      <button type="button" class="poetry-order__btn" data-order="livro" title="${f.tip}">
        <span class="lang-pt">${f.pt}</span><span class="lang-ja">${f.ja}</span>
      </button>
      <button type="button" class="poetry-order__btn" data-order="alfa" title="Lista em ordem alfabética">
        <span class="lang-pt">A–Z</span><span class="lang-ja">五十音順</span>
      </button>`;
    label.classList.add('poetry-sidebar__label--order');
    label.appendChild(bar);

    let shownLang = _lang();
    const sync = () => bar.querySelectorAll('.poetry-order__btn').forEach(b => {
      b.setAttribute('aria-pressed', String((b.dataset.order === 'alfa') === _alfa));
    });
    const render = () => {
      onChange();
      if (typeof setLanguage === 'function') setLanguage(_lang(), false);
    };
    bar.addEventListener('click', (e) => {
      const btn = e.target.closest('.poetry-order__btn');
      if (!btn || (btn.dataset.order === 'alfa') === _alfa) return;
      _alfa = !_alfa;
      try { sessionStorage.setItem(STORE_KEY, _alfa ? 'alfa' : 'livro'); } catch (_) { }
      sync();
      render();
    });
    // A ordem alfabética segue o idioma. O setLanguage regrava o lang a cada
    // render, por isso só reage quando o idioma muda mesmo.
    new MutationObserver(() => {
      if (_lang() === shownLang) return;
      shownLang = _lang();
      if (_alfa) render();
    }).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
    sync();
  }

  window._poetryOrder = { mountSections, sortSections, _test: { jaKey, romajiToKana } };
})();
