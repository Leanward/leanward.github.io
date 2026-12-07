/* LOG-16: the database accepts entries logged from a pasted list (logged_via 'paste'), counts them in
 * lw_metrics, still refuses unknown values, and schema.sql stays safe to run again. Real PostgreSQL. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const { BIN, withPostgres, SCHEMA } = require('./pg.js');

const U = '00000000-0000-4000-8000-0000000000d1';

test('logged_via accepts "paste" and lw_metrics counts it', { skip: BIN ? false : 'PostgreSQL not installed' }, () => {
  withPostgres({ users: [U] }, (db) => {
    db.file('schema.sql', fs.readFileSync(SCHEMA, 'utf8'));
    assert.equal(db.run('schema.sql').status, 0);
    const again = db.run('schema.sql');
    assert.equal(again.status, 0, 'safe to run twice: ' + again.stderr);
    const row = (id, via) => `insert into public.lw_diary_entries (user_id, id, date, slot, food_source, name, kcal, logged_via) values ('${U}', '${id}', current_date, 'lunch', 'usda', 'Pizza crust', 400, '${via}');`;
    db.file('ok.sql', row('p1', 'paste') + '\n' + row('p2', 'paste') + '\nselect via_paste from public.lw_metrics;');
    const ok = db.run('ok.sql');
    assert.equal(ok.status, 0, ok.stderr);
    assert.equal(ok.stdout.trim(), '2');
    db.file('bad.sql', row('p3', 'nonsense'));
    assert.notEqual(db.run('bad.sql').status, 0, 'unknown values are still refused');
  });
});
