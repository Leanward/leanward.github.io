/* Browser: Paste a list (LOG-16), end to end in Chromium with a stand-in catalog.
 * The owner's pizza example is read, matched and logged as five entries (logged_via 'paste') and saved
 * as a meal named after the dish; a line in cups for a food with only grams asks for grams; a line with
 * no match can be created as a food and comes back matched; skipped lines aren't logged. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { skip, serve, openApp } = require('./harness.js');

// The stand-in catalog: search answers by the query's first word; a food lookup by id returns the full food.
function catalog() {
  const food = (id, name, kcal, p, c, f, extra) => Object.assign({ id, source: 'usda-sr-legacy', verification: 'verified', name, brand: null, gtin: null,
    kcal, protein_g: p, carbs_g: c, fat_g: f, per: 'g', serving_g: null, serving_label: null, servings: [], nutrients: { fiber: 1 } }, extra || {});
  const foods = [
    food('usda:crust', 'Pizza crust, thin', 270, 8, 50, 4),
    food('usda:sauce', 'Sauce, pizza, canned', 54, 2, 8, 1),
    food('usda:mozz', 'Cheese, mozzarella, whole milk', 300, 22, 2, 22),
    food('usda:pep', 'Pepperoni, beef and pork', 504, 19, 1, 46),
    food('usda:saus', 'Sausage, Italian, pork, cooked', 344, 19, 4, 27),
    food('usda:oats', 'Oats, rolled', 380, 13, 68, 6)
  ];
  const word = { thin: 'usda:crust', pizza: 'usda:sauce', mozzarella: 'usda:mozz', pepperoni: 'usda:pep', italian: 'usda:saus', oats: 'usda:oats' };
  window.__rpcAnswer.lw_search_foods = (args) => {
    const id = word[String(args.q).toLowerCase().split(/\s+/)[0]];
    return foods.filter((x) => x.id === id).map((x) => Object.assign({}, x, { servings: undefined, nutrients: undefined }));   // search rows are partial
  };
  window.__seed.lw_foods = (filters) => foods.find((x) => x.id === filters.id) || null;
}

const PIZZA = `Today's food log
1. Domino's medium thin-crust pizza — 300 g
Ingredient	Log this
Thin pizza crust	150 g
Pizza sauce	43 g
Mozzarella cheese	50 g
Pepperoni	29 g
Italian sausage	28 g
Total	300 g`;

const rowText = (page, i) => page.$$eval('.pasterow', (els, k) => els[k].textContent, i);
async function openPaste(page, text) {
  await page.click('[data-a="add"]');
  await page.click('[data-a="pasteopen"]');
  await page.fill('#paste-text', text);
  await page.click('[data-a="pasteread"]');
  await page.waitForSelector('.sheet[aria-label="Check the list"]');
  await page.waitForFunction(() => !/Finding a match/.test(document.querySelector('.sheet').textContent));
}

test('the pizza example: read, matched, logged as five entries and saved as a meal', { skip, timeout: 60000 }, async () => {
  const server = await serve();
  const app = await openApp(server, { init: catalog });
  const { page } = app;
  try {
    await openPaste(page, PIZZA);
    const sheet = await page.textContent('.sheet');
    assert.match(sheet, /Read as the dish's name: Domino's medium thin-crust pizza/);
    const rows = await page.$$eval('.pasterow', (els) => els.map((e) => e.querySelector('b') && e.querySelector('b').textContent));
    assert.deepEqual(rows, ['Pizza crust, thin', 'Sauce, pizza, canned', 'Cheese, mozzarella, whole milk', 'Pepperoni, beef and pork', 'Sausage, Italian, pork, cooked']);
    const amounts = await page.$$eval('[data-pq]', (els) => els.map((e) => e.value));
    assert.deepEqual(amounts, ['150', '43', '50', '29', '28']);
    assert.match(await page.textContent('#paste-total'), /^\d[\d,]* kcal · P \d+ g$/);
    assert.match(await page.textContent('[data-a="pastelog"]'), /^Log all$/);

    await page.click('[data-a="pastemeal"]');
    assert.equal(await page.inputValue('#paste-meal'), "Domino's medium thin-crust pizza", 'the meal is named after the dish');
    await page.click('[data-a="pastelog"]');
    await page.waitForSelector('.sheet', { state: 'detached' });
    await page.waitForTimeout(2500);   // the sync uploads them
    const up = await page.evaluate(() => ({ e: window.__pushed.lw_diary_entries || [], m: window.__pushed.lw_saved_meals || [] }));
    assert.equal(up.e.length, 5);
    assert.ok(up.e.every((x) => x.logged_via === 'paste'));
    assert.equal(up.e.reduce((a, x) => a + Number(x.grams), 0), 300);
    assert.ok(up.e.every((x) => x.nutrients && x.nutrients._per100 && x.nutrients.fiber != null), 'logged from the full food, not the search row');
    assert.equal(up.m.length, 1);
    assert.equal(up.m[0].name, "Domino's medium thin-crust pizza");
    assert.equal(up.m[0].items.length, 5);
    assert.deepEqual(app.errors, []);
  } finally { await app.close(); await server.close(); }
});

test('grams asked when the unit doesn\'t fit; a missing food is created and comes back; skipped lines aren\'t logged', { skip, timeout: 60000 }, async () => {
  const server = await serve();
  const app = await openApp(server, { init: catalog });
  const { page } = app;
  try {
    await openPaste(page, 'Oats 1 cup\nUnicorn sprinkles 5 g\nMozzarella cheese 30 g');
    assert.match(await rowText(page, 0), /Enter this amount in g/);
    assert.match(await rowText(page, 1), /Not found/);
    assert.match(await page.textContent('[data-a="pastelog"]'), /^Log 1 of 3$/);

    await page.fill('[data-pq="0"]', '80');
    assert.equal(await page.textContent('[data-a="pastelog"]'), 'Log 2 of 3', 'the button follows the amounts as you type');

    // Create the missing food from its label; the list comes back with it matched.
    await page.click('[data-a="pastechange"][data-v="1"]');
    await page.click('[data-a="pastecreate"][data-v="1"]');
    assert.equal(await page.inputValue('[data-c="name"]'), 'Unicorn sprinkles');
    await page.fill('#cf-ss', '5'); await page.fill('#cf-k', '20'); await page.fill('#cf-p', '0'); await page.fill('#cf-c', '5'); await page.fill('#cf-f', '0');
    await page.click('[data-a="cfsave"]');
    await page.waitForSelector('.sheet[aria-label="Check the list"]');
    await page.waitForFunction(() => /Unicorn sprinkles/.test(document.querySelectorAll('.pasterow')[1].textContent) && document.querySelector('[data-pq="1"]'));
    assert.equal(await page.inputValue('[data-pq="1"]'), '5');

    // Skip the cheese.
    await page.click('[data-a="pastechange"][data-v="2"]');
    await page.click('[data-a="pasteskip"][data-v="2"]');
    assert.match(await page.textContent('[data-a="pastelog"]'), /^Log 2 of 2$|^Log all$/);
    await page.click('[data-a="pastelog"]');
    await page.waitForSelector('.sheet', { state: 'detached' });
    await page.waitForTimeout(2500);
    const e = await page.evaluate(() => (window.__pushed.lw_diary_entries || []).map((x) => x.name + ' ' + x.grams));
    assert.deepEqual(e.sort(), ['Oats, rolled 80', 'Unicorn sprinkles 5']);
    assert.deepEqual(app.errors, []);
  } finally { await app.close(); await server.close(); }
});
