/* M5a diary logic (js/diary.js): units, snapshots, edits, quick add, totals with coverage, recents,
 * frequents, copying and the time-of-day slot. Arithmetic is worked in the comments. */
const test = require('node:test');
const assert = require('node:assert/strict');
const D = require('../js/diary.js');

const yogurt = { id: 'usda:1', source: 'usda-branded', verification: 'verified', name: 'Greek yogurt, plain, nonfat', brand: 'Dairy Farm',
  kcal: 59, protein_g: 10.3, carbs_g: 3.6, fat_g: 0.4, per: 'g', serving_g: 170, serving_label: '1 container', servings: [],
  nutrients: { calcium: 110, sodium: 36 } };
const chicken = { id: 'usda:2', source: 'usda-sr-legacy', verification: 'verified', name: 'Chicken breast, roasted', kcal: 165, protein_g: 31, carbs_g: 0, fat_g: 3.6,
  per: 'g', servings: [{ label: '1 cup chopped or diced', g: 140 }], nutrients: { sodium: 74, potassium: 256 } };
const milk = { id: 'off:1', source: 'off', verification: 'community', name: 'Milk 2%', kcal: 50, protein_g: 3.3, carbs_g: 4.8, fat_g: 2, per: 'ml', nutrients: { calcium: 120 } };
const close = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) < tol, `${a} ≉ ${b}`);

test('units: labelled servings first, then g and oz; volumes only for drinks (LOG-5)', () => {
  assert.deepEqual(D.unitsFor(yogurt).map((u) => u.label), ['1 container', 'g', 'oz']);
  assert.deepEqual(D.unitsFor(chicken).map((u) => u.label), ['1 cup chopped or diced', 'g', 'oz']);
  assert.deepEqual(D.unitsFor(milk).map((u) => u.label), ['ml', 'fl oz', 'cup', 'tbsp', 'tsp']);
  close(D.unitsFor(milk).find((u) => u.label === 'cup').g, 236.5882365);
});

test('an entry snapshots the amount eaten', () => {
  // 1.5 containers × 170 g = 255 g; 59 × 2.55 = 150.45 → 150.5 kcal; protein 10.3 × 2.55 = 26.3 g; calcium 110 × 2.55 = 280.5 mg
  const e = D.entryFromFood({ food: yogurt, qty: 1.5, unit: D.unitsFor(yogurt)[0], date: '2026-11-04', slot: 'breakfast', via: 'search' });
  assert.deepEqual([e.grams, e.kcal, e.protein_g, e.carbs_g, e.fat_g], [255, 150.5, 26.3, 9.2, 1]);
  assert.equal(e.nutrients.calcium, 280.5);
  assert.equal(e.unit, '1.5 × 1 container');
  assert.equal(e.name, 'Greek yogurt, plain, nonfat · Dairy Farm');
  assert.equal(e.food_source, 'usda'); assert.equal(e.food_ref, 'usda:1'); assert.equal(e.logged_via, 'search');
  // 4 oz of chicken = 113.4 g; 165 × 1.134 = 187.1 kcal
  const c = D.entryFromFood({ food: chicken, qty: 4, unit: D.unitsFor(chicken).find((u) => u.label === 'oz'), date: '2026-11-04', slot: 'dinner' });
  assert.equal(c.grams, 113.4); assert.equal(c.kcal, 187.1);
  assert.throws(() => D.entryFromFood({ food: yogurt, qty: 0, unit: D.unitsFor(yogurt)[1], date: 'x', slot: 'lunch' }));
});

test('editing an entry uses its own snapshot, so it works offline and after the food changes', () => {
  const e = D.entryFromFood({ food: yogurt, qty: 1, unit: D.unitsFor(yogurt)[0], date: '2026-11-04', slot: 'breakfast' });
  const changed = D.updateEntry(e, { qty: 200, unit: { label: 'g', g: 1 }, slot: 'snacks', date: '2026-11-05' });
  // 200 g × 0.59 = 118 kcal
  assert.deepEqual([changed.kcal, changed.grams, changed.slot, changed.date, changed.id], [118, 200, 'snacks', '2026-11-05', e.id]);
  assert.deepEqual(D.foodOfEntry(changed).servings.map((u) => u.label), ['1 container', 'g', 'oz']);
});

test('quick add: calories only, or with macros; no micronutrients (LOG-7)', () => {
  const q = D.quickAdd({ kcal: 650, label: 'Team lunch', date: '2026-11-04', slot: 'lunch' });
  assert.deepEqual([q.kcal, q.protein_g, q.food_source, q.name, q.logged_via], [650, null, 'quick', 'Team lunch', 'quick']);
  assert.equal(D.quickAdd({ kcal: 300, protein_g: 20, carbs_g: 30, fat_g: 10, date: 'x', slot: 'snacks' }).name, 'Quick add');
  assert.throws(() => D.quickAdd({ kcal: -5, date: 'x', slot: 'snacks' }));
});

