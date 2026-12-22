/* ===========================================================================
   services/reportActivity.js — when each report was last opened and when its
   data was last refreshed, and by whom.

   Kept apart from reports.json on purpose: recording "someone opened this"
   happens far more often than saving, and must never contend with an author
   saving the report or rewrite the report record (savedAt would move).

   Stored next to the reports file, so a test that points REPORTS_FILE at a
   temp folder gets its own activity file too. Writes are atomic (temp file
   then rename). Two server processes writing at once can lose an activity
   entry, never corrupt the file; activity is informational, so that trade is
   accepted rather than taking the report store's lock.
   =========================================================================== */

const fs = require('fs');
const path = require('path');

let cache = null;
let cacheFile = null;

function fileFor(reportsFile) {
  return path.join(path.dirname(reportsFile), 'report-activity.json');
}

function load(file) {
  if (cache && cacheFile === file) return cache;
  cacheFile = file;
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    cache = parsed && typeof parsed === 'object' && parsed.reports ? parsed : { reports: {} };
  } catch (e) {
    if (e.code !== 'ENOENT') console.error(`[report-activity] Could not read ${file}: ${e.message}`);
    cache = { reports: {} };
  }
  return cache;
}

function save(file, store) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(temp, JSON.stringify(store, null, 2), { mode: 0o600 });
    fs.renameSync(temp, file);
  } catch (err) {
    try { fs.unlinkSync(temp); } catch (e) { /* may not exist */ }
    throw err;
  }
}

const clampInt = (n, max) => {
  const v = Math.round(Number(n));
  return Number.isFinite(v) && v >= 0 ? Math.min(v, max) : null;
};

// kind: 'open' | 'refresh'. For a refresh, status is 'ok' or 'failed', with
// optional duration (ms) and row count. Returns the stored entry.
function record(reportsFile, reportId, kind, user, details) {
  const file = fileFor(reportsFile);
  const store = load(file);
  const now = new Date().toISOString();
  const who = (user && user.username) || null;
  const e = store.reports[reportId] || { opens: 0 };
  if (kind === 'open') {
    e.lastOpenedAt = now;
    e.lastOpenedBy = who;
    e.opens = (e.opens || 0) + 1;
  } else if (kind === 'refresh') {
    const d = details || {};
    e.lastRefreshAt = now;
    e.lastRefreshBy = who;
    e.lastRefreshStatus = d.status === 'failed' ? 'failed' : 'ok';
    e.lastRefreshMs = clampInt(d.ms, 3600e3);
    e.lastRefreshRows = clampInt(d.rows, 1e10);
    if (e.lastRefreshStatus === 'ok') e.lastGoodRefreshAt = now;
  } else {
    throw new Error('Unknown activity kind');
  }
  store.reports[reportId] = e;
  save(file, store);
  return e;
}

function get(reportsFile, reportId) {
  return load(fileFor(reportsFile)).reports[reportId] || null;
}

function remove(reportsFile, reportIds) {
  const file = fileFor(reportsFile);
  const store = load(file);
  let changed = false;
  [].concat(reportIds).forEach(id => { if (store.reports[id]) { delete store.reports[id]; changed = true; } });
  if (changed) save(file, store);
}

// Tests swap files between runs in one process.
function resetCache() { cache = null; cacheFile = null; }

module.exports = { record, get, remove, fileFor, resetCache };
