// ============================================================
// Central de Ensinamentos Salvos — salvos.html
// Favoritos organizados em Pastas. Local primeiro (UI instantânea,
// funciona offline); depois faz merge com a nuvem (favorite_folders +
// synced_favorites.folder_id) e re-renderiza.
//
// Modelo local:
//   localStorage.savedFavorites : [{ vol, file, topic, title, topicTitle,
//                                    snippet, totalTopics, time, folderId }]
//   localStorage.favoriteFolders: [{ id, name, color, pos, time }]
// Uma pasta por Ensinamento (folderId null = "Sem pasta").
// ============================================================
(function () {
    'use strict';

    const lang = localStorage.getItem('site_lang') || 'pt';
    const isPt = lang !== 'ja';
    const T = isPt ? {
        allFolders: 'Todos',
        noFolder: 'Sem pasta',
        newFolder: 'Nova pasta',
        typeAll: 'Todos', typeTeach: 'Ensinamentos', typePoem: 'Poemas',
        empty: 'Nada salvo ainda.<br>No leitor toque em <b>Salvar</b>, ou nas coletâneas de poesia toque em <b>Guardar</b>.',
        emptyFolder: 'Nada nesta pasta ainda.<br>Arraste um item na lista para cá ou use <b>Mover</b>.',
        savedOn: (d) => d ? `salvo em ${d}` : '',
        move: 'Mover',
        remove: 'Remover',
        removeConfirm: 'Remover este item dos salvos?',
        rename: 'Renomear',
        color: 'Cor',
        del: 'Apagar pasta',
        renamePrompt: 'Novo nome da pasta:',
        newFolderPrompt: 'Nome da nova pasta:',
        deleteConfirm: 'Apagar esta pasta? Os itens voltam para "Sem pasta" — não são excluídos.',
        maxFolders: 'Limite de pastas atingido.',
        moveTitle: 'Mover para a pasta',
        cancel: 'Cancelar',
        create: 'Criar',
        save: 'Salvar',
        delOk: 'Apagar',
        topicN: (n, tot) => `Tópico ${n}/${tot}`,
        exportBtn: '📄 Exportar apostila',
        exportHint: 'Gera um documento Word (.doc) com os itens desta seleção — ensinamentos completos e poemas com japonês, romaji e tradução.',
        exportPreparing: 'Preparando…',
        exportEmpty: 'Nada para exportar nesta seleção.',
        exportNoStorage: 'Entre na sua conta para gerar a apostila.',
        exportFail: 'Não foi possível gerar a apostila. Tente novamente.',
        exportAllName: 'Meus Salvos',
        sortLabel: 'Ordenar:',
        sortRecent: 'Recentes',
        sortOld: 'Mais antigos',
        sortType: 'Tipo (poemas juntos)',
        sortTitle: 'Título (A–Z)',
        sortManual: 'Personalizada',
        sortHint: '≡ arraste os cards'
    } : {
        allFolders: 'すべて',
        noFolder: 'フォルダなし',
        newFolder: '新しいフォルダ',
        typeAll: 'すべて', typeTeach: '教え', typePoem: '詩',
        empty: 'まだ保存された教えはありません。<br>リーダーでタイトル下の<b>保存</b>をタップしてください。',
        emptyFolder: 'このフォルダには教えがありません。<br>一覧の教えをドラッグするか<b>移動</b>を使ってください。',
        savedOn: (d) => d ? `${d} に保存` : '',
        move: '移動',
        remove: '削除',
        removeConfirm: 'この教えを保存から削除しますか？',
        rename: '名前を変更',
        color: '色',
        del: 'フォルダを削除',
        renamePrompt: 'フォルダの新しい名前:',
        newFolderPrompt: '新しいフォルダの名前:',
        deleteConfirm: 'このフォルダを削除しますか？教えは「フォルダなし」に戻ります（削除されません）。',
        maxFolders: 'フォルダの上限に達しました。',
        moveTitle: 'フォルダへ移動',
        cancel: 'キャンセル',
        create: '作成',
        save: '保存',
        delOk: '削除',
        topicN: (n, tot) => `トピック ${n}/${tot}`,
        exportBtn: '📄 教材を書き出す',
        exportHint: 'この選択の項目を Word 文書（.doc）に書き出します（教えは全文、詩は日本語・ローマ字・訳）。',
        exportPreparing: '準備中…',
        exportEmpty: 'この選択に書き出す項目がありません。',
        exportNoStorage: 'ログインすると教材を作成できます。',
        exportFail: '教材を作成できませんでした。もう一度お試しください。',
        exportAllName: '保存した項目',
        sortLabel: '並び替え:',
        sortRecent: '新しい順',
        sortOld: '古い順',
        sortType: '種類（詩をまとめる）',
        sortTitle: 'タイトル順',
        sortManual: 'カスタム',
        sortHint: '≡ カードをドラッグ'
    };

    const FOLDER_COLORS = ['#b8860b', '#c0562f', '#2f7d5b', '#3b6ea5', '#7a5ba5', '#8a8a8a'];
    const MAX_FOLDERS = 50;

    // Poesia: um favorito de poema (vol='poetry') aponta pra página da
    // coletânea, não pro leitor. Este mapa dá o nome da coletânea e remonta o
    // deep-link ?poem=<id-string> a partir de (file, número) — `id(n)` espelha
    // como cada poetry-*.js monta o topicId do card. ⚠ Nova coletânea de
    // poesia = adicionar uma entrada aqui.
    const POEM_COLLECTIONS = {
        'yama-to-mizu':     { page: 'yama-to-mizu.html',     pt: 'Yama to Mizu',                          ja: '山と水',            id: (n) => `yama_n${n}` },
        'warai-no-izumi':   { page: 'warai-no-izumi.html',   pt: 'Warai no Izumi',                        ja: '笑の泉',            id: (n) => `waraino_${String(n).padStart(4, '0')}` },
        'akimaro-kineishu': { page: 'akimaro-kineishu.html', pt: "Akemaro Kin'eishū",                     ja: '明麿近詠集',        id: (n) => `akimaro_n${n}` },
        'gosanka-shoban':   { page: 'gosanka-shoban.html',   pt: 'Coletânea de Salmos — Primeira Edição', ja: '御讃歌集（初版）',   id: (n) => `shoban_n${n}` },
        'gosanka-kaitei':   { page: 'gosanka-kaitei.html',   pt: 'Coletânea de Salmos — Edição Revisada', ja: '御讃歌集（改訂版）', id: (n) => `kaitei_n${n}` },
        'gosanka-shikiten': { page: 'gosanka-shikiten.html', pt: 'Salmos Sagrados para Cada Cerimônia',   ja: '各式典における御讃歌', id: (n) => `shikiten_n${n}` },
    };

    // ?pasta=<id> abre já dentro de uma pasta. Usado pelo modal de descoberta,
    // que guarda em "Para ler depois" e precisa levar a pessoa ao lugar certo —
    // cair em "Todos" faria ela procurar o que acabou de guardar.
    // Se a pasta não existir (link velho), o guard mais abaixo devolve pra 'all'.
    let selected = 'all'; // 'all' | 'none' | <folderId>
    try {
        const _p = new URLSearchParams(location.search).get('pasta');
        if (_p) selected = _p;
    } catch (e) { }
    let typeFilter = 'all'; // 'all' | 'teaching' | 'poetry' — filtro por tipo de item
    // Ordenação da lista. 'manual' = ordem que o usuário arrasta (só local, por
    // enquanto). A ordem manual vira a ordem do .doc exportado — útil p/ apostila.
    let sortMode = localStorage.getItem('salvosSortMode') || 'recent'; // recent|old|type|title|manual
    const favType = (f) => f.vol === 'poetry' ? 'poetry' : 'teaching';
    // Chaves alteradas nesta sessão — o merge da nuvem não sobrescreve o que o
    // usuário acabou de mexer (evita reverter antes do cloud refletir).
    const touchedFavs = new Set();
    const touchedFolders = new Set();

    // ---------- storage helpers ----------
    const loadFavs = () => { try { return JSON.parse(localStorage.getItem('savedFavorites') || '[]'); } catch (e) { return []; } };
    const saveFavs = (a) => { try { localStorage.setItem('savedFavorites', JSON.stringify(a)); } catch (e) { } };
    const loadFolders = () => { try { return JSON.parse(localStorage.getItem('favoriteFolders') || '[]'); } catch (e) { return []; } };
    const saveFolders = (a) => { try { localStorage.setItem('favoriteFolders', JSON.stringify(a)); } catch (e) { } };
    const uuid = () => (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : ('f-' + Date.now() + '-' + Math.random().toString(16).slice(2));
    const filt = (arr) => (typeof _filterAccessible === 'function') ? _filterAccessible(arr) : arr;

    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    // Normaliza numeração de parte herdada do japonês: dígitos fullwidth
    // (０-９ / U+FF10-19) → normais, e o espaço fullwidth 　 antes do número →
    // espaço comum. Ex.: "Causa Fundamental da Doença　２" → "... Doença 2".
    const normNums = (s) => String(s == null ? '' : s)
        .replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
        .replace(/　+(?=\d)/g, ' ');
    const favKey = (f) => `${f.vol}:${f.file}:${f.topic || 0}`;
    const folderById = (id) => loadFolders().find(x => x.id === id) || null;
    // Ordem manual (lista de favKeys) — só localStorage por enquanto.
    const loadOrder = () => { try { return JSON.parse(localStorage.getItem('savedFavoritesOrder') || '[]'); } catch (e) { return []; } };
    const saveOrder = (a) => { try { localStorage.setItem('savedFavoritesOrder', JSON.stringify(a)); } catch (e) { } };

    // ---------- diálogos próprios (sem prompt/confirm/alert nativos, que são
    // bloqueados em PWA/standalone). Reusam os estilos .search-modal do tema. ----------
    function askText(titleText, initial, okLabel) {
        return new Promise((resolve) => {
            const ov = document.createElement('div');
            ov.className = 'search-modal-overlay active mini-dialog';
            ov.innerHTML =
                '<div class="search-modal" style="max-width:380px;">' +
                '<button class="modal-close-btn" data-act="cancel">&times;</button>' +
                '<div class="search-header"><h2 style="font-size:1.1rem;margin:0;color:var(--accent);">' + esc(titleText) + '</h2></div>' +
                '<div class="dlg-body">' +
                '<input type="text" class="dlg-input" maxlength="40" value="' + esc(initial || '') + '" style="width:100%; box-sizing:border-box; padding:10px 12px; border:1px solid var(--border); border-radius:8px; background:var(--surface); color:var(--text-main); font-size:1rem; font-family:inherit;">' +
                '<div class="dlg-actions">' +
                '<button type="button" class="notebook-btn" data-act="cancel">' + esc(T.cancel) + '</button>' +
                '<button type="button" class="notebook-btn" data-act="ok" style="background:var(--accent); color:#fff; border-color:var(--accent);">' + esc(okLabel || T.save) + '</button>' +
                '</div></div></div>';
            document.body.appendChild(ov);
            const input = ov.querySelector('.dlg-input');
            const done = (v) => { ov.remove(); resolve(v); };
            ov.addEventListener('click', (e) => { if (e.target === ov) done(null); });
            ov.querySelectorAll('[data-act="cancel"]').forEach(b => b.addEventListener('click', () => done(null)));
            ov.querySelector('[data-act="ok"]').addEventListener('click', () => done(input.value));
            input.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') { e.preventDefault(); done(input.value); }
                else if (e.key === 'Escape') { e.preventDefault(); done(null); }
            });
            setTimeout(() => { input.focus(); input.select(); }, 30);
        });
    }

    function confirmBox(message, opts) {
        opts = opts || {};
        return new Promise((resolve) => {
            const okColor = opts.danger ? '#ff3b30' : 'var(--accent)';
            const ov = document.createElement('div');
            ov.className = 'search-modal-overlay active mini-dialog';
            ov.innerHTML =
                '<div class="search-modal" style="max-width:380px;">' +
                '<div class="dlg-body">' +
                '<div class="dlg-message">' + message + '</div>' +
                '<div class="dlg-actions">' +
                (opts.hideCancel ? '' : '<button type="button" class="notebook-btn" data-act="cancel">' + esc(T.cancel) + '</button>') +
                '<button type="button" class="notebook-btn" data-act="ok" style="background:' + okColor + '; color:#fff; border-color:' + okColor + ';">' + esc(opts.okLabel || T.save) + '</button>' +
                '</div></div></div>';
            document.body.appendChild(ov);
            const done = (v) => { ov.remove(); resolve(v); };
            ov.addEventListener('click', (e) => { if (e.target === ov) done(false); });
            const cancelBtn = ov.querySelector('[data-act="cancel"]');
            if (cancelBtn) cancelBtn.addEventListener('click', () => done(false));
            ov.querySelector('[data-act="ok"]').addEventListener('click', () => done(true));
            ov.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); done(false); } });
            setTimeout(() => { const b = ov.querySelector('[data-act="ok"]'); if (b) b.focus(); }, 30);
        });
    }

    const notice = (message) => confirmBox(message, { hideCancel: true, okLabel: 'OK' });

    // ---------- cloud (fire-and-forget) ----------
    const cs = () => window._cloudSync;
    function cloudUpsertFolder(fo) { const c = cs(); if (c && c.upsertFolder) Promise.resolve(c.upsertFolder({ id: fo.id, name: fo.name, color: fo.color, pos: fo.pos })).catch(e => console.warn('[salvos] upsertFolder', e)); }
    function cloudDeleteFolder(id) { const c = cs(); if (c && c.deleteFolder) Promise.resolve(c.deleteFolder(id)).catch(e => console.warn('[salvos] deleteFolder', e)); }
    function cloudSetFavFolder(f, folderId) { const c = cs(); if (c && c.setFavoriteFolder) Promise.resolve(c.setFavoriteFolder(f.vol, f.file, f.topic || 0, folderId)).catch(e => console.warn('[salvos] setFavoriteFolder', e)); }
    function cloudRemoveFav(f) { const c = cs(); if (c && c.removeFavorite) Promise.resolve(c.removeFavorite(f.vol, f.file, f.topic || 0)).catch(e => console.warn('[salvos] removeFavorite', e)); }

    // ---------- mutations ----------
    function createFolder(name) {
        name = (name || '').trim().slice(0, 40);
        if (!name) return null;
        const folders = loadFolders();
        if (folders.length >= MAX_FOLDERS) { notice(T.maxFolders); return null; }
        const fo = { id: uuid(), name, color: FOLDER_COLORS[folders.length % FOLDER_COLORS.length], pos: folders.length, time: Date.now() };
        folders.push(fo);
        saveFolders(folders);
        touchedFolders.add(fo.id);
        cloudUpsertFolder(fo);
        return fo;
    }

    async function renameFolder(id) {
        const folders = loadFolders();
        const fo = folders.find(x => x.id === id);
        if (!fo) return;
        const name = await askText(T.renamePrompt, fo.name, T.save);
        if (name == null) return;
        const trimmed = name.trim().slice(0, 40);
        if (!trimmed) return;
        fo.name = trimmed;
        saveFolders(folders);
        touchedFolders.add(id);
        cloudUpsertFolder(fo);
        render();
    }

    function recolorFolder(id, color) {
        const folders = loadFolders();
        const fo = folders.find(x => x.id === id);
        if (!fo) return;
        fo.color = color;
        saveFolders(folders);
        touchedFolders.add(id);
        cloudUpsertFolder(fo);
        render();
    }

    async function deleteFolder(id) {
        if (!(await confirmBox(T.deleteConfirm, { danger: true, okLabel: T.delOk }))) return;
        saveFolders(loadFolders().filter(x => x.id !== id));
        touchedFolders.add(id);
        const favs = loadFavs();
        let touched = false;
        favs.forEach(f => { if (f.folderId === id) { f.folderId = null; touched = true; touchedFavs.add(favKey(f)); } });
        if (touched) saveFavs(favs);
        cloudDeleteFolder(id); // no cloud, ON DELETE SET NULL desarquiva os favoritos
        if (selected === id) selected = 'all';
        render();
    }

    function assignFolder(key, folderId) {
        const favs = loadFavs();
        const f = favs.find(x => favKey(x) === key);
        if (!f) return;
        f.folderId = folderId || null;
        saveFavs(favs);
        touchedFavs.add(key);
        cloudSetFavFolder(f, f.folderId);
        render();
    }

    async function removeFav(key) {
        if (!(await confirmBox(T.removeConfirm, { danger: true, okLabel: T.remove }))) return;
        const favs = loadFavs();
        const f = favs.find(x => favKey(x) === key);
        saveFavs(favs.filter(x => favKey(x) !== key));
        if (f) cloudRemoveFav(f);
        if (typeof window.updateFavIndicators === 'function') window.updateFavIndicators();
        render();
    }

    // ---------- move menu (funciona no desktop e no celular) ----------
    function openMoveMenu(key) {
        closeMoveMenu();
        const fav = loadFavs().find(x => favKey(x) === key);
        const cur = fav ? (fav.folderId || null) : null;
        const folders = loadFolders().slice().sort((a, b) => (a.pos || 0) - (b.pos || 0));
        const row = (fid, label, color, active) =>
            `<button type="button" class="move-opt${active ? ' active' : ''}" data-fid="${esc(fid)}" title="${esc(label)}">
                <span class="folder-dot" style="background:${color ? esc(color) : 'transparent'};${color ? '' : 'border:1px solid var(--border);'}"></span>
                <span class="folder-name">${esc(label)}</span>${active ? '<span class="move-check">✓</span>' : ''}
            </button>`;
        let opts = row('', T.noFolder, null, cur === null);
        for (const fo of folders) opts += row(fo.id, fo.name, fo.color, cur === fo.id);
        opts += `<button type="button" class="move-opt move-new" data-fid="__new__"><span class="folder-dot" style="background:transparent;border:1px dashed var(--accent);"></span><span class="folder-name">＋ ${esc(T.newFolder)}</span></button>`;

        const ov = document.createElement('div');
        ov.className = 'search-modal-overlay active';
        ov.id = 'moveMenuOverlay';
        ov.innerHTML =
            '<div class="search-modal" style="max-width:380px;">' +
            '<button class="modal-close-btn" id="moveMenuClose">&times;</button>' +
            '<div class="search-header"><h2 style="font-size:1.1rem;margin:0;color:var(--accent);">' + esc(T.moveTitle) + '</h2></div>' +
            '<div class="move-list">' + opts + '</div>' +
            '</div>';
        document.body.appendChild(ov);

        ov.addEventListener('click', (e) => { if (e.target === ov) closeMoveMenu(); });
        ov.querySelector('#moveMenuClose').addEventListener('click', closeMoveMenu);
        ov.querySelectorAll('.move-opt').forEach(btn => btn.addEventListener('click', async () => {
            const fid = btn.dataset.fid;
            if (fid === '__new__') {
                closeMoveMenu();
                const fo = createFolder(await askText(T.newFolderPrompt, '', T.create));
                if (fo) assignFolder(key, fo.id);
                return;
            }
            assignFolder(key, fid || null);
            closeMoveMenu();
        }));
    }
    function closeMoveMenu() { const ov = document.getElementById('moveMenuOverlay'); if (ov) ov.remove(); }

    // ---------- render ----------
    function countIn(favs, sel) {
        if (sel === 'all') return favs.length;
        if (sel === 'none') return favs.filter(f => !f.folderId).length;
        return favs.filter(f => f.folderId === sel).length;
    }

    function railBtn(id, label, count, color) {
        const active = selected === id ? ' active' : '';
        // Sempre emite a bolinha pra alinhar os nomes na coluna: pasta = cor;
        // "Sem pasta" = vazada (mesma linguagem do menu Mover); "Todos" =
        // invisível (só reserva o espaço).
        let dot;
        if (color) dot = `<span class="folder-dot" style="background:${esc(color)}"></span>`;
        else if (id === 'none') dot = `<span class="folder-dot" style="background:transparent;border:1px solid var(--border);"></span>`;
        else dot = `<span class="folder-dot" style="background:transparent;"></span>`;
        return `<button type="button" class="folder-item${active}" data-folder="${esc(id)}" title="${esc(label)}">
            ${dot}<span class="folder-name">${esc(label)}</span><span class="folder-count">${count}</span>
        </button>`;
    }

    // Snippets antigos foram capturados com o chrome de UI do tópico (rótulo
    // "Salvar esta publicação", título e data repetidos no começo). Limpa na
    // exibição; a captura nova (reader.js ?v=35) já grava limpo.
    function cleanSnippet(raw, cands) {
        let s = String(raw || '').replace(/\s+/g, ' ').trim();
        if (!s) return '';
        // rótulos de UI que vazavam pro textContent (display:none conta)
        s = s.replace(/(?:Salvar esta publicação|Publicação salva|この教えを保存|保存済み)\s*/g, '').trim();
        // prefixo editorial "Palestra/Ensinamento/Orientação de Meishu-Sama:"
        s = s.replace(/^(?:Ensinamento|Orientação|Palestra)\s+de\s+(?:Meishu-Sama|Moisés)\s*:?\s*/i, '').trim();
        const cutKnown = () => {
            for (const t of (cands || [])) {
                const tt = String(t || '').replace(/\s+/g, ' ').trim();
                if (tt && s.startsWith(tt)) s = s.slice(tt.length).trim();
            }
        };
        cutKnown();
        // "Título da publicação(data com ano)" no começo — o título embutido
        // pode diferir do título do tópico salvo, então cai num padrão
        // genérico. Só quando PARECE título (inicia com maiúscula, sem aspas):
        // conteúdo legítimo dos Ensinamentos começa com aspas.
        s = s.replace(/^[A-ZÀ-Ý][^()"“」]{0,90}\([^)]*?(?:18|19|20)\d{2}[^)]*\)\s*/, '').trim();
        // data solta "(...)" restante no começo
        s = s.replace(/^\([^)]{0,48}\)\s*/, '').trim();
        // título conhecido de novo (a data podia escondê-lo: "Título(data) Título corpo…")
        cutKnown();
        // fragmento de data sem fechar — snippet de 120 chars cortado no meio
        // de "(3 de agosto de 19…": não sobrou conteúdo nenhum, descarta.
        if (/^\([^)]*$/.test(s)) s = '';
        // rótulo truncado no fim ("Salvar est…") e sobras curtas demais pra
        // informar (ex. "Per"): melhor sem snippet do que com ruído.
        s = s.replace(/\s*Salvar(?:\s+es\S*)?(?:\s+public\S*)?\s*…?$/i, '').trim();
        if (s.replace(/[.…\s]/g, '').length < 8) s = '';
        return s;
    }

    // Poema: o verso salvo é original(JA) + tradução(PT) unidos por \n (e ambos
    // podem ter \n internos, ex. warai). Separa por SCRIPT — linha com
    // kana/kanji = original; linha latina = tradução — e devolve SÓ a língua
    // ativa (PT no modo pt, JA no ja), preservando as quebras. Fallback: se a
    // língua pedida não tiver linhas (poema sem tradução), mostra a outra.
    // Robusto tanto p/ dados migrados (concatenados) quanto p/ saves novos.
    const _HAS_CJK = /[぀-ヿ㐀-鿿豈-﫿ｦ-ﾟ]/;
    function poemVerse(snippet, ptMode) {
        const lines = String(snippet || '').split('\n').map(s => s.trim()).filter(Boolean);
        if (!lines.length) return '';
        const ja = lines.filter(l => _HAS_CJK.test(l));
        const pt = lines.filter(l => !_HAS_CJK.test(l));
        const chosen = ptMode ? (pt.length ? pt : ja) : (ja.length ? ja : pt);
        return chosen.join('\n');
    }

    function cardHtml(f) {
        const date = f.time ? new Date(f.time).toLocaleDateString(isPt ? 'pt-BR' : 'ja-JP') : '';
        const isPoem = f.vol === 'poetry';
        let href, cleanTitle, volTopic, snippetText;
        if (isPoem) {
            // Poema: link pra página da coletânea; nome da coletânea no lugar do
            // "Vol N"; e o VERSO na língua ativa (poemVerse), em fonte de poema.
            const n = f.topic || 0;
            const coll = POEM_COLLECTIONS[f.file] || { page: `${f.file}.html`, pt: f.file, ja: f.file, id: (x) => String(x) };
            href = `${coll.page}?poem=${encodeURIComponent(coll.id(n))}&hl_scroll=1${isPt ? '' : '&lang=ja'}`;
            cleanTitle = String(f.topicTitle || f.title || '').trim() || (isPt ? coll.pt : coll.ja);
            volTopic = `(${isPt ? coll.pt : coll.ja})`;
            snippetText = poemVerse(f.snippet, isPt);
        } else {
            const vNum = String(f.vol).replace('mioshiec', '');
            const topicIdx = f.topic || 0;
            const fBase = String(f.file).replace('.html', '');
            href = topicIdx > 0
                ? `reader.html?vol=${encodeURIComponent(f.vol)}&file=${encodeURIComponent(f.file)}&topic=${topicIdx}`
                : `reader.html#v${vNum}/${fBase}`;
            cleanTitle = String(f.topicTitle || f.title || f.file)
                .replace(/^(Ensinamento|Orientação|Palestra) de (Meishu-Sama|Moisés)\s*[-:]?\s*/i, '')
                .replace(/^["'](.*?)["']$/, '$1').trim();
            // Tópico junto do volume, em texto discreto — o selo dourado sólido
            // pesava mais que a informação merece.
            volTopic = (f.totalTopics && f.totalTopics > 1)
                ? `(Vol ${vNum} · ${T.topicN(topicIdx + 1, f.totalTopics)})`
                : `(Vol ${vNum})`;
            snippetText = cleanSnippet(f.snippet, [f.topicTitle, f.title, cleanTitle]);
        }
        const fo = f.folderId ? folderById(f.folderId) : null;
        const folderTag = fo ? `<span class="fav-folder-tag" title="${esc(fo.name)}"><span class="folder-dot" style="background:${esc(fo.color || '#b8860b')}"></span><span class="fav-folder-tag-name">${esc(fo.name)}</span></span>` : '';
        const key = favKey(f);

        let mainInner;
        if (isPoem) {
            // POEMA: sem título pesado — só uma legenda pequena (Poema ·
            // coletânea · №) e o VERSO como protagonista, em fonte de poema.
            const numLabel = (String(f.topicTitle || '').match(/№\s*[\d０-９]+(?:-B)?/) || [`№ ${f.topic || 0}`])[0];
            const collName = volTopic.replace(/^\(|\)$/g, '');
            mainInner =
                `<div class="fav-poem-caption"><span class="fav-poem-badge">${isPt ? 'Poema' : '詩'}</span>` +
                `<span class="fav-poem-caption-name">${esc(collName)} · ${esc(normNums(numLabel))}</span></div>` +
                (snippetText ? `<div class="fav-poem">${esc(snippetText)}</div>` : '');
        } else {
            mainInner =
                `<div class="fav-title"><span class="fav-teach-badge">${isPt ? 'Ensinamento' : '教え'}</span> ${esc(normNums(cleanTitle))} <span class="fav-vol">${esc(volTopic)}</span></div>` +
                (snippetText ? `<div class="fav-snippet">${esc(snippetText)}</div>` : '');
        }

        return `<div class="fav-card${isPoem ? ' fav-card--poem' : ''}" draggable="true" data-key="${esc(key)}">
            <a class="fav-main" href="${href}">${mainInner}</a>
            <div class="fav-footer">
                <div class="fav-meta">${folderTag}${date ? `<span class="fav-date">${esc(T.savedOn(date))}</span>` : ''}</div>
                <div class="fav-actions">
                    <button type="button" class="notebook-btn fav-move" data-key="${esc(key)}">${esc(T.move)} ▾</button>
                    <button type="button" class="notebook-btn delete fav-remove" data-key="${esc(key)}">${esc(T.remove)}</button>
                </div>
            </div>
        </div>`;
    }

    function toolsHtml() {
        if (selected === 'all' || selected === 'none') return '';
        const fo = folderById(selected);
        if (!fo) return '';
        const swatches = FOLDER_COLORS.map(c =>
            `<button type="button" class="color-swatch${fo.color === c ? ' active' : ''}" data-color="${c}" style="background:${c}" aria-label="cor"></button>`
        ).join('');
        return `<button type="button" class="notebook-btn" id="folderRename">${esc(T.rename)}</button>
            <span class="color-swatches">${swatches}</span>
            <button type="button" class="notebook-btn delete" id="folderDelete">${esc(T.del)}</button>`;
    }

    // ============================================================
    // Exportar apostila (.doc Word) — a partir da seleção atual (pasta +
    // filtro de tipo). Reaproveita a lógica do Painel de Coletâneas (admin),
    // mas roda pro MEMBRO e, o mais importante, DIAGRAMA o poema com japonês +
    // romaji + tradução PT (montar apostila de estudo com ensinamento e poema
    // na mesma pasta). Conteúdo baixado on-demand via window.supabaseStorageFetch
    // (js/storage.js; cache 30 min + fallback público embutidos).
    // ============================================================
    let _shown = [];        // favoritos exatamente como exibidos (pasta + tipo)
    let _shownName = '';     // nome da seleção (título/arquivo da apostila)

    function _flattenTopics(json) {
        const out = [];
        if (json && Array.isArray(json.themes)) {
            for (const th of json.themes) if (th && Array.isArray(th.topics)) for (const t of th.topics) out.push(t);
        } else if (json && Array.isArray(json.topics)) {
            for (const t of json.topics) out.push(t);
        }
        return out;
    }

    function _flattenPoems(json) {
        const out = [];
        for (const s of ((json && json.sections) || [])) for (const p of (s.poems || [])) out.push(p);
        return out;
    }

    // O Word ignora seletores CSS de atributo (font[size]) e :has() — então o
    // HTML legado dos ensinamentos vira tags com estilo inline. Espelha o
    // _wordifyContent do playlists.js (cores legadas caem = documento preto).
    function _wordify(html) {
        let s = String(html || '');
        s = s.replace(/<b>\s*<font[^>]*size="\+2"[^>]*>([\s\S]*?)<\/font>\s*<\/b>/gi,
            '<h2 style="font-size:16pt; line-height:1.3; margin:18pt 0 10pt; font-weight:bold;">$1</h2>');
        s = s.replace(/<font[^>]*size="\+2"[^>]*>([\s\S]*?)<\/font>/gi,
            '<h2 style="font-size:16pt; line-height:1.3; margin:18pt 0 10pt; font-weight:bold;">$1</h2>');
        s = s.replace(/<font[^>]*size="\+1"[^>]*>([\s\S]*?)<\/font>/gi, '<b><i>$1</i></b>');
        s = s.replace(/<font[^>]*>/gi, '<span>').replace(/<\/font>/gi, '</span>');
        return s;
    }

    const _brify = (s) => esc(s).replace(/\n/g, '<br>');

    // Bloco de POEMA diagramado: legenda (coletânea · №), título, japonês
    // (original), romaji (reading) e tradução PT — os três que o usuário pediu.
    function _poemBlock(e) {
        const cap = [e.collection, e.number != null ? '№ ' + e.number : ''].filter(Boolean).join(' · ');
        let h = '';
        if (cap) h += `<p style="text-align:center; color:#999999; font-size:9.5pt; letter-spacing:.04em; margin:0 0 3pt;">${esc(cap)}</p>`;
        if (e.title) h += `<p style="text-align:center; font-size:12.5pt; font-weight:bold; margin:0 0 8pt;">${esc(e.title)}</p>`;
        if (e.original) h += `<p style="text-align:center; font-family:'Yu Mincho','MS Mincho','Hiragino Mincho ProN',serif; font-size:14pt; line-height:1.7; margin:0 0 5pt;">${_brify(e.original)}</p>`;
        if (e.reading) h += `<p style="text-align:center; font-style:italic; color:#666666; font-size:11pt; line-height:1.5; margin:0 0 7pt;">${_brify(e.reading)}</p>`;
        if (e.translation) {
            h += `<p style="text-align:center; font-size:12pt; line-height:1.55; margin:0;">${_brify(e.translation)}</p>`;
        }
        return h;
    }

    async function _collectEntries(items) {
        const fetchJson = window.supabaseStorageFetch;
        if (typeof fetchJson !== 'function') return null;
        const cache = new Map();
        const get = async (path) => {
            if (cache.has(path)) return cache.get(path);
            let data = null;
            try { data = await fetchJson(path); } catch (e) { console.warn('[salvos export] skip', path, e); }
            cache.set(path, data);
            return data;
        };
        const out = [];
        for (const f of items) {
            if (favType(f) === 'poetry') {
                const coll = POEM_COLLECTIONS[f.file];
                const json = await get('poetry/' + f.file + '.json');
                if (!json) continue;
                const num = Number(f.topic);
                const poem = _flattenPoems(json).find(p => Number(p.number != null ? p.number : p.num) === num);
                if (!poem) continue;
                out.push({
                    type: 'poem',
                    collection: coll ? coll.pt : f.file,
                    number: poem.num_label || (poem.number != null ? poem.number : poem.num),
                    title: poem.title || '',
                    original: poem.original || '',
                    reading: poem.reading || '',
                    translation: poem.translation || poem.translation_pt || ''
                });
            } else {
                const file = f.file.endsWith('.json') ? f.file : f.file + '.json';
                const json = await get(f.vol + '/' + file);
                if (!json) continue;
                const topics = _flattenTopics(json);
                const topic = topics[f.topic || 0];
                if (!topic) continue;
                const content = topic.content_ptbr || topic.content_pt || topic.content || topic.content_ja || '';
                if (!content) continue;
                const title = f.topicTitle || f.title || topic.title_ptbr || topic.title || f.file;
                out.push({ type: 'teaching', title: normNums(title), content: content });
            }
        }
        return out;
    }

    async function exportApostila(items, name) {
        items = (items || []).slice();
        if (!items.length) { notice(T.exportEmpty); return; }
        const btn = document.getElementById('folderExport');
        const orig = btn ? btn.textContent : '';
        if (btn) { btn.disabled = true; btn.textContent = T.exportPreparing; }
        try {
            const entries = await _collectEntries(items);
            if (!entries) { notice(T.exportNoStorage); return; }
            if (!entries.length) { notice(T.exportEmpty); return; }

            const fallback = isPt ? 'Salvos' : '保存';
            const safeTitle = (String(name || fallback).replace(/[<>&"']/g, '').trim()) || fallback;
            const date = new Date().toLocaleDateString(isPt ? 'pt-BR' : 'ja-JP');
            // Marcador clássico de quebra de página do Word-HTML (mais confiável
            // entre versões que CSS page-break puro).
            const pageBreak = '<br clear="all" style="mso-special-character:line-break; page-break-before:always;">';
            // Diagramação tipo livro/antologia:
            //  • ENSINAMENTO (texto longo) começa em página nova.
            //  • POEMA flui — vários por página, separados por um ornamento
            //    discreto; page-break-inside:avoid mantém cada waka inteiro.
            //  • Um "corrido" de poemas só quebra página quando COMEÇA (após um
            //    ensinamento ou no início), pra não espremer no rodapé de uma
            //    página densa de ensinamento.
            const ornament = '<div style="text-align:center; color:#c0a050; font-size:11pt; letter-spacing:8px; margin:22pt 0 20pt;">❋</div>';
            const body = entries.map((e, i) => {
                if (e.type === 'poem') {
                    const prev = entries[i - 1];
                    const startsRun = !prev || prev.type === 'teaching';
                    const lead = startsRun ? pageBreak : ornament;
                    return lead + '\n<div style="page-break-inside:avoid;">' + _poemBlock(e) + '</div>';
                }
                const h2 = `<h2 style="font-size:16pt; line-height:1.3; margin:0 0 10pt; font-weight:bold;">${esc(e.title)}</h2>`;
                return pageBreak + '\n<div>' + h2 + _wordify(e.content) + '</div>';
            }).join('\n');
            const countLabel = isPt
                ? `${entries.length} ${entries.length === 1 ? 'item' : 'itens'} · gerado em ${date}`
                : `${entries.length}件 · ${date}`;
            const docHtml = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">
<head><meta charset="utf-8"><title>${esc(safeTitle)}</title>
<!--[if gte mso 9]><xml><w:WordDocument><w:View>Print</w:View><w:Zoom>100</w:Zoom></w:WordDocument></xml><![endif]-->
<style>
  body { font-family: Georgia, "Times New Roman", serif; font-size: 12pt; line-height: 1.6; color: #000; }
  p { margin: 0 0 8pt; }
  hr { border: none; border-top: 1px solid #999; margin: 14pt 0; }
  b { font-weight: bold; } i { font-style: italic; }
</style></head><body>
<div style="text-align:center; margin-top:140pt;">
  <h1 style="font-size:26pt; line-height:1.2; margin:0 0 18pt;">${esc(safeTitle)}</h1>
  <p style="color:#555555; font-size:11pt;">${esc(countLabel)}</p>
</div>
${body}
</body></html>`;
            // BOM na frente: sem ele o Word abre os acentos quebrados.
            const blob = new Blob(['﻿', docHtml], { type: 'application/msword;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = safeTitle.replace(/[\\/:*?"<>|]/g, '_') + '.doc';
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
        } catch (e) {
            console.error('[salvos export]', e);
            notice(T.exportFail);
        } finally {
            if (btn) { btn.disabled = false; btn.textContent = orig || T.exportBtn; }
        }
    }

    // ---------- ordenação ----------
    const POEM_ORDER = Object.keys(POEM_COLLECTIONS);
    const _collIdx = (file) => { const i = POEM_ORDER.indexOf(file); return i < 0 ? 99 : i; };
    // Chave p/ ordenação alfabética (poema = coleção + №; ensinamento = título
    // do tópico com números normalizados).
    const _sortTitle = (f) => favType(f) === 'poetry'
        ? (((POEM_COLLECTIONS[f.file] && POEM_COLLECTIONS[f.file].pt) || f.file) + ' ' + String(f.topic || 0).padStart(5, '0'))
        : normNums(f.topicTitle || f.title || f.file || '');
    // 'Tipo': agrupa ensinamentos e poemas; dentro de cada grupo, ordem natural
    // de leitura (ensino: volume+tópico; poema: coleção+número).
    function _cmpType(a, b) {
        const ta = favType(a) === 'poetry' ? 1 : 0;
        const tb = favType(b) === 'poetry' ? 1 : 0;
        if (ta !== tb) return ta - tb; // ensinamentos primeiro, poemas depois
        if (ta === 0) {
            if (a.vol !== b.vol) return String(a.vol).localeCompare(String(b.vol));
            return (Number(a.topic) || 0) - (Number(b.topic) || 0);
        }
        const ca = _collIdx(a.file), cb = _collIdx(b.file);
        if (ca !== cb) return ca - cb;
        return (Number(a.topic) || 0) - (Number(b.topic) || 0);
    }
    function applySort(items) {
        const arr = items.slice();
        if (sortMode === 'old') return arr.sort((a, b) => (a.time || 0) - (b.time || 0));
        if (sortMode === 'title') return arr.sort((a, b) => _sortTitle(a).localeCompare(_sortTitle(b), isPt ? 'pt' : 'ja'));
        if (sortMode === 'type') return arr.sort(_cmpType);
        if (sortMode === 'manual') {
            const order = loadOrder();
            const known = arr.filter(f => order.includes(favKey(f)))
                .sort((a, b) => order.indexOf(favKey(a)) - order.indexOf(favKey(b)));
            const unknown = arr.filter(f => !order.includes(favKey(f)))
                .sort((a, b) => (b.time || 0) - (a.time || 0));
            return known.concat(unknown);
        }
        return arr.sort((a, b) => (b.time || 0) - (a.time || 0)); // recent
    }
    function sortBarHtml() {
        const opts = [
            ['recent', T.sortRecent], ['old', T.sortOld], ['type', T.sortType],
            ['title', T.sortTitle], ['manual', T.sortManual]
        ];
        const sel = `<select id="salvos-sortsel" aria-label="${esc(T.sortLabel)}">${opts.map(([v, l]) => `<option value="${v}"${sortMode === v ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
        const hint = sortMode === 'manual' ? `<span class="salvos-sort-hint">${esc(T.sortHint)}</span>` : '';
        return `<span>${esc(T.sortLabel)}</span>${sel}${hint}`;
    }
    // Move srcKey p/ antes de dstKey na ordem global e persiste (modo manual).
    function reorderManual(srcKey, dstKey) {
        if (!srcKey || srcKey === dstKey) return;
        // Semente = ordem exibida atual (lista completa) antes de mover.
        let keys = applySort(filt(loadFavs())).map(favKey).filter(k => k !== srcKey);
        const di = keys.indexOf(dstKey);
        if (di < 0) keys.push(srcKey); else keys.splice(di, 0, srcKey);
        saveOrder(keys);
        sortMode = 'manual';
        localStorage.setItem('salvosSortMode', 'manual');
        render();
    }

    function render() {
        const railEl = document.getElementById('salvos-folders');
        const listEl = document.getElementById('salvos-list');
        if (!railEl || !listEl) return;

        const favs = filt(loadFavs());
        const folders = loadFolders().slice().sort((a, b) => (a.pos || 0) - (b.pos || 0));

        // Se a pasta selecionada sumiu, volta pra "Todos"
        if (selected !== 'all' && selected !== 'none' && !folders.some(f => f.id === selected)) selected = 'all';

        let rail = railBtn('all', T.allFolders, countIn(favs, 'all'), null);
        rail += railBtn('none', T.noFolder, countIn(favs, 'none'), null);
        for (const fo of folders) rail += railBtn(fo.id, fo.name, countIn(favs, fo.id), fo.color);
        rail += `<button type="button" class="folder-add" id="folderAddBtn">＋ ${esc(T.newFolder)}</button>`;
        railEl.innerHTML = rail;

        let items = favs.slice();
        if (selected === 'none') items = items.filter(f => !f.folderId);
        else if (selected !== 'all') items = items.filter(f => f.folderId === selected);
        items = applySort(items);

        // Filtro por tipo (Ensinamentos / Poemas) — contado no escopo da pasta
        // atual. Só aparece quando há OS DOIS tipos (senão é ruído). Se some,
        // reseta pra "Todos" pra não deixar a lista filtrada num tipo ausente.
        const nPoem = items.filter(f => favType(f) === 'poetry').length;
        const nTeach = items.length - nPoem;
        const showTypeFilter = nPoem > 0 && nTeach > 0;
        if (!showTypeFilter) typeFilter = 'all';
        const tfEl = document.getElementById('salvos-typefilter');
        if (tfEl) {
            const chip = (id, label, count) => `<button type="button" class="type-chip${typeFilter === id ? ' active' : ''}" data-type="${id}">${esc(label)}<span class="type-chip-count">${count}</span></button>`;
            tfEl.innerHTML = showTypeFilter
                ? chip('all', T.typeAll, items.length) + chip('teaching', T.typeTeach, nTeach) + chip('poetry', T.typePoem, nPoem)
                : '';
        }
        if (typeFilter !== 'all') items = items.filter(f => favType(f) === typeFilter);

        // Barra de ordenação (só quando há itens pra ordenar).
        const sortEl = document.getElementById('salvos-sort');
        if (sortEl) sortEl.innerHTML = items.length ? sortBarHtml() : '';

        const curName = selected === 'all' ? T.allFolders : (selected === 'none' ? T.noFolder : (folderById(selected) ? folderById(selected).name : ''));
        const headEl = document.getElementById('salvos-current');
        if (headEl) { headEl.textContent = curName; headEl.title = curName; }
        // Guarda a seleção EXATA exibida (pasta + filtro de tipo) pro export.
        _shown = items.slice();
        _shownName = selected === 'all' ? T.exportAllName : curName;
        const toolsEl = document.getElementById('salvos-tools');
        if (toolsEl) {
            const expBtn = items.length
                ? `<button type="button" class="notebook-btn" id="folderExport" title="${esc(T.exportHint)}">${esc(T.exportBtn)}</button>`
                : '';
            toolsEl.innerHTML = expBtn + toolsHtml();
        }

        listEl.innerHTML = items.length
            ? items.map(cardHtml).join('')
            : `<div class="notebook-empty">${selected === 'all' ? T.empty : T.emptyFolder}</div>`;

        wire();
    }

    function wire() {
        // seleção de pasta
        document.querySelectorAll('#salvos-folders .folder-item').forEach(btn => {
            btn.addEventListener('click', () => { selected = btn.dataset.folder; render(); });
            // drop target (desktop)
            btn.addEventListener('dragover', (e) => { e.preventDefault(); btn.classList.add('drop-hover'); });
            btn.addEventListener('dragleave', () => btn.classList.remove('drop-hover'));
            btn.addEventListener('drop', (e) => {
                e.preventDefault();
                btn.classList.remove('drop-hover');
                const key = e.dataTransfer.getData('text/plain');
                const target = btn.dataset.folder;
                if (!key) return;
                if (target === 'all') return; // "Todos" é uma visão, não uma pasta
                assignFolder(key, target === 'none' ? null : target);
            });
        });

        const addBtn = document.getElementById('folderAddBtn');
        if (addBtn) addBtn.addEventListener('click', async () => {
            const fo = createFolder(await askText(T.newFolderPrompt, '', T.create));
            if (fo) { selected = fo.id; render(); }
        });

        const renameBtn = document.getElementById('folderRename');
        if (renameBtn) renameBtn.addEventListener('click', () => renameFolder(selected));
        const delBtn = document.getElementById('folderDelete');
        if (delBtn) delBtn.addEventListener('click', () => deleteFolder(selected));
        document.querySelectorAll('#salvos-tools .color-swatch').forEach(sw =>
            sw.addEventListener('click', () => recolorFolder(selected, sw.dataset.color)));
        const exportBtn = document.getElementById('folderExport');
        if (exportBtn) exportBtn.addEventListener('click', () => exportApostila(_shown, _shownName));

        // filtro por tipo (Ensinamentos / Poemas)
        document.querySelectorAll('#salvos-typefilter .type-chip').forEach(btn =>
            btn.addEventListener('click', () => { typeFilter = btn.dataset.type; render(); }));

        // ordenação
        const sortSel = document.getElementById('salvos-sortsel');
        if (sortSel) sortSel.addEventListener('change', () => {
            sortMode = sortSel.value;
            localStorage.setItem('salvosSortMode', sortMode);
            render();
        });

        // cards
        document.querySelectorAll('#salvos-list .fav-move').forEach(btn =>
            btn.addEventListener('click', () => openMoveMenu(btn.dataset.key)));
        document.querySelectorAll('#salvos-list .fav-remove').forEach(btn =>
            btn.addEventListener('click', () => removeFav(btn.dataset.key)));
        const manualMode = sortMode === 'manual';
        document.querySelectorAll('#salvos-list .fav-card').forEach(card => {
            card.addEventListener('dragstart', (e) => {
                e.dataTransfer.setData('text/plain', card.dataset.key);
                e.dataTransfer.effectAllowed = 'move';
                card.classList.add('dragging');
            });
            card.addEventListener('dragend', () => card.classList.remove('dragging'));
            // Reordenar por arrasto — só no modo "Personalizada". Soltar o card
            // SOBRE outro card reordena (soltar numa PASTA continua movendo, pois
            // o drop da pasta é separado). Fora do modo manual, o card segue
            // arrastável só p/ mover de pasta.
            if (manualMode) {
                card.addEventListener('dragover', (e) => { e.preventDefault(); card.classList.add('drop-reorder'); });
                card.addEventListener('dragleave', () => card.classList.remove('drop-reorder'));
                card.addEventListener('drop', (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    card.classList.remove('drop-reorder');
                    const src = e.dataTransfer.getData('text/plain');
                    reorderManual(src, card.dataset.key);
                });
            }
        });
    }

    // ---------- cloud merge ----------
    async function mergeCloud() {
        const c = cs();
        if (!c) return;
        try {
            let changed = false;

            if (c.loadFolders) {
                const cloud = await c.loadFolders();
                const local = loadFolders();
                const byId = new Map(local.map(f => [f.id, f]));
                for (const r of cloud) {
                    if (touchedFolders.has(r.id)) continue;
                    const ex = byId.get(r.id);
                    if (!ex) {
                        local.push({ id: r.id, name: r.name, color: r.color, pos: r.pos, time: new Date(r.created_at).getTime() });
                        changed = true;
                    } else if (ex.name !== r.name || ex.color !== r.color || (ex.pos || 0) !== (r.pos || 0)) {
                        ex.name = r.name; ex.color = r.color; ex.pos = r.pos; changed = true;
                    }
                }
                if (changed) saveFolders(local);
            }

            if (c.loadFavorites) {
                const cloud = await c.loadFavorites();
                const favs = loadFavs();
                const byKey = new Map(favs.map(f => [favKey(f), f]));
                let favChanged = false;
                for (const r of cloud) {
                    const key = `${r.volume}:${r.file}:${r.topic_index}`;
                    const ex = byKey.get(key);
                    if (!ex) {
                        favs.push({ title: r.topic_title || '', vol: r.volume, file: r.file, time: new Date(r.created_at).getTime(), topic: r.topic_index, topicTitle: r.topic_title, snippet: r.snippet, totalTopics: r.total_topics, folderId: r.folder_id || null });
                        favChanged = true;
                    } else if (!touchedFavs.has(key) && (ex.folderId || null) !== (r.folder_id || null)) {
                        ex.folderId = r.folder_id || null;
                        favChanged = true;
                    }
                }
                if (favChanged) { saveFavs(favs); changed = true; }
            }

            if (changed) render();
        } catch (e) {
            console.warn('[salvos] mergeCloud failed:', e);
        }
    }

    function init() {
        render();
        document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMoveMenu(); });
        // _cloudSync é module script (chega depois) e o pull do login roda
        // async — tenta a união em duas janelas, padrão das outras centrais.
        setTimeout(mergeCloud, 1200);
        setTimeout(mergeCloud, 3500);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
