/* ===========================================================================
   services/connectionFor.js — which SQL connection should this request use?

   If the person signed in with their own SQL login, theirs: SQL Server's own
   permissions then apply to every query they cause. Otherwise the shared
   service account, which is how a local-account deployment works.

   Every route that touches SQL Server must go through this. Before
   2026-12-21 only /api/aggregate did; /api/data and SQL Lab (/api/query,
   /api/query/explain) always used the shared pool, so a SQL login that had
   been refused SELECT on a table could still read it through Data preview
   or by typing the query into SQL Lab.
   =========================================================================== */

const { getPool } = require('../config/db');
const userPools = require('./userPools');

const SHARED_IDENTITY = 'shared-service-account';

async function connectionFor(req) {
  const sid = req.sessionID;
  if (sid && userPools.hasPool(sid)) {
    // The SQL login, not the app username: they differ when a local account
    // has attached its own login, and the row cache is keyed by this.
    const user = req.session && req.session.user;
    const login = typeof userPools.loginFor === 'function' ? userPools.loginFor(sid) : null;
    return { pool: userPools.getPoolForSession(sid), identity: login || (user && user.username) || sid, perUser: true };
  }
  // A local account that attached its own SQL login expects its own
  // permissions. If that pool has gone (idle timeout, restart), running on
  // the shared account instead could show rows the login was refused, so
  // nothing runs until they reconnect or choose to stop using it.
  const attached = req.session && req.session.sqlAttached;
  if (attached) {
    throw Object.assign(new Error(`Your SQL login ${attached} was disconnected, so nothing was run. Connect it again from the user menu, or stop using it there.`),
      { status: 409, code: 'sql-detached' });
  }
  return { pool: await getPool(), identity: SHARED_IDENTITY, perUser: false };
}

// A permission refusal from SQL Server is an answer, not a fault.
function isPermissionError(err) {
  return /permission|denied/i.test(String((err && err.message) || ''));
}

module.exports = { connectionFor, isPermissionError, SHARED_IDENTITY };
