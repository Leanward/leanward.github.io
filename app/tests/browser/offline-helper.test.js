/* Browser: start-up and the offline helper (sw.js), with real service workers in Chromium.
 * A part of the app that didn't download shows Reload instead of a blank screen (error report, v0.25.1);
 * an old helper updates even when one file fails mid-update (the iPhone reminders bug, v0.33.4), answers
 * its version on a private channel, and Reset removes it. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { skip, serve, openApp, APP } = require('./harness.js');

test('a part of the app that didn\'t load shows Reload, and Reload recovers', { skip, timeout: 60000 }, async () => {
  let broken = true;
  const server = await serve({ fail: (p) => broken && p === '/js/screens.js' });
  const app = await openApp(server, { waitFor: '#lw-reload' });
  try {
    assert.match(await app.page.textContent('#app h2'), /didn't load completely/);
    assert.deepEqual(app.errors, [], 'no crash, just the message');
    broken = false;
    await app.page.click('#lw-reload');
    await app.page.waitForSelector('nav.tabs');
  } finally { await app.close(); await server.close(); }
});

test('the offline helper updates despite a failed file, reports its version, and resets', { skip, timeout: 60000 }, async () => {
  const sw = fs.readFileSync(path.join(APP, 'sw.js'), 'utf8');
  const version = require(path.join(APP, 'js', 'config.js')).VERSION;
  // An older helper: today's file under another cache name, as a phone would have it from a past release.
  const files = { '/sw.js': sw.replace(/var CACHE = 'leanward-[^']+'/, "var CACHE = 'leanward-0.0.1-old'") };
  let failFont = false;
  const server = await serve({ files, fail: (p) => failFont && p === '/fonts/onest-latin-ext-variable.woff2' });
  const app = await openApp(server, { search: '?sw=1' });
  const { page } = app;
  try {
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: 15000 });
    assert.equal((await page.evaluate(() => window.LW.reminders.push.helper())).version, '0.0.1-old');
    delete files['/sw.js']; failFont = true;                      // the new release, with one file failing
    assert.equal(await page.evaluate(() => window.LW.reminders.push.updateHelper()), 'updated');
    const h = await page.evaluate(() => window.LW.reminders.push.helper());
    assert.deepEqual([h.version, h.shared], [version, true]);
    assert.deepEqual(await page.evaluate(() => caches.keys()), ['leanward-' + version], 'the old cache is gone');
    await page.evaluate(() => window.LW.reminders.push.resetHelper());
    assert.equal(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length), 0);
    assert.deepEqual(app.errors, []);
  } finally { await app.close(); await server.close(); }
});
