/* ===========================================================================
   services/userPools.js — one SQL Server connection pool per person.

   The point: when Alice runs a query it should run as Alice's SQL login, so
   SQL Server's own table permissions decide what she can read. That is a far
   better boundary than us reimplementing table security in application code,
   and it means a bug in our code cannot grant access the database wouldn't.

   CREDENTIAL HANDLING — deliberate choices, because this is the sensitive part:

   1. Passwords are held in THIS PROCESS'S MEMORY ONLY, in the map below.
      They are never written to users.json, never put in the session object
      (which a session store could persist to disk or Redis), and never sent
      back to the browser.
   2. They live as long as the pool does. Logout drops them. So does the idle
      timeout. A process restart drops everything and everyone signs in again,
      which is the correct trade — credentials surviving a restart would mean
      they were written down somewhere.
   3. Nothing here logs a password, including on error paths. mssql errors can
      carry the config object, so failures are re-thrown with a clean message
      rather than passed through raw.

   Known limitation, stated rather than hidden: while a session is live this
   process holds a usable database credential in memory. That is inherent to
   proxying a database connection on someone's behalf without Kerberos
   delegation. If that is unacceptable, the alternative is genuine integrated
   auth end-to-end, which is a much larger piece of infrastructure.
   =========================================================================== */

const sql = require('mssql');
const { env } = require('../config/env');
const cache = require('./cache');

// sessionId -> { username, pool, config, lastUsed, connecting }
const pools = new Map();

const IDLE_MS = (env.userPoolIdleMinutes || 30) * 60 * 1000;

function buildConfig(username, password, connectionTimeout) {
  return {
    user: username,
    password,
    server: env.db.server,
    database: env.db.database,
    port: env.db.port,
    // Only set when the caller asks for one. Sign-in passes a short timeout
    // so a wrong server address fails in seconds rather than feeling hung;
    // everything else keeps the driver's default.
    ...(connectionTimeout ? { connectionTimeout } : {}),
    options: {
      instanceName: env.db.instanceName,
      trustServerCertificate: env.db.trustServerCertificate,
      encrypt: env.db.encrypt,
    },
    pool: { max: 4, min: 0, idleTimeoutMillis: 60_000 },
  };
}

/**
 * Open (or reuse) a pool for this session. Called once at login so a bad
 * credential fails immediately and visibly, rather than at the first query
 * when the person has already started working.
 */
async function openForSession(sessionId, username, password, opts) {
  await closeForSession(sessionId); // never leave an old pool behind
  const config = buildConfig(username, password, opts && opts.connectionTimeout);
  let pool;
  try {
    pool = await new sql.ConnectionPool(config).connect();
  } catch (e) {
    // Re-thrown clean: the driver's error can include the config, password
    // and all, and that must not reach a log or an HTTP response.
    //
    // The two cases are kept apart because the caller acts on the
    // difference: a REJECTED credential is a wrong password and should be
    // reported as such, while an UNREACHABLE server says nothing about the
    // credential and must not be turned into "incorrect password".
    const rejected = /login failed|password|not associated with a trusted/i.test(e.message || '');
    const err = new Error(rejected
      ? 'SQL Server rejected those credentials.'
      : `Could not reach SQL Server: ${String(e.message || '').split('\n')[0]}`);
    err.kind = rejected ? 'rejected' : 'unreachable';
    throw err;
  }
  pools.set(sessionId, { username, pool, config, lastUsed: Date.now() });
  return pool;
}

// Moves an existing pool to a different session id. Sign-in has to verify
// the credential BEFORE it regenerates the session (a failed attempt must
// not rotate anything), which leaves the pool filed under the old id.
function rekeySession(oldSessionId, newSessionId) {
  if (oldSessionId === newSessionId) return;
  const entry = pools.get(oldSessionId);
  if (!entry) return;
  pools.delete(oldSessionId);
  pools.set(newSessionId, entry);
}

function hasPool(sessionId) {
  return pools.has(sessionId);
}

// The SQL login a session's pool runs as. Usually the app username, but a
// local account can attach a different SQL login (/api/sql-connect), and
// anything keyed by "who ran this" (the row cache) must use the login.
function loginFor(sessionId) {
  const entry = pools.get(sessionId);
  return entry ? entry.username : null;
}

function getPoolForSession(sessionId) {
  const entry = pools.get(sessionId);
  if (!entry) return null;
  entry.lastUsed = Date.now();
  return entry.pool;
}

async function closeForSession(sessionId) {
  const entry = pools.get(sessionId);
  if (!entry) return;
  pools.delete(sessionId);
  // Drop cached rows fetched under this identity at the same moment the
  // connection goes. Leaving them behind would let the next person with the
  // same username-shaped cache key read rows their login might not permit.
  cache.invalidateIdentity(entry.username);
  try { await entry.pool.close(); } catch (e) { /* already gone */ }
}

// Idle pools are closed on a timer: an abandoned browser tab shouldn't hold a
// database connection — or a credential in memory — indefinitely.
function sweepIdlePools() {
  const now = Date.now();
  for (const [sessionId, entry] of pools.entries()) {
    if (now - entry.lastUsed > IDLE_MS) {
      console.log(`[userPools] closing idle pool for ${entry.username}`);
      closeForSession(sessionId);
    }
  }
}
const sweeper = setInterval(sweepIdlePools, 60_000);
if (sweeper.unref) sweeper.unref(); // don't keep the process alive for this

function stats() {
  return {
    active: pools.size,
    // Usernames only. Never the configs — they hold passwords.
    users: [...pools.values()].map(e => ({
      username: e.username,
      idleSeconds: Math.round((Date.now() - e.lastUsed) / 1000),
    })),
  };
}

module.exports = {
  openForSession, closeForSession, getPoolForSession, hasPool, loginFor, rekeySession,
  stats, sweepIdlePools,
};
