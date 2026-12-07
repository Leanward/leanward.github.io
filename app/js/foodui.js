/* Leanward — the add sheet: Recent and Frequent (LOG-2), Find a food (LOG-3), your own foods
 * (LOG-8, FDB-5), recipes (LOG-15), saved meals (LOG-9), Quick add (LOG-7), food detail with amount, unit and meal
 * (NUT-5, LOG-5, FDB-1/3/5) and barcode scanning with "Create this food" (LOG-4).
 * Paste a list (LOG-16): a pasted list of foods and amounts, matched and reviewed before logging.
 * Opened from the global + button or a Diary slot's +. Opens on your usual meal and the foods most often logged at that meal (HOM-3). Logging writes a diary entry (js/diary.js).
 * Barcode scanning uses ZXing (js/vendor/zxing.min.js, Apache-2.0), loaded the first time you scan.
 */
(function (root) {
  'use strict';

  var FD = root.LW.foods, DY = root.LW.diary, L = root.LW.library, RC = root.LW.recipe, P = root.LW.paste, fmt = root.LW.calc.core.fmt, doc = root.document;

  var NUTRIENTS = DY.NUTRIENTS;   // id, label, unit, group (js/diary.js)
  var ISSUES = [['wrong-nutrients', 'Wrong nutrients'], ['wrong-serving', 'Wrong serving size'], ['wrong-name', 'Wrong name or brand'], ['duplicate', 'Duplicate'], ['other', 'Something else']];

  // The search box's hint, by meal: drinks for Beverages, supplements for Supplements.
  var SEARCH_HINT = { food: 'Search foods (e.g. greek yogurt, chicken breast cooked)', beverages: 'Search drinks (e.g. coffee with milk, orange juice)', supplements: 'Search supplements (e.g. whey protein, creatine)' };

  function create(ctx) {
    var S = ctx.state, esc = ctx.esc, timer = null, autoTimer = null, seq = 0, reader = null, scanStart = 0;

    function wrap(title, body, extra) {
      return '<div class="scrim" data-a="close"></div><div class="sheet' + (extra || '') + '" role="dialog" aria-modal="true" aria-label="' + esc(title) + '"><div class="grab"></div>' + body + '</div>';
    }
    function amount(v, unit) { if (!v) return '0 ' + unit; return (v >= 100 ? fmt(v) : v >= 10 ? fmt(v, 1) : fmt(v, v >= 1 ? 1 : 2)) + ' ' + unit; }

    /* ---------- Find a food ---------- */
    // Your last entry for each food (FDB-4, v1.27), worked out once per change to the diary.
    var lastRows = null, lastMap = {};
    function lastOf() { if (lastRows !== S.rows.diary) { lastRows = S.rows.diary; lastMap = DY.lastByRef(lastRows); } return lastMap; }
    /** Start a food at what you had last time, if you've logged it before (and nothing else set the amount). */
    function startAtLast(sh) {
      if (!sh || !sh.food || sh.qty != null) return;
      var l = DY.lastAmount(sh.food, null, lastOf());
      if (l) { sh.qty = l.qty; sh.unitIdx = l.unitIdx; sh.last = l.text; }
    }
    function resultRow(f) {
      var b = FD.badge(f), per = f.per === 'ml' ? 'ml' : 'g', last = lastOf()[String(f.id).slice(0, 64)];
      var serving = f.serving_g ? ' · ' + esc(f.serving_label || fmt(f.serving_g) + ' ' + per) + ' = ' + fmt(Number(f.kcal) * f.serving_g / 100) + ' kcal' : '';
      return '<button type="button" class="item food" data-a="food" data-v="' + esc(f.id) + '"><span><span class="t">' + esc(DY.calmName(f.name)) + '</span>' +
        '<span class="s">' + (last ? 'Last: ' + esc(DY.amountText(last)) + ' · ' : '') + (f.brand ? esc(f.brand) + ' · ' : '') + fmt(Number(f.kcal)) + ' kcal · P ' + fmt(Number(f.protein_g), 1) + ' g per 100 ' + per + serving + '</span></span>' +
        '<span class="badge ' + b.kind + '">' + b.text + '</span></button>';
    }
    /** "Search online" (Open Food Facts): a button, or its results for this query. Runs by itself when the catalog has no exact match (autoOnline). */
    function onlineHtml(prominent) {
      var a = S.sheet, o = a.online;
      if (root.navigator.onLine === false && !(o && o.q === a.q.trim())) return '';
      if (o && o.q === a.q.trim()) {
        if (o.loading) return '<span class="sec">Online · Open Food Facts</span><p class="small muted">' + (o.slow ? 'Still searching… Open Food Facts can be slow. This stops after about 25 seconds.' : 'Searching Open Food Facts…') + '</p>';
        if (o.error) return '<span class="sec">Online · Open Food Facts</span><p class="small warn">' + esc(o.error) + '</p><button type="button" class="btn ghost block" data-a="offsearch">Try again</button>';
        var have = {}; (a.results || []).forEach(function (f) { if (f.gtin) have[f.gtin] = 1; });
        var offs = o.results.filter(function (f) { return !(f.gtin && have[f.gtin]) && !(a.shown && a.shown[f.id]); });
        return '<span class="sec">Online · Open Food Facts</span>' + (offs.length ? '<div class="list">' + offs.map(resultRow).join('') + '</div><p class="small muted">' + esc(FD.OFF_ATTRIBUTION) + '</p>'
          : '<p class="small muted">Open Food Facts has nothing for "' + esc(a.q) + '" either. Create it from the label below.</p>');
      }
      // It's about to run by itself (autoOnline): say so rather than offer a button for it.
      if (!a.loading && !a.error && root.navigator.onLine !== false && FD.needsOnline(a.results, a.q)) return '<span class="sec">Online · Open Food Facts</span><p class="small muted">Searching Open Food Facts…</p>';
      return '<button type="button" class="btn ' + (prominent ? '' : 'ghost ') + 'block" data-a="offsearch">Search online (Open Food Facts)</button>' +
        (prominent ? '<p class="small muted">Searches Open Food Facts, a public database with millions of products. Only the words you typed are sent.</p>' : '');
    }
    function resultsHtml() {
      var a = S.sheet, mine = L.matchCustom(S.rows.customs, a.q).filter(function (f) { return !(a.pick && f.recipe); });
      var own = mine.length ? '<span class="sec">Your foods</span><div class="list">' + mine.map(resultRow).join('') + '</div>' : '';
      var logged = DY.matchLogged(S.rows.diary, a.q, 5);
      if (logged.length) own = '<span class="sec">Logged before</span><div class="list">' + logged.map(function (e) { return loggedRow(e); }).join('') + '</div>' + own;
      // One row per food (FDB-4): a food already under "Logged before" isn't listed again below.
      a.shown = {}; logged.forEach(function (e) { a.shown[e.food_ref] = 1; });
      var cat = a.results.filter(function (f) { return !a.shown[String(f.id).slice(0, 64)]; });
      var meals = a.pick ? [] : L.matchMeals(S.rows.meals, a.q);
      if (meals.length) own += '<span class="sec">Your saved meals</span><div class="list">' + meals.map(mealRow).join('') + '</div>';
      var create = a.pick ? '' : '<button type="button" class="btn ghost block" data-a="cfnew">Create a food</button>';
      if (a.error) return own + '<p class="small warn">' + esc(a.error) + '</p>' + onlineHtml(false) + create;
      if (a.q.trim().length < 2) return '<p class="small muted">Type at least 2 letters, or scan a barcode.</p>';
      if (a.loading && !a.results.length) return own + '<p class="small muted">Searching…</p>';
      if (!a.results.length) return own + '<p class="small muted">Not in Leanward\'s catalog yet.</p>' + onlineHtml(true) + create;
      // The catalog falls back to closest matches when no food has every word (v0.23): say so, and offer
      // Search online first, since newer products are often only there.
      if (!a.results.some(function (f) { return FD.hasAllWords(f, a.q); })) {
        return own + '<p class="small"><b>No exact match for "' + esc(a.q.trim()) + '".</b> <span class="muted">Newer products are often on Open Food Facts.</span></p>' + onlineHtml(true) +
          (cat.length ? '<span class="sec">Closest matches</span><div class="list">' + cat.map(resultRow).join('') + '</div>' : '') + create;
      }
      return own + (own && cat.length ? '<span class="sec">Catalog</span>' : '') + (cat.length ? '<div class="list">' + cat.map(resultRow).join('') + '</div>' : '') +
        '<p class="small muted">USDA data is public domain (FoodData Central). Not seeing it?</p>' + onlineHtml(false) + create;
    }
    function where() { var a = S.sheet; return ctx.slotLabel(a.slot) + (a.date !== ctx.today() ? ', ' + ctx.dayName(a.date) : ''); }
    /** A food from your diary: tap to log it again at the amount you had last time. */
    function loggedRow(e, extra) {
      return '<button type="button" class="item food" data-a="recent" data-v="' + esc(e.id) + '"><span><span class="t">' + esc(DY.calmName(e.name)) + '</span><span class="s">' + esc(DY.amountText(e)) + ' · ' + fmt(Number(e.kcal)) + ' kcal' + (extra || '') + '</span></span><span class="badge">+</span></button>';
    }
    function recentHtml() {
      var all = S.rows.diary || [], rec = DY.recents(all, 12), freq = DY.frequents(all, ctx.today(), 30, 5);
      var mine = L.matchCustom(S.rows.customs, '').filter(function (f) { return !(S.sheet.pick && f.recipe); });
      var own = '<span class="sec">Your foods and recipes</span>' + (mine.length ? '<div class="list">' + mine.slice(0, 8).map(resultRow).join('') + '</div>' : '<p class="small muted">Foods you create from a label (or copy and correct), and recipes you build, are private to you.</p>') +
        (S.sheet.pick ? '' : '<div class="grid2"><button type="button" class="btn ghost block" data-a="cfnew">Create a food</button><button type="button" class="btn ghost block" data-a="rcnew">Create a recipe</button></div>');
      if (!rec.length) return '<p class="small muted">Foods you log show up here, so you can add them again in one tap, even offline.</p>' + own;
      var row = loggedRow, inFreq = {}, sl = S.sheet.slot, date = S.sheet.date || ctx.today(), slName = sl ? ctx.slotLabel(sl).toLowerCase() : '';
      // HOM-3 (v1.25): your usual meal for this slot, one tap; then the foods most often logged at this meal.
      var u = sl && !S.sheet.pick ? DY.usualMeal(all, sl, date) : null;
      var usual = u ? '<span class="sec">Your usual ' + esc(slName) + '</span><div class="list"><button type="button" class="item food" data-a="usualmeal" data-v="' + esc(sl) + '"><span><span class="t">' +
        esc(u.entries.map(function (e) { return DY.calmName(e.name); }).join(' + ')) + '</span><span class="s">' + fmt(u.entries.reduce(function (a, e) { return a + (Number(e.kcal) || 0); }, 0)) + ' kcal · ' + u.days + ' of the last ' + u.of + ' ' + esc(slName) + 's</span></span><span class="badge">+</span></button></div>' : '';
      var picks = sl && !S.sheet.pick ? DY.quickPicks(all, sl, date, 5) : [];
      if (picks.length) { freq = picks.map(function (e) { return { entry: e }; }); }
      freq.forEach(function (f) { inFreq[f.entry.food_ref] = 1; });
      rec = rec.filter(function (e) { return !inFreq[e.food_ref]; });
      return usual + (freq.length ? '<span class="sec">' + (picks.length ? 'Often at ' + esc(slName) : 'Frequent') + '</span><div class="list">' + freq.map(function (f) { return row(f.entry, f.count ? ' · ' + f.count + '× this month' : ''); }).join('') + '</div>' : '') +
        (rec.length ? '<span class="sec">Recent</span><div class="list">' + rec.map(function (e) { return row(e); }).join('') + '</div>' : '') + own;
    }
    function quickHtml() {
      var a = S.sheet;
      return '<p class="small muted">For when you just know the numbers. Quick adds have no vitamins or minerals.</p>' +
        '<div class="field"><label for="qa-l">Label (optional)</label><input type="text" id="qa-l" data-q="label" placeholder="e.g. Team lunch" value="' + esc(a.qa.label || '') + '"></div>' +
        '<div class="field"><label for="qa-k">Calories</label><input type="number" id="qa-k" inputmode="decimal" data-q="kcal" value="' + (a.qa.kcal == null ? '' : a.qa.kcal) + '"></div>' +
        '<div class="grid3"><div class="field"><label for="qa-p">Protein g</label><input type="number" id="qa-p" inputmode="decimal" data-q="protein_g" value="' + (a.qa.protein_g == null ? '' : a.qa.protein_g) + '"></div>' +
        '<div class="field"><label for="qa-c">Carbs g</label><input type="number" id="qa-c" inputmode="decimal" data-q="carbs_g" value="' + (a.qa.carbs_g == null ? '' : a.qa.carbs_g) + '"></div>' +
        '<div class="field"><label for="qa-f">Fat g</label><input type="number" id="qa-f" inputmode="decimal" data-q="fat_g" value="' + (a.qa.fat_g == null ? '' : a.qa.fat_g) + '"></div></div>' +
        slotChips(a.slot) + '<button type="button" class="btn block" data-a="qadd">Add to ' + esc(where()) + '</button>';
    }
    function addView() {
      var a = S.sheet, online = root.navigator.onLine !== false;
      var tabs = '<div class="seg">' + [['foods', 'Foods'], ['meals', 'Meals'], ['quick', 'Quick add']].map(function (t) { return '<button type="button" data-a="addtab" data-v="' + t[0] + '" aria-pressed="' + (a.tab === t[0]) + '">' + t[1] + '</button>'; }).join('') + '</div>';
      if (a.pick) return wrap('Add an ingredient',
        '<div class="row"><h2>Add an ingredient</h2><button type="button" class="btn ghost sm" data-a="rcback">Back to recipe</button></div>' +
        '<input type="search" id="fd-q" placeholder="Search foods (e.g. chickpeas canned, olive oil)" value="' + esc(a.q) + '" autocomplete="off" aria-label="Search foods" enterkeyhint="search">' +
        (online ? '' : '<p class="small warn">You\'re offline. Search needs a connection; your recent foods below still work.</p>') +
        '<div id="fd-results">' + (a.q.trim().length < 2 ? recentHtml() : resultsHtml()) + '</div>', ' tall');
      if (a.tab === 'quick') return wrap('Quick add', '<div class="row"><h2>Add to ' + esc(where()) + '</h2></div>' + tabs + quickHtml(), ' tall');
      if (a.tab === 'meals') return wrap('Saved meals', '<div class="row"><h2>Add to ' + esc(where()) + '</h2></div>' + tabs + mealsHtml(), ' tall');
      return wrap('Find a food',
        '<div class="row"><h2>Add to ' + esc(where()) + '</h2><span class="row" style="gap:6px"><button type="button" class="btn ghost sm" data-a="pasteopen">Paste a list</button><button type="button" class="btn sm" data-a="scan">Scan barcode</button></span></div>' + tabs +
        '<input type="search" id="fd-q" placeholder="' + esc(SEARCH_HINT[a.slot] || SEARCH_HINT.food) + '" value="' + esc(a.q) + '" autocomplete="off" aria-label="Search foods" enterkeyhint="search">' +
        (online ? '' : '<p class="small warn">You\'re offline. Search needs a connection; your recent foods below still work.</p>') +
        '<div id="fd-results">' + (a.q.trim().length < 2 ? recentHtml() : resultsHtml()) + '</div>', ' tall');
    }
    function runSearch() {
      var a = S.sheet, my = ++seq, started = Date.now();
      a.loading = true; a.error = '';
      paint();
      FD.search(a.q).then(function (rows) {
        if (my !== seq || !S.sheet || S.sheet.kind !== 'add') return;
        a.results = rows; a.loading = false; a.ms = Date.now() - started; paint();
        autoOnline(a, my);
      }, function (e) {
        if (my !== seq || !S.sheet) return;
        a.loading = false; a.error = root.navigator.onLine === false ? 'You\'re offline. Food search needs a connection.' : 'Search didn\'t work: ' + (e && e.message); paint();
      });
    }
    /** No exact match in the catalog: search Open Food Facts too, once typing has paused (owner, v0.24). */
    function autoOnline(a, my) {
      var q = a.q.trim();
      root.clearTimeout(autoTimer);
      if (!FD.needsOnline(a.results, q) || root.navigator.onLine === false || (a.online && a.online.q === q)) return;
      autoTimer = root.setTimeout(function () {
        if (my !== seq || S.sheet !== a || a.q.trim() !== q || (a.online && a.online.q === q)) return;
        actions.offsearch();
      }, 1000);
    }
    function paint() { var box = doc.getElementById('fd-results'); if (box) box.innerHTML = S.sheet.q.trim().length < 2 ? recentHtml() : resultsHtml(); }

    /* ---------- Food detail ---------- */
    /** The four numbers for an amount of a food, as tiles. */
    function tiles(f, qty, u) {
      if (!(qty > 0) || !u) return '<div><b>–</b><span>kcal</span></div><div><b>–</b><span>protein g</span></div><div><b>–</b><span>carbs g</span></div><div><b>–</b><span>fat g</span></div>';
      var a = DY.amountsFor(f, qty * u.g);
      return '<div><b>' + fmt(a.kcal) + '</b><span>kcal</span></div><div><b>' + fmt(a.protein_g, 1) + '</b><span>protein g</span></div><div><b>' + fmt(a.carbs_g, 1) + '</b><span>carbs g</span></div><div><b>' + fmt(a.fat_g, 1) + '</b><span>fat g</span></div>';
    }
    function gramsLine(f, qty, u) {
      if (!(qty > 0) || !u) return 'Enter an amount.';
      var per = f.per === 'ml' ? 'ml' : 'g';
      return u.label === per ? ' ' : '= ' + fmt(qty * u.g) + ' ' + per;
    }
    /** Meal chips: the visible meals, plus the current one if it's hidden. */
    function slotChips(cur) {
      var list = ctx.slots().filter(function (x) { return !x.hidden || x.id === cur; });
      return '<div class="field"><span class="lab">Meal</span><div class="chips2" role="group" aria-label="Meal">' + list.map(function (x) {
        return '<button type="button" data-a="slotpick" data-v="' + x.id + '" aria-pressed="' + (x.id === cur) + '">' + esc(x.label) + '</button>';
      }).join('') + '</div></div>';
    }
    /**
     * Food detail, built for logging: the amount comes first and the calories and macros follow it
     * as you type; the full nutrition facts (per 100 g or per serving) are one tap below.
     */
    function detailView() {
      var d = S.sheet, f = d.food;
      if (!f) return wrap('Food', '<h2>Loading…</h2>' + (d.error ? '<p class="small warn">' + esc(d.error) + '</p>' : ''));
      var per = f.per === 'ml' ? 'ml' : 'g', useServing = d.basis === 'serving' && f.serving_g;
      var grams = useServing ? f.serving_g : 100, v = FD.scale(f, grams), b = FD.badge(f);
      var sl = f.serving_label || fmt(f.serving_g) + ' ' + per;
      var label = useServing ? (/\(\s*[\d.,]+\s*(g|ml)\s*\)\s*$/i.test(sl) ? sl : sl + ' (' + fmt(f.serving_g) + ' ' + per + ')') : '100 ' + per;
      var rows = NUTRIENTS.filter(function (n) { return v.nutrients[n[0]] != null; }).map(function (n) {
        return '<div class="status"><span>' + n[1] + '</span><span>' + amount(v.nutrients[n[0]], n[2]) + '</span></div>';
      }).join('');
      var src = FD.SOURCE_LABEL[f.source] || f.source;
      var units = DY.unitsFor(f), ui = d.unitIdx || 0, u = units[ui], qty = d.qty == null ? 1 : d.qty;
      return wrap(f.name,
        '<div class="row"><span class="badge ' + b.kind + '">' + b.text + '</span>' + (f.brand ? '<span class="small muted">' + esc(f.brand) + '</span>' : '') + '</div>' +
        '<h2>' + esc(DY.calmName(f.name)) + '</h2>' +
        (d.last ? '<p class="small muted">Last time: ' + esc(d.last) + '</p>' : '') +
        '<div class="amount"><div class="field"><label for="lg-q">Amount</label><input type="number" id="lg-q" inputmode="decimal" step="any" data-l="qty" value="' + qty + '"></div>' +
          '<div class="field"><span class="lab">Unit <span class="muted" id="lg-out">' + esc(gramsLine(f, qty, u)) + '</span></span><div class="chips2" role="group" aria-label="Unit">' + units.map(function (x, i) {
            return '<button type="button" data-a="lgunit" data-v="' + i + '" aria-pressed="' + (i === ui) + '">' + esc(x.label) + '</button>';
          }).join('') + '</div></div></div>' +
        '<div class="targets" id="lg-tiles" aria-live="polite">' + tiles(f, qty, u) + '</div>' +
        (d.pick ? '<button type="button" class="btn block" data-a="rcput">Add to ' + esc(d.pick.r.name || 'recipe') + '</button>'
          : slotChips(d.slot) + '<button type="button" class="btn block" data-a="logfood">Add to ' + esc(ctx.slotLabel(d.slot) + (d.date !== ctx.today() ? ', ' + ctx.dayName(d.date) : '')) + '</button>') +
        (f.recipe ? recipeFacts(f) : '') +
        '<details data-keep="facts"' + (d.facts ? ' open' : '') + '><summary>Nutrition facts</summary>' +
          (f.serving_g ? '<div class="seg" style="margin-top:8px">' + [['100', 'Per 100 ' + per], ['serving', 'Per serving']].map(function (o) { return '<button type="button" data-a="fdbasis" data-v="' + o[0] + '" aria-pressed="' + ((d.basis || '100') === o[0]) + '">' + o[1] + '</button>'; }).join('') + '</div>' : '') +
          '<p class="small muted">' + esc(label) + ': ' + fmt(v.kcal) + ' kcal · protein ' + fmt(v.protein_g, 1) + ' g · carbs ' + fmt(v.carbs_g, 1) + ' g · fat ' + fmt(v.fat_g, 1) + ' g</p>' +
          (f.energy_derived ? '<p class="small muted">Calories worked out from protein, carbs and fat (the source didn\'t list them).</p>' : (DY.atwaterNote(f) ? '<p class="small muted">' + esc(DY.atwaterNote(f).text) + '</p>' : '')) +
          (rows || '<p class="small muted">No vitamins or minerals listed for this food.</p>') +
          (f.servings && f.servings.some(function (s) { return realServing(s.label); }) ? '<p class="small muted">Servings: ' + f.servings.filter(function (s) { return realServing(s.label); }).map(function (s) { return esc(DY.servingLabel(s.label)) + ' = ' + fmt(s.g) + ' g'; }).join(' · ') + '</p>' : '') +
          '<p class="small muted">Source: ' + esc(src) + (f.source_id ? ' (FoodData Central #' + esc(f.source_id) + ')' : '') + (f.gtin ? ' · barcode ' + esc(f.gtin.replace(/^0+(?=\d{12})/, '')) : '') + '. ' +
            (/^usda/.test(f.source) ? 'USDA data: public domain.' : f.source === 'custom' ? 'Only you can see it.' : '') + '</p>' +
          (f.attribution ? '<p class="small muted">' + esc(f.attribution) + '</p>' : '') + '</details>' +
        (d.pick ? '' : f.recipe ? '<button type="button" class="btn ghost block" data-a="rcedit">Edit this recipe</button>' : f.source === 'custom' ? '<button type="button" class="btn ghost block" data-a="cfedit">Edit this food</button>'
          : (d.reporting ? reportForm() : '<div class="linkrow"><button type="button" class="link" data-a="fdreport">Report a problem</button><button type="button" class="link" data-a="cfcopy">Make my own copy</button></div>')) +
        (d.back ? '<button type="button" class="btn ghost block" data-a="fdback">Back to results</button>' : ''), ' tall');
    }
    /** What's in a recipe, under its amount: the finished weight and the ingredients. */
    function recipeFacts(f) {
      var row = (S.rows.customs || []).filter(function (r) { return r.id === f.rowId; })[0], rc = row && row.recipe;
      if (!rc) return '';
      return '<details data-keep="rcfacts"><summary>In this recipe (' + rc.items.length + ')</summary><div class="list">' + rc.items.map(function (it) {
        return '<div class="item"><span><span class="t">' + esc(DY.calmName(it.name)) + '</span><span class="s">' + esc(fmt(it.qty, it.qty % 1 ? 1 : 0) + ' ' + it.unit) + (it.unit === 'g' ? '' : ' (' + fmt(it.g) + ' g)') + '</span></span><span class="k">' + fmt(DY.amountsFor(it.per100, it.g).kcal) + ' kcal</span></div>';
      }).join('') + '</div><p class="small muted">Whole recipe ' + fmt(rc.cooked_g) + ' g ' + (rc.cooked_given ? 'when finished' : '(the ingredients\' weight; weigh the finished dish for a truer number)') + (rc.servings > 1 ? ' · ' + rc.servings + ' servings' : '') + '.</p></details>';
    }

    /* ---------- recipes (LOG-15) ---------- */
    function recipeView() {
      var sh = S.sheet, r = sh.r, t = RC.totals(r.items), cooked = r.cookedG > 0 ? r.cookedG : t.rawG, per = cooked > 0 ? 100 / cooked : 0;
      var numIn = function (id, k, label, hint, ph) { return '<div class="field"><label for="' + id + '">' + label + (hint ? ' <span class="muted">' + hint + '</span>' : '') + '</label><input type="number" id="' + id + '" inputmode="decimal" step="any" data-r="' + k + '" value="' + (r[k] == null ? '' : r[k]) + '"' + (ph ? ' placeholder="' + ph + '"' : '') + '></div>'; };
      var list = r.items.map(function (it, i) {
        return '<div class="item"><span><span class="t">' + esc(DY.calmName(it.name)) + '</span><span class="s">' + fmt(DY.amountsFor(it.per100, it.g).kcal) + ' kcal' + (it.unit === 'g' ? '' : ' · ' + fmt(it.g) + ' g') + '</span></span>' +
          '<span class="rcamt"><input type="number" inputmode="decimal" step="any" data-ri="' + i + '" value="' + it.qty + '" aria-label="Amount of ' + esc(it.name) + ' in ' + esc(it.unit) + '"><span class="small muted">' + esc(it.unit) + '</span>' +
          '<button type="button" class="link quietdanger" data-a="rcdel" data-v="' + i + '" aria-label="Remove ' + esc(it.name) + '">✕</button></span></div>';
      }).join('');
      return wrap(sh.r.id ? 'Edit recipe' : 'Create a recipe',
        '<div class="row"><h2>' + (sh.editing ? 'Edit recipe' : 'Create a recipe') + '</h2><button type="button" class="btn ghost sm" data-a="rccancel">Cancel</button></div>' +
        '<div class="field"><label for="rc-name">Name</label><input type="text" id="rc-name" data-r="name" maxlength="200" value="' + esc(r.name || '') + '" placeholder="e.g. Chickpea kale bowl"></div>' +
        '<span class="sec">Ingredients</span>' + (list ? '<div class="list">' + list + '</div>' : '<p class="small muted">Add what goes in, in raw or as-bought amounts.</p>') +
        '<button type="button" class="btn ghost block" data-a="rcadd">+ Add an ingredient</button>' +
        '<span class="sec">When it\'s done</span>' +
        '<div class="grid2">' + numIn('rc-w', 'cookedG', 'Finished weight', 'g', t.rawG ? fmt(t.rawG) : '') + numIn('rc-s', 'servings', 'Servings', 'optional', 'e.g. 6') + '</div>' +
        '<p class="small muted">Weigh the finished dish (take off the pot\'s weight). Cooking adds or loses water, not calories, so this is what makes "250 g of it" right. Blank uses the ingredients\' weight.</p>' +
        '<div class="card" id="rc-out" aria-live="polite">' + recipeOut(r) + '</div>' +
        (sh.err ? '<p class="small warn">' + esc(sh.err) + '</p>' : '') +
        '<button type="button" class="btn block" data-a="rcsave">Save recipe</button>' +
        (sh.editing ? '<button type="button" class="link quietdanger" data-a="rcdelete">Delete this recipe</button>' : ''), ' tall');
    }
    function recipeOut(r) {
      var t = RC.totals(r.items), cooked = r.cookedG > 0 ? r.cookedG : t.rawG;
      if (!t.rawG) return '<p class="small muted">Totals show here as you add ingredients.</p>';
      var line = function (lab, f) { return '<div class="rcline"><span class="small muted">' + lab + '</span><b>' + fmt(t.kcal * f) + ' kcal · P ' + fmt(t.protein_g * f) + ' g · C ' + fmt(t.carbs_g * f) + ' g · F ' + fmt(t.fat_g * f) + ' g</b></div>'; };
      return line('Whole recipe', 1) + (cooked > 0 ? line('Per 100 g', 100 / cooked) : '') + (r.servings > 1 ? line('Per serving (' + fmt(cooked / r.servings) + ' g)', 1 / r.servings) : '');
    }
    function openRecipe(r, extra) { S.sheet = Object.assign({ kind: 'recipe', r: r, err: '' }, extra); ctx.render(); }

    /** A serving worth listing: not blank, and not a plain unit (g, oz, ml, cup...) kept with a diary entry. */
    function realServing(label) { var l = DY.servingLabel(label); return l && !/^(g|oz|ml|fl oz|cup|tbsp|tsp)$/i.test(l); }
    function reportForm() {
      var d = S.sheet;
      return '<div class="card" style="display:grid;gap:8px"><b>What\'s wrong?</b><div class="chips2">' + ISSUES.map(function (i) { return '<button type="button" data-a="fdissue" data-v="' + i[0] + '" aria-pressed="' + (d.issue === i[0]) + '">' + i[1] + '</button>'; }).join('') + '</div>' +
        '<input type="text" id="fd-note" placeholder="Details (optional)" maxlength="500">' +
        '<button type="button" class="btn block" data-a="fdsend">Send report</button><p class="small muted">Reports are checked by hand. To fix it for yourself now, use "Make my own copy".</p></div>';
    }
    function openFood(id, back, ctxs) {
      if (/^custom:/.test(id)) {
        var row = (S.rows.customs || []).filter(function (r) { return 'custom:' + r.id === id; })[0];
        var cf = row ? L.foodOfCustom(row) : null, plain = cf && cf.recipe && !cf.serving_g;
        S.sheet = Object.assign({ kind: 'food', food: cf, basis: row && row.servings && row.servings.length && !plain ? 'serving' : '100', back: back || null, error: row ? '' : 'This food was deleted.' }, ctxs);
        startAtLast(S.sheet);
        if (plain && S.sheet.qty == null) { S.sheet.unitIdx = DY.unitsFor(cf).map(function (u) { return u.label; }).indexOf('g'); S.sheet.qty = 100; }
        ctx.render(); return;
      }
      S.sheet = Object.assign({ kind: 'food', food: null, basis: '100', back: back || null }, ctxs);
      ctx.render();
      FD.get(id).then(function (f) { if (S.sheet && S.sheet.kind === 'food') { S.sheet.food = f || null; if (!f) S.sheet.error = 'This food is no longer in the catalog.'; startAtLast(S.sheet); ctx.render(); } },
        function (e) { if (S.sheet) { S.sheet.error = 'Couldn\'t load this food: ' + (e && e.message); ctx.render(); } });
    }

    /* ---------- your own foods (LOG-8, FDB-5) ---------- */
    var LABELS = {};
    NUTRIENTS.forEach(function (n) { LABELS[n[0]] = n; });
    function val(v) { return v == null ? '' : esc(String(v)); }
    function customView() {
      var c = S.sheet, f = c.form, per = f.per === 'ml' ? 'ml' : 'g';
      var num = function (id, k, label, unit) { return '<div class="field"><label for="' + id + '">' + label + (unit ? ' <span class="muted">' + unit + '</span>' : '') + '</label><input type="number" id="' + id + '" inputmode="decimal" step="any" data-c="' + k + '" value="' + val(k.slice(0, 2) === 'n:' ? f.nutrients[k.slice(2)] : f[k]) + '"></div>'; };
      var extra = Object.keys(f.nutrients || {}).filter(function (k) { return L.LABEL_NUTRIENTS.indexOf(k) < 0 && f.nutrients[k] != null; }).length;
      return wrap(c.editing ? 'Edit food' : 'Create a food',
        '<div class="row"><h2>' + (c.editing ? 'Edit your food' : c.copyOf ? 'Your copy' : 'Create a food') + '</h2><button type="button" class="btn ghost sm" data-a="cfcancel">Cancel</button></div>' +
        (c.copyOf ? '<p class="small muted">A private copy of "' + esc(c.copyOf) + '". Fix what\'s wrong; only you see it, and it comes first when you search or scan.</p>' : '<p class="small muted">Copy the numbers from the Nutrition Facts label. Only you see this food.</p>') +
        '<div class="field"><label for="cf-name">Name</label><input type="text" id="cf-name" data-c="name" maxlength="200" value="' + val(f.name) + '" placeholder="e.g. Chocolate protein bar"></div>' +
        '<div class="grid2"><div class="field"><label for="cf-brand">Brand <span class="muted">optional</span></label><input type="text" id="cf-brand" data-c="brand" maxlength="200" value="' + val(f.brand) + '"></div>' +
        '<div class="field"><label for="cf-code">Barcode <span class="muted">optional</span></label><input type="text" id="cf-code" inputmode="numeric" data-c="barcode" maxlength="14" value="' + val(f.barcode) + '"></div></div>' +
        '<span class="sec">Per serving</span>' +
        '<div class="grid2"><div class="field"><label for="cf-sl">Serving <span class="muted">as on label</span></label><input type="text" id="cf-sl" data-c="servingLabel" maxlength="60" value="' + val(f.servingLabel) + '" placeholder="e.g. 1 bar, 2 tbsp"></div>' +
        num('cf-ss', 'servingSize', 'Serving size', per) + '</div>' +
        '<div class="seg">' + [['g', 'Grams (food)'], ['ml', 'Millilitres (drink)']].map(function (o) { return '<button type="button" data-a="cfper" data-v="' + o[0] + '" aria-pressed="' + (per === o[0]) + '">' + o[1] + '</button>'; }).join('') + '</div>' +
        '<div class="grid2">' + num('cf-k', 'kcal', 'Calories', '') + num('cf-p', 'protein_g', 'Protein', 'g') + num('cf-c', 'carbs_g', 'Total carbs', 'g') + num('cf-f', 'fat_g', 'Total fat', 'g') + '</div>' +
        '<p class="small muted" id="cf-check">' + esc(checkText(f)) + '</p>' +
        '<details' + (c.more ? ' open' : '') + '><summary>More from the label (optional)</summary><div class="grid2" style="margin-top:8px">' +
          L.LABEL_NUTRIENTS.map(function (k) { return num('cf-' + k, 'n:' + k, LABELS[k][1], LABELS[k][2]); }).join('') + '</div>' +
          (extra ? '<p class="small muted">Plus ' + extra + ' more nutrient' + (extra === 1 ? '' : 's') + ' kept from the original.</p>' : '') + '</details>' +
        '<button type="button" class="btn block" data-a="cfsave">' + (c.editing ? 'Save changes' : 'Save food') + '</button>' +
        (c.editing ? '<p class="center"><button type="button" class="link quietdanger" data-a="cfdelete">Delete this food</button></p><p class="small muted">Changes apply to future logs. Days you already logged keep their numbers.</p>' : ''), ' tall');
    }
    /** "Do the calories add up?" (4/4/9), said plainly; labels round, so only a big gap is mentioned. */
    function checkText(f) {
      var n = function (v) { return v === '' || v == null ? null : Number(v); };
      var c = L.energyCheck(n(f.kcal), n(f.protein_g), n(f.carbs_g), n(f.fat_g));
      if (!c) return 'Calories, protein, carbs and fat are needed; the rest is optional.';
      return c.off ? 'Check the numbers: protein × 4 + carbs × 4 + fat × 9 = ' + fmt(c.expected) + ' kcal, but the label says ' + fmt(Number(f.kcal)) + '. (Fiber and sugar alcohols can explain a small gap.)'
        : 'The calories add up (protein × 4 + carbs × 4 + fat × 9 ≈ ' + fmt(c.expected) + ').';
    }
    function blankForm(barcode) { return { name: '', brand: '', barcode: barcode || '', servingLabel: '', servingSize: null, per: 'g', kcal: null, protein_g: null, carbs_g: null, fat_g: null, nutrients: {} }; }
    function openCustom(form, extra) {
      var prev = S.sheet || {}, lc = logCtx();
      S.sheet = Object.assign({ kind: 'custom', form: form, slot: prev.slot || lc.slot, date: prev.date || lc.date, prev: prev }, extra || {});
      ctx.render();
    }

    /* ---------- saved meals (LOG-9) ---------- */
    function mealRow(m) {
        var t = L.mealTotals(m, 1);
        return '<button type="button" class="item food" data-a="meal" data-v="' + esc(m.id) + '"><span><span class="t">' + esc(m.name) + '</span><span class="s">' + m.items.length + ' item' + (m.items.length === 1 ? '' : 's') + ' · P ' + fmt(t.protein_g) + ' g · C ' + fmt(t.carbs_g) + ' g · F ' + fmt(t.fat_g) + ' g</span></span><span class="k">' + fmt(t.kcal) + '<small>kcal</small></span></button>';
    }
    function mealsHtml() {
      var list = (S.rows.meals || []).slice().sort(function (a, b) { return String(a.name).localeCompare(String(b.name)); });
      if (!list.length) return '<p class="small muted">No saved meals yet. On Today, log a meal once, then tap "Save as meal" under it.</p>';
      return '<div class="list">' + list.map(mealRow).join('') + '</div>';
    }
    var FACTORS = [[0.5, '½'], [1, '×1'], [1.5, '×1.5'], [2, '×2']];
    function mealView() {
      var m = S.sheet, meal = (S.rows.meals || []).filter(function (x) { return x.id === m.id; })[0];
      if (!meal) return wrap('Meal', '<h2>Meal deleted</h2><button type="button" class="btn ghost block" data-a="mealback">Back</button>');
      var fct = m.factor || 1, items = meal.items.map(function (it) { return L.scaleEntry(it, fct); }), t = DY.totals(items);
      return wrap(meal.name, '<h2>' + esc(meal.name) + '</h2>' +
        '<div class="seg">' + FACTORS.map(function (o) { return '<button type="button" data-a="mealfactor" data-v="' + o[0] + '" aria-pressed="' + (fct === o[0]) + '">' + o[1] + '</button>'; }).join('') + '</div>' +
        '<div class="list">' + items.map(function (e) { return '<div class="item"><span><span class="t">' + esc(e.name) + '</span><span class="s">' + esc(e.unit || 'Quick add') + '</span></span><span class="k">' + fmt(Number(e.kcal)) + '<small>kcal</small></span></div>'; }).join('') + '</div>' +
        '<p class="small muted">' + fmt(t.kcal) + ' kcal · P ' + fmt(t.protein_g) + ' g · C ' + fmt(t.carbs_g) + ' g · F ' + fmt(t.fat_g) + ' g</p>' +
        slotChips(m.slot) +
        '<button type="button" class="btn block" data-a="logmeal">Add to ' + esc(where()) + '</button>' +
        '<button type="button" class="btn ghost block" data-a="mealback">Back to meals</button>' +
        '<p class="center"><button type="button" class="link quietdanger" data-a="mealdelete">Delete this saved meal</button></p>', ' tall');
    }

    /* ---------- Scan ---------- */
    function scanView() {
      var s = S.sheet;
      return wrap('Scan a barcode',
        '<div class="row"><h2>Scan a barcode</h2><button type="button" class="btn ghost sm" data-a="scanstop">Cancel</button></div>' +
        (s.found === undefined ? '<div class="scanbox"><video id="fd-video" playsinline muted autoplay></video><i></i></div><p class="small muted center" id="fd-scanmsg">' + esc(s.msg || 'Starting the camera…') + '</p>'
          : notFound()), ' tall');
    }
    function notFound() {
      var s = S.sheet;
      if (s.looking) return '<div class="card"><b>Looking it up…</b><p class="small muted">Barcode ' + esc(s.code || '') + '</p></div>';
      return '<div class="card"><b>' + esc(s.reason || 'Not found') + '</b><p class="small muted">Barcode ' + esc(s.code || '') + (s.ms ? ' · read in ' + (s.ms / 1000).toFixed(1) + ' s' : '') + '</p>' +
        '<p class="small muted">Add it from the label once and it\'s yours: the next scan finds it, even offline.</p></div>' +
        (s.code && /^\d{8,14}$/.test(s.code) ? '<button type="button" class="btn block" data-a="cfscan">Create this food</button>' : '') +
        '<button type="button" class="btn ghost block" data-a="scan">Scan another</button><button type="button" class="btn ghost block" data-a="add">Search instead</button>';
    }
    function loadZxing() {
      if (root.ZXing) return Promise.resolve(root.ZXing);
      return new Promise(function (resolve, reject) {
        var t = doc.createElement('script'); t.src = 'js/vendor/zxing.min.js';
        t.onload = function () { resolve(root.ZXing); }; t.onerror = function () { reject(new Error('The barcode reader didn\'t load. Check your connection.')); };
        doc.head.appendChild(t);
      });
    }
    function startScan() {
      var log = logCtx();
      S.sheet = { kind: 'scan', msg: 'Starting the camera…', log: log };
      ctx.render();
      if (!(root.navigator.mediaDevices && root.navigator.mediaDevices.getUserMedia)) { setMsg('This browser can\'t use the camera here. Open Leanward in Safari (or from the Home Screen icon) over https.'); return; }
      loadZxing().then(function (Z) {
        var hints = new Map();
        hints.set(Z.DecodeHintType.POSSIBLE_FORMATS, [Z.BarcodeFormat.EAN_13, Z.BarcodeFormat.EAN_8, Z.BarcodeFormat.UPC_A, Z.BarcodeFormat.UPC_E]);
        reader = new Z.BrowserMultiFormatReader(hints, 150);
        var video = doc.getElementById('fd-video');
        if (!video || !S.sheet || S.sheet.kind !== 'scan') return;
        scanStart = Date.now();
        setMsg('Point the camera at the barcode. Hold it steady about a hand\'s width away.');
        return reader.decodeFromConstraints({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } } }, video, function (result) {
          if (!result || !S.sheet || S.sheet.kind !== 'scan' || S.sheet.found !== undefined) return;
          var ms = Date.now() - scanStart, code = result.getText();
          stopCamera();
          S.sheet.found = null; S.sheet.code = code; S.sheet.ms = ms; S.sheet.reason = 'Looking it up…'; S.sheet.looking = true;
          ctx.render();
          var mine = L.customByBarcode(S.rows.customs, code);
          if (mine) { S.sheet = Object.assign({ kind: 'food', food: mine, basis: 'serving', scanMs: ms }, S.sheet.log, { via: 'barcode' }); startAtLast(S.sheet); ctx.render(); ctx.toast('Your food · read in ' + (ms / 1000).toFixed(1) + ' s'); return; }
          FD.byBarcode(code).then(function (r) {
            if (!S.sheet || S.sheet.kind !== 'scan') return;
            if (r.food) { S.sheet = Object.assign({ kind: 'food', food: r.food, basis: '100', scanMs: ms }, S.sheet.log, { via: 'barcode' }); startAtLast(S.sheet); ctx.render(); ctx.toast('Read in ' + (ms / 1000).toFixed(1) + ' s' + (r.source === 'off' ? ' · from Open Food Facts' : '')); return; }
            S.sheet.reason = r.reason; S.sheet.looking = false; ctx.render();
          }, function (e) { if (S.sheet) { S.sheet.looking = false; S.sheet.reason = root.navigator.onLine === false ? 'You\'re offline. Looking up a barcode needs a connection.' : 'Lookup failed: ' + (e && e.message); ctx.render(); } });
        });
      }).catch(function (e) {
        var denied = e && (e.name === 'NotAllowedError' || /permission|denied/i.test(String(e.message)));
        setMsg(denied ? 'Leanward needs camera access to scan. Allow it in Settings → Safari → Camera (or the prompt), then try again.' : (e && e.message) || 'The camera didn\'t start.');
      });
    }
    function setMsg(m) { if (S.sheet) S.sheet.msg = m; var el = doc.getElementById('fd-scanmsg'); if (el) el.textContent = m; }
    function stopCamera() { try { if (reader) reader.reset(); } catch (e) { /* already stopped */ } reader = null; }

    /* ---------- Paste a list (LOG-16) ----------
     * Step 1: a text box. Step 2: every line matched like a search and shown for review; nothing is logged
     * until Log all. The pasted text stays on the phone; each line's food name is searched as if typed. */
    var fullFoods = {};
    function fullFood(f) {
      // Catalog search rows lack servings and nutrients: load the full food once (Open Food Facts and your own foods are whole).
      if (!f || f.source === 'off' || f.source === 'custom' || /^custom:/.test(String(f.id)) || f.servings && f.nutrients && Object.keys(f.nutrients).length) return Promise.resolve(f);
      if (fullFoods[f.id]) return Promise.resolve(fullFoods[f.id]);
      return FD.get(f.id).then(function (x) { if (x) fullFoods[f.id] = x; return x || f; }, function () { return f; });
    }
    function pasteRow(line) { return { text: line.text, name: line.name, amount: line.amount, opts: [], pick: null, food: null, qty: null, unitIdx: 0, status: 'matching' }; }
    /** Puts a food on a row, with the pasted amount in the food's own unit, or grams to fill in. */
    function pastePick(row, i) {
      row.pick = i; row.open = false;
      if (i < 0) { row.food = null; return Promise.resolve(); }
      var picked = row.opts[i];
      return fullFood(picked).then(function (f) {
        if (row.opts[row.pick] !== picked) return;
        row.food = f;
        var a = P.amountFor(f, row.amount), labels = DY.unitsFor(f).map(function (u) { return u.label; });
        if (a) { row.qty = a.qty; row.unitIdx = a.unitIdx; row.need = false; }
        else { row.unitIdx = Math.max(0, labels.indexOf(f.per === 'ml' ? 'ml' : 'g')); row.qty = null; row.need = true; }
      });
    }
    function pasteMatch(sh, row) {
      row.status = 'matching';
      var seen = {}, opts = [], add = function (f) { if (f && !seen[f.id]) { seen[f.id] = 1; opts.push(f); } };
      DY.matchLogged(S.rows.diary, row.name, 3).forEach(function (e) { add(DY.foodOfEntry(e)); });
      L.matchCustom(S.rows.customs, row.name).slice(0, 3).forEach(add);
      var online = root.navigator.onLine !== false;
      return (online ? FD.search(row.name, 6).catch(function () { return []; }) : Promise.resolve([])).then(function (rows) {
        (rows || []).forEach(add);
        row.opts = opts.slice(0, 8);
        row.status = row.opts.length ? 'done' : 'none';
        return row.opts.length ? pastePick(row, 0) : null;
      }).then(function () { if (S.sheet === sh) ctx.render(); });
    }
    function pasteMatchAll(sh) {
      var queue = sh.rows.slice(), running = 0;
      return new Promise(function (resolve) {
        function next() {
          if (!queue.length && !running) return resolve();
          while (running < 3 && queue.length) {
            running++;
            pasteMatch(sh, queue.shift()).catch(function () { return null; }).then(function () { running--; next(); });
          }
        }
        next();
      });
    }
    function rowReady(r) { return r.pick != null && r.pick >= 0 && r.food && r.qty > 0; }
    function rowAmounts(r) { var u = DY.unitsFor(r.food)[r.unitIdx || 0]; return DY.amountsFor(r.food, r.qty * u.g); }
    function pasteTotals(sh) {
      var t = { kcal: 0, protein_g: 0, n: 0 };
      sh.rows.forEach(function (r) { if (rowReady(r)) { var a = rowAmounts(r); t.kcal += a.kcal; t.protein_g += a.protein_g; t.n++; } });
      return t;
    }
    function pasteRowHtml(r, i) {
      var head = '<span class="small muted">' + esc(r.text) + '</span>';
      if (r.status === 'matching') return '<div class="card pasterow">' + head + '<p class="small muted">Finding a match…</p></div>';
      if (r.pick === -1) return '<div class="card pasterow skipped">' + head + '<div class="row"><span class="small">Skipped</span><button type="button" class="link" data-a="pasteunskip" data-v="' + i + '">Undo</button></div></div>';
      var f = r.food, body;
      if (!f) {
        body = '<p class="small"><b>Not found.</b> <span class="muted">Try Open Food Facts, or create it from the label.</span></p>';
      } else {
        var units = DY.unitsFor(f), b = FD.badge(f), kc = rowReady(r) ? fmt(rowAmounts(r).kcal) + ' kcal' : '';
        body = '<div class="row"><span><b>' + esc(DY.calmName(f.name)) + '</b>' + (f.brand ? ' <span class="small muted">' + esc(f.brand) + '</span>' : '') + '</span><span class="badge ' + b.kind + '">' + b.text + '</span></div>' +
          '<div class="pamt"><input type="number" inputmode="decimal" step="any" data-pq="' + i + '" aria-label="Amount for ' + esc(r.name) + '" value="' + (r.qty == null ? '' : r.qty) + '" placeholder="Amount">' +
          '<select data-pu="' + i + '" aria-label="Unit">' + units.map(function (u, k) { return '<option value="' + k + '"' + (k === (r.unitIdx || 0) ? ' selected' : '') + '>' + esc(u.label) + '</option>'; }).join('') + '</select>' +
          '<span class="small" id="pk-' + i + '">' + kc + '</span></div>' +
          (r.need ? '<p class="small warn">' + (r.amount ? 'Enter this amount in ' + esc(units[r.unitIdx || 0].label) + ' (this food has no "' + esc(r.amount.unit === 'count' ? 'each' : r.amount.unit) + '").' : 'How much? Enter an amount.') + '</p>' : '');
      }
      var others = r.open ? '<div class="list">' + r.opts.map(function (o, k) {
        return '<button type="button" class="item food" data-a="pastepick" data-v="' + i + ':' + k + '" aria-pressed="' + (k === r.pick) + '"><span><span class="t">' + esc(DY.calmName(o.name)) + '</span><span class="s">' + (o.brand ? esc(o.brand) + ' · ' : '') + fmt(Number(o.kcal)) + ' kcal per 100 ' + (o.per === 'ml' ? 'ml' : 'g') + '</span></span><span class="badge ' + FD.badge(o).kind + '">' + FD.badge(o).text + '</span></button>';
      }).join('') + '</div>' +
        (r.online === 'loading' ? '<p class="small muted">Searching Open Food Facts…</p>' : r.online === 'none' ? '<p class="small muted">Open Food Facts has nothing for "' + esc(r.name) + '" either.</p>' : r.online === 'error' ? '<p class="small warn">Open Food Facts didn\'t answer. Try again.</p>' : '') +
        '<div class="actions"><button type="button" class="btn ghost sm" data-a="pasteonline" data-v="' + i + '">Search online</button><button type="button" class="btn ghost sm" data-a="pastecreate" data-v="' + i + '">Create a food</button><button type="button" class="btn ghost sm" data-a="pasteskip" data-v="' + i + '">Skip this line</button></div>' : '';
      var change = '<button type="button" class="link" data-a="pastechange" data-v="' + i + '">' + (r.open ? 'Done' : f ? 'Change' : 'Options') + '</button>';
      return '<div class="card pasterow">' + '<div class="row">' + head + change + '</div>' + body + others + '</div>';
    }
    function logLabel(n, of) { return n === of || !n ? 'Log all' : 'Log ' + n + ' of ' + of; }
    function pasteView() {
      var sh = S.sheet;
      if (sh.step === 'input') {
        return wrap('Paste a list', '<div class="row"><h2>Paste a list</h2><button type="button" class="btn ghost sm" data-a="pasteback">Back</button></div>' +
          '<p class="small muted">Paste foods with amounts, one per line: a list from a chat, a recipe or a table. For example "Thin pizza crust 150 g". You\'ll check every match before anything is logged.</p>' +
          '<textarea id="paste-text" rows="10" aria-label="Pasted list" placeholder="Thin pizza crust 150 g&#10;Pizza sauce 43 g&#10;Mozzarella cheese 50 g">' + esc(sh.text || '') + '</textarea>' +
          (sh.error ? '<p class="small warn">' + esc(sh.error) + '</p>' : '') +
          '<button type="button" class="btn block" data-a="pasteread">Read the list</button>' +
          '<p class="small muted">The text stays on your phone. Each food name is searched as if you typed it.</p>', ' tall');
      }
      var t = pasteTotals(sh), waiting = sh.rows.some(function (r) { return r.status === 'matching'; });
      var dishes = (sh.dishLines || []).map(function (d, k) {
        return '<div class="row"><span class="small">Read as the dish\'s name: <b>' + esc(d.name) + '</b></span><button type="button" class="link" data-a="pastedishfood" data-v="' + k + '">Log it as a food instead</button></div>';
      }).join('');
      var included = sh.rows.filter(function (r) { return r.pick !== -1; }).length;
      return wrap('Check the list', '<div class="row"><h2>Check the list</h2><button type="button" class="btn ghost sm" data-a="pasteedit">Edit the text</button></div>' +
        dishes + (sh.truncated ? '<p class="small warn">Only the first ' + P.MAX_LINES + ' foods were read.</p>' : '') +
        sh.rows.map(pasteRowHtml).join('') +
        '<div class="card"><div class="row"><span class="small muted">' + t.n + ' of ' + included + ' ready' + (waiting ? ' · still matching…' : '') + '</span><b id="paste-total">' + fmt(t.kcal) + ' kcal · P ' + fmt(t.protein_g) + ' g</b></div></div>' +
        slotChips(sh.slot) +
        '<button type="button" class="opt" role="checkbox" data-a="pastemeal" aria-checked="' + !!sh.saveMeal + '"><b>Also save as a meal</b><span>Log it again in one tap from Meals.</span></button>' +
        (sh.saveMeal ? '<div class="field"><label for="paste-meal">Meal name</label><input type="text" id="paste-meal" data-pm="1" maxlength="200" value="' + esc(sh.mealName || '') + '"></div>' : '') +
        '<button type="button" class="btn block" data-a="pastelog" id="paste-log"' + (t.n ? '' : ' disabled') + '>' + logLabel(t.n, included) + '</button>' +
        (t.n && t.n < included ? '<p class="small muted center">Lines without a food or an amount aren\'t logged.</p>' : ''), ' tall');
    }

    /* ---------- wiring ---------- */
    /** Where new entries go: the sheet's slot and date, or by time of day today. */
    function logCtx() {
      var sh = S.sheet || {};
      if (sh.slot && sh.date) return { slot: sh.slot, date: sh.date };
      if (sh.log) return sh.log;
      var now = new Date();
      return { slot: DY.slotForTime(now.getHours() * 60 + now.getMinutes()), date: ctx.today() };
    }
    function openAdd(slot, date, q) {
      stopCamera();
      var lc = logCtx();
      S.sheet = { kind: 'add', q: q || '', results: [], tab: 'foods', qa: {}, slot: slot || lc.slot, date: date || lc.date };
      ctx.render(); focusSearch();
    }
    var actions = {
      add: function () { var now = new Date(); S.sheet = false; openAdd(DY.slotForTime(now.getHours() * 60 + now.getMinutes()), S.tab === 'home' && S.diaryDate ? S.diaryDate : ctx.today()); },
      addto: function (slot) { var now = new Date(); S.sheet = false; openAdd(slot || DY.slotForTime(now.getHours() * 60 + now.getMinutes()), S.tab === 'home' && S.diaryDate ? S.diaryDate : ctx.today()); },
      addmeals: function () { var now = new Date(); S.sheet = false; openAdd(DY.slotForTime(now.getHours() * 60 + now.getMinutes()), S.tab === 'home' && S.diaryDate ? S.diaryDate : ctx.today()); S.sheet.tab = 'meals'; ctx.render(); },
      addquick: function () { var now = new Date(); S.sheet = false; openAdd(DY.slotForTime(now.getHours() * 60 + now.getMinutes()), S.tab === 'home' && S.diaryDate ? S.diaryDate : ctx.today()); S.sheet.tab = 'quick'; ctx.render(); },
      addtab: function (v) { S.sheet.tab = v; ctx.render(); if (v === 'foods') focusSearch(); },
      food: function (id) { var a = S.sheet, back = a && a.kind === 'add' ? { q: a.q, results: a.results, online: a.online } : null; openFood(id, back, { slot: a.slot, date: a.date, via: 'search', pick: a.pick || null }); },
      recent: function (id) {
        var a = S.sheet, e = (S.rows.diary || []).filter(function (x) { return x.id === id; })[0], f = e && DY.foodOfEntry(e);
        if (!f) return;
        var o = {}; o[e.food_ref] = e;
        var l = DY.lastAmount(f, null, o) || { qty: 1, unitIdx: 0, text: '' };
        S.sheet = { kind: 'food', food: f, basis: '100', back: a.q ? { q: a.q, results: a.results || [], online: a.online } : { q: '', results: [] }, slot: a.slot, date: a.date, via: a.q ? 'search' : 'recent', qty: l.qty, unitIdx: l.unitIdx, last: l.text || null, pick: a.pick || null };
        ctx.render();
      },
      fdback: function () { var b = S.sheet.back, sh = S.sheet; S.sheet = { kind: 'add', q: b.q, results: b.results, online: b.online, tab: 'foods', qa: {}, slot: sh.slot, date: sh.date, pick: sh.pick || null }; ctx.render(); },
      fdbasis: function (v) { S.sheet.basis = v; S.sheet.facts = true; ctx.render(); },
      lgunit: function (v) { S.sheet.unitIdx = Number(v); ctx.render(); },
      slotpick: function (v) { if (S.sheet) { S.sheet.slot = v; ctx.render(); } },
      fdreport: function () { S.sheet.reporting = true; ctx.render(); },
      fdissue: function (v) { S.sheet.issue = v; ctx.render(); },
      fdsend: function () {
        var d = S.sheet, f = d.food, note = (doc.getElementById('fd-note') || {}).value || '';
        if (!d.issue) { ctx.toast('Choose what\'s wrong'); return; }
        var src = f.source === 'off' ? 'off' : f.source === 'custom' ? 'custom' : 'usda';
        ctx.save([['lw_food_reports', { id: root.LW.model.newId(), food_source: src, food_ref: String(f.id).slice(0, 64), issue: d.issue, note: note.trim().slice(0, 1000) || null }]])
          .then(function () { d.reporting = false; d.issue = null; ctx.toast('Thanks, report sent'); ctx.render(); }, function (e) { ctx.toast('Couldn\'t save the report: ' + (e && e.message)); });
      },
      logfood: function () {
        var d = S.sheet, f = d.food, units = DY.unitsFor(f), u = units[d.unitIdx || 0], qty = d.qty == null ? 1 : d.qty;
        if (!(qty > 0)) { ctx.toast('Enter an amount above zero'); return; }
        var e = DY.entryFromFood({ food: f, qty: qty, unit: u, date: d.date || ctx.today(), slot: d.slot || 'snacks', via: d.via || 'search' });
        ctx.save([['lw_diary_entries', e]]).then(function () { S.sheet = false; ctx.toast('Added to ' + ctx.slotLabel(e.slot)); ctx.render(); }, function (err) { ctx.toast('Couldn\'t save: ' + (err && err.message)); });
      },
      qadd: function () {
        var a = S.sheet, q = a.qa;
        if (!(q.kcal >= 0) || q.kcal === null) { ctx.toast('Enter the calories'); return; }
        var e;
        try { e = DY.quickAdd({ kcal: q.kcal, protein_g: q.protein_g, carbs_g: q.carbs_g, fat_g: q.fat_g, label: q.label, date: a.date, slot: a.slot }); }
        catch (err) { ctx.toast(err.message); return; }
        ctx.save([['lw_diary_entries', e]]).then(function () { S.sheet = false; ctx.toast('Added to ' + ctx.slotLabel(e.slot)); ctx.render(); });
      },
      pasteopen: function () { var a = S.sheet || {}, lc = logCtx(); S.sheet = { kind: 'paste', step: 'input', text: '', slot: a.slot || lc.slot, date: a.date || lc.date, rows: [] }; ctx.render(); var t = doc.getElementById('paste-text'); if (t) t.focus(); },
      pasteback: function () { var sh = S.sheet; openAdd(sh.slot, sh.date); },
      pasteedit: function () { S.sheet.step = 'input'; S.sheet.error = ''; ctx.render(); },
      pasteread: function () {
        var sh = S.sheet, box = doc.getElementById('paste-text');
        sh.text = box ? box.value : sh.text || '';
        var r = P.read(sh.text);
        if (!r.lines.length) { sh.error = r.dishes.length ? 'Only a dish name was found. Paste its ingredients too, one per line.' : 'No foods found. Put one food per line, with its amount (e.g. "Oats 40 g").'; ctx.render(); return; }
        sh.step = 'review'; sh.error = ''; sh.truncated = r.truncated;
        sh.rows = r.lines.map(pasteRow);
        sh.dishLines = r.dishLines;
        sh.mealName = sh.mealName || r.dishes[0] || '';
        ctx.render(); root.scrollTo(0, 0);
        pasteMatchAll(sh).then(function () { if (S.sheet === sh) ctx.render(); });
      },
      pastechange: function (v) { var r = S.sheet.rows[Number(v)]; r.open = !r.open; ctx.render(); },
      pastepick: function (v) { var sh = S.sheet, p = v.split(':'), r = sh.rows[Number(p[0])]; pastePick(r, Number(p[1])).then(function () { if (S.sheet === sh) ctx.render(); }); },
      pasteskip: function (v) { var r = S.sheet.rows[Number(v)]; r.pick = -1; r.food = null; r.open = false; ctx.render(); },
      pasteunskip: function (v) { var sh = S.sheet, r = sh.rows[Number(v)]; r.pick = null; if (r.opts.length) pastePick(r, 0).then(function () { if (S.sheet === sh) ctx.render(); }); else ctx.render(); },
      pasteonline: function (v) {
        var sh = S.sheet, r = sh.rows[Number(v)];
        if (root.navigator.onLine === false) { ctx.toast('You\'re offline. Searching online needs a connection.'); return; }
        r.online = 'loading'; ctx.render();
        FD.offSearch(r.name).then(function (rows) {
          var have = {}; r.opts.forEach(function (o) { have[o.id] = 1; });
          var add = (rows || []).filter(function (o) { return !have[o.id]; }).slice(0, 6);
          r.opts = r.opts.concat(add); r.online = add.length ? 'done' : 'none';
          if (add.length && !r.food && r.pick !== -1) { r.status = 'done'; return pastePick(r, r.opts.length - add.length).then(function () { r.open = true; }); }
        }, function () { r.online = 'error'; }).then(function () { if (S.sheet === sh) ctx.render(); });
      },
      pastecreate: function (v) { var i = Number(v), f = blankForm(); f.name = S.sheet.rows[i].name; openCustom(f, { fromPaste: i }); },
      pastedishfood: function (v) {
        var sh = S.sheet, k = Number(v), d = sh.dishLines[k], row = pasteRow(d);
        sh.dishLines.splice(k, 1); sh.rows.unshift(row);
        if (sh.mealName === d.name) sh.mealName = '';
        ctx.render(); pasteMatch(sh, row);
      },
      pastemeal: function () { var sh = S.sheet; sh.saveMeal = !sh.saveMeal; if (sh.saveMeal && !sh.mealName) sh.mealName = 'Pasted meal'; ctx.render(); },
      pastelog: function () {
        var sh = S.sheet, ready = sh.rows.filter(rowReady), rows, meal = null;
        if (!ready.length) { ctx.toast('Nothing ready to log yet'); return; }
        var entries = ready.map(function (r) { return DY.entryFromFood({ food: r.food, qty: r.qty, unit: DY.unitsFor(r.food)[r.unitIdx || 0], date: sh.date, slot: sh.slot, via: 'paste' }); });
        if (sh.saveMeal) { try { meal = L.mealFromEntries(sh.mealName, entries); } catch (e) { ctx.toast(e.message); return; } }
        rows = entries.map(function (e) { return ['lw_diary_entries', e]; });
        if (meal) rows.push(['lw_saved_meals', meal]);
        ctx.save(rows).then(function () {
          S.sheet = false;
          ctx.toast('Added ' + entries.length + ' food' + (entries.length === 1 ? '' : 's') + ' to ' + ctx.slotLabel(sh.slot) + (meal ? ' · saved "' + meal.name + '"' : ''));
          ctx.render();
        }, function (e) { ctx.toast('Couldn\'t save: ' + (e && e.message)); });
      },
      cfnew: function () { var q = S.sheet && S.sheet.kind === 'add' ? S.sheet.q.trim() : ''; var f = blankForm(); f.name = q; openCustom(f); },
      cfscan: function () { var s = S.sheet, f = blankForm(s.code); S.sheet = Object.assign({}, s, s.log); openCustom(f); },
      cfcopy: function () { var d = S.sheet, f = L.labelOf(d.food); f.id = null; openCustom(f, { copyOf: d.food.name + (d.food.brand ? ' · ' + d.food.brand : '') }); },
      cfedit: function () { var d = S.sheet; openCustom(L.labelOf(d.food), { editing: d.food.rowId }); },
      cfper: function (v) { S.sheet.form.per = v; ctx.render(); },
      cfcancel: function () { var p = S.sheet.prev; S.sheet = p && p.kind ? p : false; if (!S.sheet) { openAdd(); return; } ctx.render(); },
      cfsave: function () {
        var c = S.sheet, row, old = c.editing && (S.rows.customs || []).filter(function (r) { return r.id === c.editing; })[0];
        var form = Object.assign({}, c.form, { id: c.editing || null });
        try { row = L.fromLabel(form); } catch (e) { ctx.toast(e.message); return; }
        if (old) row = Object.assign({}, old, row);
        ctx.save([['lw_custom_foods', row]]).then(function () {
          if (c.fromPaste != null && c.prev && c.prev.kind === 'paste') {
            // Back to the pasted list, with the new food on the line it was made for.
            var ps = c.prev, pr = ps.rows[c.fromPaste], cf = L.foodOfCustom(row);
            pr.opts = [cf].concat(pr.opts.filter(function (o) { return o.id !== cf.id; })); pr.status = 'done';
            S.sheet = ps;
            pastePick(pr, 0).then(function () { ctx.toast('Food created'); ctx.render(); });
            return;
          }
          S.sheet = { kind: 'food', food: L.foodOfCustom(row), basis: 'serving', slot: c.slot, date: c.date, via: c.form.barcode ? 'barcode' : 'search', back: { q: '', results: [] } };
          ctx.toast(old ? 'Saved' : 'Food created'); ctx.render();
        }, function (e) { ctx.toast('Couldn\'t save: ' + (e && e.message)); });
      },
      cfdelete: function () {
        var c = S.sheet;
        if (!root.confirm('Delete this food? Days you already logged keep it.')) return;
        ctx.remove('lw_custom_foods', c.editing).then(function () { ctx.toast('Food deleted'); openAdd(c.slot, c.date); });
      },
      rcnew: function () { var a = S.sheet || {}; openRecipe({ id: null, name: a.kind === 'add' ? a.q.trim() : '', items: [], cookedG: null, servings: null }, { slot: a.slot, date: a.date }); },
      rcedit: function () {
        var d = S.sheet, row = (S.rows.customs || []).filter(function (r) { return r.id === d.food.rowId; })[0];
        if (row) openRecipe(RC.editState(row), { editing: row.id, slot: d.slot, date: d.date });
      },
      rcadd: function () { var sh = S.sheet; S.sheet = { kind: 'add', q: '', results: [], tab: 'foods', qa: {}, slot: sh.slot, date: sh.date, pick: sh }; ctx.render(); focusSearch(); },
      rcback: function () { S.sheet = S.sheet.pick; ctx.render(); },
      rcput: function () {
        var d = S.sheet, units = DY.unitsFor(d.food), u = units[d.unitIdx || 0], it;
        try { it = RC.ingredientOf(d.food, d.qty == null ? 1 : d.qty, u); } catch (e) { ctx.toast(e.message); return; }
        var rs = d.pick; rs.r.items = rs.r.items.concat([it]); rs.err = '';
        S.sheet = rs; ctx.toast('Added ' + DY.calmName(it.name)); ctx.render();
      },
      rcdel: function (i) { var sh = S.sheet; sh.r.items = sh.r.items.filter(function (x, j) { return j !== Number(i); }); ctx.render(); },
      rccancel: function () {
        var sh = S.sheet;
        if (sh.r.items.length && !sh.editing && !root.confirm('Discard this recipe?')) return;
        S.sheet = false; openAdd(sh.slot, sh.date);
      },
      rcsave: function () {
        var sh = S.sheet, b, old = sh.editing && (S.rows.customs || []).filter(function (r) { return r.id === sh.editing; })[0];
        try { b = RC.build(sh.r, new Date().toISOString()); } catch (e) { sh.err = e.message; ctx.render(); return; }
        var row = old ? Object.assign({}, old, b.row) : b.row;
        ctx.save([['lw_custom_foods', row]]).then(function () {
          ctx.toast(old ? 'Recipe saved' : 'Recipe created'); S.sheet = { kind: 'add', q: '', results: [], tab: 'foods', qa: {}, slot: sh.slot, date: sh.date };
          openFood('custom:' + row.id, { q: '', results: [] }, { slot: sh.slot, date: sh.date, via: 'search' });
        }, function (e) { sh.err = 'Couldn\'t save: ' + (e && e.message); ctx.render(); });
      },
      rcdelete: function () {
        var sh = S.sheet;
        if (!root.confirm('Delete this recipe? Days you already logged keep it.')) return;
        ctx.remove('lw_custom_foods', sh.editing).then(function () { ctx.toast('Recipe deleted'); openAdd(sh.slot, sh.date); });
      },
      meal: function (id) { var a = S.sheet; S.sheet = { kind: 'meal', id: id, factor: 1, slot: a.slot, date: a.date }; ctx.render(); },
      mealfactor: function (v) { S.sheet.factor = Number(v); ctx.render(); },
      mealback: function () { var m = S.sheet; S.sheet = { kind: 'add', q: '', results: [], tab: 'meals', qa: {}, slot: m.slot, date: m.date }; ctx.render(); },
      logmeal: function () {
        var m = S.sheet, meal = (S.rows.meals || []).filter(function (x) { return x.id === m.id; })[0];
        if (!meal) return;
        var rows = L.entriesFromMeal(meal, m.factor || 1, m.date, m.slot).map(function (e) { return ['lw_diary_entries', e]; });
        ctx.save(rows).then(function () { S.sheet = false; ctx.toast(meal.name + ' added to ' + ctx.slotLabel(m.slot)); ctx.render(); });
      },
      mealdelete: function () {
        var m = S.sheet;
        if (!root.confirm('Delete this saved meal? Food you already logged stays.')) return;
        ctx.remove('lw_saved_meals', m.id).then(function () { ctx.toast('Meal deleted'); actions.mealback(); });
      },
      offsearch: function () {
        var a = S.sheet, q = a.q.trim();
        if (q.length < 2) return;
        if (root.navigator.onLine === false) { ctx.toast('You\'re offline. Searching online needs a connection.'); return; }
        a.online = { q: q, loading: true, results: [] }; paint();
        var mine = a.online;
        root.setTimeout(function () { if (S.sheet === a && a.online === mine && mine.loading) { mine.slow = true; paint(); } }, 4000);
        FD.offSearch(q).then(function (rows) {
          if (!S.sheet || S.sheet.kind !== 'add' || !a.online || a.online.q !== q) return;
          a.online = { q: q, results: rows }; paint();
        }, function (e) {
          if (!S.sheet || !a.online || a.online.q !== q) return;
          a.online = { q: q, results: [], error: (e && e.message) || 'Open Food Facts didn\'t answer. Try again.' }; paint();
        });
      },
      scan: function () { stopCamera(); startScan(); },
      scanstop: function () { var l = S.sheet && S.sheet.log; stopCamera(); S.sheet = false; openAdd(l && l.slot, l && l.date); }
    };
    function focusSearch() { root.setTimeout(function () { var i = doc.getElementById('fd-q'); if (i) i.focus(); }, 50); }

    function onInput(el) {
      var sh = S.sheet;
      if (!sh) return false;
      if (el.dataset.c && sh.kind === 'custom') {
        var k = el.dataset.c, f = sh.form, text = { name: 1, brand: 1, barcode: 1, servingLabel: 1 };
        var v2 = text[k] ? el.value : (el.value.trim() === '' ? null : Number(el.value));
        if (k.slice(0, 2) === 'n:') { f.nutrients[k.slice(2)] = v2; sh.more = true; } else f[k] = v2;
        var chk = doc.getElementById('cf-check');
        if (chk) chk.textContent = checkText(f);
        return true;
      }
      if (sh.kind === 'recipe' && (el.dataset.r || el.dataset.ri != null)) {
        var raw = el.value.trim();
        if (el.dataset.r === 'name') sh.r.name = el.value;
        else if (el.dataset.r) sh.r[el.dataset.r] = raw === '' ? null : Number(raw);
        else { var i = Number(el.dataset.ri), q2 = Number(raw); if (raw !== '' && q2 > 0) sh.r.items[i] = RC.withQty(sh.r.items[i], q2); }
        var out2 = doc.getElementById('rc-out');
        if (out2) out2.innerHTML = recipeOut(sh.r);
        return true;
      }
      if (el.dataset.q) { var v = el.value.trim(); sh.qa[el.dataset.q] = el.dataset.q === 'label' ? el.value : (v === '' ? null : Number(v)); return true; }
      if (sh.kind === 'paste' && (el.dataset.pq != null || el.dataset.pu != null || el.dataset.pm)) {
        if (el.dataset.pm) { sh.mealName = el.value; return true; }
        var pr = sh.rows[Number(el.dataset.pq != null ? el.dataset.pq : el.dataset.pu)];
        if (el.dataset.pu != null) { pr.unitIdx = Number(el.value); pr.need = false; ctx.render(); return true; }
        pr.qty = el.value.trim() === '' ? null : Number(el.value); pr.need = !(pr.qty > 0);
        var pk = doc.getElementById('pk-' + el.dataset.pq), pt = doc.getElementById('paste-total'), tt = pasteTotals(sh);
        if (pk) pk.textContent = rowReady(pr) ? fmt(rowAmounts(pr).kcal) + ' kcal' : '';
        if (pt) pt.textContent = fmt(tt.kcal) + ' kcal · P ' + fmt(tt.protein_g) + ' g';
        var pl = doc.getElementById('paste-log');
        if (pl) { pl.textContent = logLabel(tt.n, sh.rows.filter(function (r) { return r.pick !== -1; }).length); pl.disabled = !tt.n; }
        return true;
      }
      if (el.dataset.l === 'qty' && sh.kind === 'food') {
        sh.qty = el.value.trim() === '' ? null : Number(el.value);
        var units = DY.unitsFor(sh.food), u = units[sh.unitIdx || 0], q = sh.qty == null ? 0 : sh.qty;
        var box = doc.getElementById('lg-tiles'), out = doc.getElementById('lg-out');
        if (box) box.innerHTML = tiles(sh.food, q, u);
        if (out) out.textContent = gramsLine(sh.food, q, u);
        return true;
      }
      if (el.id !== 'fd-q' || sh.kind !== 'add') return false;
      S.sheet.q = el.value;
      root.clearTimeout(timer); root.clearTimeout(autoTimer);
      if (el.value.trim().length < 2) { S.sheet.results = []; seq++; paint(); return true; }
      timer = root.setTimeout(runSearch, 250);
      return true;
    }
    function sheetView() {
      var k = S.sheet && S.sheet.kind;
      return k === 'add' ? addView() : k === 'paste' ? pasteView() : k === 'food' ? detailView() : k === 'scan' ? scanView() : k === 'custom' ? customView() : k === 'meal' ? mealView() : k === 'recipe' ? recipeView() : null;
    }
    return { actions: actions, onInput: onInput, sheetView: sheetView, stop: stopCamera };
  }

  root.LW.foodui = { create: create, NUTRIENTS: NUTRIENTS };
})(this);
