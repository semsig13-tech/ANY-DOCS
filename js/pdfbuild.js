/* Сборка PDF в браузере: pdf-lib + fontkit.
   Титул, оглавление со ссылками, лист «Вопрос и найденные разделы»,
   фрагменты TDOC (copyPages), колонтитулы, закладки (outline). */
(function (global) {
  'use strict';
  var PL = global.PDFLib;
  var MM = 72 / 25.4;
  var GREEN = PL.rgb(15 / 255, 122 / 255, 79 / 255);
  var INK = PL.rgb(0.11, 0.13, 0.12);
  var MUTED = PL.rgb(0.38, 0.42, 0.40);
  var FAINT = PL.rgb(0.62, 0.66, 0.64);
  var RULE = PL.rgb(0.82, 0.85, 0.83);
  var RED = PL.rgb(0.70, 0.16, 0.14);
  var A4 = [595.28, 841.89];

  function fetchBytes(url) {
    return fetch(url).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status + ' для ' + url);
      return r.arrayBuffer();
    });
  }

  // Перенос строки по ширине
  function wrap(text, font, size, maxW) {
    var out = [];
    String(text || '').split('\n').forEach(function (para) {
      var words = para.split(/\s+/).filter(Boolean), line = '';
      if (!words.length) { out.push(''); return; }
      words.forEach(function (w) {
        var test = line ? line + ' ' + w : w;
        if (font.widthOfTextAtSize(test, size) <= maxW) { line = test; return; }
        if (line) out.push(line);
        // слишком длинное слово — режем
        while (font.widthOfTextAtSize(w, size) > maxW && w.length > 1) {
          var k = w.length;
          while (k > 1 && font.widthOfTextAtSize(w.slice(0, k), size) > maxW) k--;
          out.push(w.slice(0, k)); w = w.slice(k);
        }
        line = w;
      });
      if (line) out.push(line);
    });
    return out;
  }
  function fit(text, font, size, maxW) {
    text = String(text || '');
    if (font.widthOfTextAtSize(text, size) <= maxW) return text;
    while (text.length > 1 && font.widthOfTextAtSize(text + '…', size) > maxW) text = text.slice(0, -1);
    return text.replace(/\s+$/, '') + '…';
  }
  // Удаляем символы, которых нет в шрифте (иначе pdf-lib падает)
  function safe(font, s) {
    s = String(s == null ? '' : s).replace(/[\u0000-\u0008\u000B-\u001F\u200B-\u200F\uFEFF]/g, '');
    var set = font.__charset;
    if (!set) return s;
    var out = '';
    for (var i = 0; i < s.length; i++) {
      var cp = s.codePointAt(i); if (cp > 0xffff) i++;
      var ch = String.fromCodePoint(cp);
      if (set.has(cp)) out += ch;
      else if (/\s/.test(ch)) out += ' ';
      else if (cp === 0x2011 || cp === 0x2010) out += '-';
      else if (cp >= 0x1F534 && cp <= 0x1F7EB) out += set.has(0x25CF) ? '\u25CF' : '*';
      else if (cp === 0x2219) out += '\u00B7';
      else if (cp === 0x03D5) out += set.has(0x03C6) ? '\u03C6' : 'φ';
      else out += '?';
    }
    return out;
  }

  /* plan: {
       title, role:{id,name,short}, org, addressee, dateStr, source, release,
       units: [{page:{id,title,path,url}, chunks:[{id,title,code,rel,url}], full:true|false}],
       question: null | {text, scope, results:[{chunkId,title,path,rel,relLabel,snippet,url}]},
       opts: {cover, toc, question}
     }
     manifest, base: путь к data/, onProgress(fraction, label) */
  async function build(plan, manifest, base, onProgress) {
    var progress = onProgress || function () {};
    var doc = await PL.PDFDocument.create();
    doc.registerFontkit(global.fontkit);
    progress(0.02, 'Загрузка шрифтов');
    var fontBytes = await Promise.all([fetchBytes('vendor/fonts/Carlito-Regular.pdf.ttf'), fetchBytes('vendor/fonts/Carlito-Bold.pdf.ttf')]);
    var F = await doc.embedFont(fontBytes[0], { subset: false });
    var FB = await doc.embedFont(fontBytes[1], { subset: false });
    [F, FB].forEach(function (f) { try { f.__charset = new Set(f.getCharacterSet()); } catch (e) { /* без фильтра */ } });
    var T = function (s) { return safe(F, s); }, TB = function (s) { return safe(FB, s); };

    // 1. Загрузка фрагментов
    var files = [];
    plan.units.forEach(function (u) {
      if (u.full) {
        var mp = manifest.pages[u.page.id];
        if (!mp) throw new Error('В manifest.json нет страницы ' + u.page.id);
        files.push({ unit: u, file: mp.file, bytes: mp.bytes || 0, chunkIds: u.chunks.map(function (c) { return c.id; }), starts: mp.chunk_start || {} });
      } else {
        u.chunks.forEach(function (c) {
          var mc = manifest.chunks[c.id];
          if (!mc && !c.render) throw new Error('В manifest.json нет раздела ' + c.id);
          files.push({ unit: u, file: mc ? mc.file : null, bytes: mc ? (mc.bytes || 0) : 300000, chunkIds: [c.id], starts: {}, render: c.render || null, liveNote: c.liveNote || '', staleNote: c.staleNote || '', note: c.note || '' });
        });
      }
    });
    var totalBytes = files.reduce(function (s, f) { return s + (f.bytes || 1); }, 0) || 1, doneBytes = 0;
    // параллельно не более 4 загрузок, сохраняя порядок
    var loaded = new Array(files.length), next = 0;
    async function worker() {
      while (next < files.length) {
        var i = next++;
        var f = files[i];
        var ab = null;
        if (f.render) {
          try { ab = await f.render(); f.note = f.liveNote; }
          catch (e) {
            if (global.console) console.warn('Живая редакция раздела не построена, используется выгрузка:', f.chunkIds[0], e);
            if (!f.file) throw new Error('Не удалось построить новый раздел «' + f.chunkIds[0] + '» из TDOC: ' + (e && e.message || e));
            f.note = f.staleNote; f.fallback = true;
          }
        }
        if (!ab) ab = await fetchBytes(base + f.file);
        loaded[i] = ab;
        doneBytes += f.bytes || 1;
        progress(0.05 + 0.6 * doneBytes / totalBytes, 'Загрузка фрагментов: ' + (loaded.filter(Boolean).length) + ' из ' + files.length);
      }
    }
    await Promise.all([worker(), worker(), worker(), worker()]);

    // 2. Копирование страниц
    progress(0.68, 'Склейка страниц');
    var stats = { live: [], fallback: [] };
    var content = []; // {page, unit, chunkStarts:{chunkId: index in content}}
    var chunkFirst = {}; // chunkId -> index in content
    var unitFirst = new Map();
    for (var i = 0; i < files.length; i++) {
      var src = await PL.PDFDocument.load(loaded[i], { ignoreEncryption: true, updateMetadata: false });
      var idx = src.getPageIndices();
      var pages = await doc.copyPages(src, idx);
      var base0 = content.length;
      pages.forEach(function (p) { content.push({ page: p, unit: files[i].unit, note: files[i].note || '' }); });
      if (!unitFirst.has(files[i].unit)) unitFirst.set(files[i].unit, base0);
      files[i].chunkIds.forEach(function (cid) {
        var st = files[i].starts[cid];
        var off = (typeof st === 'number' && st >= 1) ? st - 1 : 0;
        chunkFirst[cid] = base0 + Math.min(off, pages.length - 1);
      });
      loaded[i] = null;
      if (files[i].render) (files[i].fallback ? stats.fallback : stats.live).push(files[i].chunkIds[0]);
      progress(0.68 + 0.17 * (i + 1) / files.length, 'Склейка страниц');
    }

    // 3. Предварительные листы: титул, оглавление, вопрос
    var W = A4[0], H = A4[1];
    var ML = 20 * MM, MR = 15 * MM, MT = 22 * MM, MB = 20 * MM;
    var front = [];
    var tocEntries = [];
    plan.units.forEach(function (u) {
      tocEntries.push({ level: 0, unit: u, text: u.page.title, sub: (u.page.path || []).join(' / ') });
      u.chunks.forEach(function (c) { tocEntries.push({ level: 1, chunk: c, text: c.title, code: c.code }); });
    });
    var TOC_TOP = H - MT - 18 * MM, TOC_BOTTOM = MB + 8;
    var lh0 = 17, lh1 = 14.5;
    // разбивка оглавления по листам
    var tocPagesLayout = [], cur = [], y = TOC_TOP;
    tocEntries.forEach(function (e) {
      var lh = e.level === 0 ? lh0 + (cur.length ? 6 : 0) : lh1;
      if (y - lh < TOC_BOTTOM) { tocPagesLayout.push(cur); cur = []; y = H - MT - 4 * MM; lh = e.level === 0 ? lh0 : lh1; }
      y -= lh; cur.push({ e: e, y: y });
    });
    if (cur.length) tocPagesLayout.push(cur);

    // лист вопроса — рассчитываем заранее (может занять несколько листов)
    var qLayout = null;
    if (plan.opts.question && plan.question && plan.question.results.length) {
      qLayout = layoutQuestion(plan.question, F, FB, W, H, ML, MR, MT, MB, T, TB);
    }
    var chLayout = null;
    if (plan.opts.changes && plan.changes) chLayout = layoutChanges(plan.changes, F, FB, W, H, ML, MR, MT, MB, T, TB);
    var nCover = plan.opts.cover ? 1 : 0;
    var nToc = plan.opts.toc ? tocPagesLayout.length : 0;
    var nQ = qLayout ? qLayout.pages.length : 0;
    var nCh = chLayout ? chLayout.pages.length : 0;
    var nFront = nCover + nToc + nCh + nQ;
    var total = nFront + content.length;

    // финальные номера страниц (1-based)
    function pageNoOfContent(ci) { return nFront + ci + 1; }

    // Создаём листы спереди: insertPage в нужные индексы
    var pi = 0;
    var coverPage = null, tocPages = [], qPages = [];
    if (nCover) coverPage = doc.addPage(A4);
    for (var t = 0; t < nToc; t++) tocPages.push(doc.addPage(A4));
    var chPages = [];
    for (var cq = 0; cq < nCh; cq++) chPages.push(doc.addPage(A4));
    for (var q = 0; q < nQ; q++) qPages.push(doc.addPage(A4));
    content.forEach(function (c) { doc.addPage(c.page); });

    progress(0.88, 'Титул, оглавление, колонтитулы');
    var allPages = doc.getPages();
    function refOfPageNo(no) { return allPages[no - 1].ref; }

    // ---- Титул
    if (coverPage) drawCover(coverPage, plan, F, FB, T, TB, W, H, total, content.length);

    // ---- Оглавление
    tocPages.forEach(function (pg, k) {
      if (k === 0) {
        pg.drawText(TB('Содержание'), { x: ML, y: H - MT - 8 * MM, size: 20, font: FB, color: INK });
        pg.drawRectangle({ x: ML, y: H - MT - 11 * MM, width: 18 * MM, height: 2, color: GREEN });
      }
      tocPagesLayout[k].forEach(function (it) {
        var e = it.e, no, x = ML + (e.level ? 8 * MM : 0);
        if (e.level === 0) no = pageNoOfContent(unitFirst.get(e.unit));
        else no = pageNoOfContent(chunkFirst[e.chunk.id]);
        var f = e.level ? F : FB, size = e.level ? 10 : 11.5;
        var noStr = String(no);
        var noW = f.widthOfTextAtSize(noStr, size);
        var right = W - MR;
        var codeW = 0;
        if (e.level && e.code) {
          var code = T(e.code);
          codeW = F.widthOfTextAtSize(code, 8) + 10;
          pg.drawText(code, { x: right - noW - 14 - codeW + 6, y: it.y + 1, size: 8, font: F, color: FAINT });
        }
        var maxTitle = right - x - noW - 22 - codeW;
        var title = fit(e.level ? T(e.text) : TB(e.text), f, size, maxTitle);
        pg.drawText(title, { x: x, y: it.y, size: size, font: f, color: e.level ? INK : GREEN });
        // пунктир-лидер
        var tw = f.widthOfTextAtSize(title, size);
        var lx0 = x + tw + 6, lx1 = right - noW - 6 - codeW;
        if (lx1 - lx0 > 8) pg.drawLine({ start: { x: lx0, y: it.y + 2 }, end: { x: lx1, y: it.y + 2 }, thickness: 0.5, color: RULE, dashArray: [1, 2.5] });
        pg.drawText(noStr, { x: right - noW, y: it.y, size: size, font: f, color: INK });
        addLink(doc, pg, [x - 2, it.y - 3.5, right + 2, it.y + size], refOfPageNo(no));
      });
    });

    // ---- Лист изменений
    if (chLayout) chLayout.pages.forEach(function (ops, k) { drawOps(chPages[k], ops); });

    function drawOps(pg, ops) {
      ops.forEach(function (op) {
        var col = op.color === 'green' ? GREEN : op.color === 'muted' ? MUTED : op.color === 'red' ? RED : INK;
        if (op.kind === 'text') pg.drawText(op.text, { x: op.x, y: op.y, size: op.size, font: op.bold ? FB : F, color: col });
        else if (op.kind === 'rule') pg.drawLine({ start: { x: op.x0, y: op.y }, end: { x: op.x1, y: op.y }, thickness: 0.5, color: RULE });
        else if (op.kind === 'bar') pg.drawRectangle({ x: op.x, y: op.y, width: op.w, height: op.h, color: GREEN });
        else if (op.kind === 'jump') {
          var ci2 = chunkFirst[op.chunkId];
          if (ci2 != null) { var no2 = pageNoOfContent(ci2), s3 = T('стр. ' + no2); pg.drawText(s3, { x: op.x, y: op.y, size: 9, font: FB, color: GREEN }); addLink(doc, pg, [op.x - 1, op.y - 3, op.x + FB.widthOfTextAtSize(s3, 9) + 1, op.y + 10], refOfPageNo(no2)); }
        }
      });
    }

    // ---- Вопрос и найденные разделы
    if (qLayout) {
      qLayout.pages.forEach(function (ops, k) {
        var pg = qPages[k];
        ops.forEach(function (op) {
          if (op.kind === 'text') pg.drawText(op.text, { x: op.x, y: op.y, size: op.size, font: op.bold ? FB : F, color: op.color === 'green' ? GREEN : op.color === 'muted' ? MUTED : INK });
          else if (op.kind === 'rule') pg.drawLine({ start: { x: op.x0, y: op.y }, end: { x: op.x1, y: op.y }, thickness: 0.5, color: RULE });
          else if (op.kind === 'bar') pg.drawRectangle({ x: op.x, y: op.y, width: op.w, height: op.h, color: GREEN });
          else if (op.kind === 'link') {
            var ci = chunkFirst[op.chunkId];
            if (ci != null) {
              var no = pageNoOfContent(ci);
              var s = T('В документе: стр. ' + no);
              pg.drawText(s, { x: op.x, y: op.y, size: 9, font: FB, color: GREEN });
              addLink(doc, pg, [op.x - 1, op.y - 3, op.x + FB.widthOfTextAtSize(s, 9) + 1, op.y + 10], refOfPageNo(no));
            } else {
              var s2 = T('Открыть в TDOC');
              pg.drawText(s2, { x: op.x, y: op.y, size: 9, font: FB, color: GREEN });
              addUriLink(doc, pg, [op.x - 1, op.y - 3, op.x + FB.widthOfTextAtSize(s2, 9) + 1, op.y + 10], op.url);
              pg.drawText(T('(раздел не включён в документ)'), { x: op.x + FB.widthOfTextAtSize(s2, 9) + 6, y: op.y, size: 8.5, font: F, color: MUTED });
            }
          }
        });
      });
    }

    // ---- Колонтитулы на страницах содержимого и служебных листах
    var footLeft = T('Для роли: ' + plan.role.name);
    var src = T('Источник: ' + (plan.release || 'TDOC'));
    for (var p = 0; p < allPages.length; p++) {
      var no = p + 1;
      if (coverPage && p === 0) continue;
      var pg = allPages[p];
      var sz = pg.getSize(), pw = sz.width, ph = sz.height;
      var ci = p - nFront;
      var headTitle = ci >= 0 ? content[ci].unit.page.title : (p < nCover + nToc ? 'Содержание' : p < nCover + nToc + nCh ? 'Изменения TDOC' : 'Вопрос и найденные разделы');
      var head = fit(T('Smart-платформа TEL · ' + headTitle), F, 8.5, pw - ML - MR - 60);
      var hy = ph - 12 * MM;
      pg.drawText(head, { x: ML, y: hy, size: 8.5, font: F, color: MUTED });
      var rel = T(plan.release || 'TDOC v1.1');
      pg.drawText(rel, { x: pw - MR - F.widthOfTextAtSize(rel, 8.5), y: hy, size: 8.5, font: F, color: FAINT });
      pg.drawLine({ start: { x: ML, y: hy - 4 }, end: { x: pw - MR, y: hy - 4 }, thickness: 0.6, color: GREEN });
      if (ci >= 0 && content[ci].note) {
        var nt = fit(T(content[ci].note), F, 7.5, pw - ML - MR);
        pg.drawText(nt, { x: ML, y: hy - 13, size: 7.5, font: F, color: /более новая/.test(content[ci].note) ? RED : MUTED });
      }
      var fy = 10 * MM;
      pg.drawLine({ start: { x: ML, y: fy + 11 }, end: { x: pw - MR, y: fy + 11 }, thickness: 0.4, color: RULE });
      pg.drawText(fit(footLeft, F, 8, (pw - ML - MR) * 0.38), { x: ML, y: fy, size: 8, font: F, color: MUTED });
      var cw = F.widthOfTextAtSize(src, 8);
      pg.drawText(src, { x: (ML + (pw - MR)) / 2 - cw / 2, y: fy, size: 8, font: F, color: FAINT });
      var num = T(no + ' из ' + total);
      pg.drawText(num, { x: pw - MR - FB.widthOfTextAtSize(num, 8.5), y: fy, size: 8.5, font: FB, color: INK });
    }

    // ---- Закладки (outline)
    try {
      buildOutline(doc, plan, {
        cover: coverPage ? coverPage.ref : null,
        toc: tocPages.length ? tocPages[0].ref : null,
        question: qPages.length ? qPages[0].ref : null,
        changes: chPages.length ? chPages[0].ref : null,
        unit: function (u) { return refOfPageNo(pageNoOfContent(unitFirst.get(u))); },
        chunk: function (c) { return refOfPageNo(pageNoOfContent(chunkFirst[c.id])); }
      });
    } catch (e) { if (global.console) console.warn('Закладки не созданы:', e); }

    doc.__stats = stats;
    doc.setTitle(plan.title, { showInWindowTitleBar: true });
    doc.setAuthor('Конструктор документации Smart-платформы TEL');
    doc.setSubject('Подборка разделов TDOC для роли «' + plan.role.name + '»');
    doc.setKeywords(['Smart-платформа TEL', 'TDOC', plan.role.name]);
    doc.setCreator('Конструктор документации Smart-платформы TEL');
    doc.setProducer('pdf-lib');
    doc.setLanguage('ru-RU');
    doc.setCreationDate(new Date());

    progress(0.95, 'Сохранение файла');
    var bytes = await doc.save({ useObjectStreams: true });
    progress(1, 'Готово');
    return { bytes: bytes, pages: total, contentPages: content.length };
  }

  function addLink(doc, page, rect, destRef) {
    var ctx = doc.context;
    var annot = ctx.obj({ Type: 'Annot', Subtype: 'Link', Rect: rect, Border: [0, 0, 0], Dest: [destRef, 'Fit'] });
    pushAnnot(page, ctx.register(annot));
  }
  function addUriLink(doc, page, rect, uri) {
    var ctx = doc.context;
    var annot = ctx.obj({ Type: 'Annot', Subtype: 'Link', Rect: rect, Border: [0, 0, 0], A: { Type: 'Action', S: 'URI', URI: PL.PDFString.of(uri) } });
    pushAnnot(page, ctx.register(annot));
  }
  function pushAnnot(page, ref) {
    var annots = page.node.lookup(PL.PDFName.of('Annots'));
    if (annots instanceof PL.PDFArray) annots.push(ref);
    else page.node.set(PL.PDFName.of('Annots'), page.doc.context.obj([ref]));
  }

  function buildOutline(doc, plan, refs) {
    var ctx = doc.context;
    // узлы: {title, dest, children}
    var tree = [];
    if (refs.cover) tree.push({ title: 'Титульный лист', dest: refs.cover, children: [] });
    if (refs.toc) tree.push({ title: 'Содержание', dest: refs.toc, children: [] });
    if (refs.changes) tree.push({ title: 'Изменения TDOC', dest: refs.changes, children: [] });
    if (refs.question) tree.push({ title: 'Вопрос и найденные разделы', dest: refs.question, children: [] });
    plan.units.forEach(function (u) {
      tree.push({ title: u.page.title, dest: refs.unit(u), children: u.chunks.map(function (c) { return { title: c.title, dest: refs.chunk(c), children: [] }; }) });
    });
    var rootRef = ctx.nextRef();
    function make(nodes, parentRef) {
      var items = nodes.map(function () { return ctx.nextRef(); });
      var count = 0;
      nodes.forEach(function (n, i) {
        var d = { Title: PL.PDFHexString.fromText(n.title), Parent: parentRef, Dest: [n.dest, 'Fit'] };
        if (i > 0) d.Prev = items[i - 1];
        if (i < nodes.length - 1) d.Next = items[i + 1];
        if (n.children.length) {
          var sub = make(n.children, items[i]);
          d.First = sub.first; d.Last = sub.last; d.Count = -sub.count; // свёрнуто
        }
        ctx.assign(items[i], ctx.obj(d));
        count++;
      });
      return { first: items[0], last: items[items.length - 1], count: count };
    }
    var top = make(tree, rootRef);
    ctx.assign(rootRef, ctx.obj({ Type: 'Outlines', First: top.first, Last: top.last, Count: top.count }));
    doc.catalog.set(PL.PDFName.of('Outlines'), rootRef);
    doc.catalog.set(PL.PDFName.of('PageMode'), PL.PDFName.of('UseOutlines'));
  }

  function drawCover(pg, plan, F, FB, T, TB, W, H, total, nContent) {
    var ML = 20 * MM, MR = 15 * MM;
    // фирменная полоса
    pg.drawRectangle({ x: 0, y: H - 58 * MM, width: W, height: 58 * MM, color: GREEN });
    pg.drawText(TB('Таврида Электрик'), { x: ML, y: H - 20 * MM, size: 12, font: FB, color: PL.rgb(1, 1, 1) });
    pg.drawText(T('Smart-платформа TEL: Функциональная. Удобная. Единая'), { x: ML, y: H - 27 * MM, size: 10.5, font: F, color: PL.rgb(0.86, 0.94, 0.9) });
    pg.drawText(T('Подборка технической документации'), { x: ML, y: H - 48 * MM, size: 11, font: F, color: PL.rgb(0.86, 0.94, 0.9) });
    var y = H - 82 * MM;
    var lines = wrap(TB(plan.title), FB, 28, W - ML - MR);
    lines.forEach(function (l) { pg.drawText(l, { x: ML, y: y, size: 28, font: FB, color: INK }); y -= 34; });
    y -= 10;
    pg.drawRectangle({ x: ML, y: y + 14, width: 22 * MM, height: 2.5, color: GREEN });
    y -= 18;
    function row(label, value) {
      if (!value) return;
      pg.drawText(T(label), { x: ML, y: y, size: 9.5, font: F, color: MUTED });
      var vl = wrap(TB(value), FB, 13, W - ML - MR - 48 * MM);
      vl.forEach(function (l, i) { pg.drawText(l, { x: ML + 48 * MM, y: y - i * 16, size: 13, font: FB, color: INK }); });
      y -= 16 * vl.length + 12;
    }
    row('Роль пользователя', plan.role.name);
    row('Организация', plan.org);
    row('Для кого', plan.addressee);
    row('Дата формирования', plan.dateStr);
    row('Актуальность данных', plan.actuality);
    var nCh = plan.units.reduce(function (s, u) { return s + u.chunks.length; }, 0);
    row('Состав', nCh + ' ' + plural(nCh, 'раздел', 'раздела', 'разделов') + ' из ' + plan.units.length + ' ' + plural(plan.units.length, 'страницы', 'страниц', 'страниц') + ' TDOC');
    row('Объём', total + ' ' + plural(total, 'страница', 'страницы', 'страниц'));
    // низ
    var by = 34 * MM;
    pg.drawLine({ start: { x: ML, y: by + 18 }, end: { x: W - MR, y: by + 18 }, thickness: 0.6, color: RULE });
    pg.drawText(T('Источник: портал технической документации TDOC, ' + (plan.release || '')), { x: ML, y: by, size: 9.5, font: F, color: INK });
    pg.drawText(T(plan.source || 'https://semsig13-tech.github.io/TDOC/'), { x: ML, y: by - 14, size: 9, font: F, color: GREEN });
    pg.drawText(T('Документ сформирован автоматически из разделов TDOC. Актуальная редакция — на портале TDOC.'), { x: ML, y: by - 30, size: 8.5, font: F, color: MUTED });
    pg.drawRectangle({ x: 0, y: 0, width: W, height: 6 * MM, color: GREEN });
  }

  function layoutQuestion(qq, F, FB, W, H, ML, MR, MT, MB, T, TB) {
    var pages = [], ops = [], y = H - MT - 8 * MM, maxW = W - ML - MR;
    function newPage() { pages.push(ops); ops = []; y = H - MT - 4 * MM; }
    function need(h) { if (y - h < MB + 6) newPage(); }
    ops.push({ kind: 'text', text: TB('Вопрос и найденные разделы'), x: ML, y: y, size: 20, bold: true });
    ops.push({ kind: 'bar', x: ML, y: y - 9, w: 18 * MM, h: 2 });
    y -= 30;
    ops.push({ kind: 'text', text: T('Вопрос'), x: ML, y: y, size: 9.5, color: 'muted' }); y -= 16;
    wrap(TB(qq.text), FB, 13, maxW).forEach(function (l) { ops.push({ kind: 'text', text: l, x: ML, y: y, size: 13, bold: true }); y -= 17; });
    y -= 2;
    wrap(T('Область поиска: ' + qq.scope + '. Контекстный поиск по тексту документации (BM25, морфология, словарь терминов). Это подборка фрагментов TDOC, а не сгенерированный ответ.'), F, 9, maxW)
      .forEach(function (l) { ops.push({ kind: 'text', text: l, x: ML, y: y, size: 9, color: 'muted' }); y -= 12; });
    y -= 10;
    qq.results.forEach(function (r, i) {
      var titleLines = wrap(TB((i + 1) + '. ' + r.title), FB, 11, maxW);
      var pathLines = wrap(T(r.path), F, 8.5, maxW);
      var snLines = wrap(T(r.snippet), F, 9.5, maxW - 8);
      var h = 6 + titleLines.length * 14 + pathLines.length * 11 + snLines.length * 12.5 + 26;
      need(Math.min(h, 220));
      ops.push({ kind: 'rule', x0: ML, x1: W - MR, y: y + 8 });
      y -= 6;
      titleLines.forEach(function (l) { ops.push({ kind: 'text', text: l, x: ML, y: y, size: 11, bold: true }); y -= 14; });
      pathLines.forEach(function (l) { ops.push({ kind: 'text', text: l, x: ML, y: y, size: 8.5, color: 'muted' }); y -= 11; });
      ops.push({ kind: 'text', text: T('Для роли: ' + r.relLabel), x: ML, y: y, size: 8.5, color: 'green' }); y -= 14;
      snLines.forEach(function (l) { need(13); ops.push({ kind: 'text', text: l, x: ML + 8, y: y, size: 9.5 }); y -= 12.5; });
      y -= 4;
      ops.push({ kind: 'link', x: ML + 8, y: y, chunkId: r.chunkId, url: r.url });
      y -= 22;
    });
    if (ops.length) pages.push(ops);
    return { pages: pages };
  }

  /* changes: {title, intro:[строки], pages:[{title, status, items:[{title, status, detail, chunkId}]}]} */
  function layoutChanges(ch, F, FB, W, H, ML, MR, MT, MB, T, TB) {
    var pages = [], ops = [], y = H - MT - 8 * MM, maxW = W - ML - MR;
    function newPage() { pages.push(ops); ops = []; y = H - MT - 4 * MM; }
    function need(h) { if (y - h < MB + 6) newPage(); }
    ops.push({ kind: 'text', text: TB(ch.title || 'Изменения TDOC'), x: ML, y: y, size: 20, bold: true });
    ops.push({ kind: 'bar', x: ML, y: y - 9, w: 18 * MM, h: 2 });
    y -= 30;
    (ch.intro || []).forEach(function (t) { wrap(T(t), F, 9.5, maxW).forEach(function (l) { need(13); ops.push({ kind: 'text', text: l, x: ML, y: y, size: 9.5, color: 'muted' }); y -= 12.5; }); });
    y -= 8;
    (ch.pages || []).forEach(function (pgc) {
      need(40);
      ops.push({ kind: 'rule', x0: ML, x1: W - MR, y: y + 9 });
      y -= 4;
      wrap(TB(pgc.title + (pgc.status ? ' — ' + pgc.status : '')), FB, 11, maxW).forEach(function (l) { need(14); ops.push({ kind: 'text', text: l, x: ML, y: y, size: 11, bold: true }); y -= 14; });
      (pgc.items || []).forEach(function (it) {
        var tl = wrap(T('• ' + it.title + ' — ' + it.status), F, 9.5, maxW - 70);
        need(13 * tl.length + 4);
        tl.forEach(function (l, i) { ops.push({ kind: 'text', text: l, x: ML + 6, y: y, size: 9.5, color: it.removed ? 'red' : null }); if (i === 0 && it.chunkId) ops.push({ kind: 'jump', x: W - MR - 40, y: y, chunkId: it.chunkId }); y -= 12.5; });
        if (it.detail) wrap(T(it.detail), F, 8.5, maxW - 16).slice(0, 6).forEach(function (l) { need(11); ops.push({ kind: 'text', text: l, x: ML + 16, y: y, size: 8.5, color: 'muted' }); y -= 11; });
        y -= 3;
      });
      y -= 8;
    });
    if (ops.length) pages.push(ops);
    return { pages: pages };
  }

  function plural(n, one, few, many) {
    var m10 = n % 10, m100 = n % 100;
    if (m10 === 1 && m100 !== 11) return one;
    if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
    return many;
  }

  global.TdocPdf = { build: build, plural: plural };
})(window);
