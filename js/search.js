/* Контекстный поиск по документации TDOC: BM25F по пассажам,
   русский стеммер (Snowball), нормализация ё/е, словарь синонимов и аббревиатур.
   Работает целиком в браузере, без сервера. */
(function (global) {
  'use strict';

  /* ---------- Русский стеммер (алгоритм Snowball, Porter для русского) ---------- */
  var VOWELS = 'аеиоуыэюя';
  function isV(ch) { return VOWELS.indexOf(ch) >= 0; }
  function sortLen(a) { return a.slice().sort(function (x, y) { return y.length - x.length; }); }
  var PG1 = sortLen(['в', 'вши', 'вшись']);
  var PG2 = sortLen(['ив', 'ивши', 'ившись', 'ыв', 'ывши', 'ывшись']);
  var ADJ = sortLen(['ее', 'ие', 'ые', 'ое', 'ими', 'ыми', 'ей', 'ий', 'ый', 'ой', 'ем', 'им', 'ым', 'ом', 'его', 'ого', 'ему', 'ому', 'их', 'ых', 'ую', 'юю', 'ая', 'яя', 'ою', 'ею']);
  var PART1 = sortLen(['ем', 'нн', 'вш', 'ющ', 'щ']);
  var PART2 = sortLen(['ивш', 'ывш', 'ующ']);
  var REFL = ['ся', 'сь'];
  var VERB1 = sortLen(['ла', 'на', 'ете', 'йте', 'ли', 'й', 'л', 'ем', 'н', 'ло', 'но', 'ет', 'ют', 'ны', 'ть', 'ешь', 'нно']);
  var VERB2 = sortLen(['ила', 'ыла', 'ена', 'ейте', 'уйте', 'ите', 'или', 'ыли', 'ей', 'уй', 'ил', 'ыл', 'им', 'ым', 'ен', 'ило', 'ыло', 'ено', 'ят', 'ует', 'уют', 'ит', 'ыт', 'ены', 'ить', 'ыть', 'ишь', 'ую', 'ю']);
  var NOUN = sortLen(['а', 'ев', 'ов', 'ие', 'ье', 'е', 'иями', 'ями', 'ами', 'еи', 'ии', 'и', 'ией', 'ей', 'ой', 'ий', 'й', 'иям', 'ям', 'ием', 'ем', 'ам', 'ом', 'о', 'у', 'ах', 'иях', 'ях', 'ы', 'ь', 'ию', 'ью', 'ю', 'ия', 'ья', 'я']);
  var SUPER = sortLen(['ейш', 'ейше']);
  var DERIV = sortLen(['ост', 'ость']);

  function endsWith(s, suf) { return s.length >= suf.length && s.slice(s.length - suf.length) === suf; }
  // Найти самое длинное окончание из списка в строке rv (окончание должно лежать в rv)
  function findSuffix(rv, list, needAYa) {
    for (var i = 0; i < list.length; i++) {
      var suf = list[i];
      if (endsWith(rv, suf)) {
        if (needAYa) {
          var prev = rv.charAt(rv.length - suf.length - 1);
          if (prev === 'а' || prev === 'я') return suf;
        } else return suf;
      }
    }
    return null;
  }
  function removeEnding(rv, g1, g2) {
    // g1 — окончания, требующие предшествующей а/я; g2 — без условия. Берём самое длинное.
    var a = g1 ? findSuffix(rv, g1, true) : null;
    var b = g2 ? findSuffix(rv, g2, false) : null;
    var best = a && b ? (a.length >= b.length ? a : b) : (a || b);
    return best ? rv.slice(0, rv.length - best.length) : null;
  }
  function regions(w) {
    var rv = w.length, r1 = w.length, r2 = w.length, i;
    for (i = 0; i < w.length; i++) if (isV(w[i])) { rv = i + 1; break; }
    for (i = 1; i < w.length; i++) if (!isV(w[i]) && isV(w[i - 1])) { r1 = i + 1; break; }
    for (i = r1 + 1; i < w.length; i++) if (!isV(w[i]) && isV(w[i - 1])) { r2 = i + 1; break; }
    return { rv: rv, r1: r1, r2: r2 };
  }
  function stemRu(word) {
    if (word.length < 3) return word;
    var reg = regions(word);
    var pre = word.slice(0, reg.rv), rv = word.slice(reg.rv);
    // Шаг 1
    var t = removeEnding(rv, PG1, PG2);
    if (t !== null) rv = t;
    else {
      var r = findSuffix(rv, REFL, false);
      if (r) rv = rv.slice(0, rv.length - r.length);
      var adj = findSuffix(rv, ADJ, false);
      if (adj) {
        rv = rv.slice(0, rv.length - adj.length);
        var p = removeEnding(rv, PART1, PART2);
        if (p !== null) rv = p;
      } else {
        var v = removeEnding(rv, VERB1, VERB2);
        if (v !== null) rv = v;
        else {
          var n = findSuffix(rv, NOUN, false);
          if (n) rv = rv.slice(0, rv.length - n.length);
        }
      }
    }
    // Шаг 2
    if (endsWith(rv, 'и')) rv = rv.slice(0, -1);
    // Шаг 3: словообразовательные окончания в R2
    var full = pre + rv;
    var r2s = full.slice(reg.r2);
    var d = findSuffix(r2s, DERIV, false);
    if (d) rv = rv.slice(0, rv.length - d.length);
    // Шаг 4
    if (endsWith(rv, 'нн')) rv = rv.slice(0, -1);
    else {
      var s = findSuffix(rv, SUPER, false);
      if (s) { rv = rv.slice(0, rv.length - s.length); if (endsWith(rv, 'нн')) rv = rv.slice(0, -1); }
      else if (endsWith(rv, 'ь')) rv = rv.slice(0, -1);
    }
    return pre + rv;
  }

  /* ---------- Нормализация и токенизация ---------- */
  var STOP = {};
  ('и в во не что он на я с со как а то все она так его но да ты к у же вы за бы по только ее мне было вот от меня еще нет о из ему теперь когда даже ну вдруг ли если уже или ни быть был него до вас нибудь опять уж вам ведь там потом себя ничего ей может они тут где есть надо ней для мы тебя их чем была сам чтоб без будто чего раз тоже себе под будет ж тогда кто этот того потому этого какой совсем ним здесь этом один почти мой тем чтобы нее сейчас были куда зачем всех никогда можно при наконец два об другой хоть после над больше тот через эти нас про всего них какая много разве три эту моя впрочем хорошо свою этой перед иногда лучше чуть том нельзя такой им более всегда конечно всю между это также каких какие каким каков какова каково нужно который которые которая которое является являются the of and to in for is on with a an')
    .split(' ').forEach(function (w) { STOP[w] = 1; });
  // Кириллические буквы-двойники латиницы (для обозначений вида СМ_15 / CM_15)
  var LOOK = { 'а': 'a', 'в': 'b', 'е': 'e', 'к': 'k', 'м': 'm', 'н': 'h', 'о': 'o', 'р': 'p', 'с': 'c', 'т': 't', 'у': 'y', 'х': 'x' };
  function toLatinLook(s) { return s.replace(/[авекмнорстух]/g, function (c) { return LOOK[c]; }); }

  // Аббревиатуры предметной области — не стеммируются
  var ABBR = {};
  ('мтз озз апв чапв авр внр лзш уров здз змн ачр впо кдтн рза одз кру ктп ммi mmi scada скада мэк iec ру сн тн тт асду аскуэ ту тс ти дзт двд дв двв мдвв ксз оапв нзз ддз вв ism rec arcnet telarm овод пс рп тп зоп зпп зн тзнп нтп мтзн мтзнп пуэ лэп вл кл гост ip ттнп мук квэ сиоэ').split(' ')
    .forEach(function (w) { ABBR[w] = 1; });

  function normalize(s) { return String(s || '').toLowerCase().replace(/ё/g, 'е'); }

  // Возвращает массив {t: терм, s: start, e: end} — позиции в исходной строке
  var TOKRE = /[0-9a-zа-яё_]+/gi;
  function tokenize(text, withPos) {
    var src = String(text || ''), out = [], m;
    TOKRE.lastIndex = 0;
    while ((m = TOKRE.exec(src))) {
      var raw = m[0], low = normalize(raw), start = m.index, end = start + raw.length;
      var terms = [];
      if (/[0-9_]/.test(low) || (/[a-z]/.test(low) && /[а-я]/.test(low))) {
        // обозначения: cm_15, vcs_smart, 61850, СМ_15
        var lat = toLatinLook(low);
        terms.push(lat);
        lat.split('_').forEach(function (p) { if (p && p !== lat && p.length > 1) terms.push(p); });
      } else if (/^[a-z]+$/.test(low)) {
        if (low.length < 2) continue;
        terms.push(low.length > 4 && /s$/.test(low) ? low.slice(0, -1) : low);
      } else {
        if (low.length < 2 && low !== 'и') continue;
        if (STOP[low]) continue;
        var isUpperAbbr = raw.length >= 2 && raw.length <= 6 && raw === raw.toUpperCase() && /[А-ЯЁ]/.test(raw);
        if (ABBR[low] || isUpperAbbr) terms.push(low);
        else { if (low.length < 2) continue; terms.push(stemRu(low)); }
        if ((low === 'см' || low === 'cm')) terms.push('cm');
      }
      for (var i = 0; i < terms.length; i++) {
        if (!terms[i] || STOP[terms[i]]) continue;
        out.push(withPos ? { t: terms[i], s: start, e: end } : terms[i]);
      }
    }
    return out;
  }

  /* ---------- Синонимы и аббревиатуры предметной области ---------- */
  var SYN_GROUPS = [
    ['мтз', 'максимальная токовая защита', 'токовая защита', 'токовая отсечка'],
    ['озз', 'однофазное замыкание на землю', 'замыкание на землю', 'защита от замыканий на землю', 'нзз'],
    ['апв', 'автоматическое повторное включение', 'повторное включение'],
    ['чапв', 'частотное апв', 'апв по частоте'],
    ['авр', 'автоматический ввод резерва', 'ввод резерва'],
    ['внр', 'восстановление нормального режима', 'возврат нормального режима'],
    ['лзш', 'логическая защита шин'],
    ['уров', 'резервирование отказа выключателя', 'устройство резервирования при отказе выключателя'],
    ['здз', 'защита от дуговых замыканий', 'дуговая защита', 'одз', 'оптическая дуговая защита'],
    ['змн', 'защита минимального напряжения', 'минимальное напряжение'],
    ['ачр', 'автоматическая частотная разгрузка', 'частотная разгрузка'],
    ['рза', 'релейная защита и автоматика', 'релейная защита'],
    ['впо', 'встроенное программное обеспечение', 'встроенное по', 'прошивка', 'firmware', 'микропрограмма'],
    ['обновление', 'обновить', 'перепрошивка', 'прошивка', 'загрузка впо'],
    ['кдтн', 'комбинированные датчики тока и напряжения', 'датчики тока и напряжения', 'датчик', 'vcs_smart', 'vcs'],
    ['уставка', 'уставки', 'уставок', 'параметр', 'настройка', 'параметрирование'],
    ['настроить', 'настройка', 'параметрирование', 'конфигурирование', 'задать', 'уставки'],
    ['класс точности', 'точность', 'погрешность', 'метрологические характеристики'],
    ['поверка', 'межповерочный интервал', 'метрология'],
    ['учет', 'учет электроэнергии', 'коммерческий учет', 'счетчик', 'аскуэ', 'энергия'],
    ['телемеханика', 'scada', 'скада', 'асду', 'телеуправление', 'телесигнализация'],
    ['протокол', 'мэк 61850', 'iec 61850', 'modbus', 'мэк 104', 'iec 104', '61850'],
    ['реклоузер', 'recloser', 'rec'],
    ['кру', 'комплектное распределительное устройство', 'ячейка'],
    ['mmi', 'ммi', 'панель управления', 'панель mmi'],
    ['telarm', 'telarm lite', 'тэларм', 'сервисное по'],
    ['выключатель', 'коммутационный модуль', 'вакуумный выключатель', 'ism'],
    ['дискретные входы', 'дискретный вход', 'двв', 'мдвв'],
    ['осциллограмма', 'регистратор', 'аварийный осциллограф', 'журнал событий'],
    ['наладка', 'пусконаладка', 'ввод в эксплуатацию', 'проверка', 'испытание'],
    ['монтаж', 'установка', 'подключение'],
    ['cm_15', 'см_15', 'модуль управления'],
    ['arcnet', 'arcnet-2', 'межъячеечный обмен']
  ];
  // Предварительно разобранные группы: массив фраз → массив термов
  var SYN = SYN_GROUPS.map(function (g) { return g.map(function (ph) { return tokenize(ph, false); }).filter(function (a) { return a.length; }); });

  function expandQuery(qTerms) {
    // qTerms: массив термов запроса. Возвращает {terms: {терм: вес}, concepts: [[термы]]}
    var weights = {}, concepts = [];
    var qset = {};
    qTerms.forEach(function (t) { qset[t] = 1; weights[t] = 1; });
    qTerms.forEach(function (t) { concepts.push([t]); });
    SYN.forEach(function (group) {
      var hit = group.some(function (ph) { return ph.every(function (t) { return qset[t]; }); });
      if (!hit) return;
      var concept = [];
      group.forEach(function (ph) {
        var w = ph.length === 1 ? 0.7 : 0.45;
        ph.forEach(function (t) { concept.push(t); if (!(t in weights) || weights[t] < w) weights[t] = Math.max(weights[t] || 0, w); });
      });
      // объединить концепт с исходными термами, которые его вызвали
      concepts = concepts.filter(function (c) { return !(c.length === 1 && concept.indexOf(c[0]) >= 0); });
      concepts.push(concept.filter(function (t, i) { return concept.indexOf(t) === i; }));
    });
    return { weights: weights, concepts: concepts };
  }

  /* ---------- Индекс BM25F ---------- */
  var K1 = 1.2, B = 0.72, W_HEAD = 2.5, W_KW = 2.0;

  function SearchIndex(passages, chunkMeta) {
    // passages: [{id, chunk, page, heading_path, url, text}], chunkMeta: {chunkId: {keywords:[...], title}}
    this.docs = [];
    this.df = {};
    var totalLen = 0, self = this;
    passages.forEach(function (p) {
      var tf = {}, htf = {}, ktf = {};
      var toks = tokenize(p.text, false);
      toks.forEach(function (t) { tf[t] = (tf[t] || 0) + 1; });
      var heads = (p.heading_path || []).join(' / ');
      var htoks = tokenize(heads, false), hnorm = Math.sqrt(Math.max(1, htoks.length / 6));
      htoks.forEach(function (t) { htf[t] = (htf[t] || 0) + 1 / hnorm; });
      var meta = chunkMeta[p.chunk] || {};
      tokenize((meta.keywords || []).join(' ; '), false).forEach(function (t) { ktf[t] = 1; });
      var seen = {};
      [tf, htf, ktf].forEach(function (m) { for (var k in m) seen[k] = 1; });
      for (var k in seen) self.df[k] = (self.df[k] || 0) + 1;
      var ptitle = tokenize((p.heading_path || [])[0] || '', false).filter(function (t, i, a) { return a.indexOf(t) === i; });
      self.docs.push({ p: p, tf: tf, htf: htf, ktf: ktf, len: toks.length || 1, ptitle: ptitle });
      totalLen += toks.length || 1;
    });
    this.N = this.docs.length;
    this.avgdl = this.N ? totalLen / this.N : 1;
  }
  SearchIndex.prototype.idf = function (t) {
    var df = this.df[t] || 0;
    return Math.log(1 + (this.N - df + 0.5) / (df + 0.5));
  };
  /* opts: {roleId, relOf(chunkId)→0..3, scope:'role'|'all', limit, perChunk} */
  SearchIndex.prototype.search = function (query, opts) {
    opts = opts || {};
    var qTerms = tokenize(query, false);
    var uniq = []; qTerms.forEach(function (t) { if (uniq.indexOf(t) < 0) uniq.push(t); });
    if (!uniq.length) return { results: [], terms: [] };
    var ex = expandQuery(uniq);
    var terms = Object.keys(ex.weights);
    var self = this, scored = [];
    var idfs = {}; terms.forEach(function (t) { idfs[t] = self.idf(t); });
    this.docs.forEach(function (d) {
      var rel = opts.relOf ? opts.relOf(d.p.chunk) : 1;
      if (opts.scope === 'role' && rel < 1) return;
      var contrib = {}, matched = {};
      for (var i = 0; i < terms.length; i++) {
        var t = terms[i];
        var f = (d.tf[t] || 0) + W_HEAD * (d.htf[t] || 0) + W_KW * (d.ktf[t] || 0);
        if (!f) continue;
        matched[t] = 1;
        contrib[t] = ex.weights[t] * idfs[t] * (f * (K1 + 1)) / (f + K1 * (1 - B + B * d.len / self.avgdl));
      }
      // по каждому концепту запроса берём лучший терм (синонимы не суммируются)
      var s = 0, cov = 0;
      ex.concepts.forEach(function (c) {
        var best = 0, second = 0;
        c.forEach(function (t) { var v = contrib[t] || 0; if (v > best) { second = best; best = v; } else if (v > second) second = v; });
        if (best > 0) { cov++; s += best + 0.25 * second; }
      });
      if (s <= 0) return;
      var coverage = ex.concepts.length ? cov / ex.concepts.length : 1;
      s *= 0.4 + 0.6 * coverage;
      // заголовок страницы целиком покрыт запросом — страница «про это»
      if (d.ptitle.length) {
        var hitT = d.ptitle.filter(function (t) { return t in ex.weights; }).length;
        s *= 1 + 0.4 * hitT / d.ptitle.length;
      }
      // бустинг по релевантности раздела для роли
      var boost = [0.85, 1.0, 1.12, 1.25][rel] || 1;
      s *= boost;
      scored.push({ doc: d.p, score: s, coverage: coverage, rel: rel, matched: Object.keys(matched) });
    });
    scored.sort(function (a, b) { return b.score - a.score; });
    var limit = opts.limit || 12, perChunk = opts.perChunk || 2, cnt = {}, out = [];
    for (var j = 0; j < scored.length && out.length < limit; j++) {
      var c = scored[j].doc.chunk;
      cnt[c] = (cnt[c] || 0) + 1;
      if (cnt[c] > perChunk) continue;
      out.push(scored[j]);
    }
    var max = out.length ? out[0].score : 1;
    out.forEach(function (r) { r.norm = r.score / max; });
    return { results: out, terms: terms, total: scored.length };
  };

  /* ---------- Фрагмент с подсветкой ---------- */
  function escapeHtml(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function snippet(text, termList, maxLen) {
    maxLen = maxLen || 300;
    var set = {}; termList.forEach(function (t) { set[t] = 1; });
    var toks = tokenize(text, true).filter(function (x) { return set[x.t]; });
    var start = 0;
    if (toks.length) {
      // окно с максимальным числом совпадений
      var best = 0, bestStart = toks[0].s;
      for (var i = 0; i < toks.length; i++) {
        var n = 0;
        for (var j = i; j < toks.length && toks[j].e - toks[i].s < maxLen * 0.8; j++) n++;
        if (n > best) { best = n; bestStart = toks[i].s; }
      }
      start = Math.max(0, bestStart - 60);
      if (start > 0) { var sp = text.indexOf(' ', start); if (sp > 0 && sp < bestStart) start = sp + 1; }
    }
    var end = Math.min(text.length, start + maxLen);
    if (end < text.length) { var sp2 = text.lastIndexOf(' ', end); if (sp2 > start + maxLen * 0.6) end = sp2; }
    var html = '', plain = text.slice(start, end), pos = start;
    toks.forEach(function (x) {
      if (x.s < pos || x.e > end) return;
      html += escapeHtml(text.slice(pos, x.s)) + '<mark>' + escapeHtml(text.slice(x.s, x.e)) + '</mark>';
      pos = x.e;
    });
    html += escapeHtml(text.slice(pos, end));
    return { html: (start > 0 ? '… ' : '') + html + (end < text.length ? ' …' : ''), text: (start > 0 ? '… ' : '') + plain + (end < text.length ? ' …' : '') };
  }

  global.TdocSearch = { stem: stemRu, tokenize: tokenize, SearchIndex: SearchIndex, snippet: snippet, escapeHtml: escapeHtml, expandQuery: expandQuery };
})(window);
