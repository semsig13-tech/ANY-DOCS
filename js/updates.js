/* Конструктор документации Smart-платформы TEL — проверка обновлений TDOC.
   Сравнивает текущий TDOC (static/contentIndex.json + HTML изменённых страниц)
   с предыдущей выгрузкой: встроенной data/baseline.json, базой, принятой
   в текущем сеансе (в памяти), или выгрузкой из файла JSON. */
(function (global) {
  'use strict';
  var A = null; // API приложения (window.TdocApp)
  var CH = global.TDOCChunker;
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var DEMO = /[?&]demoBaseline=1\b/.test(String(global.location && global.location.search || ''));
  var LOG_SLUG = 'log-of-change';

  var U = {
    baseline: null,     // встроенная выгрузка (или состаренная в демо-режиме)
    ref: null,          // с чем сравниваем
    refKind: 'baseline',// baseline | stored | file
    refLabel: '',
    live: null,         // результат последней проверки
    diffRef: null,      // изменения относительно ref (для диалога)
    diffBase: null,     // изменения относительно baseline (данные приложения)
    lastModified: '', liveSource: '', checkedAt: null,
    busy: false, error: null, logText: ''
  };

  /* ---------- Даты ---------- */
  function p2(x) { return String(x).padStart(2, '0'); }
  function ruDate(v) {
    if (!v) return '';
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v));
    if (m && String(v).length <= 10) return m[3] + '.' + m[2] + '.' + m[1];
    var d = new Date(v); if (isNaN(d)) return String(v);
    return p2(d.getDate()) + '.' + p2(d.getMonth() + 1) + '.' + d.getFullYear();
  }
  function ruDateTime(v) {
    if (!v) return '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(v))) return ruDate(v);
    var d = new Date(v); if (isNaN(d)) return String(v);
    return ruDate(d) + ', ' + p2(d.getHours()) + ':' + p2(d.getMinutes());
  }
  function tzLabel() {
    var o = -new Date().getTimezoneOffset(), h = Math.floor(Math.abs(o) / 60), m = Math.abs(o) % 60;
    return 'время браузера, UTC' + (o >= 0 ? '+' : '−') + h + (m ? ':' + p2(m) : '');
  }
  function isoNow() { return new Date().toISOString(); }

  /* ---------- «Прошлая выгрузка»: встроенный снимок, в сеансе — в памяти, между сеансами — файл JSON ---------- */

  /* ---------- Загрузка ---------- */
  function base() { return (A.ont().meta && A.ont().meta.source) || 'https://semsig13-tech.github.io/TDOC/'; }
  function pageUrl(slug) { return base() + encodeURI(slug); }
  function isContentSlug(slug) { return !!slug && slug !== 'index' && !/\/index$/.test(slug) && !/^tags(\/|$)/.test(slug); }

  function loadBaseline() {
    if (U.baseline) return Promise.resolve(U.baseline);
    return fetch(A.DATA + 'baseline.json', { cache: 'no-cache' }).then(function (r) {
      if (!r.ok) throw new Error('встроенная выгрузка data/baseline.json недоступна (HTTP ' + r.status + ')');
      return r.json();
    }).then(function (b) {
      if (DEMO) b = ageBaseline(b);
      U.baseline = b; return b;
    });
  }
  function initRef() {
    return loadBaseline().then(function (b) {
      setRef(b, 'baseline');
    });
  }
  function setRef(snap, kind, fileName) {
    U.ref = snap; U.refKind = kind;
    var d = ruDateTime(snap.snapshot);
    U.refLabel = kind === 'baseline' ? (DEMO ? 'демонстрационной выгрузки от ' + d : 'встроенной выгрузки от ' + d)
      : kind === 'stored' ? 'базы, принятой ' + d
      : 'выгрузки из файла «' + fileName + '» от ' + d;
    U.refNom = kind === 'baseline' ? (DEMO ? 'демонстрационная выгрузка от ' + d + ' (искусственно состаренная копия)' : 'встроенная выгрузка от ' + d)
      : kind === 'stored' ? 'база, принятая в этом сеансе ' + d
      : 'выгрузка из файла «' + fileName + '» от ' + d;
    renderHeader();
  }

  function fetchIndex() {
    return fetch(base() + 'static/contentIndex.json', { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('сервер TDOC ответил HTTP ' + r.status);
      U.lastModified = r.headers.get('Last-Modified') || '';
      return r.json();
    }, function () { throw new Error('нет доступа к ' + base() + 'static/contentIndex.json (сеть недоступна или запрос заблокирован)'); });
  }
  function fetchSitemap() {
    return fetch(base() + 'sitemap.xml', { cache: 'no-store' }).then(function (r) { return r.ok ? r.text() : ''; }).then(function (xml) {
      var out = {}, re = /<loc>([^<]+)<\/loc>\s*<lastmod>([^<]+)<\/lastmod>/g, m, b = base();
      while ((m = re.exec(xml))) {
        var loc = m[1].trim(); if (loc.indexOf(b) !== 0) continue;
        var slug; try { slug = decodeURIComponent(loc.slice(b.length)); } catch (e) { continue; }
        out[slug.replace(/\/$/, '')] = m[2].trim();
      }
      return out;
    }).catch(function () { return {}; });
  }
  function fetchPage(slug) {
    var url = pageUrl(slug);
    return fetch(url, { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.text();
    }).then(function (html) { return CH.parse(html, url); });
  }

  /* ---------- Демо-режим: искусственно состаренная выгрузка ---------- */
  function ageBaseline(b0) {
    var b = JSON.parse(JSON.stringify(b0));
    var slugs = Object.keys(b.pages).filter(function (s) { return s !== LOG_SLUG; });
    var byId = {}; slugs.forEach(function (s) { byId[b.pages[s].id] = s; });
    function pick(id, k) { return byId[id] || slugs[Math.min(k, slugs.length - 1)]; }
    function edit(slug, ci, fn) {
      var pg = b.pages[slug]; if (!pg || !pg.chunks.length) return;
      var c = pg.chunks[Math.min(ci, pg.chunks.length - 1)];
      c.text = fn(c.text); c.hash = CH.hash(c.text); pg.contentHash = 'demo-' + pg.contentHash;
    }
    // 1–2. Изменён текст двух разделов
    edit(pick('P12', 11), 1, function (t) {
      var s = t.split(/(?<=[.;:])\s+/);
      if (s.length > 3) s.splice(2, 1, 'Уставка задаётся в первичных величинах и проверяется только после перезагрузки модуля.');
      return s.join(' ').replace(/\d+/, function (n) { return String(+n + 5); });
    });
    edit(pick('P35', 30), 0, function (t) {
      var w = t.split(' ');
      w.splice(Math.min(6, w.length), 3, 'с', 'использованием', 'старой', 'версии', 'TELARM');
      return w.join(' ') + ' Перед обновлением отключите питание шкафа.';
    });
    // 3. В TDOC «появился» раздел: в старой выгрузке его нет
    var s3 = pick('P04', 3); if (b.pages[s3] && b.pages[s3].chunks.length > 1) { b.pages[s3].chunks.pop(); b.pages[s3].contentHash = 'demo-' + b.pages[s3].contentHash; }
    // 4. Раздел «удалён» из TDOC: в старой выгрузке есть лишний
    var s4 = pick('P02', 1); if (b.pages[s4]) {
      var t4 = 'Раздел устаревшей редакции, которого нет в текущем TDOC. Демонстрационный текст для проверки сравнения.';
      b.pages[s4].chunks.push({ id: b.pages[s4].id + '-99', title: 'Снятые с производства исполнения (демо)', anchor: 'demo-removed', text: t4, hash: CH.hash(t4) });
      b.pages[s4].contentHash = 'demo-' + b.pages[s4].contentHash;
    }
    // 5. В TDOC «появилась» страница
    var s5 = pick('P37', 36); delete b.pages[s5];
    b.snapshot = '2026-12-01';
    b.demo = true;
    return b;
  }

  /* ---------- Сравнение ---------- */
  function norm(s) { return String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim(); }
  // выравнивание списков разделов по заголовкам (LCS), затем попарно в «окнах»
  function alignChunks(a, b) {
    var n = a.length, m = b.length, i, j;
    var L = []; for (i = 0; i <= n; i++) { L.push(new Int16Array(m + 1)); }
    for (i = n - 1; i >= 0; i--) for (j = m - 1; j >= 0; j--)
      L[i][j] = norm(a[i].title) === norm(b[j].title) ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    var out = [], ga = [], gb = [];
    function flushGap() {
      var k = Math.min(ga.length, gb.length);
      for (var t = 0; t < k; t++) out.push({ a: ga[t], b: gb[t], renamed: true });
      for (t = k; t < ga.length; t++) out.push({ a: ga[t], b: null });
      for (t = k; t < gb.length; t++) out.push({ a: null, b: gb[t] });
      ga = []; gb = [];
    }
    i = 0; j = 0;
    while (i < n && j < m) {
      if (norm(a[i].title) === norm(b[j].title)) { flushGap(); out.push({ a: a[i], b: b[j] }); i++; j++; }
      else if (L[i + 1][j] >= L[i][j + 1]) ga.push(a[i++]); else gb.push(b[j++]);
    }
    while (i < n) ga.push(a[i++]); while (j < m) gb.push(b[j++]);
    flushGap();
    return out;
  }
  function chunkChange(pair) {
    if (!pair.a) return 'added';
    if (!pair.b) return 'removed';
    if (pair.a.hash !== pair.b.hash || pair.renamed) return 'changed';
    if (pair.a.assetsHash && pair.b.assetsHash && pair.a.assetsHash !== pair.b.assetsHash) return 'assets';
    return 'same';
  }
  function pageOrderKey(p) { var m = /^P(\d+)/.exec(p.id || ''); return m ? +m[1] : 1000; }

  function diffSnap(old, live) {
    var res = { pages: [], counts: { added: 0, removed: 0, changed: 0, renamed: 0, chunks: 0, chunkAdded: 0, chunkRemoved: 0, chunkChanged: 0 } };
    var oldSlugs = Object.keys(old.pages || {}), liveSlugs = Object.keys(live.pages);
    var onlyOld = oldSlugs.filter(function (s) { return !live.pages[s]; });
    var onlyLive = liveSlugs.filter(function (s) { return !old.pages[s]; });
    var moved = {}; // live slug -> old slug
    onlyLive.forEach(function (ls) {
      var lp = live.pages[ls];
      var hit = onlyOld.filter(function (os) { var op = old.pages[os]; return !moved[os + '\u0000'] && (op.contentHash === lp.contentHash || norm(op.title) === norm(lp.title)); })[0];
      if (hit) { moved[ls] = hit; moved[hit + '\u0000'] = true; }
    });
    var list = [];
    liveSlugs.forEach(function (s) {
      var lp = live.pages[s], os = old.pages[s] ? s : moved[s], op = os ? old.pages[os] : null;
      list.push({ slug: s, oldSlug: os || null, lp: lp, op: op });
    });
    onlyOld.forEach(function (s) { if (!moved[s + '\u0000']) list.push({ slug: s, oldSlug: s, lp: null, op: old.pages[s] }); });
    list.forEach(function (it) {
      var lp = it.lp, op = it.op, r = { slug: it.slug, oldSlug: it.oldSlug, id: (lp && lp.id) || (op && op.id) || '', title: lp ? lp.title : op.title, oldTitle: op ? op.title : '', url: pageUrl(it.slug), chunks: [], note: '', status: 'same' };
      if (!op) { r.status = 'added'; res.counts.added++; (lp.chunks || []).forEach(function (c) { r.chunks.push({ status: 'added', b: c }); }); }
      else if (!lp) { r.status = 'removed'; res.counts.removed++; (op.chunks || []).forEach(function (c) { r.chunks.push({ status: 'removed', a: c }); }); }
      else {
        var renamed = it.oldSlug !== it.slug || norm(op.title) !== norm(lp.title);
        var sameContent = op.contentHash === lp.contentHash;
        if (lp.chunks && op.chunks && (!sameContent || lp.fetched)) {
          alignChunks(op.chunks, lp.chunks).forEach(function (pair) {
            var s = chunkChange(pair);
            if (s !== 'same') r.chunks.push({ status: s, a: pair.a, b: pair.b, renamed: !!pair.renamed });
          });
        } else if (!lp.chunks && !sameContent) r.note = 'Текст страницы изменился, но HTML страницы получить не удалось — изменения по разделам не определены.';
        if (!sameContent && lp.chunks && !r.chunks.length) r.note = 'Текст страницы изменился, но текст разделов совпадает: возможны изменения в формулах, рисунках или служебной разметке. Откройте страницу в TDOC, чтобы проверить.';
        if (renamed) { r.status = 'renamed'; res.counts.renamed++; }
        if (r.chunks.length || (!sameContent && !renamed)) { if (r.status === 'same') r.status = 'changed'; if (!renamed) res.counts.changed++; }
      }
      r.chunks.forEach(function (c) {
        res.counts.chunks++;
        if (c.status === 'added') res.counts.chunkAdded++; else if (c.status === 'removed') res.counts.chunkRemoved++; else res.counts.chunkChanged++;
      });
      if (r.status !== 'same') res.pages.push(r);
    });
    res.pages.sort(function (x, y) { return pageOrderKey(x) - pageOrderKey(y) || (x.slug < y.slug ? -1 : 1); });
    res.total = res.counts.added + res.counts.removed + res.counts.changed + res.counts.renamed;
    return res;
  }

  /* ---------- Пословный diff ---------- */
  function lcsOps(a, b) {
    var n = a.length, m = b.length, ops = [];
    if (!n) { if (m) ops.push({ t: '+', v: b }); return ops; }
    if (!m) { ops.push({ t: '-', v: a }); return ops; }
    var L = [], i, j;
    for (i = 0; i <= n; i++) L.push(new Uint16Array(m + 1));
    for (i = n - 1; i >= 0; i--) for (j = m - 1; j >= 0; j--) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    i = 0; j = 0;
    function push(t, v) { var last = ops[ops.length - 1]; if (last && last.t === t) last.v.push(v); else ops.push({ t: t, v: [v] }); }
    while (i < n && j < m) {
      if (a[i] === b[j]) { push('=', a[i]); i++; j++; }
      else if (L[i + 1][j] >= L[i][j + 1]) push('-', a[i++]); else push('+', b[j++]);
    }
    while (i < n) push('-', a[i++]); while (j < m) push('+', b[j++]);
    return ops;
  }
  function diffWords(oldText, newText) {
    var a = String(oldText || '').split(/\s+/).filter(Boolean), b = String(newText || '').split(/\s+/).filter(Boolean);
    var pre = 0; while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
    var suf = 0; while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;
    var am = a.slice(pre, a.length - suf), bm = b.slice(pre, b.length - suf), mid;
    if (am.length * bm.length <= 1600000) mid = lcsOps(am, bm);
    else {
      // слишком длинно: сначала по предложениям
      var sa = am.join(' ').split(/(?<=[.!?;:])\s+/), sb = bm.join(' ').split(/(?<=[.!?;:])\s+/);
      mid = [];
      lcsOps(sa, sb).forEach(function (op) { mid.push({ t: op.t, v: op.v.join(' ').split(' ') }); });
    }
    var ops = [];
    if (pre) ops.push({ t: '=', v: a.slice(0, pre) });
    ops = ops.concat(mid);
    if (suf) ops.push({ t: '=', v: a.slice(a.length - suf) });
    var plus = 0, minus = 0;
    ops.forEach(function (o) { if (o.t === '+') plus += o.v.length; else if (o.t === '-') minus += o.v.length; });
    return { ops: ops, plus: plus, minus: minus };
  }
  function diffHtml(d) {
    var KEEP = 12;
    return d.ops.map(function (o, k) {
      var t = o.v;
      if (o.t === '+') return '<ins>' + esc(t.join(' ')) + '</ins>';
      if (o.t === '-') return '<del>' + esc(t.join(' ')) + '</del>';
      var first = k === 0, last = k === d.ops.length - 1;
      var lim = (first || last) ? KEEP : KEEP * 2;
      if (t.length <= lim + 6) return esc(t.join(' '));
      var head = first ? [] : t.slice(0, KEEP), tail = last ? [] : t.slice(t.length - KEEP);
      var hidden = t.length - head.length - tail.length;
      return (head.length ? esc(head.join(' ')) + ' ' : '') + '<span class="d-skip">… ' + hidden + ' ' + A.plural(hidden, 'слово', 'слова', 'слов') + ' без изменений …</span>' + (tail.length ? ' ' + esc(tail.join(' ')) : '');
    }).join(' ');
  }

  /* ---------- Проверка ---------- */
  function check(opts) {
    opts = opts || {};
    if (U.busy) return;
    U.busy = true; U.error = null;
    openDialog(); renderProgress('Загрузка индекса TDOC (contentIndex.json)…', 0.05);
    var ci;
    var pIndex = opts.index ? Promise.resolve(opts.index) : fetchIndex();
    if (opts.index) { U.lastModified = opts.lastModified || ''; }
    U.liveSource = opts.index ? 'файл «' + opts.fileName + '», загруженный вручную' : base() + 'static/contentIndex.json';
    Promise.all([loadBaseline(), U.ref ? Promise.resolve() : initRef()]).then(function () { return pIndex; }).then(function (json) {
      ci = json;
      if (!ci || typeof ci !== 'object' || Array.isArray(ci)) throw new Error('файл не похож на contentIndex.json TDOC');
      renderProgress('Сравнение текста страниц…', 0.15);
      return opts.index ? {} : fetchSitemap();
    }).then(function (lastmods) {
      var bl = U.baseline, ref = U.ref, live = { snapshot: isoNow(), release: bl.release, source: base(), kind: 'check', lastModified: U.lastModified, pages: {} };
      var need = [];
      Object.keys(ci).filter(isContentSlug).forEach(function (slug) {
        var e = ci[slug] || {}, h = CH.hash(e.content == null ? '' : e.content);
        var bp = bl.pages[slug], rp = ref.pages[slug], lm = lastmods[slug] || '';
        var idHint = (bp && bp.id) || (rp && rp.id) || ontPageIdBySlug(slug) || '';
        live.pages[slug] = { id: idHint, title: e.title || slug, url: pageUrl(slug), contentHash: h, lastmod: lm || (bp && bp.lastmod) || '' , chunks: null, fetched: false };
        var stale = !bp || !rp || bp.contentHash !== h || rp.contentHash !== h ||
          (lm && bp.lastmod && lm !== bp.lastmod) || (lm && rp.lastmod && lm !== rp.lastmod) || opts.deep;
        if (stale) need.push(slug);
        else live.pages[slug].chunks = rp.chunks;
      });
      // страницы, которые не скачиваем, берём из той выгрузки, где хеш совпадает
      Object.keys(live.pages).forEach(function (s) {
        var lp = live.pages[s]; if (lp.chunks) return;
        var rp = ref.pages[s], bp = bl.pages[s];
        lp._fallback = (rp && rp.contentHash === lp.contentHash) ? rp.chunks : (bp && bp.contentHash === lp.contentHash) ? bp.chunks : null;
      });
      var done = 0, i = 0, elements = {};
      function worker() {
        if (i >= need.length) return Promise.resolve();
        var slug = need[i++];
        return fetchPage(slug).then(function (chunks) {
          var lp = live.pages[slug];
          lp.chunks = chunks.map(function (c) { return { title: c.title, anchor: c.anchor || '', hash: c.hash, assetsHash: c.assetsHash, nImg: c.nImg, nFormula: c.nFormula, text: c.text }; });
          lp.fetched = true;
          elements[slug] = chunks.map(function (c) { return c.element; });
        }).catch(function (e) {
          var lp = live.pages[slug]; lp.fetchError = String(e && e.message || e); lp.chunks = lp._fallback || null;
        }).then(function () {
          done++; renderProgress('Загрузка изменённых страниц: ' + done + ' из ' + need.length, 0.2 + 0.7 * done / Math.max(1, need.length));
          return worker();
        });
      }
      return Promise.all([worker(), worker(), worker(), worker()]).then(function () {
        Object.keys(live.pages).forEach(function (s) { var lp = live.pages[s]; if (!lp.chunks && lp._fallback) lp.chunks = lp._fallback; delete lp._fallback; });
        return { live: live, elements: elements, fetchedCount: need.length };
      });
    }).then(function (r) {
      U.live = r.live; U.elements = r.elements; U.fetchedCount = r.fetchedCount; U.checkedAt = new Date();
      U.diffRef = diffSnap(U.ref, U.live);
      U.diffBase = U.ref === U.baseline ? U.diffRef : diffSnap(U.baseline, U.live);
      var lg = ci[LOG_SLUG]; U.logText = lg && lg.content ? String(lg.content).trim() : '';
      applyToApp();
      U.busy = false;
      renderDialog();
      renderHeader();
    }).catch(function (e) {
      U.busy = false; U.error = e && e.message || String(e);
      renderDialog();
    });
  }
  function ontPageIdBySlug(slug) {
    var url = pageUrl(slug);
    var p = A.ont().pages.filter(function (x) { return x.url === url; })[0];
    return p ? p.id : '';
  }
  function snapshotOf(live) {
    var out = { snapshot: live.snapshot, release: live.release, source: live.source, kind: 'check', lastModified: live.lastModified, pages: {} };
    Object.keys(live.pages).forEach(function (s) {
      var lp = live.pages[s];
      out.pages[s] = { id: lp.id, title: lp.title, url: lp.url, contentHash: lp.contentHash, lastmod: lp.lastmod, chunks: (lp.chunks || []).map(function (c) { return { title: c.title, anchor: c.anchor, hash: c.hash, assetsHash: c.assetsHash, text: c.text }; }) };
    });
    return out;
  }

  /* ---------- Применение к данным приложения ---------- */
  function splitPassages(text) {
    var parts = [], cur = '';
    String(text || '').split(/(?<=[.!?;:])\s+/).forEach(function (s) {
      if ((cur + ' ' + s).length > 700 && cur) { parts.push(cur); cur = s; } else cur = cur ? cur + ' ' + s : s;
    });
    if (cur) parts.push(cur);
    return parts;
  }
  function applyToApp() {
    var d = U.diffBase, ont = A.ont();
    var byChunk = {}, byPage = {}, extra = [], passages = [], replaced = {};
    var roles = ont.roles.map(function (r) { return r.id; });
    var ontPage = {}; ont.pages.forEach(function (p) { ontPage[p.id] = p; });
    var bdate = ruDate(U.baseline.snapshot);
    d.pages.forEach(function (pc) {
      var op = ontPage[pc.id] || ontPage[ontPageIdBySlug(pc.slug)] || null;
      var els = U.elements[pc.slug] || [];
      var lp = U.live.pages[pc.slug];
      byPage[op ? op.id : pc.slug] = pc.status;
      var claimed = {};
      function liveIndex(c) { return lp && lp.chunks ? lp.chunks.indexOf(c) : -1; }
      var newOnes = [];
      pc.chunks.forEach(function (cc) {
        var oid = cc.a && cc.a.id;
        if (!oid && cc.b && op) {
          // новый в TDOC: ищем раздел классификатора с тем же заголовком
          var hit = (op.chunks || []).filter(function (x) { return !claimed[x.id] && norm(x.title) === norm(cc.b.title) && !(U.baseline.pages[pc.slug] || { chunks: [] }).chunks.some(function (bc) { return bc.id === x.id; }); })[0];
          if (hit) oid = hit.id;
        }
        if (oid && !A.chunk(oid)) oid = null;
        if (!oid && cc.status !== 'removed') { newOnes.push(cc); return; }
        if (!oid) return;
        claimed[oid] = true;
        var li = cc.b ? liveIndex(cc.b) : -1;
        byChunk[oid] = { status: cc.status === 'added' ? 'new' : cc.status, el: li >= 0 ? els[li] || null : null, live: cc.b || null, pageTitle: pc.title, url: pc.url + (cc.b && cc.b.anchor ? '#' + cc.b.anchor : ''), staleDate: bdate };
        replaced[oid] = true;
        if (cc.b) splitPassages(cc.b.text).forEach(function (t, k) { passages.push({ id: oid + '#live' + k, chunk: oid, page: op ? op.id : '', heading_path: [pc.title, cc.b.title], anchor: cc.b.anchor, url: byChunk[oid].url, text: t }); });
      });
      if (newOnes.length) {
        var pid = 'NEW:' + pc.slug;
        var page = { id: pid, title: pc.title, path: [], url: pc.url, chunks: [], isNew: true, parentId: op ? op.id : null };
        newOnes.forEach(function (cc, k) {
          var li = liveIndex(cc.b), cid = pid + '#' + (k + 1);
          var rel = {}; roles.forEach(function (r) { rel[r] = 1; });
          page.chunks.push({ id: cid, title: cc.b.title, url: pc.url + (cc.b.anchor ? '#' + cc.b.anchor : ''), anchor: cc.b.anchor, status: 'full', rel: rel, cls: {}, code: '', keywords: [], isNew: true,
            summary: String(cc.b.text || '').slice(0, 220) + (String(cc.b.text || '').length > 220 ? '…' : '') });
          byChunk[cid] = { status: 'new', el: li >= 0 ? els[li] || null : null, live: cc.b, pageTitle: pc.title, url: pc.url, outside: true };
          splitPassages(cc.b.text).forEach(function (t, j) { passages.push({ id: cid + '#live' + j, chunk: cid, page: pid, heading_path: [pc.title, cc.b.title], anchor: cc.b.anchor, url: pc.url, text: t }); });
        });
        extra.push(page);
      }
    });
    A.applyUpdate({ byChunk: byChunk, byPage: byPage, extraPages: extra, passages: passages, replaced: replaced, checkedAt: U.checkedAt, baselineDate: bdate, total: d.total, chunks: d.counts.chunks });
  }

  /* ---------- Интерфейс: шапка ---------- */
  function renderHeader() {
    var info = document.getElementById('snapInfo'); if (!info || !U.baseline) return;
    var rel = (A.ont().meta && A.ont().meta.release) || U.baseline.release || '';
    var full = 'Выгрузка от ' + ruDate(U.baseline.snapshot) + ' · ' + rel;
    var s = full;
    if (U.checkedAt && U.diffBase) {
      var res = U.diffBase.total ? 'есть изменения' : 'изменений нет';
      s = 'Сверено с TDOC ' + ruDateTime(U.checkedAt) + ' · ' + res;
      full += '. Сверено с TDOC ' + ruDateTime(U.checkedAt) + ' (' + tzLabel() + '): ' + res + ' относительно ' + (DEMO ? 'демонстрационной' : 'встроенной') + ' выгрузки.';
    }
    info.textContent = s; info.title = full;
    var dot = document.getElementById('updDot');
    if (dot) { dot.hidden = !(U.checkedAt && U.diffBase); dot.classList.toggle('ok', !!(U.diffBase && !U.diffBase.total)); }
  }

  /* ---------- Интерфейс: диалог «Изменения TDOC» ---------- */
  function el(id) { return document.getElementById(id); }
  function openDialog() { el('upd').hidden = false; setTimeout(function () { try { el('updClose').focus(); } catch (e) {} }, 20); }
  function closeDialog() { el('upd').hidden = true; }
  function renderProgress(label, f) {
    el('updBody').innerHTML = '<div class="upd-progress"><p>' + esc(label) + '</p><div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + Math.round(f * 100) + '"><div class="progress-bar" style="width:' + Math.round(f * 100) + '%"></div></div>' +
      '<p class="muted">Сравнение с ' + esc(U.refLabel || 'встроенной выгрузкой') + '.</p></div>';
  }
  function compareLine() {
    var lm = U.lastModified ? new Date(U.lastModified) : null;
    return '<dl class="upd-cmp"><div><dt>Было</dt><dd>' + esc(U.refNom) + '</dd></div>' +
      '<div><dt>Стало</dt><dd>TDOC сейчас: ' + esc(U.liveSource) + (lm && !isNaN(lm) ? ', опубликован ' + esc(ruDateTime(lm)) : '') + (U.checkedAt ? '; проверено ' + esc(ruDateTime(U.checkedAt)) : '') + ' <span class="upd-tz">(' + tzLabel() + ')</span></dd></div></dl>' +
      '<p class="upd-store">Между сеансами прошлая выгрузка не запоминается: по умолчанию сравнение идёт со встроенной выгрузкой; чтобы сравнить с другой, сохраните её в файл JSON и загрузите кнопкой «Сравнить с выгрузкой из файла».</p>';
  }
  var ST_NAME = { added: 'новая страница', removed: 'удалена из TDOC', changed: 'изменена', renamed: 'переименована или перемещена' };
  var CH_NAME = { added: 'новый раздел', removed: 'удалён из TDOC', changed: 'изменён текст', assets: 'изменены рисунки или формулы' };
  function renderDialog() {
    var b = el('updBody');
    if (U.error) {
      b.innerHTML = '<div class="error-box"><b>Не удалось проверить обновления</b>' + esc(U.error) + '. Проверьте подключение к интернету. Если доступ к сайту TDOC из этого окна заблокирован, скачайте файл ' +
        '<a href="' + esc(base() + 'static/contentIndex.json') + '" target="_blank" rel="noopener">contentIndex.json</a> в другой вкладке и загрузите его вручную.</div>' +
        '<div class="upd-actions"><button class="btn btn-primary" type="button" data-u="retry">Повторить</button><button class="btn" type="button" data-u="manual">Загрузить contentIndex.json вручную</button></div>';
      return;
    }
    var d = U.diffRef; if (!d) return;
    var c = d.counts, h = compareLine();
    if (!d.total) {
      h += '<div class="upd-none"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><path d="M5 12l5 5L20 7"/></svg><div><b>Изменений относительно ' + esc(U.refLabel.replace(/^(встроенной |демонстрационной )выгрузки/, 'выгрузки')) + ' нет</b>' +
        '<span>Проверено ' + Object.keys(U.live.pages).length + ' страниц TDOC' + (U.fetchedCount ? ', загружено ' + U.fetchedCount + ' для сверки по разделам' : '') + '.</span></div></div>';
    } else {
      h += '<div class="upd-tiles">' + tile(c.changed, 'изменено страниц') + tile(c.added, 'новых страниц') + tile(c.removed, 'удалено страниц') + tile(c.renamed, 'переименовано') + tile(c.chunkChanged, 'разделов изменено') + tile(c.chunkAdded, 'разделов добавлено') + tile(c.chunkRemoved, 'разделов удалено') + '</div>';
    }
    if (U.diffBase && U.diffBase !== U.diffRef && U.diffBase.total) {
      h += '<p class="upd-note">Относительно встроенной выгрузки от ' + esc(ruDate(U.baseline.snapshot)) + ' изменено ' + U.diffBase.total + ' ' + A.plural(U.diffBase.total, 'страница', 'страницы', 'страниц') + ' — в дереве разделов они отмечены, а в PDF попадёт актуальная редакция.</p>';
    } else if (U.diffBase && U.diffBase.total) {
      h += '<p class="upd-note">Изменённые и новые разделы отмечены в дереве на шаге 2; поиск обновлён по актуальному тексту; при сборке PDF для них строится актуальная редакция из TDOC.</p>';
    }
    if (d.total) {
      h += '<h3 class="upd-h">Изменения по страницам</h3>' + d.pages.map(function (pc) {
        var head = '<div class="upd-page-head"><span class="badge ' + (pc.status === 'removed' ? 'bdel' : pc.status === 'added' ? 'bnew' : 'bchg') + '">' + ST_NAME[pc.status] + '</span>' +
          '<b>' + esc(pc.title) + '</b>' + (pc.id ? '<span class="code">' + esc(pc.id) + '</span>' : '') +
          (pc.status !== 'removed' ? '<a class="ext" href="' + esc(pc.url) + '" target="_blank" rel="noopener">Открыть в TDOC</a>' : '') + '</div>';
        var lpx = U.live.pages[pc.slug];
        if (lpx && lpx.lastmod) head += '<p class="upd-sub">Опубликована на портале: ' + esc(ruDateTime(lpx.lastmod)) + '</p>';
        if (pc.status === 'renamed' && pc.oldTitle && norm(pc.oldTitle) !== norm(pc.title)) head += '<p class="upd-sub">Было: «' + esc(pc.oldTitle) + '»</p>';
        if (pc.oldSlug && pc.oldSlug !== pc.slug) head += '<p class="upd-sub">Адрес изменился: ' + esc(pc.oldSlug) + ' → ' + esc(pc.slug) + '</p>';
        if (pc.note) head += '<p class="upd-sub">' + esc(pc.note) + '</p>';
        var body = pc.chunks.map(function (cc) {
          var t = (cc.b || cc.a).title, dd = '';
          if (cc.status === 'changed') {
            var w = diffWords(cc.a.text, cc.b.text);
            dd = '<div class="upd-diff">' + diffHtml(w) + '</div><p class="upd-sub">+' + w.plus + ' / −' + w.minus + ' ' + A.plural(w.minus, 'слово', 'слова', 'слов') + (cc.renamed ? ' · заголовок был «' + esc(cc.a.title) + '»' : '') + '</p>';
          } else if (cc.status === 'added') dd = '<div class="upd-diff"><ins>' + esc(trimWords(cc.b.text, 70)) + '</ins></div>';
          else if (cc.status === 'removed') dd = '<div class="upd-diff"><del>' + esc(trimWords(cc.a.text, 70)) + '</del></div>';
          else if (cc.status === 'assets') dd = '<p class="upd-sub">Текст не изменился; изменились рисунки или формулы (' + (cc.b.nImg != null ? cc.b.nImg + ' рис.' : '') + (cc.b.nFormula ? ', ' + cc.b.nFormula + ' формул' : '') + ').</p>';
          return '<details class="upd-chunk"' + (pc.chunks.length <= 3 ? ' open' : '') + '><summary><span class="ch-st ch-' + cc.status + '">' + CH_NAME[cc.status] + '</span>' + esc(t) + '</summary>' + dd + '</details>';
        }).join('');
        return '<section class="upd-page">' + head + body + '</section>';
      }).join('');
    }
    if (U.logText) h += '<h3 class="upd-h">Журнал изменений TDOC (Log of change)</h3><div class="upd-log">' + esc(U.logText).replace(/\n{2,}/g, '\n').replace(/\n/g, '<br>') + '</div>';
    h += '<h3 class="upd-h">Выгрузки и отчёт</h3><div class="upd-actions">' +
      (DEMO ? '' : '<button class="btn btn-primary" type="button" data-u="accept">Принять текущий TDOC как новую базу</button>') +
      (U.refKind !== 'baseline' ? '<button class="btn" type="button" data-u="tobase">Вернуться к исходному снимку от ' + esc(ruDate(U.baseline.snapshot)) + '</button>' : '') +
      '<button class="btn" type="button" data-u="save">Сохранить выгрузку в файл (JSON)</button><button class="btn" type="button" data-u="cmpfile">Сравнить с выгрузкой из файла</button>' +
      '<button class="btn" type="button" data-u="report">Отчёт об изменениях (JSON)</button>' +
      '<button class="btn" type="button" data-u="deep">Полная сверка всех страниц</button></div><p class="upd-store" id="updStore"></p>' +
      '<p class="upd-store">Лист изменений можно добавить в PDF: «Сформировать PDF» → «Добавить лист изменений TDOC».</p>';
    b.innerHTML = h;
    renderStoreNote();
  }
  function renderStoreNote() {
    var n = el('updStore'); if (!n) return;
    if (DEMO) { n.textContent = 'Демо-режим: сравнение с искусственно состаренной выгрузкой.'; return; }
    if (U.accepted) {
      n.innerHTML = '<span class="upd-accepted">Текущий TDOC принят как новая база на этот сеанс — следующая проверка покажет изменения относительно него. После перезагрузки страницы база вернётся к встроенной выгрузке; чтобы сохранить её, скачайте файл.</span> <button class="btn btn-primary btn-sm" type="button" data-u="save">Сохранить новую базу в файл (JSON)</button>';
    } else n.textContent = 'Если принять текущий TDOC как новую базу, следующие проверки в этом сеансе покажут изменения относительно него. Разделы в PDF при этом всё равно сверяются со встроенной выгрузкой.';
  }
  function tile(n, label) { return '<div class="upd-tile' + (n ? ' on' : '') + '"><b>' + n + '</b><span>' + label + '</span></div>'; }
  function trimWords(t, n) { var w = String(t || '').split(/\s+/); return w.length > n ? w.slice(0, n).join(' ') + ' …' : w.join(' '); }

  function download(name, text) {
    var blob = new Blob([text], { type: 'application/json' }), url = URL.createObjectURL(blob);
    var a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click();
    setTimeout(function () { document.body.removeChild(a); URL.revokeObjectURL(url); }, 1500);
  }
  function pickFile(cb) {
    var inp = el('updFile'); inp.value = '';
    inp.onchange = function () {
      var f = inp.files && inp.files[0]; if (!f) return;
      var r = new FileReader();
      r.onload = function () { var j; try { j = JSON.parse(String(r.result)); } catch (e) { U.error = 'файл «' + f.name + '» не является корректным JSON'; openDialog(); renderDialog(); return; } cb(j, f); };
      r.onerror = function () { U.error = 'не удалось прочитать файл «' + f.name + '»'; openDialog(); renderDialog(); };
      r.readAsText(f);
    };
    inp.click();
  }
  function onAction(a) {
    if (a === 'retry') check({});
    else if (a === 'deep') check({ deep: true });
    else if (a === 'manual') pickFile(function (j, f) { check({ index: j, fileName: f.name, lastModified: f.lastModified ? new Date(f.lastModified).toUTCString() : '' }); });
    else if (a === 'save') {
      var snap = U.live ? snapshotOf(U.live) : U.ref;
      download('TDOC_выгрузка_' + isoDay(snap.snapshot) + '.json', JSON.stringify(snap));
    } else if (a === 'cmpfile') pickFile(function (j, f) {
      if (!j || !j.pages || !j.snapshot) { U.error = 'в файле «' + f.name + '» нет выгрузки TDOC (ожидаются поля snapshot и pages)'; renderDialog(); return; }
      setRef(j, 'file', f.name); check({});
    });
    else if (a === 'tobase') { U.accepted = false; setRef(U.baseline, 'baseline'); check({}); }
    else if (a === 'accept' && U.live) {
      var sn = snapshotOf(U.live);
      U.accepted = true; setRef(sn, 'stored'); U.diffRef = diffSnap(U.ref, U.live); renderDialog();
      var st = el('updStore'); if (st) try { st.scrollIntoView({ block: 'nearest' }); } catch (e) {}
    } else if (a === 'report' && U.diffRef) download('TDOC_изменения_' + isoDay(U.checkedAt) + '.json', JSON.stringify(reportJson(), null, 1));
  }

  function isoDay(v) { var d = new Date(v); return isNaN(d) ? String(v).slice(0, 10) : d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()); }
  function reportJson() {
    var d = U.diffRef;
    return {
      generated: isoNow(), tool: 'Конструктор документации Smart-платформы TEL',
      compared: { from: { label: U.refLabel, snapshot: U.ref.snapshot }, to: { source: U.liveSource, lastModified: U.lastModified || null, checked: U.checkedAt && U.checkedAt.toISOString() } },
      summary: d.counts, noChanges: !d.total,
      pages: d.pages.map(function (pc) {
        var lp = U.live.pages[pc.slug];
        return { id: pc.id || null, slug: pc.slug, oldSlug: pc.oldSlug !== pc.slug ? pc.oldSlug : undefined, title: pc.title, oldTitle: pc.oldTitle !== pc.title ? pc.oldTitle : undefined, status: pc.status, lastmod: lp && lp.lastmod || null, url: pc.url, note: pc.note || undefined,
          chunks: pc.chunks.map(function (cc) {
            var o = { status: cc.status, id: (cc.a && cc.a.id) || null, title: (cc.b || cc.a).title };
            if (cc.status === 'changed') { var w = diffWords(cc.a.text, cc.b.text); o.wordsAdded = w.plus; o.wordsRemoved = w.minus; o.changes = w.ops.filter(function (x) { return x.t !== '='; }).map(function (x) { return { op: x.t === '+' ? 'added' : 'removed', text: x.v.join(' ') }; }); }
            return o;
          }) };
      }),
      logOfChange: U.logText || null
    };
  }
  function mount() {
    var host = document.createElement('div');
    host.innerHTML = '<div class="dialog-backdrop" id="upd" hidden><div class="dialog dialog-wide" role="dialog" aria-modal="true" aria-labelledby="updTitle">' +
      '<div class="dialog-head"><h2 id="updTitle">Изменения TDOC</h2><button class="icon-btn" id="updClose" type="button" aria-label="Закрыть"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>' +
      '<div class="dialog-body" id="updBody"></div></div></div><input type="file" id="updFile" accept=".json,application/json" hidden>';
    while (host.firstChild) document.body.appendChild(host.firstChild);
    el('updClose').addEventListener('click', closeDialog);
    el('upd').addEventListener('click', function (e) {
      if (e.target === el('upd') && !U.busy) closeDialog();
      var b = e.target.closest('[data-u]'); if (b) onAction(b.getAttribute('data-u'));
    });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !el('upd').hidden && !U.busy) closeDialog(); });
    el('updBtn').addEventListener('click', function () {
      if (U.diffRef && !U.error && !U.busy && el('upd').dataset.shown !== '0') { /* повторная проверка по кнопке */ }
      check({});
    });
  }

  /* ---------- Для PDF ---------- */
  function actuality() {
    if (!U.baseline) return '';
    var s = 'выгрузка TDOC от ' + ruDate(U.baseline.snapshot);
    if (U.checkedAt && U.diffBase) s += U.diffBase.total ? '; сверено с TDOC ' + ruDateTime(U.checkedAt) + ', изменённые разделы взяты в актуальной редакции' : '; сверено с TDOC ' + ruDateTime(U.checkedAt) + ' — изменений нет';
    return s;
  }
  function changesSheet() {
    var d = U.diffRef; if (!d || !d.total) return null;
    return {
      title: 'Изменения TDOC',
      intro: ['Сравнение: было — ' + U.refNom + '; стало — TDOC на ' + ruDateTime(U.checkedAt) + ' (' + tzLabel() + '; ' + U.liveSource + ').',
        'Страниц: изменено ' + d.counts.changed + ', новых ' + d.counts.added + ', удалено ' + d.counts.removed + ', переименовано ' + d.counts.renamed + '. Разделов: изменено ' + d.counts.chunkChanged + ', добавлено ' + d.counts.chunkAdded + ', удалено ' + d.counts.chunkRemoved + '.'],
      pages: d.pages.map(function (pc) {
        return { title: pc.title, status: ST_NAME[pc.status], items: pc.chunks.map(function (cc) {
          var det = '';
          if (cc.status === 'changed') { var w = diffWords(cc.a.text, cc.b.text); det = changedFragments(w); }
          return { title: (cc.b || cc.a).title, status: CH_NAME[cc.status], detail: det, removed: cc.status === 'removed', chunkId: A.chunkIdFor(pc, cc) };
        }).concat(pc.note ? [{ title: 'Примечание', status: pc.note }] : []) };
      })
    };
  }
  function changedFragments(w) {
    var out = [];
    w.ops.forEach(function (o) { if (o.t === '+') out.push('добавлено: «' + trimWords(o.v.join(' '), 25) + '»'); else if (o.t === '-') out.push('удалено: «' + trimWords(o.v.join(' '), 25) + '»'); });
    return out.slice(0, 4).join('; ') + (out.length > 4 ? '; …' : '');
  }

  global.TdocUpdates = {
    init: function (api) { A = api; mount(); loadBaseline().then(initRef).then(renderHeader).catch(function (e) { var i = el('snapInfo'); if (i) i.textContent = 'Встроенная выгрузка недоступна'; if (global.console) console.warn(e); }); },
    check: check, actuality: actuality, changesSheet: changesSheet, state: U, demo: DEMO,
    _diffWords: diffWords, _alignChunks: alignChunks
  };
})(window);
