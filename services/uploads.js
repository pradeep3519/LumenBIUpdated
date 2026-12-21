/* ===========================================================================
   services/uploads.js — CSV / Excel as a data source.

   The SQL Server connection is one source of truth; teammates also regularly
   have "just a spreadsheet" they want to pivot on. This treats an uploaded
   file the same way server.js treats a SQL table: parse it once, cache the
   rows, expose numeric/dimension columns the same way TABLE_SOURCES does —
   so the rest of the app (pivot builder, calc engine, dashboard) doesn't
   need to know or care whether a table came from SQL or a spreadsheet.

   Parsed rows are cached in memory AND written to disk (data/uploads/*.json)
   so an upload survives a server restart without re-uploading.

   Every upload belongs to one workspace (`workspaceId`), like a report.
   Who may see, use or delete it is decided in services/tableAccess.js.
   =========================================================================== */

const fs = require('fs');
const path = require('path');
const ExcelJS = require('exceljs');
const Papa = require('papaparse');
const { env } = require('../config/env');
const metadataStore = require('./metadataStore');

function columnsFor(numeric, dimensions) {
  return [
    ...numeric.map((name, i) => ({ name, inferredKind: 'numeric', ordinal: i })),
    ...dimensions.map((name, i) => ({ name, inferredKind: 'dimension', ordinal: numeric.length + i })),
  ];
}

function ensureDir() {
  fs.mkdirSync(env.uploadsDir, { recursive: true });
}

function slugify(name) {
  return name.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'upload';
}

// Same rule server.js already used for SQL results: a column only counts as
// a measure if every non-null value in it is a number. A column that's 99%
// numeric with one stray "N/A" is a dimension, not a measure with a bug.
function inferColumnTypes(rows) {
  if (!rows.length) return { numeric: [], dimensions: [] };
  const cols = Object.keys(rows[0]);
  const numeric = cols.filter(c => rows.every(r => r[c] === null || typeof r[c] === 'number'));
  return { numeric, dimensions: cols.filter(c => !numeric.includes(c)) };
}

function normalizeDates(rows) {
  // Normalise dates the same way server.js does for SQL results, so a date
  // column behaves identically regardless of source.
  return rows.map(r => {
    const out = {};
    for (const k in r) out[k] = r[k] instanceof Date ? r[k].toISOString().slice(0, 10) : r[k];
    return out;
  });
}

function parseCsv(buffer) {
  const text = buffer.toString('utf8');
  const parsed = Papa.parse(text, { header: true, dynamicTyping: true, skipEmptyLines: true });
  if (parsed.errors && parsed.errors.length) {
    // Papa reports per-row errors; only bail if literally nothing parsed.
    if (!parsed.data.length) throw new Error(parsed.errors[0].message);
  }
  return normalizeDates(parsed.data);
}

async function parseExcel(buffer) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const sheet = workbook.worksheets[0];
  if (!sheet) throw new Error('That workbook has no sheets.');
  const headerRow = sheet.getRow(1).values.slice(1); // exceljs is 1-indexed with a leading empty slot
  const rows = [];
  sheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;
    const values = row.values.slice(1);
    const obj = {};
    headerRow.forEach((h, i) => {
      const cell = values[i];
      const val = cell && cell.result !== undefined ? cell.result : cell; // formula cells
      obj[h] = val instanceof Date ? val : (val && val.text) || val;
    });
    rows.push(obj);
  });
  return normalizeDates(rows);
}

async function parseBuffer(buffer, originalName) {
  return /\.csv$/i.test(originalName) ? parseCsv(buffer) : parseExcel(buffer);
}

// In-memory registry of uploaded tables: { key -> { label, rows, numeric, dimensions, uploadedAt, uploadedBy } }
const registry = {};

function loadFromDisk() {
  ensureDir();
  for (const file of fs.readdirSync(env.uploadsDir)) {
    if (!file.endsWith('.json')) continue;
    try {
      const meta = JSON.parse(fs.readFileSync(path.join(env.uploadsDir, file), 'utf8'));
      registry[meta.key] = meta;
    } catch (e) {
      console.error(`[uploads] Skipping unreadable ${file}: ${e.message}`);
    }
  }
}

function persist(key) {
  ensureDir();
  fs.writeFileSync(path.join(env.uploadsDir, `${key}.json`), JSON.stringify(registry[key]));
}

async function addUpload({ buffer, originalName, uploadedBy, workspaceId }) {
  const rows = await parseBuffer(buffer, originalName);
  if (!rows.length) throw new Error('That file has no rows once parsed.');
  const { numeric, dimensions } = inferColumnTypes(rows);

  let key = slugify(originalName);
  let n = 1;
  while (registry[key]) key = `${slugify(originalName)}_${++n}`;

  registry[key] = {
    key,
    label: originalName,
    rows,
    numeric,
    dimensions,
    uploadedAt: new Date().toISOString(),
    uploadedBy: uploadedBy || 'unknown',
    workspaceId: workspaceId || null,
  };
  persist(key);
  await metadataStore.registerUpload({
    key, label: originalName, uploadedBy: registry[key].uploadedBy,
    columns: columnsFor(numeric, dimensions),
  });
  return registry[key];
}

async function removeUpload(key) {
  if (!registry[key]) return false;
  delete registry[key];
  const file = path.join(env.uploadsDir, `${key}.json`);
  if (fs.existsSync(file)) fs.unlinkSync(file);
  await metadataStore.unregisterUpload(key);
  return true;
}

// Called once at startup, after the metadata backend is chosen (see
// server.js), so every upload that survived a restart is registered with
// whichever backend — SQL or file — ended up active this run.
async function reconcileWithMetadataStore() {
  for (const u of Object.values(registry)) {
    try {
      await metadataStore.registerUpload({
        key: u.key, label: u.label, uploadedBy: u.uploadedBy,
        columns: columnsFor(u.numeric, u.dimensions),
      });
    } catch (e) {
      console.error(`[uploads] Could not register "${u.key}" with the metadata store: ${e.message}`);
    }
  }
}

function listUploads() {
  return Object.values(registry).map(u => ({
    key: u.key, label: u.label, rowCount: u.rows.length,
    uploadedAt: u.uploadedAt, uploadedBy: u.uploadedBy, workspaceId: u.workspaceId || null,
  }));
}

function setUploadWorkspace(key, workspaceId) {
  if (!registry[key]) return false;
  registry[key].workspaceId = workspaceId;
  persist(key);
  return true;
}

// Deleting a workspace deletes its uploads, as it does its reports.
async function removeUploadsInWorkspace(workspaceId) {
  const doomed = Object.values(registry).filter(u => u.workspaceId === workspaceId).map(u => u.key);
  for (const key of doomed) await removeUpload(key);
  return doomed.length;
}

function getUpload(key) {
  return registry[key];
}

loadFromDisk();

module.exports = {
  addUpload, removeUpload, listUploads, getUpload, reconcileWithMetadataStore,
  setUploadWorkspace, removeUploadsInWorkspace,
};
