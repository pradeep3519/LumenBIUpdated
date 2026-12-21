/* ===========================================================================
   scripts/test-auth-modes.js

   Since 2026-08-22 the SQL Server login IS the Lumen BI account. That branch
   of middleware/auth.js cannot run in a container with no SQL Server, and
   "we could not test it" is not an acceptable answer for the code that
   decides who gets in. So the pool and the user store are stubbed and
   authenticate() is called directly.

   What is being pinned down here:
     • which store is tried first, and what happens when it says no
     • that an UNREACHABLE server never becomes "incorrect password"
     • that falling back to a local account is reported, never silent
     • that a role-only record (no password) cannot be used to sign in
     • how the app role is decided for a SQL login

   Run:  node scripts/test-auth-modes.js
   =========================================================================== */

const assert = require('assert');

// ── Stubs, installed before middleware/auth.js is first required ───────────
const poolsPath = require.resolve('../services/userPools');
const usersPath = require.resolve('../services/users');

const sqlServer = {
  // What the fake SQL Server will do on the next connect attempt.
  behaviour: 'accept',           // 'accept' | 'reject' | 'unreachable'
  credentials: { alice: 'db-pass' },
  serverRoles: { isSysadmin: 0, isDbOwner: 0 },
  opened: [],
  rekeyed: [],
  closed: [],
};

const fakePools = {
  async openForSession(sessionId, username, password) {
    sqlServer.opened.push({ sessionId, username });
    if (sqlServer.behaviour === 'unreachable') {
      throw Object.assign(new Error('Could not reach SQL Server: timeout'), { kind: 'unreachable' });
    }
    if (sqlServer.behaviour === 'reject' || sqlServer.credentials[username] !== password) {
      throw Object.assign(new Error('SQL Server rejected those credentials.'), { kind: 'rejected' });
    }
    return {
      request: () => ({
        query: async () => ({ recordset: [{ ...sqlServer.serverRoles }] }),
      }),
    };
  },
  async closeForSession(id) { sqlServer.closed.push(id); },
  rekeySession(a, b) { sqlServer.rekeyed.push([a, b]); },
  hasPool: () => false,
  getPoolForSession: () => null,
  stats: () => ({ active: 0, users: [] }),
  sweepIdlePools() {},
};

const localStore = {
  // alice has BOTH a local account and a SQL login, with different passwords.
  // bob is a role-only record: a SQL login designated as an admin, no password.
  accounts: { alice: 'app-pass' },
  roles: { bob: 'admin' },
};

const fakeUsers = {
  async verifyLogin(username, password) {
    if (localStore.accounts[username] === undefined) return null;
    return localStore.accounts[username] === password
      ? { username, role: 'member' }
      : null;
  },
  designatedRole(username) { return localStore.roles[username] || null; },
  findUser: () => null,
  isRoleOnly: () => false,
  addUser: async () => {},
  setRole: () => {},
  hasAnyUsers: () => true,
  listUsernames: () => [],
  loadUsers: () => [],
};

const stub = (p, exports) => { require.cache[p] = { id: p, filename: p, loaded: true, exports }; };
stub(poolsPath, fakePools);
stub(usersPath, fakeUsers);

const { env } = require('../config/env');
const { _internals } = require('../middleware/auth');
const { authenticate, resolveRole, _resetSqlMemo } = _internals;

// ── Harness ────────────────────────────────────────────────────────────────
let failures = 0;
const check = (label, cond, detail) => {
  if (cond) console.log(`  ok    ${label}`);
  else { failures++; console.log(`  FAIL  ${label}${detail ? '\n        ' + detail : ''}`); }
};

function configure({ mode, database = 'HedgeFundDemo', behaviour = 'accept', serverRoles }) {
  env.AUTH_MODE = mode;
  env.db.database = database;
  sqlServer.behaviour = behaviour;
  sqlServer.serverRoles = serverRoles || { isSysadmin: 0, isDbOwner: 0 };
  sqlServer.opened = [];
  _resetSqlMemo();
}

