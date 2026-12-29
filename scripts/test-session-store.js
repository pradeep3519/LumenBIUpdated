/* ===========================================================================
   scripts/test-session-store.js — the file session store under concurrent
   writes. Many set() calls on one session at once (as parallel requests do)
   must all succeed, leave valid JSON holding one of the values, and leave no
   temporary files behind.
   =========================================================================== */
const fs = require('fs');
const os = require('os');
const path = require('path');
const FileSessionStore = require('../services/fileSessionStore');

let fails = 0;
const check = (label, cond, detail) => {
  if (cond) console.log('  ok    ' + label);
  else { fails++; console.log('  FAIL  ' + label + (detail !== undefined ? '\n        ' + JSON.stringify(detail) : '')); }
};

(async () => {
  console.log('\nFile session store\n');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sess-'));
  const store = new FileSessionStore(dir);
  const N = 60;
  const errs = await Promise.all(Array.from({ length: N }, (_, i) =>
    new Promise(res => store.set('abc', { user: 'u', n: i, cookie: {} }, err => res(err ? err.code || err.message : null)))));
  const failed = errs.filter(Boolean);
  check(`${N} concurrent writes to one session all succeed`, failed.length === 0, failed.slice(0, 3));
  const left = fs.readdirSync(dir);
  check('no temporary files are left behind', left.length === 1 && left[0] === 'abc.json', left);
  const got = await new Promise(res => store.get('abc', (err, v) => res({ err, v })));
  check('the file holds one complete value', !got.err && got.v && Number.isInteger(got.v.n), got);
  await new Promise(res => store.destroy('abc', res));
  check('destroy removes it', fs.readdirSync(dir).length === 0);
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(fails ? `\n${fails} check(s) failed.` : '\nAll checks passed.');
  process.exit(fails ? 1 : 0);
})();
