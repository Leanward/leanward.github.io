/* Browser: food search (FDB-4, v1.27). One row per food (a food under "Logged before" isn't listed again,
 * and an Open Food Facts copy with a catalog barcode is hidden); a food you've logged before shows "Last: …"
 * and opens at that amount. The catalog and Open Food Facts are stand-ins. */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { skip, serve, openApp, seed, day, APP } = require('./harness.js');
const DY = require(path.join(APP, 'js', 'diary.js'));

const bar = { id: 'usda-bar', source: 'usda-branded', verification: 'verified', name: 'Protein bar, chocolate', brand: 'Acme', gtin: '00012345678905', kcal: 380, protein_g: 30, carbs_g: 40, fat_g: 12, per: 'g', serving_g: 60, serving_label: '1 bar', servings: [], nutrients: {} };
const oats = { id: 'usda-oats', source: 'usda-foundation', verification: 'verified', name: 'Oats, rolled', brand: null, gtin: null, kcal: 380, protein_g: 13, carbs_g: 68, fat_g: 6, per: 'g', serving_g: null, servings: [], nutrients: {} };
const offStub = () => {
  const real = window.fetch;
  window.fetch = (u, o) => /openfoodfacts/.test(String(u)) ? Promise.resolve(new Response(JSON.stringify({ products: [
    { code: '0012345678905', product_name: 'Protein bar choc', brands: 'Acme', nutriments: { 'energy-kcal_100g': 380, proteins_100g: 30, carbohydrates_100g: 40, fat_100g: 12 } },
    { code: '0099999999993', product_name: 'Protein bar vanilla', brands: 'Other', nutriments: { 'energy-kcal_100g': 370, proteins_100g: 31, carbohydrates_100g: 38, fat_100g: 11 } }] }), { status: 200 })) : real(u, o);
};
const sections = (page) => page.$$eval('#fd-results .sec, #fd-results .item .t, #fd-results .item .s', (els) =>
  els.map((x) => (x.classList.contains('sec') ? '## ' : x.classList.contains('t') ? '- ' : '  ') + x.textContent));

test('search shows each food once; a food logged before starts at last time\'s amount', { skip, timeout: 60000 }, async () => {
  const logged = Object.assign(DY.entryFromFood({ date: day(-2), slot: 'snacks', food: bar, qty: 2, unit: DY.unitsFor(bar)[0] }),
    { created_at: new Date().toISOString(), updated_at: '2026-11-30T00:00:00Z', deleted: false });
  const server = await serve();
  const app = await openApp(server, { seed: seed({ lw_diary_entries: [logged], lw_foods: bar }), rpcAnswer: { lw_search_foods: [bar, oats] }, init: offStub });
  const { page } = app;
  try {
    await page.click('[data-a="add"]');
    const box = '.sheet input[type="search"], .sheet input[type="text"]';
    await page.fill(box, 'protein bar');
    await page.waitForFunction(() => /Catalog/.test(document.getElementById('fd-results').textContent));
    if (await page.$('[data-a="offsearch"]')) await page.click('[data-a="offsearch"]');
    await page.waitForFunction(() => /Protein bar vanilla/.test(document.getElementById('fd-results').textContent));
    const s = await sections(page);
    assert.equal(s.filter((l) => l.startsWith('- Protein bar, chocolate')).length, 1, 'the logged bar once: ' + s.join(' | '));
    assert.ok(!s.some((l) => l === '- Protein bar choc'), 'the Open Food Facts copy with the same barcode is hidden');
    assert.ok(s.includes('- Protein bar vanilla') && s.includes('- Oats, rolled'));

    // Under a word that doesn't match its logged name, the catalog row carries "Last: …" and opens at that amount.
    await page.fill(box, 'snack');
    await page.waitForFunction(() => /Last: 2 × 1 bar/.test(document.getElementById('fd-results').textContent));
    await page.click('#fd-results [data-a="food"][data-v="usda-bar"]');
    await page.waitForSelector('#lg-q');
    assert.equal(await page.inputValue('#lg-q'), '2');
    assert.equal(await page.textContent('[data-a="lgunit"][aria-pressed="true"]'), '1 bar');
    assert.match(await page.textContent('.sheet'), /Last time: 2 × 1 bar · 120 g/);
    assert.deepEqual(app.errors, []);
  } finally { await app.close(); await server.close(); }
});
