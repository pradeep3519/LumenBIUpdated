/* ===========================================================================
   routes/internal.js — server-to-server endpoint for the Python compute
   sidecar (see pyservice/). NOT behind session auth (the sidecar has no
   user session) — gated by a shared secret instead. Only reachable from
   this same machine in the default setup (PYSERVICE_URL defaults to
   localhost).

   Deliberately thin: the sidecar asks THIS app for rows, the same way the
   browser does via /api/data, rather than connecting to SQL Server itself.
   That means no ODBC driver, no duplicate connection string, no second
   place credentials can go stale — the tradeoff is one extra network hop
   for the sidecar to read data, negligible next to the join/pivot work it's
   actually there to speed up.
   =========================================================================== */

const express = require('express');
const { env } = require('../config/env');
const { getPool } = require('../config/db');
const metadataStore = require('../services/metadataStore');
const uploads = require('../services/uploads');
const sampleData = require('../services/sampleData');
const cache = require('../services/cache');

const CACHE_MS = 60 * 1000;
const router = express.Router();

function checkSecret(req, res, next) {
  const provided = req.headers['x-internal-secret'];
  if (!env.internalSidecarSecret || provided !== env.internalSidecarSecret) {
    return res.status(401).json({ error: 'Missing or incorrect internal secret.' });
  }
  next();
}

function toDateSafe(rows) {
  return rows.map(r => {
    const out = {};
    for (const k in r) out[k] = r[k] instanceof Date ? r[k].toISOString().slice(0, 10) : r[k];
    return out;
  });
}

async function loadSqlRows(meta) {
  // The sidecar authenticates with a shared secret, not a user session, so
  // it has no identity to scope by. That is fine while one service account
  // reads everything; when per-user SQL logins land the sidecar must start
  // forwarding the requesting user so this stops being 'shared'.
  const cached = cache.get(meta.tableKey, CACHE_MS, 'shared');
  if (cached) return cached;
  const pool = await getPool();
  const sql = require('mssql');
  const result = await pool.request().query(metadataStore.buildSelectQuery(meta));
  const rows = toDateSafe(result.recordset);
  cache.set(meta.tableKey, rows, 'shared');
  return rows;
}

router.get('/internal/data', checkSecret, async (req, res) => {
  const key = req.query.table;
  if (!key) return res.status(400).json({ error: 'table is required.' });
  try {
    const meta = await metadataStore.getTable(key);
    if (!meta || !meta.isEnabled) return res.status(404).json({ error: `Unknown table "${key}".` });

    if (meta.sourceType === 'upload') {
      const upload = uploads.getUpload(key.slice('upload:'.length));
      if (!upload) return res.status(404).json({ error: `Unknown table "${key}".` });
      return res.json({ table: key, data: upload.rows });
    }
    if (meta.sourceType === 'sample') {
      const rows = sampleData.getTable(key.slice('sample:'.length));
      if (!rows) return res.status(404).json({ error: `Unknown table "${key}".` });
      return res.json({ table: key, data: rows });
    }
    const rows = await loadSqlRows(meta);
    res.json({ table: key, data: rows });
  } catch (e) {
    console.error('[internal/data]', e.message);
    res.status(500).json({ error: e.message });
  }
});

module.exports = router;
