/* ===========================================================================
   services/sampleData.js — holds the built-in demo dataset's rows in memory.

   server-sample-data.js generates the same seeded rows it always did; the
   only thing that changed is HOW those tables become part of the app: they
   register themselves with the metadata store (auto-detecting numeric vs.
   dimension columns, same as an upload) instead of being wired into their
   own hand-written /api/tables /api/data /api/fields handlers. That means
   sample mode now runs through the exact same routes/api.js as a real SQL
   Server deployment — one code path, not two.
   =========================================================================== */

const tables = {};

function registerTable(key, rows) {
  tables[key] = rows;
}

function getTable(key) {
  return tables[key];
}

module.exports = { registerTable, getTable };
