/* ===========================================================================
   scripts/test-sql-connect.js — "Use my SQL login" (POST /api/sql-connect,
   /api/sql-disconnect) and what it means for the connection a query uses.

   Pinned down without a live SQL Server (the pools are stubbed):
     - only an app-account session may attach a login, only when there is a
       database, and a SQL-login session can neither swap nor drop its own
     - a wrong password leaves the session on what it had, and is counted
       toward the sign-in throttle; an unreachable server is not counted
     - success files the pool under the session and remembers the login
     - the row-cache identity is the SQL login, not the app username
     - once attached, a pool that has gone (idle, restart) refuses to run
       rather than falling back to the shared service account
     - /api/me reports which login queries run as, and whether it is offered

   Run:  node scripts/test-sql-connect.js
   =========================================================================== */

process.env.DB_NAME = process.env.DB_NAME || 'TestDb';
process.env.AUTH_MODE = 'both';
const express = require('express');
const http = require('http');

let failures = 0, total = 0;
function check(label, ok, detail) {
  total++;
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : '*** FAIL ***'}  ${label}${!ok && detail !== undefined ? '  (got ' + JSON.stringify(detail) + ')' : ''}`);
}

// ── Fake pools: credentials the fake SQL Server accepts ───────────────────
const sqlServer = { behaviour: 'accept', credentials: { carol_sql: 'right', dave_sql: 'right2' } };
const pools = new Map(); // sid -> { username, pool }
const fakePools = {
  async openForSession(sid, username, password) {
    pools.delete(sid);
    if (sqlServer.behaviour === 'unreachable') throw Object.assign(new Error('Could not reach SQL Server: timeout'), { kind: 'unreachable' });
    if (sqlServer.credentials[username] !== password) throw Object.assign(new Error('SQL Server rejected those credentials.'), { kind: 'rejected' });
    const pool = { name: username };
    pools.set(sid, { username, pool });
    return pool;
  },
  async closeForSession(sid) { pools.delete(sid); },
  rekeySession(a, b) { const e = pools.get(a); if (!e) return; pools.delete(a); pools.set(b, e); },
  hasPool: sid => pools.has(sid),
  loginFor: sid => (pools.get(sid) || {}).username || null,
  getPoolForSession: sid => (pools.get(sid) || {}).pool || null,
  stats: () => ({ active: pools.size, users: [] }),
  sweepIdlePools() {},
};
const poolsPath = require.resolve('../services/userPools');
require.cache[poolsPath] = { id: poolsPath, filename: poolsPath, loaded: true, exports: fakePools };
const dbPath = require.resolve('../config/db');
const shared = { name: 'shared' };
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: { getPool: async () => shared, resetPool() {}, sql: {} } };

const { router } = require('../middleware/auth');
const { connectionFor } = require('../services/connectionFor');

// One server; the test says which session each request belongs to.
const sessions = {
  'sid-local': { user: { username: 'carol', role: 'member', source: 'local' } },
  'sid-sql': { user: { username: 'alice', role: 'member', source: 'sql' } },
};
const app = express();
app.use(express.json());
app.use((req, res, next) => { req.sessionID = req.get('x-sid'); req.session = sessions[req.sessionID]; next(); });
app.use(router);
app.get('/whoruns', async (req, res) => {
  try { const c = await connectionFor(req); res.json({ pool: c.pool.name, identity: c.identity, perUser: c.perUser }); }
  catch (e) { res.status(e.status || 500).json({ error: e.message, code: e.code }); }
});

function call(server, method, path, sid, body) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : '';
    const req = http.request({ host: '127.0.0.1', port: server.address().port, method, path,
      headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data), 'x-sid': sid } }, res => {
      let text = ''; res.on('data', c => { text += c; });
      res.on('end', () => { let json = {}; try { json = JSON.parse(text); } catch (_) {} resolve({ status: res.statusCode, json }); });
    });
    req.on('error', reject);
    req.end(data);
  });
}

(async () => {
  const server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  const L = 'sid-local';

  console.log('\nBefore attaching\n');
  let me = await call(server, 'GET', '/api/me', L);
  check('an app-account session on an instance with a database is offered it', me.json.sqlConnection.attachable === true, me.json);
  let who = await call(server, 'GET', '/whoruns', L);
  check('...and its queries run on the shared account', who.json.pool === 'shared' && !who.json.perUser, who.json);

  console.log('\nA wrong password\n');
  let r = await call(server, 'POST', '/api/sql-connect', L, { sqlUsername: 'carol_sql', sqlPassword: 'nope' });
  check('is refused with 400, not 401 (which the app reads as "signed out")', r.status === 400, r);
  check('...and says SQL Server rejected it', /rejected/.test(r.json.error), r.json);
  check('...and leaves no pool behind', !pools.has(L) && !pools.has(L + ':sql-connect'), [...pools.keys()]);

  console.log('\nThe right password\n');
  r = await call(server, 'POST', '/api/sql-connect', L, { sqlUsername: 'carol_sql', sqlPassword: 'right' });
  check('connects', r.status === 200 && r.json.as === 'carol_sql', r);
  check('...the pool is filed under the session', fakePools.loginFor(L) === 'carol_sql' && !pools.has(L + ':sql-connect'), [...pools.entries()]);
  check('...and the session remembers it was attached', sessions[L].sqlAttached === 'carol_sql', sessions[L]);
  who = await call(server, 'GET', '/whoruns', L);
  check('queries now run on that login', who.json.pool === 'carol_sql' && who.json.perUser, who.json);
  check('...and the cache identity is the SQL login, not the app username', who.json.identity === 'carol_sql', who.json);
  me = await call(server, 'GET', '/api/me', L);
  check('/api/me says which login queries run as', me.json.sqlConnection.connected && me.json.sqlConnection.as === 'carol_sql', me.json);

  console.log('\nA wrong password while attached\n');
  r = await call(server, 'POST', '/api/sql-connect', L, { sqlUsername: 'dave_sql', sqlPassword: 'wrong' });
  check('is refused', r.status === 400, r);
  check('...and the session keeps the login it had', fakePools.loginFor(L) === 'carol_sql', [...pools.entries()]);
  r = await call(server, 'POST', '/api/sql-connect', L, { sqlUsername: 'dave_sql', sqlPassword: 'right2' });
  check('switching to another login with its right password works', r.status === 200 && fakePools.loginFor(L) === 'dave_sql', r);

  console.log('\nWhen the pool goes away\n');
  pools.delete(L); // idle timeout or restart
  who = await call(server, 'GET', '/whoruns', L);
  check('nothing runs: 409, not the shared account', who.status === 409 && who.json.code === 'sql-detached', who);
  me = await call(server, 'GET', '/api/me', L);
  check('/api/me says it is disconnected and which login it was', me.json.sqlConnection.detached && me.json.sqlConnection.attachedAs === 'dave_sql', me.json);

  console.log('\nStopping\n');
  r = await call(server, 'POST', '/api/sql-disconnect', L);
  check('stopping works', r.status === 200 && !sessions[L].sqlAttached, r);
  who = await call(server, 'GET', '/whoruns', L);
  check('...and queries are back on the shared account, by choice', who.json.pool === 'shared', who.json);

  console.log('\nA session that signed in with a SQL login\n');
  pools.set('sid-sql', { username: 'alice', pool: { name: 'alice' } });
  r = await call(server, 'POST', '/api/sql-connect', 'sid-sql', { sqlUsername: 'carol_sql', sqlPassword: 'right' });
  check('cannot swap to another login', r.status === 409 && fakePools.loginFor('sid-sql') === 'alice', r);
  r = await call(server, 'POST', '/api/sql-disconnect', 'sid-sql');
  check('cannot drop its own and land on the shared account', r.status === 409 && pools.has('sid-sql'), r);
  me = await call(server, 'GET', '/api/me', 'sid-sql');
  check('...and is not offered it', me.json.sqlConnection.attachable === false, me.json);

  console.log('\nAn unreachable server, and guessing\n');
  sqlServer.behaviour = 'unreachable';
  r = await call(server, 'POST', '/api/sql-connect', L, { sqlUsername: 'erin_sql', sqlPassword: 'x' });
  check('unreachable is 503, not "wrong password"', r.status === 503 && /reach/.test(r.json.error), r);
  sqlServer.behaviour = 'accept';
  let statuses = [];
  for (let i = 0; i < 9; i++) statuses.push((await call(server, 'POST', '/api/sql-connect', L, { sqlUsername: 'erin_sql', sqlPassword: 'guess' + i })).status);
  check('eight wrong guesses for one login are allowed, the ninth is throttled (429)',
    statuses.slice(0, 8).every(s => s === 400) && statuses[8] === 429, statuses);
  r = await call(server, 'POST', '/api/sql-connect', L, { sqlUsername: 'carol_sql', sqlPassword: 'right' });
  check('...another login is not locked by it', r.status === 200, r);

  console.log('\nMissing pieces\n');
  r = await call(server, 'POST', '/api/sql-connect', L, { sqlUsername: 'carol_sql' });
  check('no password: 400', r.status === 400, r);
  r = await call(server, 'POST', '/api/sql-connect', 'sid-nobody', { sqlUsername: 'carol_sql', sqlPassword: 'right' });
  check('not signed in: 401', r.status === 401, r);
  const { env } = require('../config/env');
  const db = env.db.database; env.db.database = '';
  r = await call(server, 'POST', '/api/sql-connect', L, { sqlUsername: 'carol_sql', sqlPassword: 'right' });
  me = await call(server, 'GET', '/api/me', L);
  env.db.database = db;
  check('no database configured: refused, and not offered', r.status === 400 && me.json.sqlConnection.attachable === false, [r, me.json]);

  server.close();
  console.log(`\n${total - failures}/${total} passed`);
  process.exit(failures ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
