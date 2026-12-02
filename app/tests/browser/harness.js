/* Leanward browser tests: the shared harness (not a test file).
 * Serves app/ from a local server with a stand-in Supabase (fake-supabase.js), opens it in Chromium
 * through Playwright, and collects page errors. Tests skip when Playwright isn't installed, unless
 * LW_BROWSER=required (CI), where a missing browser is a failure rather than a silent skip. LW_BROWSER=off skips them.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');

const APP = path.resolve(__dirname, '..', '..');
let pw = null;
if (process.env.LW_BROWSER !== 'off') { try { pw = require('playwright'); } catch (e) { pw = null; } }
const REQUIRED = process.env.LW_BROWSER === 'required';
if (!pw && REQUIRED) throw new Error('LW_BROWSER=required but Playwright is not installed (npm install playwright, then npx playwright install chromium).');
const skip = pw ? false : 'Playwright not installed';

const USER = '00000000-0000-4000-8000-000000000001';
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.json': 'application/json' };

/** A calendar day `offset` days from today, as the app sees it (local time). */
function day(offset) {
  const d = new Date(); d.setDate(d.getDate() + (offset || 0));
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

/** A signed-in person 3 weeks into a cut: profile, goal, phase and targets, as the server would send them. */
function seed(extra) {
  const t = '2026-11-20T00:00:00Z';
  return Object.assign({
    lw_profiles: [{ id: 'me', deleted: false, dob: '1990-05-01', sex: 'male', height_cm: 180, units: 'us', activity: 'moderate', training_per_week: 4, preferences: {}, use_body_fat: false, updated_at: t, created_at: t }],
    lw_goals: [{ id: 'g1', deleted: false, type: 'lose-fat', started_on: day(-21), updated_at: t }],
    lw_phases: [{ id: 'p1', deleted: false, goal_id: 'g1', type: 'cut', start_date: day(-21), rate: 0.5, calc_version: '1', updated_at: t, created_at: t }],
    lw_target_sets: [{ id: 't1', deleted: false, phase_id: 'p1', effective_from: day(-21), kcal: 2200, protein_g: 170, carbs_g: 220, fat_g: 70, fiber_g: 30,
      micronutrients: {}, origin: 'calculated', calc_version: '1', calc_inputs: {}, updated_at: t, created_at: t }]
  }, extra || {});
}

/**
 * Starts a server for app/. opts.vapidKey replaces VAPID_PUBLIC_KEY in config.js; opts.fail(path) → true makes
 * that file answer 503; opts.files maps a path to replacement contents. Returns { url, opts, close }.
 */
function serve(opts) {
  opts = opts || {};
  const server = http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p === '/') p = '/index.html';
    if (opts.fail && opts.fail(p)) { res.writeHead(503); return res.end(); }
    let body;
    if (opts.files && opts.files[p] != null) body = opts.files[p];
    else if (p === '/js/vendor/supabase.js') body = fs.readFileSync(path.join(__dirname, 'fake-supabase.js'));
    else {
      const f = path.join(APP, p);
      if (!f.startsWith(APP) || /\/(tests|tools|supabase)\//.test(p)) { res.writeHead(404); return res.end(); }
      try { body = fs.readFileSync(f); } catch (e) { res.writeHead(404); return res.end(); }
    }
    if (p === '/js/config.js' && opts.vapidKey != null) body = String(body).replace(/VAPID_PUBLIC_KEY: '[^']*'/, `VAPID_PUBLIC_KEY: '${opts.vapidKey}'`);
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(p)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(body);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
    resolve({ url: `http://localhost:${server.address().port}/`, opts, close: () => new Promise((r) => server.close(r)) });
  }));
}

/** Stand-ins for iPhone push in headless Chromium: a permission prompt that answers window.__answer ('granted' by default) and a subscription. */
function pushStubs() {
  const sub = { endpoint: 'https://web.push.apple.com/test-phone',
    toJSON() { return { endpoint: this.endpoint, keys: { p256dh: 'B' + 'k'.repeat(86), auth: 'a'.repeat(22) } }; },
    unsubscribe() { window.__unsub = true; have = null; return Promise.resolve(true); } };
  let have = null, perm = 'default';
  const reg = {
    pushManager: { getSubscription: () => Promise.resolve(have), subscribe: (o) => { window.__subOpts = { uvo: o.userVisibleOnly, keyLen: o.applicationServerKey.length }; have = sub; return Promise.resolve(sub); } },
    showNotification: (t, o) => { (window.__shown = window.__shown || []).push(o.body); return Promise.resolve(); },
    update: () => Promise.resolve(),
    active: { state: 'activated', postMessage: (m, ports) => { if (m && m.lwPing && ports && ports[0]) ports[0].postMessage({ lwPong: 'leanward-' + (window.LW && window.LW.config.VERSION), shared: true }); } }
  };
  Object.defineProperty(navigator.serviceWorker, 'getRegistration', { value: () => Promise.resolve(reg) });
  Object.defineProperty(navigator.serviceWorker, 'ready', { value: Promise.resolve(reg) });
  window.__setSubscribed = (on) => { have = on ? sub : null; };
  Object.defineProperty(Notification, 'permission', { get: () => perm });
  Notification.requestPermission = () => { window.__asked = (window.__asked || 0) + 1; perm = window.__answer || 'granted'; return Promise.resolve(perm); };
}

/**
 * Opens the app signed in. o: { seed, rpcAnswer, push (install push stubs), init (more init script),
 * search (query string), viewport }. Returns { browser, page, errors, close }.
 */
async function openApp(server, o) {
  o = o || {};
  const browser = await pw.chromium.launch();
  const context = await browser.newContext({ viewport: o.viewport || { width: 390, height: 844 } });
  await context.addInitScript(([s, answers, user]) => {
    window.__seed = s; window.__rpcAnswer = answers || {};
    try { localStorage.setItem('leanward:v1:account', JSON.stringify({ id: user, email: 'tester@example.com', name: '' })); } catch (e) { /* ignore */ }
  }, [o.seed || seed(), o.rpcAnswer || {}, USER]);
  if (o.push) await context.addInitScript(pushStubs);
  if (o.init) await context.addInitScript(o.init);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(server.url + (o.search || ''));
  await page.waitForSelector(o.waitFor || 'nav.tabs');
  return { browser, context, page, errors, close: () => browser.close() };
}

module.exports = { pw, skip, day, seed, serve, openApp, USER, APP };
