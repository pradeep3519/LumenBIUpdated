/* ===========================================================================
   routes/aggregate.js — server-side pivot aggregation.

   Replaces "download the fact table and pivot it in the browser" for SQL
   tables. The spike measured that path at 254 MB and 2.5 s of frozen tab for
   a 276-cell result, and an outright crash at 2M rows.

   Runs on the requesting person's own connection when they have one, so SQL
   Server's table permissions apply to the aggregate query itself.
   =========================================================================== */

const express = require('express');
const { sql, getPool } = require('../config/db');
const aggregateQuery = require('../services/aggregateQuery');
const userPools = require('../services/userPools');
const { env } = require('../config/env');

const router = express.Router();

// Which connection should this query run on?
//
// If the person signed in with their own SQL credentials, theirs — that is
// the whole point. Otherwise the shared service account, which is how the app
// behaves today and keeps this a non-breaking addition rather than a flag day.
async function connectionFor(req) {
  const sid = req.sessionID;
  if (userPools.hasPool(sid)) {
    return { pool: userPools.getPoolForSession(sid), identity: req.session.user.username, perUser: true };
  }
  return { pool: await getPool(), identity: 'shared-service-account', perUser: false };
}

router.post('/api/aggregate', async (req, res) => {
  const started = Date.now();
  const { table: tableKey, rowKeys, colKeys, measures, filters, limit } = req.body || {};
  if (!tableKey) return res.status(400).json({ error: 'A table is required.' });

  try {
    const built = await aggregateQuery.buildForTableKey(tableKey, {
      rowKeys, colKeys, measures, filters, limit,
    });

    const { pool, identity, perUser } = await connectionFor(req);
    const request = pool.request();
    built.params.forEach(p => request.input(p.name, p.value));

    const result = await request.query(built.sql);
    const rows = result.recordset || [];

    // If we came back exactly at the cap, the grouping is probably too fine
    // to be a pivot at all. Say so — silently truncated results are the kind
    // of wrong that people build decisions on.
    const truncated = rows.length >= built.limit;

    res.json({
      rows,
      groupCols: built.groupCols,
      measureCols: built.measureCols,
      rowCount: rows.length,
      truncated,
      limit: built.limit,
      elapsedMs: Date.now() - started,
      ranAs: perUser ? identity : null,
      // Handy when someone asks "what did it actually run?" — and it contains
      // no values, since those are parameters.
      sql: built.sql,
    });
  } catch (e) {
    const msg = String(e.message || 'Aggregation failed.');
    // A permission error is expected and meaningful once people use their own
    // logins — it means SQL Server did its job. Report it as such rather than
    // as a server fault.
    const denied = /permission|denied|SELECT permission/i.test(msg);
    if (!denied) console.error('[/api/aggregate]', msg);
    res.status(denied ? 403 : 400).json({
      error: denied
        ? `Your SQL login does not have permission to read this data. (${msg})`
        : msg,
    });
  }
});

// Lets the frontend decide whether to aggregate server-side or fall back to
// the existing client-side path, without guessing.
router.get('/api/aggregate/capability', async (req, res) => {
  res.json({
    available: !!env.db.database,
    perUserConnection: userPools.hasPool(req.sessionID),
    identity: userPools.hasPool(req.sessionID) ? req.session.user.username : null,
  });
});

module.exports = router;
