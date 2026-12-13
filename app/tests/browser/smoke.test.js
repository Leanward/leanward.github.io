/* Browser: the app opens signed in, every tab draws, and every Settings sheet opens and closes,
 * with no page errors. Catches screen code that unit tests never run. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { skip, serve, openApp } = require('./harness.js');

// iPhone Safari zooms in when a field with text under 16px gets focus, and a home-screen app doesn't
// zoom back out (seen on the paste box, v0.35.0). Every visible field must be 16px or more.
async function noZoom(page, where) {
  const small = await page.$$eval('input:not([type=checkbox]):not([type=radio]):not([type=hidden]), textarea, select', (els) => els
    .filter((e) => e.offsetParent !== null && parseFloat(getComputedStyle(e).fontSize) < 16)
    .map((e) => (e.id || e.name || e.tagName.toLowerCase()) + ' ' + getComputedStyle(e).fontSize));
  assert.deepEqual(small, [], `fields under 16px on ${where} (iPhone zooms in on them)`);
}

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
      await noZoom(page, a);
      await page.keyboard.press('Escape');
      await page.waitForSelector('.sheet', { state: 'detached', timeout: 3000 });
    }
    // The + button opens the food search.
    await page.click('[data-a="add"]');
    await page.waitForSelector('.sheet');
    await noZoom(page, 'add');
    await page.click('[data-a="pasteopen"]');
    await page.waitForSelector('#paste-text');
    await noZoom(page, 'paste');
    for (const tab of ['home', 'progress', 'phase', 'profile']) {
      await page.keyboard.press('Escape');
      await page.click(`nav.tabs button[data-v="${tab}"]`);
      await noZoom(page, tab + ' tab');
    }
    assert.equal(await page.$$eval('.wordmark img', (e) => e.length), 0, 'the leaf is drawn in the page, not an <img> (it flashed on iPhone)');
    assert.deepEqual(errors, []);
  } finally { await app.close(); await server.close(); }
});
