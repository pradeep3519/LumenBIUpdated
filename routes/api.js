/* ===========================================================================
   routes/api.js — /api/tables, /api/data, /api/fields, /api/query.

   Table identity, columns, and numeric/dimension classification all come
   from services/metadataStore.js now — nothing here is hand-maintained.
   Table keys stay namespaced ('sql:dbo.Holdings' vs 'upload:q3_actuals') so
   the frontend can tell a SQL table from an uploaded one at a glance.
   =========================================================================== */

const express = require('express');
const { getPool } = require('../config/db');
const { env } = require('../config/env');
const metadataStore = require('../services/metadataStore');
const uploads = require('../services/uploads');
const sampleData = require('../services/sampleData');
const cache = require('../services/cache');
const userPools = require('../services/userPools');
const tablePermissions = require('../services/tablePermissions');
const { connectionFor, isPermissionError } = require('../services/connectionFor');
const tableAccess = require('../services/tableAccess');

const CACHE_MS = 60 * 1000;
const MAX_RAW_ROWS = Math.max(1, parseInt(process.env.MAX_RAW_ROWS || '50000', 10));
const MAX_QUERY_ROWS = 50000;
const { checkReadOnly } = require('../services/sqlGuard');

function toDateSafe(rows) {
  return rows.map(r => {
    const out = {};
    for (const k in r) out[k] = r[k] instanceof Date ? r[k].toISOString().slice(0, 10) : r[k];
    return out;
  });
}

function inferColumnTypes(rows) {
  if (!rows.length) return { numeric: [], dimensions: [] };
  const cols = Object.keys(rows[0]);
  const numeric = cols.filter(c => rows.every(r => r[c] === null || typeof r[c] === 'number'));
  return { numeric, dimensions: cols.filter(c => !numeric.includes(c)) };
}

// `conn` is the request's connection from connectionFor(): the person's own
// SQL login when they have one, otherwise the shared service account. The
// cache is keyed by that identity, because two people asking for the same
// table can legitimately get different rows (or none).
async function loadSqlTable(table, conn) {
  const { pool, identity } = conn;
  const cached = cache.get(table.tableKey, CACHE_MS, identity);
  if (cached) return cached;
  // Raw-row consumers (Data/Transform/Model browser paths) get a bounded
  // sample. Report visuals that can be aggregated still use /api/aggregate
  // and never materialise the fact table here.
  const result = await pool.request().query(metadataStore.buildSelectQuery(table, MAX_RAW_ROWS + 1));
  const rows = toDateSafe(result.recordset);
  cache.set(table.tableKey, rows, identity);
  return rows;
}

// Resolves a namespaced key to { rows, numeric, dimensions } or null. Both
// branches ultimately answer the same question — "what columns does this
// table have, and which are measures" — from the SAME metadata store; only
// where the row DATA itself lives (SQL Server vs. a parsed upload) differs.
async function resolveTable(key, getConn, user) {
  if (!key) return null;
  // An upload outside this person's workspaces is answered as unknown.
  if (!tableAccess.canReadTable(key, user)) return null;
  const meta = await metadataStore.getTable(key);
  if (!meta || !meta.isEnabled) return null;
  const { numeric, dimensions } = metadataStore.tableToPublicShape(meta);

  if (meta.sourceType === 'upload') {
    const upload = uploads.getUpload(key.slice('upload:'.length));
    return upload ? { rows: upload.rows, numeric, dimensions } : null;
  }
  if (meta.sourceType === 'sample') {
    const rows = sampleData.getTable(key.slice('sample:'.length));
    return rows ? { rows, numeric, dimensions } : null;
  }
  const rows = await loadSqlTable(meta, await getConn());
  return { rows, numeric, dimensions };
}

async function getDefaultKey() {
  const tables = await metadataStore.listPublicTables();
  return tables.length ? tables[0].key : null;
}

const router = express.Router();

router.get('/api/tables', async (req, res) => {
  try {
    const tables = await metadataStore.listPublicTables();
    const describe = t => {
      if (t.source === 'sql') return `[${t.schemaName}].[${t.objectName}]`;
      if (t.source === 'upload') {
        return `Uploaded by ${t.uploadedBy || 'unknown'}` + (t.workspaceName ? ` to ${t.workspaceName}` : '');
      }
      return 'Built-in sample data';
    };
    const rowCountFor = t => {
      if (t.source === 'sql') return cache.sizeOf(t.key);
      if (t.source === 'upload') {
        const u = uploads.getUpload(t.key.slice('upload:'.length));
        return u ? u.rows.length : undefined;
      }
      if (t.source === 'sample') {
        const rows = sampleData.getTable(t.key.slice('sample:'.length));
        return rows ? rows.length : undefined;
      }
      return undefined;
    };
    // Offer only tables this person's own SQL login can read. Enforcement
    // already happens at query time on their connection; this stops them
    // being shown doors that won't open.
    const userPool = userPools.getPoolForSession(req.sessionID);
    const identity = req.session && req.session.user && req.session.user.username;
    const visible = tableAccess.filterTables(tables, req.session && req.session.user);
    const perms = await tablePermissions.filterTablesForUser(visible, userPool, identity);

    const withCounts = perms.tables.map(t => ({
      ...t,
      rowCount: rowCountFor(t),
      description: describe(t),
    }));

    // A real connectivity check, not just "did config parse" — the Data
    // workspace's source panel needs to show Connected/Connection failed
    // honestly, and those two states must never both be shown at once.
    let sqlConnected = null; // null = no SQL tables in play, so the question doesn't apply
    if (withCounts.some(t => t.source === 'sql')) {
      try { await getPool(); sqlConnected = true; }
      catch (e) { sqlConnected = false; }
    }

    res.json({
      tables: withCounts,
      // From the list this person can see, so it never names an upload in
      // someone else's workspace.
      defaultTable: withCounts.length ? withCounts[0].key : null,
      backend: metadataStore.getBackendName(),
      database: env.db.database || null,
      // No database name means no SQL connection, whatever DB_SERVER says (it
      // defaults to localhost). Reporting it made sample mode read
      // "localhost / \u2014" in the status bar and SQL subtitle.
      server: env.db.database ? (env.db.server || null) : null,
      sqlConnected,
      // Stated explicitly so the UI never implies a filtered list when it
      // isn't one. `filtered: false` plus a reason is honest; silence is not.
      permissions: {
        filtered: perms.filtered,
        reason: perms.reason || null,
        hiddenCount: perms.hiddenCount || 0,
        ranAs: userPool ? identity : null,
      },
    });
  } catch (e) {
    console.error('[/api/tables]', e.message);
    res.status(500).json({ error: e.message });
  }
});

