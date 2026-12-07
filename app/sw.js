/* Leanward — offline cache.
 * Bump CACHE on every release (it must match VERSION in js/config.js; a test checks).
 * This worker only ever creates or deletes caches whose names start with "leanward-", so it can't
 * disturb anything else that might share the origin (e.g. during the move off kevo00012.github.io).
 */
var CACHE = 'leanward-0.35.1';
var PREFIX = 'leanward-';
var SHELL = [
  './',
  'index.html',
  'privacy.html',
  'terms.html',
  'manifest.webmanifest',
  'css/app.css',
  'fonts/onest-latin-variable.woff2',
  'fonts/onest-latin-ext-variable.woff2',
  'icons/apple-touch-icon.png',
  'icons/favicon.svg',
  'icons/mark.svg',
  'icons/mark-light.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'js/config.js',
  'js/theme.js',
  'js/errors.js',
  'js/vendor/supabase.js',
  'js/sync.js',
  'js/db.js',
  'js/cloud.js',
  'js/calc/core.js',
  'js/calc/energy.js',
  'js/calc/targets.js',
  'js/calc/macros.js',
  'js/calc/plan.js',
  'js/calc/trend.js',
  'js/calc/progress.js',
  'js/calc/strength.js',
  'js/calc/dri.js',
  'js/calc/nutrients.js',
  'js/model.js',
  'js/screens.js',
  'js/gtin.js',
  'js/foods.js',
  'js/diary.js',
  'js/library.js',
  'js/recipe.js',
  'js/review.js',
  'js/ui.js',
  'js/diaryui.js',
  'js/measure.js',
  'js/prforge.js',
  'js/calc/adaptive.js',
  'js/maint.js',
  'js/checkin.js',
  'js/phaseend.js',
  'js/reminders.js',
  'js/home.js',
  'js/progressui.js',
  'js/paste.js',
  'js/foodui.js',
  'js/app.js'
];

// Each file is cached on its own, and a file that fails doesn't stop the update (v0.33.4): with addAll, one
// failed download threw the whole new version away and the phone kept running an old copy of this file,
// one without the reminders code. A file missed here is cached the next time the app fetches it.
self.addEventListener('install', function (event) {
  event.waitUntil(caches.open(CACHE).then(function (c) {
    return Promise.all(SHELL.map(function (f) { return c.add(f).catch(function () { return null; }); }));
  }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (event) {
  event.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k.indexOf(PREFIX) === 0 && k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

// Network first, so updates arrive whenever you're online; the cache is the offline fallback.
// Only same-origin GETs inside Leanward's scope are handled; Supabase calls go straight to the network.
self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.indexOf(new URL(self.registration.scope).pathname) !== 0) return;
  event.respondWith(
    // no-cache: always ask the server whether a file changed, so updates show up on the next open
    // instead of after GitHub Pages' 10-minute browser cache runs out.
    fetch(req, { cache: 'no-cache' }).then(function (res) {
      if (res && res.ok) { var copy = res.clone(); caches.open(CACHE).then(function (c) { c.put(req, copy); }); }
      return res;
    }).catch(function () {
      return caches.open(CACHE).then(function (c) {
        return c.match(req, { ignoreSearch: true }).then(function (hit) {
          return hit || (req.mode === 'navigate' ? c.match('index.html') : undefined);
        });
      });
    })
  );
});

/* ---------- reminders (ACC-5) ----------
 * A push holds only which reminder it is ({"t":"log"}); the words are fixed in js/reminders.js, so the
 * lock screen never shows a number, food or weight. iOS needs every push to show a notification, so
 * nothing here may stop that: if the shared file didn't load, the words below are used instead. */
try { importScripts('js/reminders.js'); } catch (e) { /* the fallback words below still work */ }
var FALLBACK_TEXT = {
  log: { title: 'Leanward', body: 'Time to log today\'s meals?' },
  weigh: { title: 'Leanward', body: 'Morning weigh-in? Before breakfast is best.' },
  checkin: { title: 'Leanward', body: 'Your weekly check-in is ready.' },
  test: { title: 'Leanward', body: 'Test reminder: reminders reach this phone.' }
};
function reminderText(kind) {
  var R = self.LW && self.LW.reminders, t = R && (kind === 'test' ? R.TEST_TEXT : R.TEXT[kind]);
  return t || FALLBACK_TEXT[kind] || null;
}

self.addEventListener('push', function (event) {
  var kind = null;
  try { kind = event.data ? event.data.json().t : null; } catch (e) { kind = null; }
  var text = reminderText(kind) || { title: 'Leanward', body: 'Open Leanward' };
  var openable = kind === 'log' || kind === 'weigh' || kind === 'checkin';
  event.waitUntil(self.registration.showNotification(text.title, {
    body: text.body, tag: 'lw-' + (kind || 'other'), icon: 'icons/icon-192.png', data: { open: openable ? kind : null }
  }));
});

// Tapping one opens Leanward on the right screen: the open window if there is one, otherwise a new one.
self.addEventListener('notificationclick', function (event) {
  var open = event.notification.data && event.notification.data.open;
  event.notification.close();
  var url = new URL(open ? './?open=' + open : './', self.registration.scope).href;
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
    var win = list.filter(function (c) { return c.url.indexOf(self.registration.scope) === 0; })[0];
    if (win) return win.focus().then(function (c) { (c || win).postMessage({ lwOpen: open }); });
    return self.clients.openWindow(url);
  }));
});

// The app asks which version of this file is running (Profile › About, and the Reminders tests).
// Replies on the private channel the app sends (more reliable on iPhone), or to the window that asked.
self.addEventListener('message', function (event) {
  var d = event.data || {};
  if (d.lwPing) {
    var reply = { lwPong: CACHE, shared: !!(self.LW && self.LW.reminders) };
    if (event.ports && event.ports[0]) event.ports[0].postMessage(reply);
    else if (event.source) event.source.postMessage(reply);
  }
  if (d.lwSkip) self.skipWaiting();
});