(async () => {
  console.log('\nAuth: one credential, two possible stores\n');

  // ── AUTH_MODE=both — the deployed default ────────────────────────────────
  configure({ mode: 'both' });
  let r = await authenticate('sess1', 'alice', 'db-pass');
  check('SQL credential signs in and is marked as the SQL identity',
    r.user && r.user.source === 'sql' && r.sqlConnection.connected === true, JSON.stringify(r));
  check('the SQL branch is tried before the local one',
    sqlServer.opened.length === 1, JSON.stringify(sqlServer.opened));

  configure({ mode: 'both' });
  r = await authenticate('sess2', 'alice', 'app-pass');
  check('a local account still works when SQL rejects the credential',
    r.user && r.user.source === 'local', JSON.stringify(r));
  check('falling back to the shared database account is reported, not silent',
    r.sqlConnection && r.sqlConnection.usingSharedAccount === true, JSON.stringify(r.sqlConnection));

  configure({ mode: 'both' });
  r = await authenticate('sess3', 'alice', 'neither-password');
  check('a credential neither store accepts is a 401',
    !r.user && r.status === 401, JSON.stringify(r));

  configure({ mode: 'both' });
  r = await authenticate('sess4', 'nobody', 'whatever');
  check('an unknown username is a 401', !r.user && r.status === 401, JSON.stringify(r));

  // An unreachable server says nothing about the password. Reporting it as a
  // wrong password would send someone hunting for the wrong problem.
  configure({ mode: 'both', behaviour: 'unreachable' });
  r = await authenticate('sess5', 'alice', 'app-pass');
  check('an unreachable server still lets a local account in',
    r.user && r.user.source === 'local', JSON.stringify(r));
  configure({ mode: 'both', behaviour: 'unreachable' });
  r = await authenticate('sess6', 'alice', 'wrong');
  check('an unreachable server is named in the error, not hidden behind "wrong password"',
    !r.user && /unreachable|could not reach/i.test(r.error), r.error);

  // ── AUTH_MODE=sql — SQL Server is the only store ─────────────────────────
  configure({ mode: 'sql' });
  r = await authenticate('sess7', 'alice', 'app-pass');
  check('AUTH_MODE=sql refuses a local-only password', !r.user && r.status === 401, JSON.stringify(r));

  configure({ mode: 'sql', behaviour: 'unreachable' });
  r = await authenticate('sess8', 'alice', 'db-pass');
  check('AUTH_MODE=sql reports an unreachable server as 503, not as a bad password',
    !r.user && r.status === 503, JSON.stringify(r));

  // ── AUTH_MODE=local — the sample server ──────────────────────────────────
  configure({ mode: 'local' });
  r = await authenticate('sess9', 'alice', 'app-pass');
  check('AUTH_MODE=local signs in against the local store', r.user && r.user.source === 'local');
  check('AUTH_MODE=local never touches SQL Server', sqlServer.opened.length === 0,
    JSON.stringify(sqlServer.opened));

  // ── A database with no DB_NAME cannot be an account store ────────────────
  configure({ mode: 'both', database: '' });
  r = await authenticate('sess10', 'alice', 'app-pass');
  check('with no DB_NAME configured, sign-in is local only',
    r.user && r.user.source === 'local' && sqlServer.opened.length === 0);

  // ── Roles ────────────────────────────────────────────────────────────────
  configure({ mode: 'both' });
  const pool = await fakePools.openForSession('r1', 'alice', 'db-pass');
  check('a role designated in users.json wins',
    (await resolveRole('bob', pool)) === 'admin');
  check('a login with no designated role and no server role is a member',
    (await resolveRole('alice', pool)) === 'member');

  sqlServer.serverRoles = { isSysadmin: 1, isDbOwner: 0 };
  const sysPool = await fakePools.openForSession('r2', 'alice', 'db-pass');
  check('a sysadmin on the server is an app admin',
    (await resolveRole('alice', sysPool)) === 'admin');

  sqlServer.serverRoles = { isSysadmin: 0, isDbOwner: 1 };
  const dboPool = await fakePools.openForSession('r3', 'alice', 'db-pass');
  check('db_owner on this database is an app admin',
    (await resolveRole('alice', dboPool)) === 'admin');

  check('a login whose roles cannot be read is a member, not an error',
    (await resolveRole('alice', { request: () => ({ query: async () => { throw new Error('permission denied'); } }) })) === 'member');

  // ── Role-only records are not accounts ───────────────────────────────────
  // Tested against the REAL users module, since the guard lives there.
  delete require.cache[usersPath];
  const realUsers = require(usersPath);
  const roleOnly = { username: 'carol', role: 'admin' };
  check('a record with no passwordHash is recognised as role-only',
    realUsers.isRoleOnly(roleOnly) === true);
  check('an empty passwordHash is role-only too',
    realUsers.isRoleOnly({ username: 'carol', role: 'admin', passwordHash: '' }) === true);
  check('a real account is not role-only',
    realUsers.isRoleOnly({ username: 'carol', passwordHash: '$2a$10$abcdefghijklmnopqrstuv' }) === false);

  console.log(`\n${failures ? failures + ' FAILURES' : 'all checks passed'}\n`);
  process.exit(failures ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
