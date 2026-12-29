/* ===========================================================================
   middleware/auth.js — session-based login for the team.

   Deliberately simple: one login form, a signed session cookie, no OAuth, no
   JWTs to accidentally mis-verify. For a handful of teammates on an internal
   tool this is the right amount of security machinery — it stops a random
   person on the network from opening the app and running SQL against your
   database, which is the actual threat here.
   =========================================================================== */

const express = require('express');
const session = require('express-session');
const FileSessionStore = require('../services/fileSessionStore');
const { env } = require('../config/env');
const { verifyLogin, designatedRole } = require('../services/users');
const userPools = require('../services/userPools');
const loginThrottle = require('../services/loginThrottle');

function sessionMiddleware() {
  return session({
    store: new FileSessionStore(env.sessionsDir),
    secret: env.SESSION_SECRET || 'dev-only-insecure-secret-set-SESSION_SECRET-in-.env',
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      maxAge: env.SESSION_MAX_AGE_HOURS * 60 * 60 * 1000,
      sameSite: 'lax',
      secure: env.cookieSecure,
    },
  });
}

// Applies TRUST_PROXY. Both servers call this before any middleware that
// reads req.ip or req.secure (sessions, the sign-in throttle).
function applyProxySettings(app) {
  if (env.trustProxy !== false) app.set('trust proxy', env.trustProxy);
}

// Blocks any route it's applied to unless the session has a logged-in user.
// API routes get a 401 JSON body (so the frontend can redirect itself);
// page routes get redirected straight to /login.
function requireAuth(req, res, next) {
  if (req.session && req.session.user) {
    // The app session can survive a restart, but a SQL pool cannot: its
    // password is deliberately memory-only. Fail closed and ask for login.
    if (req.session.user.source === 'sql' && !userPools.hasPool(req.sessionID)) {
      return req.session.destroy(() => {
        if (req.path.startsWith('/api/')) return res.status(401).json({ error: 'Your SQL session expired. Sign in again.' });
        res.redirect('/login');
      });
    }
    return next();
  }
  if (req.path.startsWith('/api/')) {
    return res.status(401).json({ error: 'Not signed in.' });
  }
  return res.redirect('/login');
}

// Metadata edits (overriding a column's type, enabling/disabling a table,
// re-running discovery) change what the WHOLE team sees, so they're gated
// to admins rather than every signed-in user.
function requireAdmin(req, res, next) {
  if (req.session && req.session.user && req.session.user.role === 'admin') return next();
  return res.status(403).json({ error: 'This requires an admin account.' });
}

const router = express.Router();

/* ══════════════════════════════════════════════════════════════════════════
   Sign-in: one credential, not two.

   Until 2026-08-22 this app had two separate accounts. You signed in with a
   Lumen BI username and password from data/users.json, and then — behind an
   optional checkbox — you could ALSO hand over a SQL Server login so your own
   database permissions applied. Two usernames, two passwords, one person.

   Now the SQL Server login IS the account. Sign-in tries the credential
   against SQL Server first; a successful connection is the proof of
   identity, and that same connection becomes the session's pool, so your
   database permissions apply from the first query without anyone typing
   anything twice.

   data/users.json survives for two jobs, both deliberate:
     • Deployments with no database (the sample server) still need to let
       someone in, so a local account remains a valid way to authenticate
       when AUTH_MODE allows it.
     • A record with a role and NO passwordHash designates an app role for a
       SQL login — "this DBA is an app admin" — without inventing a second
       password for them.

   Order matters, and it is SQL first on purpose. Trying local first would
   mean someone whose two passwords had drifted apart would silently sign in
   on the local one and quietly get the shared database account instead of
   their own permissions — the exact confusion this change exists to remove.
   ══════════════════════════════════════════════════════════════════════════ */

const SQL_AUTH_ENABLED = () => env.AUTH_MODE !== 'local' && !!env.db.database;
const LOCAL_AUTH_ENABLED = () => env.AUTH_MODE !== 'sql';

/* When SQL Server is configured but not actually reachable, every sign-in
   would otherwise pay the connect timeout before falling back. Remember an
   unreachable server briefly so a burst of sign-ins costs one timeout, not
   one each. A REJECTED credential is never remembered — that is about the
   password, not the server. */
let sqlUnreachableUntil = 0;
const SQL_UNREACHABLE_MEMO_MS = 60_000;

