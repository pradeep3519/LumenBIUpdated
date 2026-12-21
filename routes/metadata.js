/* ===========================================================================
   routes/metadata.js — the admin surface over the metadata store: review
   what was discovered, override a column's numeric/dimension classification,
   rename or hide a table, and re-run discovery after a schema change.
   =========================================================================== */

const express = require('express');
const metadataStore = require('../services/metadataStore');
const { getPool } = require('../config/db');
const { requireAdmin } = require('../middleware/auth');

const router = express.Router();

router.get('/api/metadata/tables', async (req, res) => {
  try {
    const tables = await metadataStore.listTables({ includeDisabled: true });
    res.json({
      backend: metadataStore.getBackendName(),
      tables: tables.map(t => ({
        ...metadataStore.tableToPublicShape(t),
        columns: Object.values(t.columns).sort((a, b) => (a.ordinal || 0) - (b.ordinal || 0)),
      })),
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.get('/api/metadata/relationships', async (req, res) => {
  try {
    res.json({ relationships: await metadataStore.listRelationships() });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Re-reads the database's own catalog and reconciles it with stored
// metadata. This is the "add a table without touching code" button —
// create the table in SQL Server, click this, it appears in the picker.
router.post('/api/metadata/sync', requireAdmin, async (req, res) => {
  if (metadataStore.getBackendName() !== 'sql') {
    return res.status(400).json({ error: 'Not connected to SQL Server — nothing to sync. (Sample-data mode discovers its fixture tables automatically at startup.)' });
  }
  try {
    const pool = await getPool();
    const result = await metadataStore.syncFromSqlServer(pool);
    res.json({ ok: true, ...result });
  } catch (e) {
    console.error('[/api/metadata/sync]', e.message);
    res.status(500).json({ error: e.message });
  }
});

router.put('/api/metadata/tables/:tableKey', requireAdmin, async (req, res) => {
  try {
    const table = await metadataStore.setTableMeta(req.params.tableKey, req.body || {});
    res.json({ ok: true, table: metadataStore.tableToPublicShape(table) });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

router.put('/api/metadata/columns/:tableKey/:columnName', requireAdmin, async (req, res) => {
  const kind = req.body && req.body.kind;
  try {
    await metadataStore.setColumnOverride(req.params.tableKey, req.params.columnName, kind || null);
    res.json({ ok: true });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

module.exports = router;