test('totals and coverage (NUT-1, NUT-4)', () => {
  const a = D.entryFromFood({ food: yogurt, qty: 1, unit: D.unitsFor(yogurt)[0], date: 'd', slot: 'breakfast' });   // 170 g: 100.3 kcal, calcium 187
  const b = D.entryFromFood({ food: chicken, qty: 100, unit: { label: 'g', g: 1 }, date: 'd', slot: 'dinner' });      // 165 kcal, sodium 74
  const q = D.quickAdd({ kcal: 234.7, date: 'd', slot: 'snacks' });                                                   // no micros, no macros
  const t = D.totals([a, b, q]);
  // kcal 100.3 + 165 + 234.7 = 500
  close(t.kcal, 500, 1e-9);
  // calcium only from the yogurt: 100.3 of 500 kcal = 20.06% coverage; sodium from both foods: 265.3 / 500 = 53.06%
  close(t.nutrients.calcium, 187); close(t.coverage.calcium, 0.2006); close(t.coverage.sodium, 0.5306);
  close(t.coverage.protein_g, 0.5306, 1e-9);   // the quick add has no protein
  assert.equal(t.entries, 3);
  assert.equal(D.totals([Object.assign({}, a, { deleted: true })]).kcal, 0);
});

test('versus target: neutral "left" or "over" (LOG-13)', () => {
  const v = D.versusTarget({ kcal: 2410, protein_g: 150, carbs_g: 200, fat_g: 70, nutrients: { fiber: 30 } }, { kcal: 2310, protein_g: 176, carbs_g: 246, fat_g: 69, fiber_g: 32 });
  assert.equal(v.kcal.text, '100 over');
  assert.equal(D.versusTarget({ kcal: 2000, nutrients: {} }, { kcal: 2310 }).kcal.text, '310 left');
  assert.equal(D.versusTarget({ kcal: 1 }, null), null);
});

test('recents and frequents', () => {
  const mk = (food, date, slot) => Object.assign(D.entryFromFood({ food, qty: 1, unit: { label: 'g', g: 100 }, date, slot }), { created_at: date + 'T08:00:00Z' });
  const list = [mk(yogurt, '2026-11-01', 'breakfast'), mk(chicken, '2026-11-02', 'dinner'), mk(yogurt, '2026-11-03', 'breakfast'), D.quickAdd({ kcal: 100, date: '2026-11-04', slot: 'snacks' })];
  assert.deepEqual(D.recents(list).map((e) => e.food_ref), ['usda:1', 'usda:2']);
  const f = D.frequents(list, '2026-11-04');
  assert.deepEqual(f.map((x) => [x.entry.food_ref, x.count, x.entry.date]), [['usda:1', 2, '2026-11-03']]);
});

test('copy a meal or a day to another date (LOG-10)', () => {
  const e = Object.assign(D.entryFromFood({ food: yogurt, qty: 1, unit: D.unitsFor(yogurt)[0], date: '2026-11-03', slot: 'breakfast' }), { rev: 3, dirty: 0, updated_at: 'x', created_at: 'y' });
  const [c] = D.copyEntries([e], '2026-11-04');
  assert.notEqual(c.id, e.id); assert.equal(c.date, '2026-11-04'); assert.equal(c.slot, 'breakfast'); assert.equal(c.logged_via, 'copy');
  assert.equal(c.rev, undefined); assert.equal(c.updated_at, undefined);
  assert.equal(D.copyEntries([e], '2026-11-04', 'lunch')[0].slot, 'lunch');
});