/* What role does this person have in the app?

   A designated role in users.json always wins, because that is an explicit
   administrative decision. Failing that, ask SQL Server what the login
   actually is: someone who is sysadmin on the server or db_owner on this
   database is already able to do anything the app's admin screens offer, so
   calling them anything else would be pretending. Everyone else is a member.
*/
async function resolveRole(username, pool) {
  const designated = designatedRole(username);
  if (designated) return designated;
  if (!pool) return 'member';
  try {
    const r = await pool.request().query(
      "SELECT CAST(ISNULL(IS_SRVROLEMEMBER('sysadmin'),0) AS int) AS isSysadmin,"
      + " CAST(ISNULL(IS_MEMBER('db_owner'),0) AS int) AS isDbOwner"
    );
    const row = (r.recordset && r.recordset[0]) || {};
    return (row.isSysadmin === 1 || row.isDbOwner === 1) ? 'admin' : 'member';
  } catch (e) {
    // Not being allowed to ask is not a reason to fail the sign-in.
    console.warn(`[auth] could not read server roles for ${username}: ${e.message}`);
    return 'member';
  }
}

/*
 * Verifies a credential and, on the SQL path, leaves a live pool filed under
 * `probeSessionId`. Returns { user, sqlConnection, error, status }.
 */
async function authenticate(probeSessionId, username, password) {
  let sqlError = null;

  if (SQL_AUTH_ENABLED() && Date.now() >= sqlUnreachableUntil) {
    try {
      const pool = await userPools.openForSession(probeSessionId, username, password,
        { connectionTimeout: env.loginProbeTimeoutMs });
      const role = await resolveRole(username, pool);
      return {
        user: { username, role, source: 'sql' },
        sqlConnection: { connected: true, as: username },
      };
    } catch (e) {
      sqlError = e;
      if (e.kind === 'unreachable') sqlUnreachableUntil = Date.now() + SQL_UNREACHABLE_MEMO_MS;
    }
  } else if (SQL_AUTH_ENABLED()) {
    sqlError = Object.assign(new Error('SQL Server was unreachable a moment ago.'), { kind: 'unreachable' });
  }

  if (LOCAL_AUTH_ENABLED()) {
    const user = await verifyLogin(username, password);
    if (user) {
      return {
        user: { ...user, source: 'local' },
        // Signed in, but on the shared application account rather than their
        // own database login. Worth saying so — silently downgrading someone's
        // data access is precisely the thing not to do quietly.
        sqlConnection: sqlError
          ? { connected: false, error: sqlError.message, kind: sqlError.kind, usingSharedAccount: true }
          : null,
      };
    }
  }

  // Nothing accepted the credential. Report the honest reason: an unreachable
  // server is a configuration problem and saying "incorrect password" would
  // send someone hunting for the wrong thing.
  if (sqlError && sqlError.kind === 'unreachable' && !LOCAL_AUTH_ENABLED()) {
    return { status: 503, error: sqlError.message };
  }
  if (sqlError && sqlError.kind === 'unreachable') {
    return {
      status: 401,
      error: `Incorrect username or password. (${sqlError.message} — only local accounts could be checked.)`,
    };
  }
  return { status: 401, error: 'Incorrect username or password.' };
}

// Tells the sign-in page what to call the credential, without requiring a
// session — it is served before anyone has one. Deliberately says nothing
// about which accounts exist.
router.get('/api/auth-info', (req, res) => {
  res.json({
    mode: env.AUTH_MODE,
    sqlConfigured: SQL_AUTH_ENABLED(),
    localEnabled: LOCAL_AUTH_ENABLED(),
    server: SQL_AUTH_ENABLED() ? env.db.server : null,
    database: SQL_AUTH_ENABLED() ? env.db.database : null,
  });
});

router.post('/api/login', async (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) {
    return res.status(400).json({ error: 'Username and password are required.' });
  }

  // The credential is checked BEFORE the session is regenerated, so a failed
  // attempt rotates nothing. That leaves a successful SQL pool filed under
  // the pre-regeneration id, which rekeySession moves across below.
  const ip = req.ip || (req.socket && req.socket.remoteAddress) || 'unknown';
  const waitSeconds = loginThrottle.check(ip, username);
  if (waitSeconds) {
    res.set('Retry-After', String(waitSeconds));
    const minutes = Math.ceil(waitSeconds / 60);
    return res.status(429).json({
      error: `Too many failed sign-in attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`,
    });
  }

  const probeSessionId = req.sessionID;
  const result = await authenticate(probeSessionId, username, password);

  if (!result.user) {
    await userPools.closeForSession(probeSessionId);
    // An unreachable server is not a wrong guess, so it is not counted.
    if ((result.status || 401) === 401) loginThrottle.recordFailure(ip, username);
    return res.status(result.status || 401).json({ error: result.error });
  }
  loginThrottle.recordSuccess(ip, username);

  req.session.regenerate(err => {
    if (err) {
      userPools.closeForSession(probeSessionId);
      return res.status(500).json({ error: 'Could not start a session.' });
    }
    userPools.rekeySession(probeSessionId, req.sessionID);
    req.session.user = result.user;
    res.json({ ok: true, user: result.user, sqlConnection: result.sqlConnection });
  });
});

