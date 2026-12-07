/* Leanward browser tests: a stand-in for supabase-js, served in place of js/vendor/supabase.js.
 * One signed-in test user; synced tables are served from window.__seed (a function there gets the
 * query's .eq() filters, e.g. a food looked up by id); uploads are recorded in window.__pushed; every
 * rpc is recorded in window.__rpc and answered from window.__rpcAnswer (a function there gets the args);
 * functions.invoke is recorded in window.__invoked and answered from window.__invokeAnswer.
 * Nothing here reaches the network. Not a test file (no .test.js). */
(function () {
  var U = { id: '00000000-0000-4000-8000-000000000001', email: 'tester@example.com', user_metadata: {} };
  window.__rpc = []; window.__pushed = {};
  function q(table) {
    var up = null, self, filters = {};
    var res = function () {
      if (up) return { data: up.map(function (r) { return { id: r.id, updated_at: new Date().toISOString() }; }), error: null };
      if (table === 'lw_ping') return { data: { message: 'Connected' }, error: null };
      var rows = (window.__seed || {})[table];
      if (typeof rows === 'function') rows = rows(filters);
      return { data: rows === undefined ? [] : rows, error: null };
    };
    self = new Proxy({}, { get: function (t, k) {
      if (k === 'then') return function (ok, bad) { return Promise.resolve(res()).then(ok, bad); };
      if (k === 'eq') return function (col, val) { filters[col] = val; return self; };
      if (k === 'upsert' || k === 'insert') return function (r) { up = [].concat(r); (window.__pushed[table] = window.__pushed[table] || []).push.apply(window.__pushed[table], up); return self; };
      return function () { return self; };
    } });
    return self;
  }
  window.supabase = { createClient: function () {
    return {
      auth: {
        onAuthStateChange: function (cb) { setTimeout(function () { cb('INITIAL_SESSION', { user: U }); }, 0); return { data: { subscription: { unsubscribe: function () {} } } }; },
        getSession: function () { return Promise.resolve({ data: { session: { user: U } } }); },
        signOut: function () { return Promise.resolve({}); }
      },
      from: q,
      rpc: function (name, args) {
        window.__rpc.push([name, args]);
        var r = (window.__rpcAnswer || {})[name];
        if (typeof r === 'function') r = r(args);
        return Promise.resolve({ data: r === undefined ? null : r, error: null });
      },
      functions: { invoke: function (name, o) {
        window.__invoked = [name, o];
        return Promise.resolve({ data: window.__invokeAnswer || { phones: 1, sent: 1, gone: 0, failed: 0, statuses: [201], reasons: [] }, error: null });
      } }
    };
  } };
})();
