/* ===========================================================================
   services/metadata/fileBackend.js — JSON-file metadata storage.

   Same shape as sqlBackend.js so services/metadataStore.js can swap between
   them without the rest of the app knowing which one is active. Used by
   server-sample-data.js (no real database exists there) and as the fallback
   if server.js can't reach SQL Server at startup.
   =========================================================================== */

const fs = require('fs');
const path = require('path');
const { env } = require('../../config/env');

const FILE = env.metadataFile || path.join(__dirname, '..', '..', 'data', 'metadata.json');

function load() {
  if (!fs.existsSync(FILE)) return { tables: {}, relationships: [] };
  try {
    return JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } catch (e) {
    console.error(`[metadata] Could not parse ${FILE}: ${e.message}`);
    return { tables: {}, relationships: [] };
  }
}

function save(data) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(data, null, 2));
}

async function init() {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  if (!fs.existsSync(FILE)) save({ tables: {}, relationships: [] });
  return true;
}

async function upsertTable(meta) {
  const data = load();
  const existing = data.tables[meta.tableKey];
  data.tables[meta.tableKey] = {
    tableKey: meta.tableKey,
    sourceType: meta.sourceType,
    schemaName: meta.schemaName || null,
    objectName: meta.objectName || null,
    objectType: meta.objectType || null,
    displayLabel: meta.displayLabel,
    isEnabled: existing ? existing.isEnabled : true,
    uploadedBy: meta.uploadedBy || (existing && existing.uploadedBy) || null,
    columns: existing ? existing.columns : {},
    discoveredAt: (existing && existing.discoveredAt) || new Date().toISOString(),
    lastSeenAt: new Date().toISOString(),
  };
  save(data);
  return data.tables[meta.tableKey];
}

async function upsertColumns(tableKey, columns) {
  const data = load();
  const table = data.tables[tableKey];
  if (!table) throw new Error(`upsertColumns: unknown table "${tableKey}"`);
  columns.forEach(col => {
    const existing = table.columns[col.name];
    table.columns[col.name] = {
      name: col.name,
      sqlType: col.sqlType || null,
      inferredKind: col.inferredKind,
      overrideKind: existing ? existing.overrideKind : null,
      ordinal: col.ordinal != null ? col.ordinal : (existing ? existing.ordinal : 0),
    };
  });
  save(data);
}

async function markStale(seenTableKeys) {
  const data = load();
  const seen = new Set(seenTableKeys);
  Object.values(data.tables).forEach(t => {
    if (t.sourceType === 'sql' && !seen.has(t.tableKey)) t.stale = true;
    else if (t.sourceType === 'sql') t.stale = false;
  });
  save(data);
}

async function listTables() {
  return Object.values(load().tables);
}

async function getTable(tableKey) {
  return load().tables[tableKey] || null;
}

async function setColumnOverride(tableKey, columnName, kind) {
  const data = load();
  const table = data.tables[tableKey];
  if (!table || !table.columns[columnName]) throw new Error(`Unknown column "${columnName}" on "${tableKey}".`);
  table.columns[columnName].overrideKind = kind || null;
  save(data);
}

async function setTableMeta(tableKey, patch) {
  const data = load();
  const table = data.tables[tableKey];
  if (!table) throw new Error(`Unknown table "${tableKey}".`);
  if (typeof patch.isEnabled === 'boolean') table.isEnabled = patch.isEnabled;
  if (typeof patch.displayLabel === 'string') table.displayLabel = patch.displayLabel;
  save(data);
  return table;
}

async function removeTable(tableKey) {
  const data = load();
  delete data.tables[tableKey];
  save(data);
}

async function listRelationships() {
  return load().relationships;
}

async function replaceDiscoveredRelationships(rels) {
  const data = load();
  const manual = data.relationships.filter(r => r.source !== 'discovered');
  data.relationships = [...rels.map(r => ({ ...r, source: 'discovered' })), ...manual];
  save(data);
}

module.exports = {
  init, upsertTable, upsertColumns, markStale, listTables, getTable,
  setColumnOverride, setTableMeta, removeTable, listRelationships, replaceDiscoveredRelationships,
};
