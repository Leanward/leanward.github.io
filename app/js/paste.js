/* Leanward — Paste a list (LOG-16, PRD v1.30). Reads a pasted list of foods and amounts, such as a dish an
 * AI chat broke down ("Thin pizza crust 150 g", a copied table, a bulleted list), into lines to match and
 * review. Pure: no screen code, nothing leaves the phone. The screens are in foodui.js.
 */
(function (root) {
  'use strict';

  var node = typeof module === 'object' && module.exports;
  var DY = node ? require('./diary.js') : root.LW.diary;

  var MAX_LINES = 30;
  var G = { g: 1, kg: 1000, oz: 28.349523125, lb: 453.59237 };
  // Unit words → a unit. Longest first, so "tbsp" isn't read as "t".
  var UNITS = [
    ['tablespoons', 'tbsp'], ['tablespoon', 'tbsp'], ['teaspoons', 'tsp'], ['teaspoon', 'tsp'], ['milliliters', 'ml'], ['millilitres', 'ml'],
    ['kilograms', 'kg'], ['kilogram', 'kg'], ['ounces', 'oz'], ['ounce', 'oz'], ['pounds', 'lb'], ['pound', 'lb'], ['grams', 'g'], ['gram', 'g'],
    ['fl oz', 'fl oz'], ['cups', 'cup'], ['cup', 'cup'], ['tbsp', 'tbsp'], ['tbs', 'tbsp'], ['tsp', 'tsp'], ['lbs', 'lb'], ['lb', 'lb'],
    ['kg', 'kg'], ['oz', 'oz'], ['ml', 'ml'], ['gr', 'g'], ['g', 'g']
  ];
  var UNIT_RE = UNITS.map(function (u) { return u[0].replace(' ', '\\s*'); }).join('|');
  var NUM = '(\\d+(?:[.,]\\d+)?(?:\\s+\\d\\/\\d)?|\\d\\/\\d|[½⅓⅔¼¾])';
  var AMOUNT_RE = new RegExp(NUM + '\\s*(' + UNIT_RE + ')\\.?(?![a-z])', 'gi');
  var FRACTIONS = { '½': 0.5, '⅓': 1 / 3, '⅔': 2 / 3, '¼': 0.25, '¾': 0.75 };
  // Lines that are labels, not foods (a table's header row, a heading): only when they have no amount.
  var HEADER_RE = /^(ingredients?|foods?|items?|log this|amounts?|quantity|qty|grams?|weight|calories|kcal|notes?|.*\bfood log|today'?s (food|meals?|log)|breakfast|lunch|dinner|snacks?|meal)$/i;

  function num(s) {
    s = String(s).trim();
    if (FRACTIONS[s] != null) return FRACTIONS[s];
    var m = /^(\d+)\s+(\d)\/(\d)$/.exec(s);
    if (m) return Number(m[1]) + Number(m[2]) / Number(m[3]);
    m = /^(\d)\/(\d)$/.exec(s);
    if (m) return Number(m[1]) / Number(m[2]);
    return Number(s.replace(',', '.'));
  }
  function unitOf(word) {
    var w = String(word).toLowerCase().replace(/\s+/g, ' ').replace(/\.$/, '');
    for (var i = 0; i < UNITS.length; i++) if (UNITS[i][0] === w) return UNITS[i][1];
    return null;
  }
  /** Grams for an amount in a weight unit (g, kg, oz, lb), else null. */
  function gramsOf(a) { return a && G[a.unit] ? a.qty * G[a.unit] : null; }

  /** Splits a line into its cells: table pipes or tabs, else the line itself. */
  function cells(line) {
    var t = line.trim();
    if (/\|/.test(t)) return t.replace(/^\|/, '').replace(/\|$/, '').split('|').map(function (c) { return c.trim(); }).filter(Boolean);
    if (/\t/.test(t)) return t.split(/\t+/).map(function (c) { return c.trim(); }).filter(Boolean);
    return [t];
  }
  function clean(s) {
    return String(s)
      .replace(/^\s*(?:[-*•·–—]+|\d+[.)])\s+/, '')       // bullets and numbering
      .replace(/\*\*|__|`/g, '')                         // markdown emphasis
      .replace(/\(\s*\)/g, '')
      .replace(/[\s,:;–—-]+$/, '').replace(/^[\s,:;–—-]+/, '')
      .replace(/\s{2,}/g, ' ').trim();
  }

  /**
   * One line → { text, name, amount: { qty, unit } | null } or null when the line is blank, a separator,
   * a header or a total. unit is g, kg, oz, lb, ml, fl oz, cup, tbsp, tsp, or 'count' ("2 eggs").
   */
  function readLine(raw) {
    var text = String(raw || '').replace(/\s+$/, '');
    if (!text.trim() || /^[\s|:\-–—=+*_]+$/.test(text)) return null;
    var cs = cells(text);
    if (cs.length > 1 && cs.every(function (c) { return /^:?-{2,}:?$/.test(c); })) return null;   // | --- | --- |
    if (cs.length > 1 && cs.every(function (c) { return HEADER_RE.test(clean(c)); })) return null;  // | Ingredient | Log this |
    var joined = cs.join(' ');
    // The amount: the last number with a unit on the line ("Pizza — 300 g", "150 g", "1 1/2 cups").
    var found = null, m;
    AMOUNT_RE.lastIndex = 0;
    while ((m = AMOUNT_RE.exec(joined))) found = { index: m.index, length: m[0].length, qty: num(m[1]), unit: unitOf(m[2]) };
    var name = joined, amount = null;
    if (found && found.unit && found.qty > 0) {
      amount = { qty: found.qty, unit: found.unit };
      name = joined.slice(0, found.index) + ' ' + joined.slice(found.index + found.length);
      name = name.replace(/\(\s*\)/g, ' ');
    } else {
      // A count: a number before the food ("2 eggs", "1 slice toast") or "× 2" / "x2" after it.
      var c = new RegExp('^\\s*(?:[-*•]\\s+)?' + NUM + '\\s*(?:x|×)?\\s+(?=[a-z])', 'i').exec(joined) || /(?:^|\s)[x×]\s*(\d+)\s*$/i.exec(joined);
      if (c && !/^\s*\d+[.)]\s/.test(joined)) {
        amount = { qty: num(c[1]), unit: 'count' };
        name = joined.slice(0, c.index) + ' ' + joined.slice(c.index + c[0].length);
      }
    }
    name = clean(name);
    if (/^(sub)?totals?\b/i.test(name)) return null;
    if (!amount && (!name || HEADER_RE.test(name))) return null;
    if (!name || !/[a-z]/i.test(name)) return null;
    if (amount && HEADER_RE.test(name) && cs.length > 1) return null;
    return { text: clean(text.replace(/\t+/g, ' · ').replace(/\s*\|\s*/g, ' · ').replace(/^·\s*|\s*·$/g, '')) || text.trim(), name: name.slice(0, 120), amount: amount };
  }

  /**
   * The whole paste → { lines: [{ text, name, amount }], dishes: [names], dishLines: [lines], truncated }.
   * A line whose weight equals the sum of the 2+ lines right under it (within 1 g) is a dish's name:
   * kept out of the foods, and returned in dishes (the first names a saved meal). A food can match by
   * coincidence ("Rice 200 g" over "Beans 120 g" + "Chicken 80 g"), so the review screen shows each dish
   * line with "Log it as a food instead" (dishLines). At most 30 foods.
   */
  function read(text) {
    var all = String(text || '').split(/\r?\n/).map(readLine).filter(Boolean);
    var dishes = [], dishLines = [], foods = [];
    for (var i = 0; i < all.length; i++) {
      var g = gramsOf(all[i].amount), sum = 0, n = 0;
      if (g != null) {
        for (var j = i + 1; j < all.length && sum < g - 1; j++) {
          var gj = gramsOf(all[j].amount);
          if (gj == null) break;
          sum += gj; n++;
        }
      }
      if (g != null && n >= 2 && Math.abs(sum - g) <= 1) {
        // The dish's own lines are its ingredients: none of them can start another dish.
        dishes.push(all[i].name); dishLines.push(all[i]);
        for (var k = i + 1; k <= i + n; k++) foods.push(all[k]);
        i += n;
      } else foods.push(all[i]);
    }
    return { lines: foods.slice(0, MAX_LINES), dishes: dishes, dishLines: dishLines, truncated: foods.length > MAX_LINES };
  }

  /**
   * A pasted amount in one of the food's units (DY.unitsFor): { qty, unitIdx }, or null when the food has no
   * matching unit (cups of a food with only grams, or a count for a food without a serving): ask for grams.
   */
  function amountFor(food, amount) {
    if (!food || !amount || !(amount.qty > 0)) return null;
    var units = DY.unitsFor(food), labels = units.map(function (u) { return u.label.toLowerCase(); });
    var at = function (l) { return labels.indexOf(l); };
    var ml = food.per === 'ml', u = amount.unit, q = amount.qty;
    if (G[u] && !(u === 'oz' && ml)) {
      if (u === 'oz' && at('oz') >= 0) return { qty: q, unitIdx: at('oz') };
      var base = at(ml ? 'ml' : 'g');
      if (ml) return null;                                  // grams of a drink: ask
      return base >= 0 ? { qty: Math.round(q * G[u] * 10) / 10, unitIdx: base } : null;
    }
    if (u === 'oz' && ml) u = 'fl oz';
    if (u === 'ml') return ml && at('ml') >= 0 ? { qty: q, unitIdx: at('ml') } : null;
    if (u === 'fl oz' || u === 'cup' || u === 'tbsp' || u === 'tsp') {
      if (at(u) >= 0) return { qty: q, unitIdx: at(u) };
      var word = { 'fl oz': 'fl oz', cup: 'cup', tbsp: '(tbsp|tablespoon)', tsp: '(tsp|teaspoon)' }[u];
      var re = new RegExp('^1\\s+' + word + '\\b', 'i');
      for (var i = 0; i < labels.length; i++) if (re.test(labels[i])) return { qty: q, unitIdx: i };
      return null;
    }
    if (u === 'count') {
      // The food's own serving ("1 bar", "1 large egg"): its first unit when that's a serving, not g/oz/ml.
      var plain = ['g', 'oz', 'ml', 'fl oz', 'cup', 'tbsp', 'tsp'];
      for (var k = 0; k < labels.length; k++) if (plain.indexOf(labels[k]) < 0) return { qty: q, unitIdx: k };
      return null;
    }
    return null;
  }

  var api = { MAX_LINES: MAX_LINES, readLine: readLine, read: read, amountFor: amountFor, gramsOf: gramsOf };
  if (node) module.exports = api;
  else { root.LW.paste = api; }
})(this);
