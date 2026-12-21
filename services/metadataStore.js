/* ===========================================================================
   services/metadataStore.js — the single source of truth for "what tables
   and columns exist, and how should each column be treated". This is what
   replaced config/tables.js: instead of a hand-maintained object literal,
   everything here is discovered from the database (or, for uploads, from
   the file itself) and cached in one of the two backends in services/metadata/.

   Backend selection happens once, at startup (see connectSqlBackend below):
   if SQL Server is reachable, metadata lives in two small tables in that
   same database. If not (sample-data mode, or SQL Server unreachable),
   metadata lives in data/metadata.json instead. Every function below is
   backend-agnostic — routes and services never know or care which one is
   active.
   =========================================================================== */

const fileBackend = require('./metadata/fileBackend');
const sqlBackend = require('./metadata/sqlBackend');
const schemaDiscovery = require('./schemaDiscovery');
const sampleData = require('./sampleData');

let backend = fileBackend;
let backendName = 'file';

// Called once at server startup, after the SQL pool connects. If schema
// creation fails for any reason (no permission to CREATE TABLE, etc.) this
// deliberately stays on the file backend rather than crashing the app —
// metadata is important but it shouldn't be why the whole tool won't start.
async function connectSqlBackend(pool) {
  try {
    await sqlBackend.init(pool);
    backend = sqlBackend;
    backendName = 'sql';
    return true;
  } catch (e) {
    console.error(`[metadata] Could not set up metadata tables in SQL Server, falling back to local file storage: ${e.message}`);
    await fileBackend.init();
    backend = fileBackend;
    backendName = 'file';
    return false;
  }
}

async function initFileBackendOnly() {
  await fileBackend.init();
  backend = fileBackend;
  backendName = 'file';
}

function getBackendName() { return backendName; }

// Effective kind = an admin's explicit override, or else the automatically
// inferred one. This one function is the entire "should this be summable"
// decision for the rest of the app — nothing else re-derives it.
function effectiveKind(column) {
  return column.overrideKind || column.inferredKind;
}

function tableToPublicShape(table) {
  const numeric = [];
  const dimensions = [];
  Object.values(table.columns)
    .sort((a, b) => (a.ordinal || 0) - (b.ordinal || 0))
    .forEach(col => (effectiveKind(col) === 'numeric' ? numeric : dimensions).push(col.name));
  return {
    key: table.tableKey,
    label: table.displayLabel,
    source: table.sourceType,
    schemaName: table.schemaName,
    objectName: table.objectName,
    objectType: table.objectType,
    isEnabled: table.isEnabled,
    stale: !!table.stale,
    uploadedBy: table.uploadedBy,
    numeric, dimensions,
  };
}

// The query is now GENERATED from discovered identity rather than hand-typed
// SQL — `SELECT *` from the exact schema-qualified object SQL Server told us
// about, with brackets so spaces/reserved words in an object name can't
// break it. There's nothing left here for a person to get wrong by hand.
function buildSelectQuery(table, limit) {
  const top = Number.isSafeInteger(limit) && limit > 0 ? `TOP (${limit}) ` : '';
  return `SELECT ${top}* FROM [${table.schemaName}].[${table.objectName}]`;
}

// A `sample:` table exists only while sample mode is running. Its ROWS live in
// memory in services/sampleData.js, registered at startup by
// server-sample-data.js — but its METADATA is written to data/metadata.json,
// which outlives that process. So one `npm run start:sample` left five sample
// tables in the catalogue permanently, and every later `npm start` against SQL
// Server listed eleven tables where the database has six.
//
// They cannot be opened: resolveTable() in routes/api.js finds no rows and
// returns null. They just crowd the table picker, the Fields pane and the DAX
// model — and shadowing the six real tables is what made an unqualified
// [Strategy] ambiguous across eleven rather than six.
//
// Whether sampleData is actually holding the rows is the exact right test:
// true in sample mode, false in every other mode, and self-correcting without
// anybody having to remember to clean anything up. Registration happens inside
// server-sample-data.js's listen callback, before the first request, so this
// is never asked too early.
function isBacked(table) {
  if (table.sourceType !== 'sample') return true;
  return !!sampleData.getTable(table.tableKey.slice('sample:'.length));
}

