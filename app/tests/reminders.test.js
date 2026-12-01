/* ACC-5 reminders, app side (js/reminders.js and sw.js): settings defaults, the fixed words, the
 * setup states, and that a push always shows a notification. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const R = require('../js/reminders.js');

test('everything is off by default, with the PRD default times', () => {
  assert.deepEqual(R.normalize(undefined), { log: { on: false, time: '20:00' }, weigh: { on: false, time: '07:30', days: null }, checkin: { on: false } });
  assert.equal(R.anyOn(null), false);
  assert.equal(R.summary(null), 'Off');
});

test('settings are cleaned up: bad times fall back, days are 0–6, all 7 days means every day', () => {
  const n = R.normalize({ log: { on: true, time: '25:00' }, weigh: { on: true, time: '06:45', days: [5, 1, 9, 1.5, 3] }, checkin: { on: 'yes' } });
  assert.deepEqual(n, { log: { on: true, time: '20:00' }, weigh: { on: true, time: '06:45', days: [1, 3, 5] }, checkin: { on: false } });
  assert.equal(R.normalize({ weigh: { days: [0, 1, 2, 3, 4, 5, 6] } }).weigh.days, null);
  assert.equal(R.summary(n), 'Log 8:00 pm · Weigh-in 6:45 am');
});

test('times come in 15-minute steps, shown as am/pm', () => {
  const t = R.times();
  assert.equal(t.length, 96);
  assert.equal(t[0], '00:00'); assert.equal(t[1], '00:15'); assert.equal(t[95], '23:45');
  assert.ok(t.includes(R.DEFAULT_TIME.log) && t.includes(R.DEFAULT_TIME.weigh) && t.includes(R.CHECKIN_TIME));
  assert.equal(R.niceTime('00:15'), '12:15 am'); assert.equal(R.niceTime('12:00'), '12:00 pm'); assert.equal(R.niceTime('20:00'), '8:00 pm');
});

test('the lock-screen words are fixed, kind, and hold no numbers, foods or weights', () => {
  assert.deepEqual(Object.keys(R.TEXT), R.KINDS);
  assert.equal(R.TEXT.log.body, 'Time to log today\'s meals?');
  assert.equal(R.TEXT.weigh.body, 'Morning weigh-in? Before breakfast is best.');
  assert.equal(R.TEXT.checkin.body, 'Your weekly check-in is ready.');
  for (const k of R.KINDS) {
    assert.doesNotMatch(R.TEXT[k].body, /\d/);
    assert.doesNotMatch(R.TEXT[k].body, /miss|streak|forgot|again|fail|should/i);
  }
});

test('setup states: no key, unsupported, needs the Home Screen, denied, ready', () => {
  assert.equal(R.status({ key: '', push: true, permission: 'granted' }), 'unconfigured');
  assert.equal(R.status({ key: 'B', push: false, ios: true, standalone: false }), 'install');
  assert.equal(R.status({ key: 'B', push: false, ios: true, standalone: true }), 'unsupported');
  assert.equal(R.status({ key: 'B', push: false, ios: false }), 'unsupported');
  assert.equal(R.status({ key: 'B', push: true, permission: 'denied' }), 'denied');
  assert.equal(R.status({ key: 'B', push: true, permission: 'default' }), 'ready');
});

test('a tapped reminder names its screen in the address; nothing else does', () => {
  assert.equal(R.openFrom('?open=weigh'), 'weigh');
  assert.equal(R.openFrom('?x=1&open=checkin'), 'checkin');
  assert.equal(R.openFrom('?open=log&y=2'), 'log');
  assert.equal(R.openFrom('?open=deleteaccount'), null);
  assert.equal(R.openFrom(''), null);
});

test('the service worker shows a notification for every push, with the fixed words, and opens the right screen', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8');
  const shown = [], listeners = {};
  const self = {
    LW: null,
    registration: { scope: 'https://leanward.example/', showNotification: (t, o) => { shown.push([t, o]); return Promise.resolve(); } },
    clients: { matchAll: () => Promise.resolve([]), openWindow: (u) => { shown.push(['open', u]); return Promise.resolve(); } },
    addEventListener: (n, f) => { listeners[n] = f; },
    location: { origin: 'https://leanward.example' }
  };
  self.self = self;
  const importScripts = () => { self.LW = { reminders: R }; };
  new Function('self', 'importScripts', 'caches', 'fetch', src)(self, importScripts, {}, () => {});
  const fire = (name, ev) => { let p; ev.waitUntil = (x) => { p = x; }; listeners[name](ev); return p; };
  return fire('push', { data: { json: () => ({ t: 'weigh' }) } })
    .then(() => fire('push', { data: { json: () => { throw new Error('not json'); } } }))
    .then(() => fire('push', { data: null }))
    .then(() => {
      assert.equal(shown.length, 3, 'every push shows something');
      assert.equal(shown[0][1].body, R.TEXT.weigh.body);
      assert.equal(shown[1][1].body, 'Open Leanward');
      return fire('notificationclick', { notification: { data: shown[0][1].data, close: () => {} } });
    })
    .then(() => assert.deepEqual(shown[3], ['open', 'https://leanward.example/?open=weigh']));
});

test('the VAPID public key in config.js, when set, is a valid P-256 public key', () => {
  const k = require('../js/config.js').VAPID_PUBLIC_KEY;
  if (!k) return;
  const b = Buffer.from(k, 'base64url');
  assert.equal(b.length, 65); assert.equal(b[0], 4);
  require('crypto').createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: b.subarray(1, 33).toString('base64url'), y: b.subarray(33).toString('base64url') } });
});

test('the service worker still shows reminders if its shared words file failed to load, and shows test reminders', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8');
  const run = (importScripts) => {
    const shown = [], listeners = {};
    const self = { registration: { scope: 'https://leanward.example/', showNotification: (t, o) => { shown.push(o); return Promise.resolve(); } }, clients: {}, addEventListener: (n, f) => { listeners[n] = f; } };
    self.self = self;
    new Function('self', 'importScripts', 'caches', 'fetch', src)(self, importScripts(self), {}, () => {});
    const fire = (t) => { let p; listeners.push({ data: { json: () => ({ t }) }, waitUntil: (x) => { p = x; } }); return p; };
    return { shown, fire, listeners, self };
  };
  const broken = run(() => () => { throw new Error('network'); });
  const ok = run((self) => () => { self.LW = { reminders: R }; });
  return Promise.all(['log', 'weigh', 'checkin', 'test'].map((k) => Promise.all([broken.fire(k), ok.fire(k)]))).then(() => {
    assert.deepEqual(broken.shown.map((o) => o.body), ok.shown.map((o) => o.body), 'fallback words match js/reminders.js');
    assert.equal(ok.shown[3].body, R.TEST_TEXT.body);
    assert.equal(ok.shown[3].data.open, null, 'a test opens nothing in particular');
    // The app can ask which version is running.
    let answer; ok.listeners.message({ data: { lwPing: true }, source: { postMessage: (m) => { answer = m; } } });
    assert.deepEqual(answer, { lwPong: require('../js/config.js').CACHE_PREFIX + require('../js/config.js').VERSION, shared: true });
  });
});

test('a new helper installs even if one file fails to download, and answers on a private channel', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8');
  const listeners = {}, added = [];
  let skipped = false;
  const self = { registration: { scope: 'https://leanward.example/' }, clients: {}, addEventListener: (n, f) => { listeners[n] = f; }, skipWaiting: () => { skipped = true; return Promise.resolve(); } };
  self.self = self;
  const caches = { open: () => Promise.resolve({ add: (f) => { added.push(f); return f === 'css/app.css' ? Promise.reject(new Error('500')) : Promise.resolve(); } }) };
  new Function('self', 'importScripts', 'caches', 'fetch', src)(self, () => { self.LW = { reminders: R }; }, caches, () => {});
  let p; listeners.install({ waitUntil: (x) => { p = x; } });
  return p.then(() => {
    assert.ok(added.length > 40 && added.includes('js/reminders.js'));
    assert.ok(skipped, 'the update goes ahead despite the failed file');
    let got; listeners.message({ data: { lwPing: true }, ports: [{ postMessage: (m) => { got = m; } }] });
    assert.equal(got.lwPong, 'leanward-' + require('../js/config.js').VERSION);
  });
});
