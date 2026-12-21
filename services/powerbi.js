/* ===========================================================================
   services/powerbi.js — a published Power BI semantic model as a data
   source. Mirrors services/uploads.js almost exactly: pull the rows once,
   cache them in memory (and on disk, so a pull survives a server restart),
   and register the table with metadataStore the same way an uploaded
   spreadsheet is registered. Everything downstream — Pivot Builder, the
   Report canvas, Model, the DAX engine — then treats a Power BI table
   exactly like any other local table; routes/api.js's resolveTable() is the
   one place that actually branches on sourceType to find the rows.

   This is a PULL, not a live connection. "Refresh from Power BI" re-runs the
   same query and replaces the cached rows; there's no server-side pushdown
   yet the way there is for SQL Server (services/aggregateQuery.js), so a
   genuinely large semantic-model table will hit the Execute Queries API's
   own cap (100,000 rows / 1,000,000 values / 15MB per query — see
   services/powerbiClient.js) before this app's usual limits do. Extending
   the pushdown to a `powerbi:` table (DAX SUMMARIZECOLUMNS in place of a SQL
   GROUP BY, same shape response) is the natural next step and is recorded as
   such in build-status.md rather than attempted here.
   =========================================================================== */

const fs = require('fs');
const path = require('path');
const { env } = require('../config/env');
const metadataStore = require('./metadataStore');
const powerbiClient = require('./powerbiClient');

function inferColumnTypes(rows) {
  if (!rows.length) return { numeric: [], dimensions: [] };
  const cols = Object.keys(rows[0]);
  const numeric = cols.filter(c => rows.every(r => r[c] === null || typeof r[c] === 'number'));
  return { numeric, dimensions: cols.filter(c => !numeric.includes(c)) };
}

function columnsFor(numeric, dimensions) {
  return [
    ...numeric.map((name, i) => ({ name, inferredKind: 'numeric', ordinal: i })),
    ...dimensions.map((name, i) => ({ name, inferredKind: 'dimension', ordinal: numeric.length + i })),
  ];
}

function slugify(name) {
  return String(name || '').replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'table';
}

function ensureDir() {
  fs.mkdirSync(env.powerbi.dir, { recursive: true });
}

// In-memory registry: key -> { key, label, workspaceId, datasetId,
// sourceTable, rows, numeric, dimensions, truncated, pulledAt, pulledBy }
const registry = {};

function loadFromDisk() {
  ensureDir();
  for (const file of fs.readdirSync(env.powerbi.dir)) {
    if (!file.endsWith('.json')) continue;
    try {
      const meta = JSON.parse(fs.readFileSync(path.join(env.powerbi.dir, file), 'utf8'));
      registry[meta.key] = meta;
    } catch (e) {
      console.error(`[powerbi] Skipping unreadable ${file}: ${e.message}`);
    }
  }
}

function persist(key) {
  ensureDir();
  fs.writeFileSync(path.join(env.powerbi.dir, `${key}.json`), JSON.stringify(registry[key]));
}

// { workspaceId, datasetId, sourceTable, label, pulledBy, key } -> the
// registered table. `key` is passed explicitly by refreshTable() so a
// refresh replaces the same entry instead of creating a sibling; a brand new
// connection picks its own key from the source table name, suffixed only if
// that name is already taken by something else.
async function pullTable({ workspaceId, datasetId, sourceTable, label, pulledBy, key: explicitKey }) {
  if (!datasetId) throw new Error('A dataset ID is required.');
  if (!sourceTable) throw new Error('A table name is required.');

  let key = explicitKey;
  if (!key) {
    key = slugify(sourceTable);
    let n = 1;
    while (registry[key]) key = `${slugify(sourceTable)}_${++n}`;
  }

  const limit = Math.max(1, Math.min(parseInt(env.powerbi.rowLimit, 10) || 100000, 100000));
  const { rows, truncated } = await powerbiClient.pullTableRows(
    { workspaceId, datasetId, tableName: sourceTable }, limit
  );
  if (!rows.length) {
    throw new Error(
      `"${sourceTable}" came back with no rows. Double-check the table name (it's case-sensitive and `
      + "must match the semantic model exactly), and that this app's service principal has Build "
      + 'permission on the dataset.'
    );
  }
  const { numeric, dimensions } = inferColumnTypes(rows);

  registry[key] = {
    key, label: label || sourceTable, workspaceId: workspaceId || null, datasetId, sourceTable,
    rows, numeric, dimensions, truncated,
    pulledAt: new Date().toISOString(), pulledBy: pulledBy || 'unknown',
  };
  persist(key);
  await metadataStore.registerPowerBiTable({
    key, label: registry[key].label, pulledBy: registry[key].pulledBy,
    columns: columnsFor(numeric, dimensions),
  });
  return registry[key];
}

async function refreshTable(key) {
  const existing = registry[key];
  if (!existing) throw new Error(`No Power BI table registered as "${key}".`);
  return pullTable({
    key, workspaceId: existing.workspaceId, datasetId: existing.datasetId,
    sourceTable: existing.sourceTable, label: existing.label, pulledBy: existing.pulledBy,
  });
}

async function removeTable(key) {
  if (!registry[key]) return false;
  delete registry[key];
  const file = path.join(env.powerbi.dir, `${key}.json`);
  if (fs.existsSync(file)) fs.unlinkSync(file);
  await metadataStore.removeTable(`powerbi:${key}`);
  return true;
}

// Called once at startup, after the metadata backend is chosen (see
// server.js), so a Power BI table that survived a restart is registered with
// whichever backend — SQL or file — ended up active this run. Same reasoning
// as services/uploads.js's reconcileWithMetadataStore().
async function reconcileWithMetadataStore() {
  for (const t of Object.values(registry)) {
    try {
      await metadataStore.registerPowerBiTable({
        key: t.key, label: t.label, pulledBy: t.pulledBy,
        columns: columnsFor(t.numeric, t.dimensions),
      });
    } catch (e) {
      console.error(`[powerbi] Could not register "${t.key}" with the metadata store: ${e.message}`);
    }
  }
}

function listTables() {
  return Object.values(registry).map(t => ({
    key: t.key, label: t.label, workspaceId: t.workspaceId, datasetId: t.datasetId,
    sourceTable: t.sourceTable, rowCount: t.rows.length, truncated: t.truncated,
    pulledAt: t.pulledAt, pulledBy: t.pulledBy,
  }));
}

function getTable(key) {
  return registry[key];
}

loadFromDisk();

module.exports = {
  pullTable, refreshTable, removeTable, reconcileWithMetadataStore, listTables, getTable,
  previewTable: powerbiClient.previewTable, isConfigured: powerbiClient.isConfigured,
};
