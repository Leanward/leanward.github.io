/* Browser: Settings › Reminders (ACC-5) end to end in Chromium, with stand-ins for iPhone push and Supabase.
 * Turning on asks for permission once, subscribes with the app's key and saves the phone; the choices sync;
 * the tests in "Not getting reminders?" work; the paused card resumes; a tapped reminder opens its screen;
 * turning everything off forgets the phone; a refused permission saves nothing. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { skip, serve, openApp, seed } = require('./harness.js');

const KEY = 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8';
const toProfile = async (page) => { await page.click('nav.tabs button[data-v="profile"]'); await page.waitForSelector('[data-a="reminders"]'); };
const rowText = (page) => page.textContent('[data-a="reminders"] small');

test('no server key yet: the setting says so and nothing can be turned on', { skip, timeout: 60000 }, async () => {
  const server = await serve({ vapidKey: '' });
  const app = await openApp(server, { push: true });
  try {
    await toProfile(app.page);
    assert.equal(await rowText(app.page), 'Off');
    await app.page.click('[data-a="reminders"]');
    assert.match(await app.page.textContent('.sheet .warn'), /aren't switched on/);
    assert.ok(await app.page.isDisabled('[data-a="rmsave"]'));
    assert.ok(await app.page.isDisabled('[data-rmon="log"]'));
    assert.deepEqual(app.errors, []);
  } finally { await app.close(); await server.close(); }
});

test('turn on, test, pause and resume, open from a reminder, turn off', { skip, timeout: 90000 }, async () => {
  const server = await serve({ vapidKey: KEY });
  let app = await openApp(server, { push: true });
  try {
    const { page } = app;
    await toProfile(page);
    await page.click('[data-a="reminders"]');
    await page.check('[data-rmon="log"]'); await page.selectOption('#rm-log', '21:00');
    await page.check('[data-rmon="weigh"]');
    await page.click('[data-a="rmday"][data-v="6"]'); await page.click('[data-a="rmday"][data-v="0"]');   // not Saturday or Sunday
    await page.click('[data-a="rmsave"]');
    await page.waitForSelector('.sheet', { state: 'detached' });
    const st = await page.evaluate(() => ({ asked: window.__asked, sub: window.__subOpts, rpc: window.__rpc.filter((r) => r[0].startsWith('lw_push')) }));
    assert.equal(st.asked, 1, 'iOS is asked once, from the tap');
    assert.deepEqual(st.sub, { uvo: true, keyLen: 65 });
    assert.equal(st.rpc[0][0], 'lw_push_save');
    assert.equal(st.rpc[0][1].p_endpoint, 'https://web.push.apple.com/test-phone');
    assert.ok(st.rpc[0][1].p_tz, 'the phone\'s time zone goes with it');
    assert.equal(await rowText(page), 'Log 9:00 pm · Weigh-in 7:30 am');
    await page.waitForTimeout(2500);   // the sync uploads the profile
    const prefs = await page.evaluate(() => (window.__pushed.lw_profiles || []).map((r) => r.preferences && r.preferences.reminders).filter(Boolean).pop());
    assert.deepEqual(prefs, { log: { on: true, time: '21:00' }, weigh: { on: true, time: '07:30', days: [1, 2, 3, 4, 5] }, checkin: { on: false } });

    // "Not getting reminders?": helper version, a test on the phone, a test from the server.
    await page.click('[data-a="reminders"]');
    await page.click('details[data-keep="rmtest"] summary');
    await page.waitForFunction(() => /up to date/.test(document.querySelector('details[data-keep="rmtest"] p').textContent));
    await page.click('[data-a="rmtestlocal"]');
    await page.click('[data-a="rmtestserver"]');
    await page.waitForFunction(() => document.querySelectorAll('details[data-keep="rmtest"] [role=status]').length === 2);
    assert.match((await page.evaluate(() => window.__shown || [])).join(), /Test reminder/);
    assert.deepEqual(await page.evaluate(() => window.__invoked), ['lw-reminders', { body: { test: true } }]);
    assert.match(await page.textContent('details[data-keep="rmtest"]'), /Apple accepted it \(201\)/);
    assert.deepEqual(app.errors, []);
    await app.close();

    // Back after 14+ days away: the server says paused; Today offers Resume.
    app = await openApp(server, { push: true, seed: seed({ lw_profiles: [Object.assign({}, seed().lw_profiles[0], { preferences: { reminders: prefs } })] }),
      rpcAnswer: { lw_push_touch: 'paused' }, init: () => { setTimeout(() => window.__setSubscribed && window.__setSubscribed(true), 0); } });
    await app.page.waitForSelector('[data-a="rmresume"]', { timeout: 5000 });
    await app.page.click('[data-a="rmresume"]');
    await app.page.waitForSelector('[data-a="rmresume"]', { state: 'detached' });
    assert.ok(await app.page.evaluate(() => window.__rpc.some((r) => r[0] === 'lw_push_resume')));

    // A tapped reminder opens its screen.
    await app.page.goto(server.url + '?open=weigh');
    await app.page.waitForSelector('.sheet h2');
    assert.equal(await app.page.textContent('.sheet h2'), 'Log weight');
    assert.equal(new URL(app.page.url()).search, '', 'the address is cleaned');
    await app.page.keyboard.press('Escape');

    // Everything off: the phone is forgotten on the server and here.
    await toProfile(app.page);
    await app.page.click('[data-a="reminders"]');
    await app.page.uncheck('[data-rmon="log"]'); await app.page.uncheck('[data-rmon="weigh"]');
    await app.page.click('[data-a="rmsave"]');
    await app.page.waitForFunction(() => window.__unsub === true);
    await app.page.waitForFunction(() => /^Off/.test(document.querySelector('[data-a="reminders"] small').textContent));
    assert.ok(await app.page.evaluate(() => window.__rpc.some((r) => r[0] === 'lw_push_remove')));
    assert.deepEqual(app.errors, []);
  } finally { await app.close(); await server.close(); }
});

test('permission refused: nothing is saved, and the sheet says where to allow it', { skip, timeout: 60000 }, async () => {
  const server = await serve({ vapidKey: KEY });
  const app = await openApp(server, { push: true, init: () => { window.__answer = 'denied'; } });
  try {
    await toProfile(app.page);
    await app.page.click('[data-a="reminders"]');
    await app.page.check('[data-rmon="checkin"]');
    await app.page.click('[data-a="rmsave"]');
    await app.page.waitForFunction(() => /Settings › Notifications › Leanward/.test(document.querySelector('.sheet').textContent));
    assert.equal(await app.page.evaluate(() => window.__rpc.filter((r) => r[0] === 'lw_push_save').length), 0);
    assert.ok(await app.page.$('.sheet[aria-label="Reminders"]'), 'the sheet stays open');
    assert.deepEqual(app.errors, []);
  } finally { await app.close(); await server.close(); }
});