router.post('/api/logout', async (req, res) => {
  // Close the pool and drop the credential BEFORE the session goes, since
  // the session id is the key we need to find them by.
  await userPools.closeForSession(req.sessionID);
  req.session.destroy(() => res.json({ ok: true }));
});

// Lets someone signed in on an app account attach their own SQL login
// mid-session, so their queries run under their own permissions without
// signing out. The rules, each closing a way this could go wrong:
//   - App-account sessions only. A session that signed in with a SQL login
//     already runs as that login; swapping it for another, or dropping it
//     (and landing on the shared service account, which may read more) is
//     done by signing out and in.
//   - Only when this instance has a database to connect to.
//   - Failed attempts count toward the same throttle as sign-in, keyed by
//     the SQL login, so this is no side door for guessing passwords.
//   - The new login is opened on its own first and only replaces the
//     current one once it works: a mistyped password leaves the session on
//     whatever it had.
router.post('/api/sql-connect', async (req, res) => {
  if (!req.session || !req.session.user) return res.status(401).json({ error: 'Not signed in.' });
  if (req.session.user.source === 'sql') {
    return res.status(409).json({ error: 'You are already signed in with a SQL login. To use a different one, sign out and sign in with it.' });
  }
  if (!env.db.database) return res.status(400).json({ error: 'This instance has no SQL Server to connect to.' });
  const { sqlUsername, sqlPassword } = req.body || {};
  if (!sqlUsername || !sqlPassword) {
    return res.status(400).json({ error: 'A SQL username and password are required.' });
  }
  const ip = req.ip || (req.socket && req.socket.remoteAddress) || 'unknown';
  const throttleKey = 'sql-connect:' + sqlUsername;
  const waitSeconds = loginThrottle.check(ip, throttleKey);
  if (waitSeconds) {
    res.set('Retry-After', String(waitSeconds));
    const minutes = Math.ceil(waitSeconds / 60);
    return res.status(429).json({ error: `Too many failed attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.` });
  }
  const probeId = req.sessionID + ':sql-connect';
  try {
    await userPools.openForSession(probeId, sqlUsername, sqlPassword, { connectionTimeout: env.loginProbeTimeoutMs });
  } catch (e) {
    await userPools.closeForSession(probeId);
    // An unreachable server says nothing about the password, so it is not
    // counted as a wrong guess, and it is not a 401 (that means "signed out").
    if (e.kind === 'unreachable') return res.status(503).json({ error: e.message });
    loginThrottle.recordFailure(ip, throttleKey);
    return res.status(400).json({ error: e.message || 'SQL Server rejected those credentials.' });
  }
  loginThrottle.recordSuccess(ip, throttleKey);
  await userPools.closeForSession(req.sessionID);
  userPools.rekeySession(probeId, req.sessionID);
  req.session.sqlAttached = sqlUsername;
  res.json({ ok: true, connected: true, as: sqlUsername });
});

router.post('/api/sql-disconnect', async (req, res) => {
  if (!req.session || !req.session.user) return res.status(401).json({ error: 'Not signed in.' });
  if (req.session.user.source === 'sql') {
    return res.status(409).json({ error: 'Your SQL login is how you signed in. Sign out to stop using it.' });
  }
  await userPools.closeForSession(req.sessionID);
  delete req.session.sqlAttached;
  res.json({ ok: true, connected: false });
});

router.get('/api/me', (req, res) => {
  const user = (req.session && req.session.user) || null;
  res.json({
    user,
    sqlConnection: {
      connected: userPools.hasPool(req.sessionID),
      // The SQL login queries run as, when there is one.
      as: userPools.hasPool(req.sessionID) ? userPools.loginFor(req.sessionID) : null,
      // Whether "Use my SQL login" makes sense here: an app-account session
      // on an instance that has a database.
      attachable: !!(user && user.source !== 'sql' && env.db.database),
      // Attached earlier, pool since closed: queries are refused until they
      // reconnect or stop using it (services/connectionFor.js).
      detached: !!(req.session && req.session.sqlAttached && !userPools.hasPool(req.sessionID)),
      attachedAs: (req.session && req.session.sqlAttached) || null,
      // 'sql'   — signed in with their own database login, own permissions
      // 'local' — signed in locally, queries run on the shared app account
      source: user ? user.source || 'local' : null,
      // No database name, no SQL connection (DB_SERVER defaults to localhost).
      server: env.db.database ? (env.db.server || null) : null,
      database: env.db.database || null,
    },
  });
});

module.exports = {
  sessionMiddleware, applyProxySettings, requireAuth, requireAdmin, router,
  // Exported for scripts/test-auth-modes.js. The SQL branch cannot be
  // exercised end-to-end without a live SQL Server, and this is auth code, so
  // it is tested directly against a stubbed pool rather than left unverified.
  _internals: { authenticate, resolveRole, _resetSqlMemo: () => { sqlUnreachableUntil = 0; } },
};
