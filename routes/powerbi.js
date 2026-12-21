/* ===========================================================================
   routes/powerbi.js — connect a Power BI semantic model as a data source.

   Pulls rows once (via the Execute Queries REST API, as a service principal
   — see services/powerbiClient.js for why not XMLA) and caches them the same
   way an uploaded spreadsheet is cached. See services/powerbi.js for the
   reasoning and services/uploads.js for the pattern this mirrors.
   =========================================================================== */

const express = require('express');
const powerbi = require('../services/powerbi');
const powerbiClient = require('../services/powerbiClient');

const router = express.Router();

function whoAmI(req) {
  return (req.session && req.session.user && req.session.user.username) || 'unknown';
}

router.get('/api/powerbi/status', (req, res) => {
  res.json({ configured: powerbiClient.isConfigured() });
});

router.get('/api/powerbi/tables', (req, res) => {
  res.json({ tables: powerbi.listTables() });
});

// A cheap sanity check before committing to a full pull: runs
// TOPN(5, table) so a typo'd workspace/dataset/table ID, a missing Build
// permission, or a tenant setting that's still switched off shows up in a
// couple of seconds rather than after however long a bigger pull takes.
router.post('/api/powerbi/preview', async (req, res) => {
  const { workspaceId, datasetId, sourceTable } = req.body || {};
  if (!datasetId || !sourceTable) {
    return res.status(400).json({ error: 'A dataset ID and table name are required.' });
  }
  try {
    const rows = await powerbiClient.previewTable({ workspaceId, datasetId, tableName: sourceTable }, 5);
    res.json({ rows, columns: rows.length ? Object.keys(rows[0]) : [] });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

router.post('/api/powerbi/pull', async (req, res) => {
  const { workspaceId, datasetId, sourceTable, label } = req.body || {};
  try {
    const result = await powerbi.pullTable({
      workspaceId, datasetId, sourceTable, label, pulledBy: whoAmI(req),
    });
    res.json({
      key: `powerbi:${result.key}`, label: result.label,
      rowCount: result.rows.length, numeric: result.numeric, dimensions: result.dimensions,
      truncated: result.truncated,
    });
  } catch (e) {
    console.error('[/api/powerbi/pull]', e.message);
    res.status(400).json({ error: e.message });
  }
});

router.post('/api/powerbi/tables/:key/refresh', async (req, res) => {
  try {
    const result = await powerbi.refreshTable(req.params.key);
    res.json({
      key: `powerbi:${result.key}`, label: result.label,
      rowCount: result.rows.length, truncated: result.truncated, pulledAt: result.pulledAt,
    });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

router.delete('/api/powerbi/tables/:key', async (req, res) => {
  try {
    const removed = await powerbi.removeTable(req.params.key);
    if (!removed) return res.status(404).json({ error: 'No Power BI table with that key.' });
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

module.exports = router;
