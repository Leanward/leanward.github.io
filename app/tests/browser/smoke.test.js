/* Browser: the app opens signed in, every tab draws, and every Settings sheet opens and closes,
 * with no page errors. Catches screen code that unit tests never run. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { skip, serve, openApp } = require('./harness.js');

test('every tab and Settings sheet opens without a page error', { skip, timeout: 60000 }, async () => {
  const server = await serve();
  const app = await openApp(server);
  const { page, errors } = app;
  try {
    for (const [tab, heading] of [['home', 'Today'], ['progress', 'Progress'], ['phase', 'Plan'], ['profile', 'Profile']]) {
      await page.click(`nav.tabs button[data-v="${tab}"]`);
      await page.waitForTimeout(150);
      assert.match(await page.textContent('#view'), new RegExp(heading), `${tab} tab draws`);
    }
    for (const a of ['appearance', 'slots', 'cidays', 'reminders', 'trdays']) {
      await page.click(`nav.tabs button[data-v="profile"]`);
      await page.click(`[data-a="${a}"]`);
      await page.waitForSelector('.sheet', { timeout: 3000 });
      await page.keyboard.press('Escape');
      await page.waitForSelector('.sheet', { state: 'detached', timeout: 3000 });
    }
    // The + button opens the food search.
    await page.click('[data-a="add"]');
    await page.waitForSelector('.sheet');
    assert.deepEqual(errors, []);
  } finally { await app.close(); await server.close(); }
});