async function listTables({ includeDisabled = false, includeUnbacked = false } = {}) {
  const tables = await backend.listTables();
  const live = includeUnbacked ? tables : tables.filter(isBacked);
  return includeDisabled ? live : live.filter(t => t.isEnabled);
}

async function getTable(tableKey) {
  return backend.getTable(tableKey);
}

async function listPublicTables({ includeDisabled = false } = {}) {
  const tables = await listTables({ includeDisabled });
  return tables.map(tableToPublicShape);
}

async function setColumnOverride(tableKey, columnName, kind) {
  if (kind && kind !== 'numeric' && kind !== 'dimension') {
    throw new Error('kind must be "numeric", "dimension", or null to clear the override.');
  }
  await backend.setColumnOverride(tableKey, columnName, kind);
  return getTable(tableKey);
}

async function setTableMeta(tableKey, patch) {
  return backend.setTableMeta(tableKey, patch);
}

async function removeTable(tableKey) {
  return backend.removeTable(tableKey);
}

async function listRelationships() {
  return backend.listRelationships();
}

// Runs discovery against SQL Server and reconciles it with stored metadata:
// new tables/columns are added, existing ones keep their overrides, tables
// no longer present in the database are flagged stale (not deleted — a
// dropped table shouldn't silently erase an admin's column overrides in
// case it comes back).
async function syncFromSqlServer(pool) {
  const objects = await schemaDiscovery.discoverSqlObjects(pool);
  const seenKeys = [];
  for (const obj of objects) {
    const tableKey = `sql:${obj.schemaName}.${obj.objectName}`;
    seenKeys.push(tableKey);
    await backend.upsertTable({
      tableKey, sourceType: 'sql',
      schemaName: obj.schemaName, objectName: obj.objectName, objectType: obj.objectType,
      displayLabel: obj.objectName,
    });
    await backend.upsertColumns(tableKey, obj.columns);
  }
  await backend.markStale(seenKeys);

  // Older versions briefly exposed the SQL backend's own relationship table
  // as a reportable dataset. Remove its cached catalogue entry as well as
  // excluding it from future discovery, otherwise it remains in the picker
  // as a stale table after upgrading.
  await backend.removeTable('sql:dbo.AppRelationshipMetadata');

  let relCount = 0;
  try {
    const fks = await schemaDiscovery.discoverForeignKeys(pool);
    const rels = fks.map(fk => ({
      from: { table: `sql:${fk.from.schema}.${fk.from.table}`, column: fk.from.column },
      to: { table: `sql:${fk.to.schema}.${fk.to.table}`, column: fk.to.column },
      name: fk.name,
    }));
    await backend.replaceDiscoveredRelationships(rels);
    relCount = rels.length;
  } catch (e) {
    console.error('[metadata] Foreign key discovery failed (non-fatal):', e.message);
  }
  return { tableCount: objects.length, relationshipCount: relCount };
}

// Called by services/uploads.js (and server-sample-data.js, for its seeded
// fixture tables) whenever a locally-held table is added or removed, so
// every source ends up in the exact same metadata store — one registry, one
// set of override rules, regardless of whether the rows live in SQL Server,
// an uploaded file, or in-memory demo data.
async function registerLocalTable({ key, sourceType, label, columns, uploadedBy }) {
  const tableKey = `${sourceType}:${key}`;
  await backend.upsertTable({ tableKey, sourceType, displayLabel: label, uploadedBy });
  await backend.upsertColumns(tableKey, columns);
  return getTable(tableKey);
}

async function unregisterLocalTable(key, sourceType) {
  await backend.removeTable(`${sourceType}:${key}`);
}

async function registerUpload({ key, label, columns, uploadedBy }) {
  return registerLocalTable({ key, sourceType: 'upload', label, columns, uploadedBy });
}

async function unregisterUpload(key) {
  return unregisterLocalTable(key, 'upload');
}

async function registerSampleTable({ key, label, columns }) {
  return registerLocalTable({ key, sourceType: 'sample', label, columns });
}

module.exports = {
  connectSqlBackend, initFileBackendOnly, getBackendName,
  listTables, getTable, listPublicTables,
  setColumnOverride, setTableMeta, removeTable,
  listRelationships, syncFromSqlServer,
  registerUpload, unregisterUpload, registerSampleTable,
  effectiveKind, tableToPublicShape, buildSelectQuery,
};
