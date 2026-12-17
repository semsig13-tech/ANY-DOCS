/* Конструктор документации Smart-платформы TEL — логика интерфейса */
(function () {
  'use strict';
  var S = window.TdocSearch, esc = S.escapeHtml, plural = window.TdocPdf.plural;
  var DATA = 'data/';
  var REL_LABEL = { 3: 'ключевой', 2: 'рекомендуемый', 1: 'справочный', 0: 'вне профиля роли' };

  var st = {
    ont: null, man: null, index: null, indexErr: null, indexLoading: null,
    role: null, sel: new Set(), selByRole: {}, step: 1,
    f: { text: '', E: '', T: '', F: '', R: '', A: '' },
    collapsed: new Set(),
    q: { text: '', scope: 'role', res: null, include: false, terms: [] },
    pdfUrl: null, building: false, buildToken: 0,
    upd: null, extraPages: [], rawPassages: null, liveFonts: null
  };
  var chunkById = {}, pageById = {}, pageOfChunk = {}, order = {};

  function $(id) { return document.getElementById(id); }
  function qsa(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function fmtBytes(b) {
    if (!b) return '—';
    if (b < 1024 * 1024) return '≈ ' + Math.max(1, Math.round(b / 1024)) + ' КБ';
    return '≈ ' + (b / 1048576).toFixed(b > 10 * 1048576 ? 0 : 1).replace('.', ',') + ' МБ';
  }
  function fmtNum(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0'); }
  var EXT_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>';
  var CHEV = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';

  /* ---------- Загрузка данных ---------- */
  function getJSON(path) {
    return fetch(DATA + path, { cache: 'no-cache' }).then(function (r) {
      if (!r.ok) throw new Error('Файл ' + path + ' недоступен (HTTP ' + r.status + ')');
      return r.json();
    }, function () { throw new Error('Нет связи с сервером: не удалось загрузить ' + path); });
  }

  function init() {
    showLoad();
    Promise.all([getJSON('ontology.json'), getJSON('manifest.json')]).then(function (res) {
      st.ont = res[0]; st.man = res[1];
      prepare();
      $('loadState').hidden = true;
      renderRoles();
      go(1);
      loadIndex();
      if (window.TdocUpdates) window.TdocUpdates.init(window.TdocApp);
    }).catch(function (e) { showLoadError(e); });
  }
  function showLoad() {
    var el = $('loadState'); el.hidden = false;
  }
  function showLoadError(e) {
    var el = $('loadState');
    el.innerHTML = '<div class="empty"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/></svg>' +
      '<h3>Не удалось загрузить данные документации</h3><p>' + esc(e.message || String(e)) + '. Проверьте подключение к сети и обновите страницу.</p>' +
      '<button class="btn btn-primary" id="retryLoad">Повторить</button></div>';
    $('retryLoad').onclick = function () { location.reload(); };
  }
  function loadIndex() {
    if (st.index || st.indexLoading) return st.indexLoading;
    st.indexErr = null;
    st.indexLoading = getJSON('search-index.json').then(function (raw) {
      st.rawPassages = Array.isArray(raw) ? raw : (raw.passages || []);
      buildIndex();
      st.indexLoading = null;
      if (st.step === 3 && st.q.text) runSearch();
    }).catch(function (e) { st.indexErr = e; st.indexLoading = null; if (st.step === 3) renderResults(); });
    return st.indexLoading;
  }

  function buildIndex() {
    if (!st.rawPassages) return;
    var rep = (st.upd && st.upd.replaced) || {};
    var passages = st.rawPassages.filter(function (p) { var c = chunkById[p.chunk]; return c && !c.empty && p.text && !rep[p.chunk]; });
    if (st.upd) passages = passages.concat(st.upd.passages.filter(function (p) { return chunkById[p.chunk]; }));
    var meta = {};
    Object.keys(chunkById).forEach(function (id) { meta[id] = { keywords: chunkById[id].keywords || [], title: chunkById[id].title }; });
    st.index = new S.SearchIndex(passages, meta);
  }

  /* ---------- Применение результата проверки обновлений ---------- */
  function applyUpdate(u) {
    st.extraPages.forEach(function (p) { p.chunks.forEach(function (c) { delete chunkById[c.id]; delete pageOfChunk[c.id]; delete order[c.id]; st.sel.delete(c.id); }); delete pageById[p.id]; });
    st.upd = u; st.extraPages = u.extraPages || [];
    var n = 100000;
    st.extraPages.forEach(function (p) { pageById[p.id] = p; p.chunks.forEach(function (c) { chunkById[c.id] = c; pageOfChunk[c.id] = p; order[c.id] = n++; }); });
    Object.keys(st.selByRole).forEach(function (r) { st.selByRole[r].forEach(function (id) { if (!chunkById[id]) st.selByRole[r].delete(id); }); });
    buildIndex();
    renderRoles();
    if (st.role) { qsa('.role-card').forEach(function (b) { b.setAttribute('aria-checked', b.getAttribute('data-role') === st.role.id ? 'true' : 'false'); }); renderFacetSelects(); renderTree(); if (st.q.text) runSearch(); }
    var ch = $('pChanges'); if (ch) { var on = !!window.TdocUpdates && !!window.TdocUpdates.changesSheet(); ch.disabled = !on; if (!on) ch.checked = false; }
    updateAll();
  }
  function updOf(cid) { return st.upd && st.upd.byChunk[cid] || null; }
  function chunkIdFor(pc, cc) {
    if (!st.upd) return null;
    var ids = Object.keys(st.upd.byChunk);
    for (var i = 0; i < ids.length; i++) { var u = st.upd.byChunk[ids[i]]; if (cc.b && u.live === cc.b) return ids[i]; }
    return cc.a && cc.a.id && chunkById[cc.a.id] ? cc.a.id : null;
  }
  function allPages() { return st.ont.pages.concat(st.extraPages); }

  function prepare() {
    var n = 0;
    st.ont.pages.forEach(function (p) {
      pageById[p.id] = p;
      (p.chunks || []).forEach(function (c) { chunkById[c.id] = c; pageOfChunk[c.id] = p; order[c.id] = n++; });
    });
    var m = st.ont.meta || {};
    if (m.release) $('snapInfo').textContent = (m.snapshot ? 'Выгрузка от ' + m.snapshot.split('-').reverse().join('.') + ' · ' : '') + m.release;
  }

  /* ---------- Роли ---------- */
  function rel(cid, roleId) { var c = chunkById[cid]; return (c && c.rel && +c.rel[roleId || (st.role && st.role.id)]) || 0; }
  function selectable(c) { return !c.empty && c.status !== 'stub'; }
  function roleStats(r) {
    var av = 0, key = 0;
    Object.keys(chunkById).forEach(function (id) { var c = chunkById[id]; if (!selectable(c)) return; var v = rel(id, r.id); if (v >= 1) av++; if (v === 3) key++; });
    return { av: av, key: key };
  }
  function renderRoles() {
    var html = st.ont.roles.map(function (r) {
      var s = roleStats(r);
      return '<button class="role-card" role="radio" aria-checked="false" data-role="' + esc(r.id) + '">' +
        '<span class="role-top"><span class="role-id">' + esc(r.id) + '</span><span class="role-radio"></span></span>' +
        '<span class="role-name">' + esc(r.name) + '</span>' +
        '<span class="role-mission">' + esc(r.mission || '') + '</span>' +
        '<span class="role-stats"><span>Доступно: <b>' + s.av + '</b> ' + plural(s.av, 'раздел', 'раздела', 'разделов') + '</span><span>Ключевых: <b>' + s.key + '</b></span></span>' +
        '</button>';
    }).join('');
    $('roleGrid').innerHTML = html;
    qsa('.role-card').forEach(function (b) {
      b.addEventListener('click', function () { pickRole(b.getAttribute('data-role')); });
    });
  }
  function pickRole(id) {
    var r = st.ont.roles.filter(function (x) { return x.id === id; })[0];
    if (!r) return;
    if (st.role) st.selByRole[st.role.id] = new Set(st.sel);
    st.role = r;
    if (st.selByRole[id]) st.sel = new Set(st.selByRole[id]);
    else applyQuick(3, true);
    qsa('.role-card').forEach(function (b) { b.setAttribute('aria-checked', b.getAttribute('data-role') === id ? 'true' : 'false'); });
    $('toStep2').disabled = false;
    document.body.classList.add('has-role');
    st.f = { text: '', E: '', T: '', F: '', R: '', A: '' };
    st.q.res = null;
    $('fText').value = '';
    renderAppSeg();
    renderFacetSelects();
    renderTree();
    renderSugg();
    renderGaps();
    renderResults();
    updateAll();
  }

  /* ---------- Выбор разделов ---------- */
  function applyQuick(min, silent) {
    st.sel = new Set();
    if (min > 0) Object.keys(chunkById).forEach(function (id) { if (selectable(chunkById[id]) && rel(id) >= min) st.sel.add(id); });
    if (!silent) { updateTreeChecks(); updateAll(); renderResults(); }
  }
  function inTree(c) { return selectable(c) && (rel(c.id) >= 1 || st.sel.has(c.id)); }
  function matches(c) {
    var f = st.f;
    if (f.R && rel(c.id) !== +f.R) return false;
    if (f.A) { var av = (c.cls && c.cls.A) || []; if (av.length && av.indexOf(f.A) < 0 && !av.some(isUniversalA)) return false; }
    if (f.E && (c.cls && c.cls.E || []).indexOf(f.E) < 0) return false;
    if (f.T && (c.cls && c.cls.T || []).indexOf(f.T) < 0) return false;
    if (f.F && (c.cls && c.cls.F || []).indexOf(f.F) < 0) return false;
    if (f.text) {
      var p = pageOfChunk[c.id];
      var hay = (c.title + ' ' + p.title + ' ' + (p.path || []).join(' ') + ' ' + (c.code || '') + ' ' + c.id + ' ' + (c.keywords || []).join(' ')).toLowerCase().replace(/ё/g, 'е');
      var words = f.text.toLowerCase().replace(/ё/g, 'е').split(/\s+/).filter(Boolean);
      if (!words.every(function (w) { return hay.indexOf(w) >= 0; })) return false;
    }
    return true;
  }
  function filtersActive() { var f = st.f; return !!(f.text || f.E || f.T || f.F || f.R || f.A); }
  function isUniversalA(id) {
    var it = ((st.ont.facets.A || {}).items || []).filter(function (x) { return x.id === id; })[0];
    return !!it && (/0$/.test(it.id) || /люб|общ|все/i.test(it.name || ''));
  }
  function renderAppSeg() {
    var fa = st.ont.facets && st.ont.facets.A, box = $('fA');
    if (!fa) { box.hidden = true; return; }
    box.hidden = false;
    var items = (fa.items || []).filter(function (it) { return !isUniversalA(it.id); });
    $('fALabel').textContent = fa.name || 'Применение';
    box.querySelector('.seg').innerHTML = '<label><input type="radio" name="fa" value=""' + (!st.f.A ? ' checked' : '') + '><span>Любое</span></label>' +
      items.map(function (it) { return '<label><input type="radio" name="fa" value="' + esc(it.id) + '"' + (st.f.A === it.id ? ' checked' : '') + '><span>' + esc(it.name) + '</span></label>'; }).join('');
  }

  function renderFacetSelects() {
    var fac = st.ont.facets || {};
    ['E', 'T', 'F'].forEach(function (k) {
      var counts = {};
      Object.keys(chunkById).forEach(function (id) {
        var c = chunkById[id]; if (!inTree(c)) return;
        ((c.cls && c.cls[k]) || []).forEach(function (v) { counts[v] = (counts[v] || 0) + 1; });
      });
      var items = (fac[k] && fac[k].items) || [];
      var html = '<option value="">Все</option>' + items.filter(function (it) { return counts[it.id]; }).map(function (it) {
        return '<option value="' + esc(it.id) + '">' + esc(it.id + ' · ' + it.name) + ' (' + counts[it.id] + ')</option>';
      }).join('');
      var sel = $('f' + k); sel.innerHTML = html; sel.value = st.f[k] || '';
      if (fac[k] && fac[k].name) sel.setAttribute('title', fac[k].name);
    });
    $('fR').value = st.f.R;
  }

  // Дерево папок → страницы → разделы
  function buildTree() {
    var root = { key: 'root', kids: [] }, folders = {};
    st.ont.pages.forEach(function (p) {
      var parent = root, path = p.path || [];
      for (var i = 0; i < path.length; i++) {
        var key = 'f:' + path.slice(0, i + 1).join('/');
        if (!folders[key]) { folders[key] = { type: 'folder', key: key, name: path[i], kids: [] }; parent.kids.push(folders[key]); }
        parent = folders[key];
      }
      parent.kids.push({ type: 'page', key: 'p:' + p.id, page: p });
    });
    if (st.extraPages.length) root.kids.push({ type: 'folder', key: 'f:__new__', name: 'Новые разделы вне классификатора', isNew: true, kids: st.extraPages.map(function (p) { return { type: 'page', key: 'p:' + p.id, page: p }; }) });
    return root;
  }
  function nodeChunks(node, visibleOnly) {
    var out = [];
    (function walk(n) {
      if (n.type === 'page') (n.page.chunks || []).forEach(function (c) { if (inTree(c) && (!visibleOnly || matches(c))) out.push(c.id); });
      else (n.kids || []).forEach(walk);
    })(node);
    return out;
  }
  var TREE = null, nodeByKey = {};
  function renderTree() {
    if (!st.role) return;
    TREE = buildTree(); nodeByKey = {};
    var anyVisible = false;
    function renderNode(n, depth) {
      nodeByKey[n.key] = n;
      var vis = nodeChunks(n, true);
      if (!vis.length) return '';
      anyVisible = true;
      var exp = filtersActive() || !st.collapsed.has(n.key);
      var cbId = 'cb-' + n.key.replace(/[^a-zA-Z0-9]/g, '_');
      if (n.type === 'folder') {
        var inner = n.kids.map(function (k) { return renderNode(k, depth + 1); }).join('');
        return '<div class="folder" role="treeitem" aria-expanded="' + exp + '" data-key="' + esc(n.key) + '">' +
          '<div class="row"><button class="row-toggle" data-toggle="' + esc(n.key) + '" aria-label="Свернуть или развернуть">' + CHEV + '</button>' +
          '<span class="cb"><input type="checkbox" id="' + cbId + '" data-node="' + esc(n.key) + '" aria-label="Выбрать папку целиком"></span>' +
          '<label class="row-main" for="' + cbId + '"><span class="row-title">' + esc(n.name) + '</span>' + (n.isNew ? '<span class="row-sub">Появились в TDOC после выгрузки; доступны любой роли как справочные</span>' : '') + '</label>' +
          '<span class="row-side"><span class="count" data-count="' + esc(n.key) + '"></span></span></div>' +
          '<div class="kids" role="group">' + inner + '</div></div>';
      }
      var p = n.page, mp = st.man.pages[p.id];
      var chunksHtml = (p.chunks || []).filter(function (c) { return inTree(c) && matches(c); }).map(renderChunk).join('');
      return '<div class="page" role="treeitem" aria-expanded="' + exp + '" data-key="' + esc(n.key) + '">' +
        '<div class="row"><button class="row-toggle" data-toggle="' + esc(n.key) + '" aria-label="Свернуть или развернуть">' + CHEV + '</button>' +
        '<span class="cb"><input type="checkbox" id="' + cbId + '" data-node="' + esc(n.key) + '" aria-label="Выбрать страницу целиком"></span>' +
        '<label class="row-main" for="' + cbId + '"><span class="row-title">' + esc(p.title) + '</span>' +
        '<span class="row-sub">' + pageUpdBadge(p) + (p.isNew ? (p.parentId ? 'в TDOC: страница ' + esc(p.parentId) : 'новая страница TDOC') : '<span class="code">' + esc(p.id) + '</span>' + (mp ? ' · целиком ' + mp.n_pages + ' стр. PDF' : '')) + '</span></label>' +
        '<span class="row-side"><span class="count" data-count="' + esc(n.key) + '"></span>' +
        (p.url ? '<a class="ext" href="' + esc(p.url) + '" target="_blank" rel="noopener">TDOC ' + EXT_ICON + '</a>' : '') + '</span></div>' +
        '<div class="kids" role="group">' + chunksHtml + '</div></div>';
    }
    function renderChunk(c) {
      var r = rel(c.id), mc = st.man.chunks[c.id];
      var cid = 'cb-' + c.id;
      return '<div class="chunk" data-chunk="' + esc(c.id) + '">' +
        '<span class="cb"><input type="checkbox" id="' + cid + '" data-chunk="' + esc(c.id) + '"></span>' +
        '<label class="chunk-main" for="' + cid + '"><span class="chunk-title">' + esc(c.title) + '</span>' +
        '<span class="chunk-meta"><span class="badge b' + r + '">' + REL_LABEL[r] + '</span>' + updBadge(c) + statusBadge(c) + codeHtml(c) + '<span class="code">' + esc(c.isNew ? 'вне классификатора' : c.id) + '</span></span>' +
        (c.summary ? '<span class="chunk-sum">' + esc(c.summary) + '</span>' : '') + '</label>' +
        '<span class="chunk-side"><span>' + (mc ? mc.n_pages + ' стр.' : c.isNew ? 'из TDOC' : 'нет PDF') + '</span>' +
        (c.url ? '<a class="ext" href="' + esc(c.url) + '" target="_blank" rel="noopener">Открыть в TDOC ' + EXT_ICON + '</a>' : '') + '</span></div>';
    }
    var html = TREE.kids.map(function (k) { return renderNode(k, 0); }).join('');
    if (!anyVisible) {
      html = filtersActive()
        ? '<div class="empty"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg><h3>Нет разделов под выбранные фильтры</h3><p>Ослабьте условия или сбросьте фильтры, чтобы снова увидеть все разделы роли.</p><button class="btn btn-primary" id="emptyReset">Сбросить фильтры</button></div>'
        : '<div class="empty"><h3>Для этой роли разделов нет</h3><p>В текущей версии классификатора роли не сопоставлено ни одного раздела TDOC.</p></div>';
    }
    $('tree').innerHTML = html;
    var er = $('emptyReset'); if (er) er.onclick = resetFilters;
    updateTreeChecks();
    var vis = 0, all = 0;
    Object.keys(chunkById).forEach(function (id) { var c = chunkById[id]; if (inTree(c)) { all++; if (matches(c)) vis++; } });
    $('filterInfo').textContent = filtersActive() ? 'Показано ' + vis + ' из ' + all + ' ' + plural(all, 'раздела', 'разделов', 'разделов') + ' · отметка страницы или папки действует на показанные разделы' : 'Доступно роли: ' + all + ' ' + plural(all, 'раздел', 'раздела', 'разделов');
    $('resetFilters').hidden = !filtersActive();
  }
  var UPD_LABEL = { changed: 'изменён в TDOC', assets: 'изменены рисунки в TDOC', new: 'новый', removed: 'удалён из TDOC' };
  function updBadge(c) {
    var u = updOf(c.id); if (!u) return '';
    return '<span class="badge ' + (u.status === 'removed' ? 'bdel' : u.status === 'new' ? 'bnew' : 'bchg') + '">' + UPD_LABEL[u.status] + '</span>';
  }
  function pageUpdBadge(p) {
    var s = st.upd && st.upd.byPage[p.id]; if (!s || p.isNew) return '';
    return '<span class="badge ' + (s === 'removed' ? 'bdel' : s === 'added' ? 'bnew' : 'bchg') + '">' + ({ changed: 'изменена в TDOC', added: 'новая в TDOC', removed: 'удалена из TDOC', renamed: 'переименована в TDOC' })[s] + '</span> ';
  }
  // код классификатора: буква фасета выделена, расшифровка — в подсказке
  var facetName = {};
  function facetItem(id) {
    if (!facetName.__built) {
      facetName.__built = true;
      Object.keys(st.ont.facets || {}).forEach(function (k) { ((st.ont.facets[k] || {}).items || []).forEach(function (it) { facetName[it.id] = { facet: st.ont.facets[k].name || k, name: it.name }; }); });
    }
    return facetName[id];
  }
  function codeHtml(c) {
    if (!c.code) return '';
    var tip = [];
    var parts = String(c.code).split('·').map(function (part) {
      var m = /^([A-ZА-Я])(.*)$/.exec(part);
      var it = facetItem(part);
      if (it) tip.push(it.facet + ': ' + part + ' — ' + it.name);
      return m ? '<span class="cf">' + esc(m[1]) + '</span>' + esc(m[2]) : esc(part);
    }).join('<span class="cdot">·</span>');
    var cls = c.cls || {};
    ['O', 'T', 'F', 'A'].forEach(function (k) { (cls[k] || []).slice(1).forEach(function (v) { var it = facetItem(v); if (it) tip.push(it.facet + ' (доп.): ' + v + ' — ' + it.name); }); });
    return '<span class="code ccode" title="' + esc(tip.join('\n')) + '">' + parts + '</span>';
  }
  function statusBadge(c) {
    if (!c.status || c.status === 'full') return '';
    var name = (st.ont.status && st.ont.status[c.status]) || c.status;
    return '<span class="badge bs" title="' + esc(name) + '">' + esc(name.toLowerCase()) + (c.ref ? ' → ' + esc(c.ref) : '') + '</span>';
  }
  function updateTreeChecks() {
    qsa('#tree input[data-chunk]').forEach(function (cb) {
      var on = st.sel.has(cb.getAttribute('data-chunk'));
      cb.checked = on; cb.closest('.chunk').classList.toggle('sel', on);
    });
    qsa('#tree input[data-node]').forEach(function (cb) {
      var n = nodeByKey[cb.getAttribute('data-node')]; if (!n) return;
      var ids = nodeChunks(n, filtersActive());
      var k = ids.filter(function (id) { return st.sel.has(id); }).length;
      cb.checked = ids.length > 0 && k === ids.length;
      cb.indeterminate = k > 0 && k < ids.length;
      var all = nodeChunks(n, false), ka = all.filter(function (id) { return st.sel.has(id); }).length;
      var cnt = document.querySelector('[data-count="' + n.key + '"]');
      if (cnt) cnt.textContent = ka + ' / ' + all.length;
    });
  }
  function onTreeChange(e) {
    var t = e.target;
    if (t.matches('input[data-chunk]')) {
      var id = t.getAttribute('data-chunk');
      if (t.checked) st.sel.add(id); else st.sel.delete(id);
    } else if (t.matches('input[data-node]')) {
      var n = nodeByKey[t.getAttribute('data-node')];
      var ids = nodeChunks(n, filtersActive());
      var allOn = ids.every(function (x) { return st.sel.has(x); });
      ids.forEach(function (x) { if (allOn) st.sel.delete(x); else st.sel.add(x); });
    } else return;
    updateTreeChecks(); updateAll(); refreshHitButtons();
  }
  function onTreeClick(e) {
    var tg = e.target.closest('[data-toggle]');
    if (!tg) return;
    var key = tg.getAttribute('data-toggle');
    var item = tg.closest('[aria-expanded]');
    var exp = item.getAttribute('aria-expanded') === 'true';
    item.setAttribute('aria-expanded', exp ? 'false' : 'true');
    if (exp) st.collapsed.add(key); else st.collapsed.delete(key);
  }
  function resetFilters() {
    st.f = { text: '', E: '', T: '', F: '', R: '', A: '' };
    $('fText').value = ''; ['E', 'T', 'F', 'R'].forEach(function (k) { $('f' + k).value = ''; }); renderAppSeg();
    renderTree();
  }

  /* ---------- План документа ---------- */
  function plan() {
    var units = [];
    allPages().forEach(function (p) {
      var chunks = (p.chunks || []).filter(function (c) { return st.sel.has(c.id) && selectable(c); });
      if (!chunks.length) return;
      var nonEmpty = (p.chunks || []).filter(selectable);
      var touched = nonEmpty.some(function (c) { return !!updOf(c.id); });
      var full = !touched && nonEmpty.every(function (c) { return st.sel.has(c.id); }) && !!st.man.pages[p.id];
      units.push({ page: p, chunks: chunks, full: full });
    });
    return units;
  }
  function planStats(units) {
    var pages = 0, bytes = 0, n = 0, full = 0;
    units.forEach(function (u) {
      n += u.chunks.length;
      if (u.full) { var mp = st.man.pages[u.page.id]; pages += mp.n_pages; bytes += mp.bytes || 0; full++; }
      else u.chunks.forEach(function (c) { var mc = st.man.chunks[c.id]; if (mc) { pages += mc.n_pages; bytes += mc.bytes || 0; } else if (c.isNew) { pages += 2; bytes += 250000; } });
    });
    return { chunks: n, pages: pages, bytes: bytes ? bytes + 90 * 1024 + pages * 1200 : 0, units: units.length, full: full };
  }

  function updateAll() {
    var units = plan(), s = planStats(units);
    $('summary').hidden = !st.role;
    $('mbar').hidden = !st.role;
    $('sumRole').textContent = st.role ? st.role.name : 'Роль не выбрана';
    $('sumChunks').textContent = s.chunks;
    $('sumPages').textContent = fmtNum(s.pages);
    $('sumSize').textContent = s.bytes ? fmtBytes(s.bytes).replace('≈ ', '') : '—';
    $('mChunks').textContent = s.chunks; $('mPages').textContent = fmtNum(s.pages); $('mSize').textContent = fmtBytes(s.bytes);
    var byRel = { 3: 0, 2: 0, 1: 0, 0: 0 };
    st.sel.forEach(function (id) { byRel[rel(id)]++; });
    $('sumBreak').innerHTML = s.chunks ? [3, 2, 1, 0].filter(function (k) { return byRel[k]; }).map(function (k) {
      return '<span><span>' + ({3:'Ключевые',2:'Рекомендуемые',1:'Справочные',0:'Вне профиля роли'})[k] + '</span><b>' + byRel[k] + '</b></span>';
    }).join('') + '<span><span>Страниц TDOC</span><b>' + s.units + '</b></span>' : '<span>Отметьте хотя бы один раздел.</span>';
    $('openBuild').disabled = $('mBuild').disabled = !s.chunks;
    $('st1').textContent = st.role ? st.role.name : 'Выберите роль';
    $('st2').textContent = st.role ? s.chunks + ' ' + plural(s.chunks, 'раздел', 'раздела', 'разделов') + ' · ' + s.pages + ' стр.' : '—';
    $('st3').textContent = st.q.text ? '«' + st.q.text + '»' : 'Необязательно';
    qsa('.step-btn').forEach(function (b) {
      var n = +b.getAttribute('data-step');
      b.disabled = n > 1 && !st.role;
      b.classList.toggle('done', n === 1 && !!st.role && st.step !== 1);
    });
    if (st.role) {
      var rs = roleStats(st.role);
      $('step2Lead').textContent = 'Роль: ' + st.role.name + '. Доступно ' + rs.av + ' ' + plural(rs.av, 'раздел', 'раздела', 'разделов') + ' TDOC, ключевые (' + rs.key + ') отмечены по умолчанию. Разделы попадут в документ в порядке TDOC.';
    }
  }

  /* ---------- Навигация ---------- */
  function go(n) {
    if (n > 1 && !st.role) n = 1;
    st.step = n;
    [1, 2, 3].forEach(function (k) { $('step' + k).hidden = k !== n; });
    qsa('.step-btn').forEach(function (b) {
      if (+b.getAttribute('data-step') === n) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current');
    });
    if (n === 3) { loadIndex(); setTimeout(function () { try { $('qInput').focus({ preventScroll: true }); } catch (e) {} }, 30); }
    updateAll();
    try { window.scrollTo({ top: 0, behavior: 'auto' }); } catch (e) { window.scrollTo(0, 0); }
  }

  /* ---------- Поиск ---------- */
  function renderSugg() {
    var qs = (st.role && st.role.questions) || [];
    $('qSugg').innerHTML = qs.length ? '<span class="qsugg-label">Типовые вопросы роли «' + esc(st.role.short || st.role.name) + '»</span>' + qs.map(function (q) {
      return '<button class="sugg" type="button" data-q="' + esc(q) + '">' + esc(q) + '</button>';
    }).join('') : '';
  }
  function renderGaps() {
    var box = $('qGaps'); if (!box) return;
    if (!st.role) { box.innerHTML = ''; return; }
    var rid = st.role.id;
    var gaps = (st.ont.gaps || []).filter(function (g) { return (g.roles || [g.role]).indexOf(rid) >= 0; });
    var hi = gaps.filter(function (g) { return /высок/i.test(g.priority || ''); });
    var needs = (st.role.needs || []).filter(function (n) { return n.coverage && n.coverage !== 'полное'; });
    if (!gaps.length && !needs.length) { box.innerHTML = ''; return; }
    var rel = (st.ont.meta && st.ont.meta.release || 'TDOC').replace(/ от .*/, '');
    var list = (hi.length ? hi : gaps).slice(0, 8);
    box.innerHTML = '<details class="gaps"><summary><b>Чего нет в ' + esc(rel) + ' для роли «' + esc(st.role.short || st.role.name) + '»</b><span>' + gaps.length + ' ' + plural(gaps.length, 'пробел', 'пробела', 'пробелов') + (hi.length ? ', ' + hi.length + ' с высоким приоритетом' : '') + ' — по этим темам поиск может ничего не найти</span></summary>' +
      '<ul>' + list.map(function (g) { return '<li><b>' + esc(g.topic) + '</b>' + (g.priority ? ' <span class="gap-pr">' + esc(g.priority) + '</span>' : '') + '</li>'; }).join('') + '</ul>' +
      (list.length < gaps.length ? '<p class="muted">Ещё ' + (gaps.length - list.length) + ' — со средним приоритетом.</p>' : '') +
      (needs.length ? '<p class="gaps-needs">Задачи роли с неполным покрытием в TDOC: ' + needs.map(function (n) { return esc(n.title) + ' <span class="gap-cov">(' + esc(n.coverage) + ')</span>'; }).join('; ') + '.</p>' : '') +
      '</details>';
  }
  function runSearch() {
    var text = $('qInput').value.trim();
    st.q.text = text;
    st.q.scope = (document.querySelector('input[name="scope"]:checked') || {}).value || 'role';
    updateAll();
    if (!text) { st.q.res = null; renderResults(); return; }
    if (!st.index) {
      renderResults();
      var p = loadIndex(); if (p) p.then(function () { if (st.index) runSearch(); });
      return;
    }
    var r = st.index.search(text, { scope: st.q.scope, relOf: function (cid) { return rel(cid); }, limit: 12, perChunk: 2 });
    st.q.res = r.results; st.q.terms = r.terms; st.q.total = r.total;
    renderResults();
  }
  function renderResults() {
    var box = $('qResults');
    if (!st.q.text) { box.innerHTML = ''; syncQInclude(); return; }
    if (st.indexErr) { box.innerHTML = '<div class="error-box"><b>Поиск недоступен</b>Не удалось загрузить поисковый индекс: ' + esc(st.indexErr.message) + '. <button class="link-btn" id="retryIdx">Повторить</button></div>'; $('retryIdx').onclick = function () { st.indexErr = null; loadIndex(); renderResults(); }; return; }
    if (!st.index) { box.innerHTML = '<div class="state-panel"><div class="skeleton" style="height:18px;width:40%"></div><div class="skeleton" style="height:60px"></div><div class="skeleton" style="height:60px"></div><p class="muted">Загрузка поискового индекса…</p></div>'; return; }
    var res = st.q.res || [];
    if (!res.length) {
      box.innerHTML = '<div class="empty"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg><h3>По запросу ничего не найдено</h3><p>' +
        (st.q.scope === 'role' ? 'Среди разделов вашей роли совпадений нет. Попробуйте искать по всей документации или переформулируйте вопрос.' : 'Попробуйте другие слова или аббревиатуры (например, МТЗ, АПВ, ВПО).') + '</p>' +
        (st.q.scope === 'role' ? '<button class="btn btn-primary" id="widen">Искать по всей документации</button>' : '') + '</div>';
      var w = $('widen'); if (w) w.onclick = function () { document.querySelector('input[name="scope"][value="all"]').checked = true; runSearch(); };
      syncQInclude(); return;
    }
    var head = '<div class="qhead"><span>Найдено фрагментов: ' + st.q.total + ', показаны ' + res.length + ' наиболее подходящих · ' + (st.q.scope === 'role' ? 'в разделах роли' : 'по всей документации') + '</span><span>Ранжирование: BM25 с учётом заголовков, ключевых слов и релевантности раздела для роли</span></div>';
    box.innerHTML = head + res.map(function (r, i) {
      var c = chunkById[r.doc.chunk], sn = S.snippet(r.doc.text, r.terms || st.q.terms || [], 320);
      var hp = (r.doc.heading_path || []).slice();
      var path = hp.map(function (h, k) { return k === hp.length - 1 ? '<b>' + esc(h) + '</b>' : esc(h); }).join(' › ');
      return '<article class="hit" data-hit="' + i + '">' +
        '<div><div class="hit-path">' + path + '</div><div class="hit-title">' + esc(c ? c.title : r.doc.chunk) + '</div>' +
        '<div class="hit-meta"><span class="badge b' + r.rel + '">' + REL_LABEL[r.rel] + '</span>' + (c ? codeHtml(c) : '') + '<span class="code">' + esc(c && c.isNew ? 'вне классификатора' : r.doc.chunk) + '</span>' +
        '<span class="score" title="Относительная релевантность"><i style="width:' + Math.round(r.norm * 100) + '%"></i></span></div></div>' +
        '<div class="hit-actions" data-actions="' + esc(r.doc.chunk) + '"></div>' +
        '<p class="hit-text">' + sn.html + '</p>' +
        '<div><a class="ext" href="' + esc(r.doc.url || (c && c.url) || '#') + '" target="_blank" rel="noopener">Открыть в TDOC ' + EXT_ICON + '</a></div>' +
        '</article>';
    }).join('');
    refreshHitButtons();
    syncQInclude();
  }
  function refreshHitButtons() {
    qsa('[data-actions]').forEach(function (el) {
      var id = el.getAttribute('data-actions'), r = rel(id), c = chunkById[id];
      if (st.sel.has(id)) el.innerHTML = '<span class="in-doc"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M5 12l5 5L20 7"/></svg>Уже в документе <button type="button" data-remove="' + esc(id) + '">убрать</button></span>';
      else if (!c || c.empty) el.innerHTML = '';
      else if (r < 1) el.innerHTML = '<button class="btn" type="button" data-add="' + esc(id) + '">Всё равно добавить</button><span class="out-note">Раздел вне профиля роли</span>';
      else el.innerHTML = '<button class="btn btn-primary" type="button" data-add="' + esc(id) + '">Добавить раздел в документ</button>';
    });
  }
  function syncQInclude() {
    var has = !!(st.q.res && st.q.res.length);
    $('qInclude').disabled = !has;
    if (!has) $('qInclude').checked = false;
    st.q.include = $('qInclude').checked;
  }

  /* ---------- Формирование PDF ---------- */
  function todayParts(dt) {
    var d = dt ? new Date(dt) : new Date(), p = function (x) { return String(x).padStart(2, '0'); };
    return { ru: p(d.getDate()) + '.' + p(d.getMonth() + 1) + '.' + d.getFullYear(), iso: d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) };
  }
  function openDialog() {
    if (!st.role || !st.sel.size) return;
    var units = plan(), s = planStats(units);
    if (!$('pTitle').value || $('pTitle').dataset.auto === '1') { $('pTitle').value = 'Документация Smart-платформы TEL для роли «' + st.role.name + '»'; $('pTitle').dataset.auto = '1'; }
    var hasQ = !!(st.q.res && st.q.res.length);
    $('pQ').disabled = !hasQ; $('pQ').checked = hasQ && $('qInclude').checked;
    $('pQLabel').textContent = hasQ ? 'Лист «Вопрос и найденные разделы»: «' + st.q.text + '»' : 'Лист «Вопрос и найденные разделы» (сначала выполните поиск на шаге 3)';
    $('dlgSum').innerHTML = 'Будет собрано: <b>' + s.chunks + '</b> ' + plural(s.chunks, 'раздел', 'раздела', 'разделов') + ' из ' + s.units + ' ' + plural(s.units, 'страницы', 'страниц', 'страниц') + ' TDOC, ' + fmtNum(s.pages) + ' стр. содержимого, ' + fmtBytes(s.bytes) + '. Фрагменты загружаются с сервера и склеиваются в браузере.';
    showDlg('form');
    $('dlg').hidden = false;
    setTimeout(function () { $('pTitle').focus(); }, 20);
  }
  function showDlg(mode) {
    $('dlgForm').hidden = mode !== 'form';
    $('dlgProgress').hidden = mode !== 'progress';
    $('dlgDone').hidden = mode !== 'done';
    $('dlgError').hidden = mode !== 'error';
    $('dlgGo').hidden = !(mode === 'form' || mode === 'error');
    $('dlgGo').textContent = mode === 'error' ? 'Повторить' : 'Сформировать';
    $('dlgDownload').hidden = mode !== 'done';
    $('dlgCancel').textContent = mode === 'done' ? 'Закрыть' : 'Отмена';
    $('dlgTitle').textContent = mode === 'progress' ? 'Формирование PDF…' : mode === 'done' ? 'PDF сформирован' : 'Сформировать PDF';
  }
  function closeDialog() {
    st.buildToken++; st.building = false;
    $('dlg').hidden = true;
  }
  function startBuild() {
    var units = plan();
    if (!units.length) return;
    var dp = todayParts();
    var title = $('pTitle').value.trim() || ('Документация Smart-платформы TEL для роли «' + st.role.name + '»');
    var useQ = $('pQ').checked && st.q.res && st.q.res.length;
    var p = {
      title: title, role: st.role, org: $('pOrg').value.trim(), addressee: $('pFor').value.trim(), dateStr: dp.ru,
      source: (st.ont.meta && st.ont.meta.source) || 'https://semsig13-tech.github.io/TDOC/', release: (st.ont.meta && st.ont.meta.release) || 'TDOC',
      actuality: window.TdocUpdates ? window.TdocUpdates.actuality() : '',
      changes: window.TdocUpdates && $('pChanges') && $('pChanges').checked ? window.TdocUpdates.changesSheet() : null,
      units: units.map(function (u) {
        return { page: u.page, full: u.full, chunks: u.chunks.map(function (c) { return chunkForPdf(u.page, c); }) };
      }),
      question: useQ ? {
        text: st.q.text, scope: st.q.scope === 'role' ? 'разделы роли «' + st.role.name + '»' : 'вся документация TDOC',
        results: st.q.res.slice(0, 10).map(function (r) {
          var c = chunkById[r.doc.chunk];
          return { chunkId: r.doc.chunk, title: c ? c.title : r.doc.chunk, path: (r.doc.heading_path || []).join(' / '), rel: r.rel, relLabel: REL_LABEL[r.rel], snippet: S.snippet(r.doc.text, r.terms || [], 420).text, url: r.doc.url || (c && c.url) };
        })
      } : null,
      opts: { cover: $('pCover').checked, toc: $('pToc').checked, question: !!useQ, changes: !!($('pChanges') && $('pChanges').checked) }
    };
    var token = ++st.buildToken; st.building = true;
    showDlg('progress');
    setProgress(0, 'Подготовка…');
    window.TdocPdf.build(p, st.man, DATA, function (f, label) { if (token === st.buildToken) setProgress(f, label); }).then(function (res) {
      if (token !== st.buildToken) return;
      st.building = false;
      if (st.pdfUrl) { try { URL.revokeObjectURL(st.pdfUrl); } catch (e) {} }
      var blob = new Blob([res.bytes], { type: 'application/pdf' });
      st.pdfUrl = URL.createObjectURL(blob);
      var roleSlug = String(st.role.short || st.role.name).replace(/[\\/:*?"<>|]+/g, '').trim().replace(/\s+/g, '-');
      var fname = 'TDOC_Smart-платформа_' + roleSlug + '_' + dp.iso + '.pdf';
      var a = $('dlgDownload'); a.href = st.pdfUrl; a.setAttribute('download', fname);
      $('doneMeta').innerHTML = esc(fname) + '<br>' + res.pages + ' ' + plural(res.pages, 'страница', 'страницы', 'страниц') + ' · ' + fmtBytes(blob.size).replace('≈ ', '') +
        '<br><a href="' + st.pdfUrl + '" target="_blank" rel="noopener">Открыть в новой вкладке</a>';
      showDlg('done');
      setTimeout(function () { a.focus(); }, 20);
    }).catch(function (e) {
      if (token !== st.buildToken) return;
      st.building = false;
      var msg = e && e.message || String(e);
      if (/fetch|network|Failed/i.test(msg) && !/HTTP/.test(msg)) msg = 'Нет связи с сервером при загрузке фрагментов PDF. Проверьте подключение и повторите.';
      $('errText').innerHTML = '<b>Не удалось сформировать PDF</b>' + esc(msg);
      showDlg('error');
    });
  }
  function loadLiveFonts() {
    if (st.liveFonts) return st.liveFonts;
    var get = function (n) { return fetch('vendor/fonts/Carlito-' + n + '.pdf.ttf').then(function (r) { if (!r.ok) throw new Error('шрифт ' + n); return r.arrayBuffer(); }).then(function (b) { return new Uint8Array(b); }); };
    st.liveFonts = Promise.all([get('Regular'), get('Bold'), get('Italic'), get('BoldItalic')]).then(function (f) { return { regular: f[0], bold: f[1], italic: f[2], boldItalic: f[3] }; });
    st.liveFonts.catch(function () { st.liveFonts = null; });
    return st.liveFonts;
  }
  function chunkForPdf(page, c) {
    var o = { id: c.id, title: c.title, code: c.code, url: c.url };
    var u = updOf(c.id); if (!u) return o;
    var d = st.upd.checkedAt ? todayParts(st.upd.checkedAt).ru : todayParts().ru;
    if (u.status === 'removed') { o.note = 'Раздел удалён из TDOC; приведена редакция из выгрузки от ' + st.upd.baselineDate; return o; }
    o.staleNote = 'Редакция раздела из выгрузки от ' + st.upd.baselineDate + '; в TDOC есть более новая — см. ' + (u.url || c.url || '');
    o.liveNote = 'Актуальная редакция раздела из TDOC на ' + d + ' (сформирована в браузере)';
    o.render = function () {
      if (!u.el) return Promise.reject(new Error('нет HTML раздела'));
      if (typeof window.renderFragment !== 'function') return Promise.reject(new Error('модуль live-render не загружен'));
      return loadLiveFonts().then(function (fonts) {
        return window.renderFragment(u.el, { pageTitle: u.pageTitle || page.title, breadcrumbs: (page.path || []).concat([u.pageTitle || page.title]), chunkTitle: c.title, baseUrl: (u.url || page.url || '').split('#')[0], fonts: fonts });
      });
    };
    return o;
  }
  function setProgress(f, label) {
    var pct = Math.round(Math.max(0, Math.min(1, f)) * 100);
    $('pBar').style.width = pct + '%';
    document.querySelector('.progress').setAttribute('aria-valuenow', pct);
    $('pLabel').textContent = label + ' · ' + pct + '%';
  }

  /* ---------- События ---------- */
  function bind() {
    qsa('.step-btn').forEach(function (b) { b.addEventListener('click', function () { go(+b.getAttribute('data-step')); }); });
    qsa('[data-goto]').forEach(function (b) { b.addEventListener('click', function () { go(+b.getAttribute('data-goto')); }); });
    $('toStep2').addEventListener('click', function () { go(2); });
    qsa('[data-quick]').forEach(function (b) { b.addEventListener('click', function () { applyQuick(+b.getAttribute('data-quick')); renderTree(); }); });
    var tmr;
    $('fText').addEventListener('input', function (e) { clearTimeout(tmr); tmr = setTimeout(function () { st.f.text = e.target.value.trim(); renderTree(); }, 120); });
    ['E', 'T', 'F', 'R'].forEach(function (k) { $('f' + k).addEventListener('change', function (e) { st.f[k] = e.target.value; renderTree(); }); });
    $('resetFilters').addEventListener('click', resetFilters);
    $('fA').addEventListener('change', function (e) { if (e.target.name === 'fa') { st.f.A = e.target.value; renderTree(); } });
    $('expandAll').addEventListener('click', function () { st.collapsed.clear(); renderTree(); });
    $('collapseAll').addEventListener('click', function () { qsa('#tree [data-key]').forEach(function (n) { if (n.classList.contains('page')) st.collapsed.add(n.getAttribute('data-key')); }); renderTree(); });
    $('tree').addEventListener('change', onTreeChange);
    $('tree').addEventListener('click', onTreeClick);
    $('qForm').addEventListener('submit', function (e) { e.preventDefault(); runSearch(); });
    qsa('input[name="scope"]').forEach(function (r) { r.addEventListener('change', function () { if (st.q.text) runSearch(); }); });
    $('qSugg').addEventListener('click', function (e) { var b = e.target.closest('[data-q]'); if (!b) return; $('qInput').value = b.getAttribute('data-q'); runSearch(); });
    $('qInclude').addEventListener('change', function () { st.q.include = $('qInclude').checked; });
    $('qResults').addEventListener('click', function (e) {
      var a = e.target.closest('[data-add]'), r = e.target.closest('[data-remove]');
      if (a) st.sel.add(a.getAttribute('data-add'));
      else if (r) st.sel.delete(r.getAttribute('data-remove'));
      else return;
      refreshHitButtons(); renderTree(); renderFacetSelects(); updateAll();
    });
    $('openBuild').addEventListener('click', openDialog);
    $('mBuild').addEventListener('click', openDialog);
    $('dlgClose').addEventListener('click', closeDialog);
    $('dlgCancel').addEventListener('click', closeDialog);
    $('dlgGo').addEventListener('click', startBuild);
    $('pTitle').addEventListener('input', function () { $('pTitle').dataset.auto = '0'; });
    $('dlg').addEventListener('click', function (e) { if (e.target === $('dlg') && !st.building) closeDialog(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !$('dlg').hidden) closeDialog(); });
  }

  window.TdocApp = {
    DATA: DATA, ont: function () { return st.ont; }, chunk: function (id) { return chunkById[id]; },
    plural: plural, applyUpdate: applyUpdate, chunkIdFor: chunkIdFor
  };
  bind();
  init();
})();
