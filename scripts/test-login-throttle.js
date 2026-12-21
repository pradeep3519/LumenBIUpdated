/* ===========================================================================
   scripts/test-login-throttle.js — services/loginThrottle.js, and that
   /api/login actually applies it. The HTTP part runs only when a sample
   server is up (PIVOT_URL, default http://localhost:3000).

   Run:  node scripts/test-login-throttle.js
   =========================================================================== */

const t = require('../services/loginThrottle');

let failures = 0, total = 0;
function check(label, ok, detail) {
  total++;
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : '*** FAIL ***'}  ${label}${!ok && detail !== undefined ? '  (got ' + JSON.stringify(detail) + ')' : ''}`);
}

(async () => {
  console.log('── Throttle rules ──');
  t.reset();
  const now = 1_000_000;
  for (let i = 0; i < t.MAX_PER_ACCOUNT - 1; i++) t.recordFailure('1.1.1.1', 'Alice', now + i);
  check('below the limit, attempts proceed', t.check('1.1.1.1', 'alice', now + 100) === null);
  t.recordFailure('1.1.1.1', 'alice', now + 200);
  const wait = t.check('1.1.1.1', 'ALICE', now + 300);
  check('at the limit, the account is paused (username case ignored)', wait > 0, wait);
  check('...for no longer than the window', wait <= t.WINDOW_MS / 1000, wait);
  check('another address is not affected', t.check('2.2.2.2', 'alice', now + 300) === null);
  check('another account from the same address is not affected', t.check('1.1.1.1', 'bob', now + 300) === null);
  check('failures age out after the window', t.check('1.1.1.1', 'alice', now + 200 + t.WINDOW_MS) === null);

  t.reset();
  for (let i = 0; i < 3; i++) t.recordFailure('1.1.1.1', 'alice', now);
  t.recordSuccess('1.1.1.1', 'alice');
  for (let i = 0; i < t.MAX_PER_ACCOUNT - 1; i++) t.recordFailure('1.1.1.1', 'alice', now);
  check('a successful sign-in clears that account\'s count', t.check('1.1.1.1', 'alice', now) === null);

  t.reset();
  for (let i = 0; i < t.MAX_PER_ADDRESS; i++) t.recordFailure('3.3.3.3', 'user' + i, now);
  check('spraying many usernames from one address is paused too', t.check('3.3.3.3', 'fresh-name', now) > 0);
  t.reset();

  const BASE = process.env.PIVOT_URL || 'http://localhost:3000';
  let up = false;
  try { up = (await fetch(BASE + '/api/auth-info')).ok; } catch (e) { /* not running */ }
  if (!up) {
    console.log(`\n(no server at ${BASE}; skipped the HTTP check)`);
  } else {
    console.log('\n── /api/login applies it ──');
    const name = 'throttle-probe-' + Date.now();
    const statuses = [];
    for (let i = 0; i <= t.MAX_PER_ACCOUNT; i++) {
      const r = await fetch(BASE + '/api/login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: name, password: 'wrong' }),
      });
      statuses.push(r.status);
      if (r.status === 429) {
        check('the 429 carries Retry-After', Number(r.headers.get('retry-after')) > 0, r.headers.get('retry-after'));
        const body = await r.json();
        check('...and a readable message', /Too many failed sign-in attempts/.test(body.error), body.error);
      }
    }
    check(`wrong passwords get 401 until the limit, then 429`,
      statuses.slice(0, t.MAX_PER_ACCOUNT).every(s => s === 401) && statuses[t.MAX_PER_ACCOUNT] === 429, statuses);
  }

  console.log(`\n${total - failures}/${total} checks passed${failures ? '  *** FAILURES ABOVE ***' : ''}`);
  process.exit(failures ? 1 : 0);
})();
