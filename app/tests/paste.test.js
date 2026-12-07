/* LOG-16 Paste a list: reading pasted text (js/paste.js). The first case is the owner's own example. */
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../js/paste.js');
const DY = require('../js/diary.js');

const brief = (r) => r.lines.map((l) => l.name + ' | ' + (l.amount ? l.amount.qty + ' ' + l.amount.unit : '-'));

test('the owner\'s example: an AI chat\'s table copied as text', () => {
  const text = `Today's food log
1. Domino's medium thin-crust pizza — 300 g
Ingredient	Log this
Thin pizza crust	150 g
Pizza sauce	43 g
Mozzarella cheese	50 g
Pepperoni	29 g
Italian sausage	28 g
Total	300 g`;
  const r = P.read(text);
  assert.deepEqual(brief(r), ['Thin pizza crust | 150 g', 'Pizza sauce | 43 g', 'Mozzarella cheese | 50 g', 'Pepperoni | 29 g', 'Italian sausage | 28 g']);
  assert.deepEqual(r.dishes, ["Domino's medium thin-crust pizza"]);
  assert.equal(r.truncated, false);
});

test('a markdown table, a bulleted list and a numbered list read the same', () => {
  const md = `| Ingredient | Log this |
|---|---|
| Thin pizza crust | 150 g |
| Pizza sauce | 43 g |`;
  assert.deepEqual(brief(P.read(md)), ['Thin pizza crust | 150 g', 'Pizza sauce | 43 g']);
  assert.deepEqual(brief(P.read('- Oats: 40g\n* Milk — 250 ml\n• Banana, 1 medium (118 g)')), ['Oats | 40 g', 'Milk | 250 ml', 'Banana, 1 medium | 118 g']);
  assert.deepEqual(brief(P.read('1. Rice 200 g\n2) Chicken breast 6 oz\n3. Olive oil 1 tbsp')), ['Rice | 200 g', 'Chicken breast | 6 oz', 'Olive oil | 1 tbsp']);
});

test('units, words, fractions and counts', () => {
  const one = (s) => P.readLine(s);
  assert.deepEqual(one('Peanut butter 2 tablespoons').amount, { qty: 2, unit: 'tbsp' });
  assert.deepEqual(one('Milk 1 1/2 cups').amount, { qty: 1.5, unit: 'cup' });
  assert.deepEqual(one('Honey ½ tsp').amount, { qty: 0.5, unit: 'tsp' });
  assert.deepEqual(one('Steak 0,5 kg').amount, { qty: 0.5, unit: 'kg' });
  assert.deepEqual(one('Ground beef 1 lb').amount, { qty: 1, unit: 'lb' });
  assert.deepEqual(one('Orange juice 8 fl oz').amount, { qty: 8, unit: 'fl oz' });
  assert.deepEqual([one('2 eggs').name, one('2 eggs').amount], ['eggs', { qty: 2, unit: 'count' }]);
  assert.deepEqual([one('Protein bar x2').name, one('Protein bar x2').amount], ['Protein bar', { qty: 2, unit: 'count' }]);
  assert.equal(one('Grapes').amount, null, 'no amount: kept, to fill in');
  assert.equal(one('Grapes').name, 'Grapes');
  assert.equal(one('Gouda 30 grams').name, 'Gouda', '"grams" isn\'t read as "g" + "rams"');
});

test('blank lines, separators, headers and totals are left out', () => {
  assert.deepEqual(brief(P.read('\n---\nIngredients:\nToast 30 g\n\nSubtotal 30 g\nTOTAL: 30 g\n')), ['Toast | 30 g']);
});

test('a dish line is recognised only when its weight is the sum of the lines under it', () => {
  const r = P.read('Burrito bowl 400 g\nRice 200 g\nBeans 120 g\nChicken 80 g\nSalsa 30 g');
  assert.deepEqual(r.dishes, ['Burrito bowl']);
  assert.equal(r.lines.length, 4);
  // A coincidence reads as a dish too; the review screen offers "Log it as a food instead" (dishLines).
  const coincidence = P.read('Rice 200 g\nBeans 120 g\nChicken 80 g');
  assert.deepEqual(coincidence.dishes, ['Rice']);
  assert.deepEqual(coincidence.dishLines.map((l) => l.amount), [{ qty: 200, unit: 'g' }]);
  assert.deepEqual(P.read('Rice 200 g\nBeans 120 g\nChicken 90 g').dishes, [], 'no match: all foods');
  // An ingredient can't start a second dish inside the first one.
  assert.deepEqual(P.read('Bowl 400 g\nRice 200 g\nBeans 120 g\nChicken 80 g').dishes, ['Bowl']);
  // Two dishes in one paste.
  const two = P.read('Breakfast bowl 100 g\nOats 60 g\nBerries 40 g\nLunch plate 300 g\nRice 150 g\nSalmon 150 g');
  assert.deepEqual(two.dishes, ['Breakfast bowl', 'Lunch plate']);
  assert.equal(two.lines.length, 4);
});

test('at most 30 foods', () => {
  const r = P.read(Array.from({ length: 35 }, (_, i) => `Food ${String.fromCharCode(97 + (i % 26))}${i} ${i + 1} g`).join('\n'));
  assert.equal(r.lines.length, 30);
  assert.equal(r.truncated, true);
});

test('a pasted amount becomes the food\'s own unit, or asks for grams', () => {
  const plain = { id: 'a', name: 'Pizza crust', per: 'g', serving_g: null, servings: [] };
  const units = (f) => DY.unitsFor(f).map((u) => u.label);
  const label = (f, r) => (r ? r.qty + ' ' + units(f)[r.unitIdx] : null);
  assert.equal(label(plain, P.amountFor(plain, { qty: 150, unit: 'g' })), '150 g');
  assert.equal(label(plain, P.amountFor(plain, { qty: 0.25, unit: 'kg' })), '250 g');
  assert.equal(label(plain, P.amountFor(plain, { qty: 6, unit: 'oz' })), '6 oz');
  assert.equal(label(plain, P.amountFor(plain, { qty: 1, unit: 'lb' })), '453.6 g');
  assert.equal(P.amountFor(plain, { qty: 1, unit: 'cup' }), null, 'cups of a food with only grams: ask');
  assert.equal(P.amountFor(plain, { qty: 2, unit: 'count' }), null, 'a count with no serving: ask');
  const bar = { id: 'b', name: 'Bar', per: 'g', serving_g: 60, serving_label: '1 bar', servings: [] };
  assert.equal(label(bar, P.amountFor(bar, { qty: 2, unit: 'count' })), '2 1 bar');
  const rice = { id: 'c', name: 'Rice', per: 'g', servings: [{ label: '1 cup, cooked', g: 158 }] };
  assert.equal(label(rice, P.amountFor(rice, { qty: 1.5, unit: 'cup' })), '1.5 1 cup, cooked');
  const milk = { id: 'd', name: 'Milk', per: 'ml', servings: [] };
  assert.equal(label(milk, P.amountFor(milk, { qty: 250, unit: 'ml' })), '250 ml');
  assert.equal(label(milk, P.amountFor(milk, { qty: 1, unit: 'cup' })), '1 cup');
  assert.equal(label(milk, P.amountFor(milk, { qty: 8, unit: 'oz' })), '8 fl oz');
  assert.equal(P.amountFor(milk, { qty: 100, unit: 'g' }), null, 'grams of a drink: ask');
});
