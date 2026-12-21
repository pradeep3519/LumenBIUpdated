/* ===========================================================================
   services/tablePermissions.js — which tables can THIS person actually read?

   Discovery builds one shared catalog of everything in the database, using
   the admin's connection. That is the right thing for a catalog. It is the
   wrong thing to show a user, because it lists tables they may have no
   rights to — they pick one, and get an error instead of data.

   So the catalog is filtered per person before it is shown. The answer comes
   from SQL Server itself via HAS_PERMS_BY_NAME rather than from anything we
   maintain, which matters: a permission granted or revoked in the database
   takes effect here without anyone updating a config in this app.

   This is VISIBILITY, not enforcement. Enforcement already happens — queries
   run on the person's own connection, so SQL Server refuses anything they
   are not entitled to regardless of what this returns. Filtering the list
   just means they are not offered doors that will not open.
   =========================================================================== */

const cache = require('./cache');

// Permissions change rarely, and a stale entry here only affects which
// tables are OFFERED — never what can actually be read. A short TTL keeps
// the list responsive without hammering the catalog on every page load.
const TTL_MS = 5 * 60 * 1000;
const CACHE_KEY = 'readable-objects';

/**
 * Ask SQL Server which objects this connection may SELECT from.
 *
 * HAS_PERMS_BY_NAME is evaluated for the CURRENT connection's principal, so
 * running it on the user's own pool answers the question for that user.
 * It accounts for role membership, GRANT/DENY and ownership chaining, which
 * is a set of rules we should not attempt to reimplement.
 *
 * @returns {Set<string>} lowercase "schema.object" keys
 */
async function fetchReadableObjects(pool) {
  const result = await pool.request().query(`
    SELECT TABLE_SCHEMA AS schemaName, TABLE_NAME AS objectName
    FROM INFORMATION_SCHEMA.TABLES
    WHERE HAS_PERMS_BY_NAME(
            QUOTENAME(TABLE_SCHEMA) + '.' + QUOTENAME(TABLE_NAME),
            'OBJECT', 'SELECT') = 1
  `);
  return new Set(
    (result.recordset || []).map(r => `${r.schemaName}.${r.objectName}`.toLowerCase())
  );
}

async function getReadableObjects(pool, identity) {
  const cached = cache.get(CACHE_KEY, TTL_MS, identity);
  if (cached) return cached;
  const set = await fetchReadableObjects(pool);
  cache.set(CACHE_KEY, set, identity);
  return set;
}

/**
 * Filter a catalog listing down to what this person can read.
 *
 * Non-SQL sources (uploads, sample data, saved queries) are always kept:
 * they live in this app, not the database, so SQL Server has no opinion on
 * them and filtering them out would remove data the person legitimately owns.
 *
 * When there is no per-user connection, the list is returned unchanged and
 * the caller is told it was NOT filtered — reporting an unfiltered list as
 * filtered would be a false assurance, which is worse than no assurance.
 */
async function filterTablesForUser(tables, pool, identity) {
  if (!pool) return { tables, filtered: false, reason: 'no personal database connection' };
  let readable;
  try {
    readable = await getReadableObjects(pool, identity);
  } catch (e) {
    // If the probe fails we do NOT quietly hide everything, and we do NOT
    // quietly show everything as though it were checked. Show the catalog
    // and say plainly that it is unverified.
    console.error('[tablePermissions] permission probe failed:', e.message);
    return { tables, filtered: false, reason: `permission check failed: ${e.message}` };
  }
  const kept = tables.filter(t => {
    if (t.source !== 'sql') return true;
    return readable.has(`${t.schemaName}.${t.objectName}`.toLowerCase());
  });
  return {
    tables: kept,
    filtered: true,
    hiddenCount: tables.length - kept.length,
    readableCount: readable.size,
  };
}

function invalidateFor(identity) {
  cache.invalidate(CACHE_KEY, identity);
}

module.exports = { getReadableObjects, filterTablesForUser, invalidateFor };