// The volume spike measured this path crashing the browser at 2M rows
// (docs/volume-spike-findings.md). Pivots should now go through
// /api/aggregate; this endpoint still exists for the things that genuinely
// need raw rows — Data preview, Transform — so it caps instead of hanging.
// A truncated result is reported as truncated: silently returning a prefix
// would mean people drawing conclusions from part of their data without
// knowing it.
router.get('/api/data', async (req, res) => {
  const key = req.query.table || await getDefaultKey();
  try {
    // The connection is only opened for SQL tables; uploads and sample data
    // never touch SQL Server.
    const table = await resolveTable(key, () => connectionFor(req), req.session && req.session.user);
    if (!table) return res.status(404).json({ error: `Unknown table "${key}".` });
    const requested = Math.min(parseInt(req.query.limit, 10) || MAX_RAW_ROWS, MAX_RAW_ROWS);
    const hasMore = table.rows.length > requested;
    const sqlCapped = key.startsWith('sql:') && table.rows.length > MAX_RAW_ROWS;
    const truncated = hasMore || sqlCapped;
    const total = sqlCapped ? null : table.rows.length;
    res.json({
      table: key,
      data: table.rows.slice(0, requested),
      totalRows: total,
      returnedRows: Math.min(requested, table.rows.length),
      truncated,
      hasMore: truncated,
      limit: requested,
      refreshed: new Date().toISOString(),
    });
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message, code: e.code });
    if (isPermissionError(e)) {
      return res.status(403).json({ error: `Your SQL login does not have permission to read this data. (${e.message})` });
    }
    console.error('[/api/data]', e.message);
    res.status(500).json({ error: e.message });
  }
});

router.get('/api/fields', async (req, res) => {
  const key = req.query.table || await getDefaultKey();
  try {
    const meta = await metadataStore.getTable(key);
    if (!meta || !meta.isEnabled || !tableAccess.canReadTable(key, req.session && req.session.user)) {
      return res.status(404).json({ error: `Unknown table "${key}".` });
    }
    const shape = metadataStore.tableToPublicShape(meta);
    res.json({ table: key, numeric: shape.numeric, dimensions: shape.dimensions });
  } catch (e) {
    console.error('[/api/fields]', e.message);
    res.status(500).json({ error: e.message });
  }
});

// Read-only by design. This runs whatever's typed against the database, so
// the guard is here to stop an accidental DELETE or DROP, not to stop
// someone doing their job. Anything else belongs in SSMS, where you can see
// exactly what you're about to change before you run it.
router.post('/api/query', async (req, res) => {
  const text = String((req.body && req.body.sql) || '').trim().replace(/;\s*$/, '');
  const refused = checkReadOnly(text);
  if (refused) return res.status(400).json({ error: refused });
  const started = Date.now();
  try {
    const { pool, perUser, identity } = await connectionFor(req);
    const result = await pool.request().query(text);
    let rows = result.recordset || [];
    const truncated = rows.length > MAX_QUERY_ROWS;
    if (truncated) rows = rows.slice(0, MAX_QUERY_ROWS);
    rows = toDateSafe(rows);
    res.json({ rows, ...inferColumnTypes(rows), elapsedMs: Date.now() - started, truncated, maxRows: MAX_QUERY_ROWS, ranAs: perUser ? identity : null });
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message, code: e.code });
    if (isPermissionError(e)) return res.status(403).json({ error: e.message });
    console.error('[/api/query]', e.message);
    res.status(500).json({ error: e.message });
  }
});

// Compiles the query without running it. SET SHOWPLAN_ALL ON makes SQL
// Server return the estimated plan instead of executing anything — the
// query text never actually runs, so this is read-only even for a query
// you don't trust yet. Sent as a single batch (ON, the query, OFF all in
// one .query() call) so the toggle is scoped to this one request and can
// never leak onto a pooled connection a different request picks up next —
// SET options are connection-level state, and connections are reused
// across requests in a pool.
router.post('/api/query/explain', async (req, res) => {
  const text = String((req.body && req.body.sql) || '').trim().replace(/;\s*$/, '');
  const refused = checkReadOnly(text);
  if (refused) return res.status(400).json({ error: refused });
  try {
    const { pool } = await connectionFor(req);
    const result = await pool.request().query(`SET SHOWPLAN_ALL ON; ${text}; SET SHOWPLAN_ALL OFF;`);
    const recordsets = result.recordsets || [result.recordset].filter(Boolean);
    const planRows = recordsets.length ? recordsets[recordsets.length - 1] : [];
    res.json({ plan: toDateSafe(planRows || []) });
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message, code: e.code });
    if (isPermissionError(e)) return res.status(403).json({ error: e.message });
    console.error('[/api/query/explain]', e.message);
    res.status(500).json({ error: e.message });
  }
});

module.exports = router;