test('slot by time of day, and date maths', () => {
  assert.deepEqual([7 * 60, 12 * 60, 16 * 60, 19 * 60, 22 * 60].map(D.slotForTime), ['breakfast', 'lunch', 'snacks', 'dinner', 'snacks']);
  assert.equal(D.addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(D.addDays('2026-03-01', -1), '2026-02-28');
});

test('amounts and names read naturally in the diary', () => {
  const a = (unit, grams) => D.amountText({ unit, grams });
  assert.equal(a('1 × 1 bagel (46 g)', 46), '1 bagel (46 g)');             // not "1 × 1 bagel (46 g) · 46 g"
  assert.equal(a('2 × 1 bagel (46 g)', 92), '2 × 1 bagel (46 g) · 92 g');
  assert.equal(a('8 × oz', 226.8), '8 oz · 226.8 g');
  assert.equal(a('1.5 × cup', 354.9), '1.5 cup · 354.9 g');
  assert.equal(a('150 g', 150), '150 g');
  assert.equal(a('1 × 1 Scoop', 33), '1 Scoop · 33 g');
  assert.equal(a('1 × 1 cup (54 g)', 54), '1 cup (54 g)');
  assert.equal(a('1 × 1 fillet (138 g)', 138), '1 fillet (138 g)');
  assert.equal(a(null, null), '');
  assert.equal(D.calmName('SUNFLOWER CEREAL Real Cocoa · SEVEN SUNDAYS'), 'Sunflower Cereal Real Cocoa · Seven Sundays');
  assert.equal(D.calmName("Thomas' BBQ Chips, USDA"), "Thomas' BBQ Chips, USDA");
  assert.equal(D.calmName('KIND Bar'), 'KIND Bar');
});

test('serving names: USDA portion codes and the placeholder serving never reach the screen', () => {
  const beans = { id: 'usda:9', source: 'usda-fndds', name: 'Black beans, from dried, no added fat', kcal: 132, protein_g: 8.9, carbs_g: 23.7, fat_g: 0.5, per: 'g',
    servings: [{ label: '40014 1 oz dry, yield after cooking', g: 66 }, { label: '90000 Quantity not specified', g: 172 }, { label: '10205 1 cup', g: 172 }] };
  assert.deepEqual(D.unitsFor(beans).map((u) => u.label), ['1 oz dry, yield after cooking', '1 cup', 'g', 'oz']);
  // an entry logged before the fix still shows and edits correctly
  const old = { unit: '1 × 10205 1 cup', grams: 172 };
  assert.equal(D.unitLabelOf(old), '1 cup');
  assert.equal(D.amountText(old), '1 cup · 172 g');
  assert.equal(D.amountText({ unit: '2 × 10205 1 cup', grams: 344 }), '2 × 1 cup · 344 g');
  assert.equal(D.unitLabelOf({ unit: '150 g' }), 'g');
  // real names that start with numbers are untouched
  assert.equal(D.servingLabel('1000 ml bottle'), '1000 ml bottle');
  assert.equal(D.servingLabel('2 tbsp (32 g)'), '2 tbsp (32 g)');
  assert.equal(D.servingLabel('90000 Quantity not specified'), '');
});

test('search shows foods you logged before first, most recent first, not your own created foods', () => {
  const e = (id, name, date, ref, brand) => ({ id, name, date, created_at: date, food_ref: ref, food_source: 'usda', nutrients: { _per100: { brand } } });
  const rows = [e('1', 'Chicken breast, roasted', '2026-11-10', 'usda:2'), e('2', 'Chicken breast, roasted', '2026-11-12', 'usda:2'),
    e('3', 'Chicken thigh', '2026-11-11', 'usda:5'), e('4', 'Protein bar, chocolate chip', '2026-11-09', 'off:1', 'Quest'),
    e('5', "Grandma's chicken soup", '2026-11-08', 'custom:abc'), Object.assign(e('6', 'Chicken wrap', '2026-11-13', 'usda:7'), { deleted: true })];
  assert.deepEqual(D.matchLogged(rows, 'chicken').map((x) => x.id), ['2', '3']);        // one row per food, newest first
  assert.deepEqual(D.matchLogged(rows, 'Breast chicken').map((x) => x.id), ['2']);       // any word order
  assert.deepEqual(D.matchLogged(rows, 'quest bar').map((x) => x.id), ['4']);            // the brand counts
  assert.deepEqual(D.matchLogged(rows, "grandma's").map((x) => x.id), []);               // created foods are listed elsewhere
  assert.deepEqual(D.matchLogged(rows, '  '), []);
});

test('4/4/9 note: shown only when a food\'s calories differ meaningfully, with the likely reason', () => {
  // The review's example: P 22, C 46, F 7 → 88 + 184 + 63 = 335 by 4/4/9; the source says 310: −25 is over max(15, 8% × 310 = 24.8) → explained
  const ex = D.atwaterNote({ kcal: 310, protein_g: 22, carbs_g: 46, fat_g: 7, source: 'usda-sr-legacy' });
  assert.deepEqual([ex.byMacros, ex.gap], [335, -25]); assert.match(ex.text, /^By 4\/4\/9 this would be 335 kcal, not 310\. USDA works out calories/);
  // Cooked lentils (USDA SR): 116 kcal; P 9.0, C 20.1, F 0.4 → 36 + 80.4 + 3.6 = 120 → within 8%, no note
  assert.equal(D.atwaterNote({ kcal: 116, protein_g: 9.02, carbs_g: 20.13, fat_g: 0.38, source: 'usda-sr-legacy' }), null);
  // A high-fiber bar label: 200 kcal; P 20, C 25, F 7 → 80 + 100 + 63 = 243 (−43, 18%) → fiber / sugar-alcohol reason
  const bar = D.atwaterNote({ kcal: 200, protein_g: 20, carbs_g: 25, fat_g: 7, source: 'off' });
  assert.equal(bar.byMacros, 243); assert.equal(bar.gap, -43); assert.match(bar.text, /^By 4\/4\/9 this would be 243 kcal, not 200\. Labels often count fiber/);
  // USDA survey food far off → USDA's own factors
  assert.match(D.atwaterNote({ kcal: 300, protein_g: 10, carbs_g: 60, fat_g: 10, source: 'usda-fndds' }).text, /factors for each kind of food/);
  // alcohol counts 7 kcal/g: wine 83 kcal, C 2.7, alcohol 10.6 → 10.8 + 74.2 = 85 → no note
  assert.equal(D.atwaterNote({ kcal: 83, protein_g: 0.1, carbs_g: 2.7, fat_g: 0, nutrients: { alcohol: 10.6 }, source: 'usda-sr-legacy' }), null);
  assert.equal(D.atwaterNote({ kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 }), null);
});

test('usual meal (HOM-3): the same set of foods on 3+ of 28 days and 40%+ of logged days', () => {
  const DY = require('../js/diary.js');
  const e = (date, ref, g, slot) => ({ id: date + ref + (slot || 'b'), date, slot: slot || 'breakfast', food_ref: ref, name: ref, kcal: 100, qty: g });
  const today = '2026-11-24';
  let rows = [
    e('2026-11-20', 'oats', 250), e('2026-11-20', 'yog', 200),
    e('2026-11-21', 'yog', 150), e('2026-11-21', 'oats', 250),     // same set, other order and amount
    e('2026-11-22', 'eggs', 100),
    e('2026-11-23', 'oats', 250), e('2026-11-23', 'yog', 200),
    e('2026-11-24', 'oats', 250),                                   // today: not counted
    e('2026-11-22', 'chicken', 150, 'lunch')
  ];
  let u = DY.usualMeal(rows, 'breakfast', today);
  assert.equal(u.days, 3); assert.equal(u.of, 4);
  assert.deepEqual(u.entries.map((x) => x.date + ':' + x.food_ref).sort(), ['2026-11-23:oats', '2026-11-23:yog']);  // the latest day's amounts
  // only 2 days with the set: no habit yet
  assert.equal(DY.usualMeal(rows.filter((x) => x.date !== '2026-11-20'), 'breakfast', today), null);
  // a set on 3 of 10 logged days is under 40%: not "usual"
  const varied = rows.concat(['11-01', '11-02', '11-03', '11-04', '11-05', '11-06'].map((d, i) => e('2026-' + d, 'x' + i, 50)));
  assert.equal(DY.usualMeal(varied, 'breakfast', today), null);
  // deleted entries and other meals don't count; older than 28 days don't count
  assert.equal(DY.usualMeal(rows, 'lunch', today), null);
});

test('last amount: a food starts at what you logged last time, in the same unit (FDB-4, v1.27)', () => {
  const DY = require('../js/diary.js');
  const bar = { id: 'usda-1', name: 'Protein bar', kcal: 380, protein_g: 30, carbs_g: 40, fat_g: 12, per: 'g', serving_g: 60, serving_label: '1 bar' };
  const log = (date, qty, unit, extra) => DY.entryFromFood(Object.assign({ date, slot: 'snacks', food: bar, qty, unit }, extra || {}));
  const units = DY.unitsFor(bar);
  const barUnit = units[0], g = units.find((u) => u.label === 'g');
  const older = Object.assign(log('2026-11-20', 1, barUnit), { created_at: '2026-11-20T10:00:00Z' });
  const newer = Object.assign(log('2026-11-28', 2, barUnit), { created_at: '2026-11-28T10:00:00Z' });
  const gone = Object.assign(log('2026-11-30', 50, g), { deleted: true });
  const l = DY.lastAmount(bar, [older, newer, gone]);
  assert.deepEqual({ qty: l.qty, unit: units[l.unitIdx].label }, { qty: 2, unit: barUnit.label });
  assert.match(l.text, /2/);
  assert.equal(DY.lastAmount(Object.assign({}, bar, { id: 'other' }), [older, newer]), null, 'never logged');
  // The serving was renamed since: the same amount in grams.
  const renamed = Object.assign({}, bar, { serving_label: '1 bar (60 g) NEW' });
  const r = DY.lastAmount(renamed, [newer]);
  assert.deepEqual({ qty: r.qty, unit: DY.unitsFor(renamed)[r.unitIdx].label }, { qty: 120, unit: 'g' });
  // Quick adds never count.
  assert.equal(DY.lastByRef([{ food_source: 'quick', food_ref: null, date: '2026-11-30' }]).null, undefined);
});
