/* Leanward — app shell. Google sign-in first (required, ONB-1), then onboarding until a phase and
 * targets exist (M3, js/screens.js), then five tabs and the global + button. Home shows today's
 * targets, Phase the current phase, Profile your details, the account and "About this build".
 * Other screens arrive milestone by milestone (docs/development-plan.md).
 */
(function (root) {
  'use strict';

  /* If any part of the app didn't load (usually the connection dropped while it opened, and the phone had
   * no saved copy of that file yet), say so with a Reload button instead of stopping on a blank screen.
   * Seen once in an error report (v0.25.1: screens.js missing at start-up). */
  var NEEDED = ['config', 'theme', 'errors', 'sync', 'db', 'cloud', 'calc', 'model', 'screens', 'gtin', 'foods', 'diary', 'library', 'recipe',
    'review', 'ui', 'diaryui', 'measure', 'prforge', 'maint', 'checkin', 'phaseend', 'reminders', 'home', 'progressui', 'paste', 'foodui'];
  var missing = NEEDED.filter(function (k) { return !(root.LW && root.LW[k]); });
  if (missing.length || !root.supabase) {
    var box = root.document.getElementById('app');
    if (box) {
      box.innerHTML = '<main class="view signin"><section class="card" role="alert"><h2>Leanward didn\'t load completely</h2>' +
        '<p class="small muted">Part of the app didn\'t download, usually because the connection dropped while it was opening. Your data is safe.</p>' +
        '<button type="button" class="btn block" id="lw-reload">Reload</button></section></main>';
      root.document.getElementById('lw-reload').addEventListener('click', function () { root.location.reload(); });
    }
    return;
  }

  var C = root.LW.config, E = root.LW.errors, cloud = root.LW.cloud;
  var doc = root.document;

  /* ---------- storage (every key namespaced with STORAGE_PREFIX) ---------- */
  var store = {
    get: function (k, fallback) { try { var v = root.localStorage.getItem(C.STORAGE_PREFIX + k); return v === null ? fallback : JSON.parse(v); } catch (e) { return fallback; } },
    set: function (k, v) { try { root.localStorage.setItem(C.STORAGE_PREFIX + k, JSON.stringify(v)); } catch (e) { /* storage blocked */ } }
  };

  /* ---------- error reporting ---------- */
  var reporter = E.Reporter({
    send: cloud.sendError,
    storage: { get: function () { return store.get('error-queue', []); }, set: function (v) { store.set('error-queue', v); } },
    env: { version: C.VERSION, userAgent: root.navigator && root.navigator.userAgent }
  });
  E.install(root, reporter);

  /* ---------- state ---------- */
  // Four tabs (PRD §9, v1.7): Today is the day's food with the hero on top; Progress has the read and the
  // charts; Plan has the phase and targets. The + sits in the middle of the bar.
  var TABS = [
    ['home', 'Today'],
    ['progress', 'Progress'],
    ['phase', 'Plan'],
    ['profile', 'Profile']
  ];
  // account: who signed in on this phone, kept locally so the app still opens offline.
  var state = { tab: tabOf(store.get('tab', 'home')), sheet: false, ping: { ok: null, reason: 'Checking…' }, sw: 'Checking…',
    account: store.get('account', null), signingIn: false, sync: { state: 'idle', pending: 0 },
    // rows: the signed-in person's saved data, read from the phone's database (M3).
    rows: emptyRows(), loaded: false, everSynced: false, ob: null,
    // pf: the optional read-only PR Forge connection (js/prforge.js). data is the last summary read, kept on the phone.
    pf: { status: 'checking', email: '', data: null, busy: false, error: '' },
    // push: this phone's reminders (ACC-5): here = 'ok' | 'paused' | 'missing' | 'none' once checked.
    push: { here: null } };
  var data = null, syncer = null;   // the signed-in person's phone copy (js/db.js) and its sync
  function emptyRows() { return { profile: null, goals: [], phases: [], sets: [], weights: [], waist: [], measures: [], diary: [], customs: [], meals: [], recs: [], bodyfat: [] }; }

  /** A saved tab from before the four-tab layout still opens somewhere sensible ('diary' is now Today). */
  function tabOf(id) { return id === 'diary' ? 'home' : ['home', 'progress', 'phase', 'profile'].indexOf(id) >= 0 ? id : 'home'; }

  /** Today as the user's local calendar day. */
  function today() { var d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }

  var ICONS = {
    home: '<path d="M4 11l8-6 8 6v8a1 1 0 0 1-1 1h-4v-5h-6v5H5a1 1 0 0 1-1-1z" stroke-linejoin="round"/>',
    progress: '<path d="M4 18l5-6 4 3 7-9" stroke-linecap="round" stroke-linejoin="round"/><path d="M4 21h16" stroke-linecap="round"/>',
    phase: '<path d="M5 20V5m0 1h11l-2.5 3.5L16 13H5" stroke-linecap="round" stroke-linejoin="round"/>',
    profile: '<circle cx="12" cy="9" r="3.5"/><path d="M5 20c1.2-3.5 4-5 7-5s5.8 1.5 7 5" stroke-linecap="round"/>'
  };

  // Google's "G" logo, as Google's sign-in branding guidelines ask for on the button.
  var GOOGLE = '<svg class="g" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.6 5.4 2.6 13.2l7.9 6.2C12.4 13.6 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.4 5.7c4.3-4 6.9-9.9 6.9-17.1z"/><path fill="#FBBC05" d="M10.5 28.6c-.5-1.4-.8-3-.8-4.6s.3-3.2.8-4.6l-7.9-6.2C.9 16.5 0 20.1 0 24s.9 7.5 2.6 10.8l7.9-6.2z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.4-5.7c-2.1 1.4-4.8 2.3-8.5 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.9 6.2C6.6 42.6 14.6 48 24 48z"/></svg>';

  // Escapes text for HTML and for attributes in either kind of quote (audit D8).
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  /* ---------- views ---------- */
  function statusRow(label, ok, text) {
    var cls = ok === true ? 'ok' : ok === false ? 'bad' : 'wait';
    return '<div class="status"><span>' + label + '</span><span class="pill ' + cls + '">' + esc(text) + '</span></div>';
  }

  function signInView() {
    var err = cloud.auth.error();
    var busy = (cloud.auth.returning() && !err) || state.signingIn;
    var online = root.navigator.onLine !== false;
    return '<main class="view signin">' +
      '<div class="brand"><picture><source srcset="icons/mark-light.svg" media="(prefers-color-scheme: light)"><img src="icons/mark.svg" alt="" width="84" height="87"></picture><h1>Leanward</h1>' +
      '<p class="muted">Calories and macros, guided by the phase you\'re in.</p></div>' +
      '<section class="card">' +
        '<h2>' + (busy ? 'Signing you in…' : 'Sign in to get started') + '</h2>' +
        '<p class="small muted">Your account keeps your diary, phases and progress safe, and brings them back on a new phone. Only you can see your data.</p>' +
        (err ? '<p class="small warn">Sign-in didn\'t work: ' + esc(err) + '. Try again.</p>' : '') +
        (online ? '' : '<p class="small warn">You\'re offline. Signing in needs a connection the first time; after that the app opens without one.</p>') +
        '<button type="button" class="btn block google" data-a="signin"' + (busy ? ' disabled' : '') + '>' + GOOGLE + 'Continue with Google</button>' +
        '<p class="small muted center">For adults 18 and over.</p>' +
      '</section>' +
      '<p class="small center"><a class="link" href="privacy.html">Privacy</a> · <a class="link" href="terms.html">Terms</a></p>' + versionLine() +
    '</main>';
  }

  /** Small print on screens before the tabs, so the version can be checked without finishing setup. */
  function versionLine() { return '<p class="small muted center">Version ' + esc(C.VERSION) + '</p>'; }

  function accountCard() {
    var a = state.account;
    return '<section class="card" aria-labelledby="acct-h"><div class="cardhead"><h2 id="acct-h">' + root.LW.ui.icon('lock') + 'Account</h2></div>' +
      '<p class="small muted">Signed in with Google as <b>' + esc(a.email || a.name || 'your Google account') + '</b>.</p>' +
      '<div class="actions"><button type="button" class="btn ghost" data-a="signout">Sign out</button></div>' +
      '<p class="small" style="margin-bottom:0"><button type="button" class="link" data-a="delacct">Delete my account</button></p></section>';
  }

  /* ---------- appearance (ACC-6) ---------- */
  var T = root.LW.theme;
  function appearance() { return T.normalize(((state.rows.profile && state.rows.profile.preferences) || {}).appearance || (state.rows.profile ? null : T.saved())); }
  function phaseType() { var ph = root.LW.model.currentPhase(state.rows.phases); return ph ? ph.type : null; }
  function applyTheme() { T.apply(state.sheet && state.sheet.kind === 'appearance' ? state.sheet.choice : appearance(), phaseType()); }
  /** Profile › Training days (NUT-9b): the weekdays you usually train, for sport PR Forge doesn't see. */
  function trainingSheet() {
    var sh = state.sheet, names = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], ids = [1, 2, 3, 4, 5, 6, 0];
    return '<div class="scrim" data-a="close"></div><div class="sheet" role="dialog" aria-modal="true" aria-label="Training days"><div class="grab"></div><h2>Training days</h2>' +
      '<p class="small muted">The days you usually train, for anything PR Forge doesn\'t see (hockey, runs, classes). On these days Today suggests putting more of your carbs around training; your targets don\'t change.' + (state.pf.status === 'on' ? ' Days from PR Forge are added automatically.' : '') + '</p>' +
      '<div class="field"><span class="lab">Usually on</span><div class="chips2" role="group" aria-label="Weekdays">' + ids.map(function (d, i) {
        return '<button type="button" data-a="trday" data-v="' + d + '" aria-pressed="' + (sh.weekdays.indexOf(d) >= 0) + '">' + names[i] + '</button>'; }).join('') + '</div></div>' +
      '<div class="field"><label for="tr-label">What it is <span class="muted">optional</span></label><input type="text" id="tr-label" maxlength="30" placeholder="e.g. Hockey" value="' + esc(sh.label || '') + '"></div>' +
      '<p class="small muted">For a one-off game or a skipped session, use ⋯ on Today.</p>' +
      '<button type="button" class="btn block" data-a="trsave">Save</button></div>';
  }
  /* ---------- reminders (ACC-5) ---------- */
  var R = root.LW.reminders;
  function reminderPrefs() { return ((state.rows.profile && state.rows.profile.preferences) || {}).reminders || null; }
  function remindersSheet() {
    var sh = state.sheet, r = sh.r, st = R.status(R.push.env()), off = st === 'unconfigured' || st === 'unsupported' || st === 'install';
    var names = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], ids = [1, 2, 3, 4, 5, 6, 0], WD = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    var note = {
      unconfigured: 'Reminders aren\'t switched on for Leanward yet. They\'re coming soon.',
      unsupported: 'This browser can\'t show reminders. On iPhone, they work in Leanward from your Home Screen.',
      install: 'Reminders need Leanward on your Home Screen: in Safari, tap Share, then Add to Home Screen, and open Leanward from there.',
      denied: 'Notifications are off for Leanward. To get reminders, turn them on in iPhone Settings › Notifications › Leanward, then come back here.'
    }[st];
    var timeSel = function (k, id) {
      return '<select id="' + id + '" data-rm="' + k + '"' + (off ? ' disabled' : '') + '>' + R.times().map(function (t) { return '<option value="' + t + '"' + (r[k].time === t ? ' selected' : '') + '>' + R.niceTime(t) + '</option>'; }).join('') + '</select>';
    };
    var tick = function (k, label) { return '<label class="check"><input type="checkbox" data-rmon="' + k + '"' + (r[k].on ? ' checked' : '') + (off ? ' disabled' : '') + '> <b>' + label + '</b></label>'; };
    var ph = root.LW.model.currentPhase(state.rows.phases), cd = ph ? root.LW.checkin.dayFor((state.rows.profile && state.rows.profile.preferences) || {}, ph) : null;
    var days = r.weigh.days;
    return '<div class="scrim" data-a="close"></div><div class="sheet tall" role="dialog" aria-modal="true" aria-label="Reminders"><div class="grab"></div><h2>Reminders</h2>' +
      '<p class="small muted">All optional and off unless you turn them on. They never show your numbers or foods on the lock screen, and Leanward never sends anything else.</p>' +
      (note ? '<p class="small warn" role="status">' + esc(note) + '</p>' : '') +
      (!note && R.anyOn(reminderPrefs()) && state.push.here === 'none' ? '<p class="small muted">Your reminders are on, but not on this phone. Tap Save to get them here too.</p>' : '') +
      (sh.error ? '<p class="small warn">' + esc(sh.error) + '</p>' : '') +
      '<div class="card">' + tick('log', 'Log meals') + '<div class="field"><label for="rm-log">At</label>' + timeSel('log', 'rm-log') + '</div>' +
        '<p class="small muted">Skipped if you\'ve logged anything in the 3 hours before.</p></div>' +
      '<div class="card">' + tick('weigh', 'Weigh-in') + '<div class="field"><label for="rm-weigh">At</label>' + timeSel('weigh', 'rm-weigh') + '</div>' +
        '<div class="field"><span class="lab">On</span><div class="chips2" role="group" aria-label="Weigh-in days">' + ids.map(function (d, i) {
          return '<button type="button" data-a="rmday" data-v="' + d + '" aria-pressed="' + (!days || days.indexOf(d) >= 0) + '"' + (off ? ' disabled' : '') + '>' + names[i] + '</button>'; }).join('') + '</div></div>' +
        '<p class="small muted">Skipped if you\'ve already weighed in that day. Weekly is fine too, if daily weighing doesn\'t suit you.</p></div>' +
      '<div class="card">' + tick('checkin', 'Check-in day') +
        '<p class="small muted">' + R.niceTime(R.CHECKIN_TIME) + (cd != null ? ' on ' + WD[cd] + 's' : ' on your check-in day') + ', only while your weekly check-in is ready and not done.</p></div>' +
      '<p class="small muted">Nothing is sent if you haven\'t opened Leanward for 14 days: reminders pause until you come back.</p>' +
      '<button type="button" class="btn block" data-a="rmsave"' + (off || sh.busy ? ' disabled' : '') + '>' + (sh.busy ? 'Saving…' : 'Save') + '</button>' +
      (off || st === 'denied' ? '' : testCard(sh)) + '</div>';
  }
  /* Two tests that show where a reminder gets lost: on this phone (does iOS show Leanward's notifications?)
   * or on the way (the server sends one through Apple, like a real reminder, and says what Apple answered). */
  function testCard(sh) {
    var d = sh.diag || {}, h = d.helper;
    var upToDate = h && h.version === C.VERSION;
    var helperLine = h === undefined ? 'Checking…' : !h ? 'Not installed.'
      : (h.version ? h.version + (upToDate ? ' (up to date)' : ' (out of date; this screen is ' + C.VERSION + ')') : 'an old version that can\'t answer')
        + (h.waiting ? ' · a new one is waiting' : '') + (h.installing ? ' · a new one is installing' : '') + (h.controlled ? '' : ' · not in charge of this page');
    return '<details class="card" data-keep="rmtest"' + (sh.rmtest ? ' open' : '') + '><summary><b>Not getting reminders?</b></summary>' +
      '<p class="small muted">Background helper (receives reminders): ' + esc(helperLine) + '</p>' +
      (h && !upToDate ? '<button type="button" class="btn block" data-a="rmhelperupdate"' + (d.busy ? ' disabled' : '') + '>Update background helper</button>' : '') +
      (d.helperMsg ? '<p class="small" role="status">' + esc(d.helperMsg) + '</p>' : '') +
      '<button type="button" class="btn ghost block" data-a="rmtestlocal"' + (d.busy ? ' disabled' : '') + '>1. Show a test here</button>' +
      (d.local ? '<p class="small" role="status">' + esc(d.local) + '</p>' : '') +
      '<button type="button" class="btn ghost block" data-a="rmtestserver"' + (d.busy ? ' disabled' : '') + '>2. Send a test from the server</button>' +
      (d.server ? '<p class="small" role="status">' + esc(d.server) + '</p>' : '') +
      (h !== undefined && !upToDate ? '<button type="button" class="link" data-a="rmhelperreset">Still out of date? Reset the background helper</button>' : '') +
      '<p class="small muted">If test 1 doesn\'t appear, check iPhone Settings › Notifications › Leanward and any Focus. If 1 appears but 2 doesn\'t, the problem is between the server and this phone: note what test 2 said.</p></details>';
  }
  function loadHelper() {
    var sh = state.sheet;
    R.push.helper().then(function (h) { if (state.sheet === sh) { sh.diag = Object.assign({}, sh.diag, { helper: h }); render(); } }, function () {
      if (state.sheet === sh) { sh.diag = Object.assign({}, sh.diag, { helper: null }); render(); }
    });
  }
  function saveReminders(r, msg) {
    var p = state.rows.profile; if (!p) return Promise.resolve();
    return save([['lw_profiles', Object.assign({}, p, { preferences: Object.assign({}, p.preferences || {}, { reminders: r }) })]]).then(function () { state.sheet = false; toast(msg); render(); });
  }
  /** Once per start, with fresh settings: tell the server this phone is still here; learn if reminders are paused. */
  var touched = false;
  function touchReminders() {
    if (touched || !R.anyOn(reminderPrefs()) || root.navigator.onLine === false || !R.push.env().key) return;
    touched = true;
    R.push.touch().then(function (res) {
      // This phone's subscription was forgotten on the server (e.g. a sign-in on another account): save it again.
      if (res === 'missing' && R.push.env().permission === 'granted') return R.push.enable().then(function () { state.push.here = 'ok'; });
      state.push.here = res; refresh();
    }).catch(function () { touched = false; });
  }
  function pausedCard() {
    if (state.push.here !== 'paused') return '';
    return '<section class="card slim" role="status"><div class="row"><span class="small"><b>Reminders paused</b><br>You were away a while, so Leanward stopped sending them.</span><button type="button" class="btn sm" data-a="rmresume">Resume</button></div></section>';
  }
  // A tapped reminder opens its screen (sw.js adds ?open=<kind>, or sends it to the open window).
  var openReq = R.openFrom(root.location.search);
  if (openReq && root.history && root.history.replaceState) root.history.replaceState(null, '', root.location.pathname);
  function applyOpen() {
    if (!openReq || !state.loaded || state.ob || !screens.hasSetup()) return;
    var k = openReq; openReq = null;
    foodui.stop(); state.sheet = false; state.tab = 'home'; store.set('tab', 'home');
    if (k === 'weigh') progressui.actions.weigh();
    else if (k === 'checkin') screens.actions.checkin();
    else render();
    root.scrollTo(0, 0);
  }
  if (root.navigator.serviceWorker) root.navigator.serviceWorker.addEventListener('message', function (e) {
    var k = e.data && e.data.lwOpen;
    if (k === 'log' || k === 'weigh' || k === 'checkin') { openReq = k; applyOpen(); }
  });

  function appearanceSheet() {
    var c = state.sheet.choice, ph = phaseType() || 'recomp';
    return '<div class="scrim" data-a="close"></div><div class="sheet tall" role="dialog" aria-modal="true" aria-label="Appearance"><div class="grab"></div><h2>Appearance</h2>' +
      '<span class="sec">Mode</span><div class="seg">' + T.MODES.map(function (m) { return '<button type="button" data-a="apmode" data-v="' + m[0] + '" aria-pressed="' + (c.mode === m[0]) + '">' + m[1] + '</button>'; }).join('') + '</div>' +
      '<span class="sec">Text size</span><div class="seg">' + T.TEXT.map(function (m) { return '<button type="button" data-a="aptext" data-v="' + m[0] + '" aria-pressed="' + (c.text === m[0]) + '">' + m[1] + '</button>'; }).join('') + '</div>' +
      '<span class="sec">Color</span><div class="opts" role="radiogroup" aria-label="Color palette">' + T.PALETTES.map(function (p) {
        var pair = T.colors({ palette: p.id, follow: c.follow }, ph);
        return '<button type="button" class="opt" role="radio" aria-checked="' + (c.palette === p.id) + '" data-a="appal" data-v="' + p.id + '"><span class="row"><b>' + p.name + '</b><i class="swatch" style="background:linear-gradient(135deg,' + pair[0] + ',' + pair[1] + ')"></i></span><span class="small muted">' + p.note + '</span></button>';
      }).join('') + '</div>' +
      '<label class="check"><input type="checkbox" data-ap="follow"' + (c.follow ? ' checked' : '') + '> Change color with my phase</label>' +
      '<p class="small muted">On: each phase has its own color (cut, recomp, lean bulk, maintenance, nutrition). Off: the palette\'s one color everywhere. Mono turns color off for a calmer look.</p>' +
      '<button type="button" class="btn block" data-a="apsave">Save</button></div>';
  }

  /* ---------- delete my account (ACC-1) ---------- */
  function deleteSheet() {
    var sh = state.sheet, online = root.navigator.onLine !== false;
    return '<div class="scrim" data-a="close"></div><div class="sheet tall" role="dialog" aria-modal="true" aria-label="Delete my account"><div class="grab"></div><h2>Delete my account</h2>' +
      '<p class="small">This permanently deletes your Leanward account and everything in it: your diary, foods and meals, weigh-ins, measurements, phases, targets and settings. It can\'t be undone.</p>' +
      '<p class="small muted">PR Forge is a separate app: nothing there is deleted or changed. Leanward only disconnects from it on this phone.</p>' +
      '<p class="small muted">Want a copy first? <button type="button" class="link" data-a="exportjson">Export as JSON</button></p>' +
      (online ? '' : '<p class="small warn">You\'re offline. Deleting your account needs a connection.</p>') +
      (sh.error ? '<p class="small warn">' + esc(sh.error) + '</p>' : '') +
      '<div class="field"><label for="del-word">Type DELETE to confirm</label><input type="text" id="del-word" data-del="word" autocomplete="off" autocapitalize="characters" value="' + esc(sh.word || '') + '"></div>' +
      '<button type="button" class="btn block danger" data-a="delacctgo"' + (sh.busy ? ' disabled' : '') + '>' + (sh.busy ? 'Deleting…' : 'Delete my account and all my data') + '</button>' +
      '<button type="button" class="btn ghost block" data-a="close">Keep my account</button></div>';
  }

  function settingsCard() {
    var pfs = state.pf.status === 'on' ? 'Connected' + (state.pf.email ? ' as ' + state.pf.email : '') : state.pf.status === 'checking' ? 'Checking…' : 'Not connected';
    var UI = root.LW.ui, row = function (ic, label, sub, a, v) {
      return '<button type="button" class="setrow" data-a="' + a + '"' + (v ? ' data-v="' + v + '"' : '') + '>' + UI.icon(ic) + '<span><b>' + label + '</b><small>' + esc(sub) + '</small></span>' + UI.icon('chevron') + '</button>';
    };
    return '<section class="card" aria-labelledby="set-h"><div class="cardhead"><h2 id="set-h">' + UI.icon('gear') + 'Settings</h2></div>' +
      row('sparkle', 'Appearance', 'Color and light or dark', 'appearance') +
      row('fork', 'Meals', 'Rename, reorder or hide', 'slots') +
      row('target', 'Targets and phase', 'Open Plan', 'tab', 'phase') +
      row('clipboard', 'Weekly check-in', (function () { var p = (state.rows.profile && state.rows.profile.preferences) || {}, n = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays']; return p.checkinDay != null && p.checkinDay !== '' ? n[Number(p.checkinDay)] : 'Same weekday as your phase start'; })(), 'cidays') +
      row('bell', 'Reminders', R.summary(reminderPrefs()) + (state.push.here === 'paused' ? ' · paused' : ''), 'reminders') +
      row('dumbbell', 'Training days', (function () { var m = trainingPrefs(), n = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']; return m && m.weekdays && m.weekdays.length ? m.weekdays.slice().sort(function (a, b) { return ((a + 6) % 7) - ((b + 6) % 7); }).map(function (d) { return n[d]; }).join(', ') + (m.label ? ' · ' + m.label : '') : 'Hockey, runs, anything outside PR Forge'; })(), 'trdays') +
      // PR Forge opens Progress › Strength, where Connect and Key lifts live.
      row('dumbbell', 'PR Forge', pfs + (state.pf.status === 'on' ? ' · Key lifts' : ' · Connect'), 'ptab', 'strength') + '</section>';
  }
  function dataCard() {
    return '<section class="card" aria-labelledby="data-h"><div class="cardhead"><h2 id="data-h">' + root.LW.ui.icon('download') + 'Your data</h2></div>' +
      '<p class="small muted">Download everything you\'ve saved in Leanward: diary, your foods and meals, weigh-ins, measurements, phases and targets.</p>' +
      '<div class="actions"><button type="button" class="btn ghost" data-a="exportjson">Export as JSON</button><button type="button" class="btn ghost" data-a="exportcsv">Export as CSV</button></div>' +
      '<p class="small muted">JSON is one complete file. CSV is one spreadsheet file per kind of data. Lifts read from PR Forge stay in PR Forge and aren\'t included.</p></section>';
  }
  function supportCard() {
    return '<section class="card" aria-labelledby="sup-h"><div class="cardhead"><h2 id="sup-h">' + root.LW.ui.icon('heart') + 'Support</h2></div>' +
      '<p class="small muted">If tracking food or weight starts to feel stressful or takes over, you don\'t have to keep going alone. The National Alliance for Eating Disorders offers free support and help finding care.</p>' +
      '<p class="small"><a class="link" href="https://www.allianceforeatingdisorders.com/" target="_blank" rel="noopener">allianceforeatingdisorders.com</a></p>' +
      '<p class="small"><a class="link" href="privacy.html">Privacy</a> · <a class="link" href="terms.html">Terms</a></p></section>';
  }

  /* ---------- export (ACC-2) ---------- */
  /** Hands files to the person: the share sheet where it takes files (iPhone), otherwise a download for each. */
  function deliver(files) {
    var list = files.map(function (f) { return new root.File([f.text], f.name, { type: f.type }); });
    if (root.navigator.canShare && root.navigator.share && root.navigator.canShare({ files: list })) {
      return root.navigator.share({ files: list, title: 'Leanward export' }).then(function () { return 'shared'; }, function (e) { if (e && e.name === 'AbortError') return 'cancelled'; throw e; });
    }
    list.forEach(function (file, i) {
      root.setTimeout(function () {
        var url = root.URL.createObjectURL(file), a = doc.createElement('a');
        a.href = url; a.download = file.name; doc.body.appendChild(a); a.click(); a.remove();
        root.setTimeout(function () { root.URL.revokeObjectURL(url); }, 4000);
      }, i * 400);
    });
    return Promise.resolve('downloaded');
  }
  function exportData(kind) {
    if (!data) { toast('Your data isn\'t open yet. Try again in a moment.'); return; }
    var d = data, names = root.LW.sync.TABLES, H = root.LW.home, stamp = today();
    Promise.all(names.map(function (t) { return d.all(t); })).then(function (lists) {
      var tables = {}; names.forEach(function (t, i) { tables[t] = lists[i]; });
      var files = kind === 'json'
        ? [{ name: 'leanward-export-' + stamp + '.json', type: 'application/json', text: JSON.stringify(H.toExport(tables, { version: C.VERSION, exportedAt: new Date().toISOString(), email: state.account && state.account.email }), null, 2) }]
        : H.csvFiles(tables).map(function (f) { return { name: f.name.replace(/\.csv$/, '-' + stamp + '.csv'), type: 'text/csv', text: f.text }; });
      if (!files.length) { toast('Nothing to export yet'); return null; }
      return deliver(files).then(function (how) { if (how !== 'cancelled') toast(how === 'shared' ? 'Export ready' : 'Exported ' + files.length + ' file' + (files.length === 1 ? '' : 's')); });
    }).catch(function (e) { toast('Export didn\'t work: ' + ((e && e.message) || 'try again')); });
  }

  function syncRow() {
    var s = state.sync, waiting = s.pending ? ' · ' + s.pending + ' waiting' : '';
    var map = { idle: [null, 'Starting…'], syncing: [null, 'Syncing…'], synced: [true, 'Up to date' + waiting], offline: [null, 'Offline' + waiting], signin: [false, 'Sign in again'], error: [false, 'Problem' + waiting] };
    var m = map[s.state] || map.idle;
    return statusRow('Backup', m[0], m[1]) + (s.message && (s.state === 'error' || s.state === 'signin') ? '<p class="small muted">' + esc(s.message) + '</p>' : '');
  }

  function aboutCard() {
    var online = root.navigator.onLine !== false;
    return '<section class="card" aria-labelledby="about-h">' +
      '<div class="cardhead"><h2 id="about-h">' + root.LW.ui.icon('info') + 'About</h2><span class="small muted">Version ' + esc(C.VERSION) + '</span></div>' +
      '<details class="advanced"><summary>Advanced: connection and backup</summary>' +
      statusRow('Version', true, C.VERSION) +
      (state.swVersion ? statusRow('Background helper', state.swVersion === C.VERSION, state.swVersion) : '') +
      statusRow('Network', online, online ? 'Online' : 'Offline') +
      statusRow('Database', state.ping.ok, state.ping.ok ? state.ping.message : state.ping.ok === false ? 'Not connected' : 'Checking…') +
      (state.ping.ok === false ? '<p class="small muted">' + esc(state.ping.reason) + '</p>' : '') +
      statusRow('Works offline', state.sw === 'Ready', state.sw) +
      syncRow() +
      '<div class="actions"><button type="button" class="btn ghost" data-a="recheck">Check again</button>' +
      '<button type="button" class="btn ghost" data-a="testerror">Send a test error</button></div>' +
      '<p class="small muted">The test error goes to Leanward\'s own error table. It holds only technical details, never food or body data.</p>' +
      '</details></section>';
  }

  function tabView(id) {
    if (id === 'phase') return screens.phaseView();
    if (id === 'progress') return progressui.view();
    if (id === 'profile') return root.LW.ui.brandbar('') + '<div class="ttlrow"><div><h1>Profile</h1>' + (state.account && state.account.email ? '<span class="sub">' + esc(state.account.email) + '</span>' : '') + '</div></div>' + screens.profileCard() + settingsCard() + dataCard() + accountCard() + supportCard() + aboutCard();
    return diaryui.view();
  }

  /** While the account downloads on a new phone, or when there's no connection for the first setup. */
  function waitView() {
    var stuck = state.loaded && (state.sync.state === 'offline' || state.sync.state === 'error' || state.sync.state === 'signin');
    return '<main class="view signin"><div class="brand"><picture><source srcset="icons/mark-light.svg" media="(prefers-color-scheme: light)"><img src="icons/mark.svg" alt="" width="84" height="87"></picture><h1>Leanward</h1></div>' +
      '<section class="card"><h2>' + (stuck ? 'Connect to finish setting up' : 'Loading your account…') + '</h2>' +
      '<p class="small muted">' + (stuck ? 'Leanward needs the internet once, to check whether your account already has a phase and targets. ' + esc(state.sync.message || '') : 'Checking your account for saved data.') + '</p>' +
      (stuck ? (state.sync.state === 'signin' ? '<button type="button" class="btn block google" data-a="signin">' + GOOGLE + 'Sign in again</button>' : '<button type="button" class="btn block" data-a="retrysync">Try again</button>') : '') + '</section>' + versionLine() + '</main>';
  }

  function sheet() {
    if (!state.sheet) return '';
    if (state.sheet.kind === 'appearance') return appearanceSheet();
    if (state.sheet.kind === 'trdays') return trainingSheet();
    if (state.sheet.kind === 'reminders') return remindersSheet();
    if (state.sheet.kind === 'delacct') return deleteSheet();
    return diaryui.sheetView() || progressui.sheetView() || foodui.sheetView() || screens.sheetView() || '';
  }

  /** Redraw for background events (sync, connection, offline cache). Skipped during setup and while a
   *  sheet is open (search, food, scanner), which show none of them: redrawing there closes the iPhone
   *  date picker or keyboard and would stop the camera. */
  function refresh() { if (!state.ob && !state.sheet) render(); }

  // A redraw can blur a focused field, which fires "change", which asks for another redraw. Run them one at a time.
  var drawing = false, again = false, shownSheet = '';
  function render() {
    if (drawing) { again = true; return; }
    drawing = true;
    try {
      // Keep the sheet's scroll position when the same sheet redraws (tapping a row used to jump to the top).
      var keep = focusKey(), box = doc.querySelector('.sheet'), kind = state.sheet ? state.sheet.kind || 'sheet' : '';
      var top = box && kind && kind === shownSheet ? box.scrollTop : 0;
      draw();
      var nb = top && doc.querySelector('.sheet');
      if (nb) nb.scrollTop = top;
      restoreFocus(keep);
    } finally { drawing = false; }
    if (again) { again = false; render(); }
  }
  /* Keyboard and VoiceOver (§9): a redraw replaces the page, which would drop the focus. Remember the
   * focused button and put the focus back on its replacement; when a sheet opens, move the focus into
   * it. Text fields are left alone so the iPhone keyboard never pops up by itself. */
  function focusKey() {
    var el = doc.activeElement;
    if (!el || el === doc.body || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return null;
    return { id: el.id || '', a: el.dataset ? el.dataset.a || '' : '', v: el.dataset ? el.dataset.v || '' : '', inSheet: !!(el.closest && el.closest('.sheet')) };
  }
  function restoreFocus(keep) {
    var kind = state.sheet ? state.sheet.kind || 'sheet' : '', box = doc.querySelector('.sheet');
    var opened = kind && kind !== shownSheet;
    shownSheet = kind;
    if (opened && box) { box.setAttribute('tabindex', '-1'); try { box.focus({ preventScroll: true }); } catch (e) { /* older browsers */ } return; }
    if (!keep || (!keep.id && !keep.a)) return;
    var scope = keep.inSheet && box ? box : doc, target = null;
    if (keep.id) target = doc.getElementById(keep.id);
    if (!target && keep.a) {
      var list = scope.querySelectorAll('[data-a="' + keep.a + '"]');
      for (var i = 0; i < list.length; i++) if ((list[i].dataset.v || '') === keep.v) { target = list[i]; break; }
    }
    if (target && target !== doc.activeElement && !target.disabled) { try { target.focus({ preventScroll: true }); } catch (e) { /* ignore */ } }
  }

  function draw() {
    var app = doc.getElementById('app');
    applyTheme();
    if (!state.account) { app.innerHTML = signInView(); return; }
    if (state.ob) { app.innerHTML = screens.onboardingView().replace(/<\/main>$/, versionLine() + '</main>'); return; }
    if (!state.loaded || !screens.hasSetup()) {
      // First setup only once the phone knows the account has nothing saved (so onboarding never runs twice).
      if (state.loaded && state.everSynced) { screens.startOnboarding(); app.innerHTML = screens.onboardingView(); return; }
      app.innerHTML = waitView(); return;
    }
    var tabBtn = function (t) {
      return '<button type="button" data-a="tab" data-v="' + t[0] + '"' + (state.tab === t[0] ? ' aria-current="page"' : '') + '><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">' + ICONS[t[0]] + '</svg>' + t[1] + '</button>';
    };
    app.innerHTML = '<main class="view" id="view">' + tabView(state.tab) + '</main>' +
      '<nav class="tabs" aria-label="Main">' + tabBtn(TABS[0]) + tabBtn(TABS[1]) +
      '<button type="button" class="plus" data-a="add" aria-label="Log food">+</button>' +
      tabBtn(TABS[2]) + tabBtn(TABS[3]) + '</nav>' + sheet();
  }

  /* ---------- actions ---------- */
  var actions = {
    tab: function (v) { state.tab = tabOf(v); store.set('tab', state.tab); render(); root.scrollTo(0, 0); },
    close: function () { foodui.stop(); state.sheet = false; render(); },
    toastundo: function () { var u = toast.undo; toast.undo = null; doc.getElementById('toast').hidden = true; if (u) u(); },
    signin: function () {
      state.signingIn = true; render();
      cloud.auth.signIn().catch(function (e) {
        state.signingIn = false; render();
        toast((e && e.message) || 'Sign-in didn\'t start. Try again.');
      });
    },
    signout: function () {
      var n = state.sync.pending;
      var msg = n ? n + ' change' + (n === 1 ? ' hasn\'t' : 's haven\'t') + ' reached your account yet and will be lost if you sign out now. Sign out anyway?'
        : 'Sign out of Leanward on this phone? Your data stays in your account.';
      if (!root.confirm(msg)) return;
      var id = state.account && state.account.id;
      stopData();
      // Signing out of Leanward also ends the read-only PR Forge connection on this phone.
      PF.disconnect().then(function () { return cloud.auth.signOut(); }).then(function () { return id ? root.LW.db.destroy(id) : null; }).then(function () { setAccount(null); state.tab = 'home'; store.set('tab', 'home'); render(); });
    },
    retrysync: function () { if (syncer) syncer.now(); },
    appearance: function () { state.sheet = { kind: 'appearance', choice: appearance() }; render(); },
    trdays: function () { var m = trainingPrefs() || {}; state.sheet = { kind: 'trdays', weekdays: (m.weekdays || []).slice(), label: m.label || '' }; render(); },
    trday: function (v) { var d = Number(v), w = state.sheet.weekdays, i = w.indexOf(d); if (i >= 0) w.splice(i, 1); else w.push(d); var l = doc.getElementById('tr-label'); if (l) state.sheet.label = l.value; render(); },
    trsave: function () { var l = doc.getElementById('tr-label'), label = l ? l.value.trim().slice(0, 30) : state.sheet.label; saveTraining({ weekdays: state.sheet.weekdays.slice().sort(), label: label || null }, 'Training days saved'); },
    trmark: function (v) {
      var date = state.diaryDate || today(), m = trainingPrefs() || {};
      saveTraining({ days: root.LW.prforge.setMark(m.days || {}, date, v === 'on' ? true : v === 'off' ? false : null, today()) }, v === 'on' ? 'Marked as a training day' : v === 'off' ? 'Marked as a rest day' : 'Back to your usual schedule');
    },
    apmode: function (v) { state.sheet.choice.mode = v; render(); },
    aptext: function (v) { state.sheet.choice.text = v; render(); },
    appal: function (v) { state.sheet.choice.palette = v; render(); },
    apsave: function () {
      var p = state.rows.profile, choice = T.normalize(state.sheet.choice);
      if (!p) return;
      save([['lw_profiles', Object.assign({}, p, { preferences: Object.assign({}, p.preferences || {}, { appearance: choice }) })]]).then(function () { state.sheet = false; toast('Appearance saved'); render(); });
    },
    delacct: function () { state.sheet = { kind: 'delacct', word: '', busy: false, error: '' }; render(); },
    delacctgo: function () {
      var sh = state.sheet;
      if (String(sh.word || '').trim().toUpperCase() !== 'DELETE') { toast('Type DELETE to confirm'); return; }
      if (root.navigator.onLine === false) { toast('You\'re offline. Deleting needs a connection.'); return; }
      sh.busy = true; sh.error = ''; render();
      var id = state.account && state.account.id;
      cloud.auth.deleteAccount().then(function () {
        // The account is gone on the server; now clear this phone: PR Forge connection, the local copy, the session.
        stopData();
        return PF.disconnect().then(function () { return cloud.auth.signOut(); }).then(function () { return id ? root.LW.db.destroy(id) : null; }, function () { return null; })
          .then(function () { setAccount(null); state.tab = 'home'; store.set('tab', 'home'); state.sheet = false; render(); toast('Your account and data were deleted'); });
      }, function (e) {
        if (state.sheet && state.sheet.kind === 'delacct') { state.sheet.busy = false; state.sheet.error = 'Your account was not deleted: ' + ((e && e.message) || 'try again') + ' Nothing was removed.'; render(); }
      });
    },
    reminders: function () {
      state.sheet = { kind: 'reminders', r: R.normalize(reminderPrefs()), busy: false, error: '', diag: {} }; render(); loadHelper();
      if (state.push.here == null || state.push.here === 'none') R.push.current().then(function (s) { if (!s && state.push.here == null) { state.push.here = 'none'; render(); } }, function () {});
    },
    rmday: function (v) {
      var r = state.sheet.r, d = Number(v), days = r.weigh.days ? r.weigh.days.slice() : [0, 1, 2, 3, 4, 5, 6], i = days.indexOf(d);
      if (i >= 0) days.splice(i, 1); else days.push(d);
      r.weigh.days = days.length === 7 ? null : days.sort(); render();
    },
    rmsave: function () {
      var sh = state.sheet, r = sh.r;
      if (r.weigh.on && r.weigh.days && !r.weigh.days.length) { toast('Pick at least one weigh-in day, or turn it off'); return; }
      if (!R.anyOn(r)) {
        saveReminders(r, 'Reminders off');
        R.push.disable().then(function () { state.push.here = 'none'; }, function () {});
        return;
      }
      if (root.navigator.onLine === false) { toast('You\'re offline. Turning reminders on needs a connection.'); return; }
      // Straight from the tap, so iOS shows its permission question.
      var asked = R.push.enable();
      sh.busy = true; sh.error = ''; render();
      asked.then(function (res) {
        if (res === 'denied') { sh.busy = false; sh.error = 'Notifications weren\'t allowed, so reminders can\'t be sent. You can allow them in iPhone Settings › Notifications › Leanward.'; render(); return; }
        state.push.here = 'ok';
        return saveReminders(r, 'Reminders saved');
      }).catch(function (e) {
        if (state.sheet === sh) { sh.busy = false; sh.error = 'Reminders weren\'t turned on: ' + ((e && e.message) || 'try again') + ' Nothing was changed.'; render(); }
      });
    },
    rmhelperupdate: function () {
      var sh = state.sheet, d = sh.diag = sh.diag || {};
      if (root.navigator.onLine === false) { d.helperMsg = 'You\'re offline.'; render(); return; }
      d.busy = true; d.helperMsg = 'Updating…'; render();
      R.push.updateHelper().then(function (res) {
        d.helperMsg = { updated: 'Updated.', same: 'No newer version was found.', slow: 'Still updating. Close Leanward fully, open it again, and check here.', failed: 'The update didn\'t install. Try Reset below.', none: 'No helper is installed. Close Leanward fully and open it again.' }[res] || res;
      }, function (e) { d.helperMsg = 'Update didn\'t work: ' + ((e && e.message) || 'unknown') + '. Try Reset below.'; })
        .then(function () { d.busy = false; delete d.helper; render(); loadHelper(); });
    },
    rmhelperreset: function () {
      if (!root.confirm('Reset the background helper? Leanward reloads, and you\'ll need to turn reminders on again on this phone (Settings › Reminders › Save). Your data isn\'t affected.')) return;
      R.push.resetHelper().then(function () { store.set('tab', 'profile'); root.location.reload(); }, function (e) { toast('Reset didn\'t work: ' + ((e && e.message) || 'try again')); });
    },
    rmtestlocal: function () {
      var sh = state.sheet, d = sh.diag = sh.diag || {};
      if (R.push.env().permission !== 'granted') { d.local = 'Turn a reminder on and tap Save first, so iOS can ask for permission.'; render(); return; }
      R.push.localTest().then(function () { d.local = 'Sent. You should see it now (lock the phone if nothing shows while Leanward is open).'; render(); },
        function (e) { d.local = 'iOS didn\'t show it: ' + ((e && e.message) || 'unknown reason') + '.'; render(); });
    },
    rmtestserver: function () {
      var sh = state.sheet, d = sh.diag = sh.diag || {};
      if (root.navigator.onLine === false) { d.server = 'You\'re offline.'; render(); return; }
      d.busy = true; d.server = 'Sending…'; render();
      R.push.current().then(function (sub) {
        if (!sub) throw new Error('This phone isn\'t signed up for reminders yet. Turn one on and tap Save, then try again.');
        return R.push.serverTest();
      }).then(function (r) {
        var st = (r.statuses || []).join(', ');
        d.server = !r.phones ? 'Nothing sent: either a test went in the last minute (wait a minute and try again), or the server has no phone saved for you (turn a reminder on, tap Save, then try again).'
          : r.sent ? 'Sent to ' + r.sent + ' phone' + (r.sent === 1 ? '' : 's') + ' and Apple accepted it (' + st + '). Lock the phone now: "Test reminder" should appear within a minute.'
          : r.gone ? 'Apple says this phone\'s sign-up is no longer valid (' + st + '). Turn reminders off, Save, then on again and Save.'
          : 'Apple didn\'t accept it (' + (st || 'no answer') + ').' + (r.detail ? ' ' + r.detail : '');
      }).catch(function (e) { d.server = 'The test didn\'t go: ' + ((e && e.message) || 'try again') + (/\.$/.test((e && e.message) || '') ? '' : '.'); })
        .then(function () { d.busy = false; render(); });
    },
    rmresume: function () {
      R.push.resume().then(function () { state.push.here = 'ok'; toast('Reminders back on'); render(); }, function (e) { toast('Couldn\'t resume: ' + ((e && e.message) || 'try again')); });
    },
    exportjson: function () { exportData('json'); },
    exportcsv: function () { exportData('csv'); },
    recheck: function () { state.ping = { ok: null, reason: 'Checking…' }; render(); checkConnection(); },
    testerror: function () {
      reporter.report({ message: 'Test error from About this build (' + new Date().toISOString() + ')', source: root.location.href, line: 1, col: 1 })
        .then(function (sent) { toast(sent ? 'Test error sent' : 'Saved to send when the database is reachable'); });
    }
  };
  doc.addEventListener('click', function (e) {
    var el = e.target.closest('[data-a]');
    if (!el) return;
    var fn = actions[el.dataset.a] || screens.actions[el.dataset.a] || foodui.actions[el.dataset.a] || diaryui.actions[el.dataset.a] || progressui.actions[el.dataset.a];
    if (fn) { e.preventDefault(); fn(el.dataset.v, el); }
  });
  // Typing updates the form without redrawing it; choices that change the screen redraw on change.
  doc.addEventListener('input', function (e) {
    if (e.target.dataset.del === 'word' && state.sheet && state.sheet.kind === 'delacct') { state.sheet.word = e.target.value; return; }
    if (/^(number|text|search)$/.test(e.target.type) && (progressui.onInput(e.target) || foodui.onInput(e.target) || diaryui.onInput(e.target))) return;
    if (/^(number|text)$/.test(e.target.type)) screens.onInput(e.target);
  });
  doc.addEventListener('change', function (e) {
    if (state.sheet && state.sheet.kind === 'reminders' && (e.target.dataset.rm || e.target.dataset.rmon)) {
      var rk = e.target.dataset.rm || e.target.dataset.rmon;
      if (e.target.dataset.rm) state.sheet.r[rk].time = e.target.value; else { state.sheet.r[rk].on = e.target.checked; render(); }
      return;
    }
    if (/^(select-one|date|time)$/.test(e.target.type) && (progressui.onInput(e.target) || foodui.onInput(e.target) || diaryui.onInput(e.target))) return;
    if (e.target.dataset.ap === 'follow' && state.sheet && state.sheet.kind === 'appearance') { state.sheet.choice.follow = e.target.checked; render(); return; }
    if (/^(checkbox|select-one|date)$/.test(e.target.type)) screens.onInput(e.target);
    // Fields that change the whole calculation (e.g. a known maintenance) redraw when you leave them.
    else if (e.target.dataset.redraw) render();
  });
  doc.addEventListener('keydown', function (e) { if (e.key === 'Escape' && state.sheet) actions.close(); });
  // A section the person opened stays open when the screen redraws (data-keep names where it's remembered).
  doc.addEventListener('toggle', function (e) {
    var k = e.target && e.target.dataset && e.target.dataset.keep;
    if (!k) return;
    if (state.sheet && e.target.closest('.sheet')) state.sheet[k] = e.target.open; else state['open_' + k] = e.target.open;
  }, true);

  /* Pull a sheet down to close it. The pull starts on the sheet's top strip (the handle and title
   * row), or anywhere on the sheet once its contents are scrolled to the top and the finger isn't on
   * a control. Letting go past a third of the way closes it; otherwise it settles back. */
  var drag = null, GRIP_PX = 64, CLOSE_PX = 110;
  doc.addEventListener('touchstart', function (e) {
    var box = e.target.closest && e.target.closest('.sheet');
    if (!box || e.touches.length !== 1) { drag = null; return; }
    var y = e.touches[0].clientY, top = box.getBoundingClientRect().top;
    var onControl = !!e.target.closest('input, select, textarea, button, a, video, [data-a]');
    var inGrip = y - top <= GRIP_PX && !e.target.closest('input, select, textarea');
    if (!(inGrip || (box.scrollTop <= 0 && !onControl))) { drag = null; return; }
    drag = { box: box, y0: y, dy: 0, moved: false, inGrip: inGrip };
  }, { passive: true });
  doc.addEventListener('touchmove', function (e) {
    if (!drag) return;
    var dy = e.touches[0].clientY - drag.y0;
    if (!drag.moved) {
      if (dy < 8) { if (dy < -8) drag = null; return; }      // an upward move is a scroll, not a pull
      if (!drag.inGrip && drag.box.scrollTop > 0) { drag = null; return; }
      drag.moved = true; drag.box.classList.add('dragging');
    }
    drag.dy = Math.max(0, dy);
    drag.box.style.transform = 'translateY(' + drag.dy + 'px)';
    if (e.cancelable) e.preventDefault();
  }, { passive: false });
  function endDrag() {
    if (!drag) return;
    var d = drag; drag = null;
    if (!d.moved) return;
    d.box.classList.remove('dragging');
    if (d.dy >= Math.min(CLOSE_PX, d.box.offsetHeight / 3)) {
      if (doc.activeElement && doc.activeElement.blur) doc.activeElement.blur();
      actions.close();
    } else {
      d.box.classList.add('settling'); d.box.style.transform = '';
      root.setTimeout(function () { d.box.classList.remove('settling'); }, 220);
    }
  }
  doc.addEventListener('touchend', endDrag);
  doc.addEventListener('touchcancel', endDrag);

  /** A short message; with opts.undo, an Undo button that stays for 5 seconds. */
  function toast(msg, opts) {
    var t = doc.getElementById('toast'), undo = opts && opts.undo;
    toast.undo = undo || null;
    if (undo) { t.innerHTML = '<span>' + esc(msg) + '</span><button type="button" data-a="toastundo">Undo</button>'; t.classList.add('act'); }
    else { t.textContent = msg; t.classList.remove('act'); }
    t.hidden = false;
    clearTimeout(toast.timer); toast.timer = setTimeout(function () { t.hidden = true; toast.undo = null; }, undo ? 5000 : 2600);
  }

  /* Swipe a food or a meal row left to delete it (diaryui swipeOpen). A short swipe shows the Delete
   * button; a long one (past about half the row) deletes straight away. Undo is in the message. */
  var sw = null, swOpen = null, swJustMoved = 0, SW_BTN = 88;
  function swRow(box) { return box.querySelector(':scope > :not(.swdel)'); }
  function swShut(box) { if (!box) return; var r = swRow(box); if (r) r.style.transform = ''; box.classList.remove('open', 'full'); if (swOpen === box) swOpen = null; }
  doc.addEventListener('touchstart', function (e) {
    var box = e.target.closest && e.target.closest('.swipe');
    if (swOpen && swOpen !== box) swShut(swOpen);
    if (!box || e.touches.length !== 1 || e.target.closest('.swdel')) { sw = null; return; }
    sw = { box: box, x0: e.touches[0].clientX, y0: e.touches[0].clientY, dx: 0, lock: null, base: box.classList.contains('open') ? -SW_BTN : 0 };
  }, { passive: true });
  doc.addEventListener('touchmove', function (e) {
    if (!sw) return;
    var dx = e.touches[0].clientX - sw.x0, dy = e.touches[0].clientY - sw.y0;
    if (!sw.lock) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      sw.lock = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
      if (sw.lock === 'x') sw.box.classList.add('dragging');
    }
    if (sw.lock !== 'x') return;
    if (e.cancelable) e.preventDefault();
    sw.dx = Math.min(0, sw.base + dx);
    swRow(sw.box).style.transform = 'translateX(' + sw.dx + 'px)';
    sw.box.classList.toggle('full', -sw.dx > sw.box.offsetWidth * 0.55);
  }, { passive: false });
  function swEnd() {
    if (!sw) return;
    var s = sw; sw = null;
    if (s.lock !== 'x') return;
    swJustMoved = Date.now();
    s.box.classList.remove('dragging');
    var r = swRow(s.box);
    if (-s.dx > s.box.offsetWidth * 0.55) { r.style.transform = 'translateX(-100%)'; diaryui.actions.swipedel(s.box.dataset.swipe); return; }
    if (-s.dx > SW_BTN / 2) { r.style.transform = 'translateX(-' + SW_BTN + 'px)'; s.box.classList.add('open'); s.box.classList.remove('full'); swOpen = s.box; }
    else swShut(s.box);
  }
  doc.addEventListener('touchend', swEnd);
  doc.addEventListener('touchcancel', swEnd);
  // The tap that ends a swipe, or a tap on a row whose Delete is showing, shouldn't also open the row.
  doc.addEventListener('click', function (e) {
    var box = e.target.closest && e.target.closest('.swipe');
    if (e.target.closest && e.target.closest('.swdel')) return;
    if (Date.now() - swJustMoved < 350 || (box && box.classList.contains('open'))) { e.preventDefault(); e.stopPropagation(); if (box && Date.now() - swJustMoved >= 350) swShut(box); }
  }, true);

  /* ---------- M3 screens ---------- */
  // Training days from PR Forge (NUT-9), worked out from the summary already kept on the phone.
  // Training days (NUT-9): PR Forge workouts, plus what the person set themselves (NUT-9b, profile preferences).
  function trainingPrefs() { return ((state.rows.profile && state.rows.profile.preferences) || {}).training || null; }
  var training = function () {
    var pfOn = state.pf.status === 'on' && state.pf.data && state.pf.data.exercises, man = trainingPrefs();
    var hasMan = man && ((man.weekdays || []).length || Object.keys(man.days || {}).length);
    if (!pfOn && !hasMan) return null;
    var td = root.LW.prforge.trainingDays(pfOn ? state.pf.data.exercises : [], today(), man);
    td.pf = !!pfOn;
    return td;
  };
  /** Save training preferences (weekly schedule, label, day marks) with the profile. */
  function saveTraining(next, msg) {
    var p = state.rows.profile; if (!p) return;
    var prefs = Object.assign({}, p.preferences || {}, { training: Object.assign({}, trainingPrefs() || {}, next) });
    save([['lw_profiles', Object.assign({}, p, { preferences: prefs })]]).then(function () { state.sheet = false; toast(msg); render(); }, function (e) { toast('Couldn\'t save: ' + (e && e.message)); });
  }
  var screens = root.LW.screens.create({ state: state, render: function () { render(); }, toast: toast, esc: esc, save: save, today: today, lifts: function () { return pf.lifts(); }, training: training });
  var coach = function () { try { return screens.coach(); } catch (e) { return null; } };
  var diaryui = root.LW.diaryui.create({ state: state, render: function () { render(); }, toast: toast, esc: esc, save: save, remove: remove, today: today, training: training, coach: coach,
    checkinDue: function () { try { return screens.checkinDue(); } catch (e) { return null; } },
    phaseEnd: function () { try { return screens.phaseEnd(); } catch (e) { return null; } },
    notice: pausedCard });
  /* ---------- PR Forge, read-only (M6b) ---------- */
  var PF = root.LW.prforge;
  var pf = {
    /** After the phone copy opens: the saved summary, then whether PR Forge is connected, then a fresh read. */
    start: function (d) {
      var back = PF.returning(), why = PF.returnError();
      d.getMeta('prforge', null).then(function (saved) {
        if (d !== data) return null;
        state.pf.data = saved || null;
        return PF.session();
      }).then(function (s) {
        if (d !== data) return;
        state.pf.status = s ? 'on' : 'off'; state.pf.email = s ? s.email : '';
        if (back) {
          PF.cleanUrl();
          toast(s ? 'PR Forge connected' : 'PR Forge didn\'t connect' + (why ? ': ' + why : '. Try again.'));
        }
        refresh();
        if (s && root.navigator.onLine !== false) pf.refresh(false);
      });
    },
    connect: function () {
      if (root.navigator.onLine === false) { toast('You\'re offline. Connecting needs the internet.'); return; }
      PF.connect().catch(function (e) { toast((e && e.message) || 'The connection didn\'t start. Try again.'); });
    },
    refresh: function (byHand) {
      if (state.pf.busy || !data) return;
      var d = data;
      state.pf.busy = true; state.pf.error = ''; refresh();
      PF.session().then(function (s) {
        if (!s) { state.pf.status = 'off'; throw new Error('PR Forge needs you to sign in again.'); }
        return PF.load(s.id);
      }).then(function (summary) {
        if (d !== data) return;
        state.pf.data = summary; state.pf.busy = false;
        return d.setMeta('prforge', summary).then(function () { if (byHand) toast('Lifts updated'); refresh(); });
      }).catch(function (e) {
        state.pf.busy = false;
        state.pf.error = root.navigator.onLine === false ? '' : 'Couldn\'t read PR Forge: ' + ((e && e.message) || 'try again later') + (state.pf.data ? ' Showing what was read last time.' : '');
        if (byHand && root.navigator.onLine === false) toast('You\'re offline. Showing what was read last time.');
        refresh();
      });
    },
    disconnect: function () {
      if (!root.confirm('Disconnect PR Forge? Leanward stops reading your lifts and forgets the ones it read. Nothing changes in PR Forge.')) return;
      var d = data;
      PF.disconnect().then(function () {
        state.pf = { status: 'off', email: '', data: null, busy: false, error: '' };
        return d ? d.setMeta('prforge', null) : null;
      }).then(function () { toast('PR Forge disconnected'); render(); });
    },
    /** The chosen lifts for the progress read (calc/progress.js). */
    lifts: function () {
      var picks = ((state.rows.profile && state.rows.profile.preferences) || {}).keyLifts || [];
      return state.pf.data ? PF.forProgress(state.pf.data.exercises, picks) : {};
    }
  };
  var progressui = root.LW.progressui.create({ state: state, render: function () { render(); }, toast: toast, esc: esc, save: save, remove: remove, today: today, pf: pf, training: training, coach: coach, readCard: function () { return screens.readCard(); } });
  var foodui = root.LW.foodui.create({ state: state, render: function () { render(); }, toast: toast, esc: esc, save: save, remove: remove, today: today, slotLabel: diaryui.slotLabel, slotOptions: diaryui.slotOptions, slots: diaryui.slots, dayName: diaryui.dayName });

  /** Deletes a record (a tombstone until the cloud has it), reloads, and asks the Syncer to back it up. */
  function remove(table, id) {
    if (!data) return Promise.reject(new Error('Your data isn\'t open yet.'));
    return data.remove(table, id).then(loadRows).then(function () { if (syncer) syncer.changed(); });
  }

  /** Saves records to the phone's database (marked for upload), reloads, and asks the Syncer to back them up. */
  function save(rows) {
    if (!data) return Promise.reject(new Error('Your data isn\'t open yet. Try again in a moment.'));
    var d = data;
    return rows.reduce(function (p, r) { return p.then(function () { return d.put(r[0], r[1]); }); }, Promise.resolve())
      .then(loadRows).then(function () { if (syncer) syncer.changed(); });
  }
  function loadRows() {
    if (!data) return Promise.resolve();
    var d = data;
    return Promise.all([d.get('lw_profiles', 'me'), d.all('lw_goals'), d.all('lw_phases'), d.all('lw_target_sets'), d.all('lw_weights'), d.all('lw_measurements'), d.all('lw_diary_entries'), d.all('lw_custom_foods'), d.all('lw_saved_meals'), d.all('lw_recommendations'), d.all('lw_body_fat')])
      .then(function (r) {
        if (d !== data) return;
        state.rows = { profile: r[0] || null, goals: r[1], phases: r[2], sets: r[3], weights: r[4], waist: r[5].filter(function (m) { return m.site === 'waist' && !m.deleted; }), measures: r[5], diary: r[6],
          customs: r[7].filter(function (x) { return !x.deleted; }), meals: r[8].filter(function (x) { return !x.deleted; }),
          recs: r[9].filter(function (x) { return !x.deleted; }), bodyfat: r[10] };
        state.loaded = true;
        refresh();
        if (openReq) root.setTimeout(applyOpen, 0);
      });
  }

  /* ---------- sign-in ---------- */
  function setAccount(a) { state.account = a; store.set('account', a); if (a) startData(a); }

  /* ---------- the phone copy and its backup (M2) ---------- */
  function startData(a) {
    if (data && data.userId === a.id) return;
    stopData();
    root.LW.db.open(a.id).then(function (d) {
      data = d;
      return d.getMeta('sync', null).then(function (m) {
        state.everSynced = !!(m && m.lastSyncAt);
        syncer = cloud.Syncer(d, function (st) {
          state.sync = Object.assign({}, st);
          if (st.state === 'synced') { state.everSynced = true; loadRows().then(touchReminders); } else refresh();
        });
        return loadRows().then(function () { syncer.now(); pf.start(d); touchReminders(); });
      });
    }, function (e) { state.sync = { state: 'error', pending: 0, message: e && e.message }; state.loaded = true; render(); });
  }
  function stopData() {
    if (syncer) syncer.stop();
    if (data) data.close();
    syncer = null; data = null;
    state.sync = { state: 'idle', pending: 0 };
    state.rows = emptyRows(); state.loaded = false; state.everSynced = false; state.ob = null; state.sheet = false;
    state.pf = { status: 'checking', email: '', data: null, busy: false, error: '' };
    state.push = { here: null }; touched = false;
  }

  cloud.auth.init(function (account, event) {
    if (account) {
      var changed = !state.account || state.account.id !== account.id || state.account.email !== account.email;
      setAccount(account);
      cloud.auth.cleanUrl();
      if (changed) { state.signingIn = false; render(); }
    } else if (event === 'SIGNED_OUT') {
      setAccount(null); render();
    } else if (event === 'INITIAL_SESSION' && (cloud.auth.returning() || cloud.auth.error())) {
      // Back from Google, but the sign-in couldn't be finished (or Google sent an error).
      var why = cloud.auth.error();
      cloud.auth.cleanUrl(); state.signingIn = false; render();
      toast(why ? 'Sign-in didn\'t work: ' + why : 'Sign-in didn\'t finish. Try again.');
    }
    // A missing session at start-up while offline (e.g. an expired token) keeps the saved account,
    // so the app still opens; Supabase refreshes the session once the phone is back online.
  });

  /* ---------- connection + offline ---------- */
  function checkConnection() {
    cloud.ping().then(function (r) { state.ping = r; refresh(); if (r.ok) reporter.flush(); });
  }
  root.addEventListener('online', function () { refresh(); checkConnection(); });
  root.addEventListener('offline', refresh);

  function registerServiceWorker() {
    var local = /^(localhost|127\.0\.0\.1)$/.test(root.location.hostname);
    if (!('serviceWorker' in root.navigator)) { state.sw = 'Not supported here'; return; }
    // Off on localhost so a refresh always shows your latest edits; add ?sw=1 to test offline locally.
    if (local && !/[?&]sw=1/.test(root.location.search)) { state.sw = 'Off on localhost'; return; }
    // Ask for the newest helper on every start too: iOS can be slow to check by itself.
    root.navigator.serviceWorker.register('sw.js').then(function (reg) { try { reg.update().catch(function () {}); } catch (e) { /* older browsers */ } return root.navigator.serviceWorker.ready; })
      .then(function () { state.sw = 'Ready'; refresh(); return R.push.helper(); }, function () { state.sw = 'Could not start'; refresh(); })
      .then(function (h) { if (h && h.version) { state.swVersion = h.version; refresh(); } }, function () {});
  }

  render();
  if (state.account) startData(state.account);
  registerServiceWorker();
  checkConnection();
  reporter.flush();
})(this);
