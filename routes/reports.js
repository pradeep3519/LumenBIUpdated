/* ===========================================================================
   routes/reports.js — saved reports, scoped to a workspace.

   Replaces the old flat "/api/workspaces" report list (which was named
   before real workspaces existed, and confusingly returned reports).

   The draft/publish split is the point of this file:

     data          — the author's working copy. Saving changes only this.
     publishedData — the frozen copy everyone else opens.

   That is what stops one person's edits from disturbing everyone else's
   view. A viewer always reads publishedData; the author works on data and
   chooses when the two converge.
   =========================================================================== */

const express = require('express');
const fs = require('fs');
const path = require('path');
const { env } = require('../config/env');
const ws = require('../services/workspaces');
const activity = require('../services/reportActivity');

const router = express.Router();
const FILE = env.reportsFile || path.join(__dirname, '..', 'data', 'reports.json');

function load() {
  if (!fs.existsSync(FILE)) return { reports: {} };
  try {
    const parsed = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return { reports: parsed.reports || {} };
  } catch (e) {
    console.error(`[reports] Could not parse ${FILE}: ${e.message}`);
    return { reports: {} };
  }
}

function save(store) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  // Replace the snapshot atomically. A crash during serialization or write
  // can no longer leave reports.json truncated and unreadable.
  const temp = `${FILE}.${process.pid}.${Date.now()}.tmp`;
  try {
    const fd = fs.openSync(temp, 'wx', 0o600);
    try {
      fs.writeFileSync(fd, JSON.stringify(store, null, 2));
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    fs.renameSync(temp, FILE);
  } catch (err) {
    try { fs.unlinkSync(temp); } catch (cleanupErr) { /* temp may not exist */ }
    throw err;
  }
}

// JSON is the configured report store. Serialize mutations across processes
// sharing that file so two Node workers cannot load the same old snapshot and
// overwrite each other's changes. Keep the lock short and recover stale locks
// left by a crashed process. Throws a STORE_BUSY error if the lock cannot be
// had within five seconds.
function withStoreLock(fn) {
  const lock = `${FILE}.lock`;
  let fd;
  const deadline = Date.now() + 5000;
  const pause = new Int32Array(new SharedArrayBuffer(4));
  try {
    while (fd === undefined) {
      try { fd = fs.openSync(lock, 'wx', 0o600); }
      catch (err) {
        if (err.code !== 'EEXIST') throw err;
        try {
          if (Date.now() - fs.statSync(lock).mtimeMs > 30000) fs.unlinkSync(lock);
        } catch (statErr) { if (statErr.code !== 'ENOENT') throw statErr; }
        if (Date.now() >= deadline) throw Object.assign(new Error('Reports are busy saving. Please retry.'), { code: 'STORE_BUSY' });
        Atomics.wait(pause, 0, 0, 10);
      }
    }
    return fn();
  } finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch (closeErr) { /* already closed */ }
      try { fs.unlinkSync(lock); } catch (unlinkErr) { /* stale-lock recovery handles it */ }
    }
  }
}

function storeMutation(handler) {
  return (req, res, next) => {
    try {
      return withStoreLock(() => handler(req, res, next));
    } catch (err) {
      if (err.code === 'STORE_BUSY') return res.status(503).json({ error: err.message });
      return next(err);
    }
  };
}

const me = req => (req.session && req.session.user) || null;

// Summary shape for list views — deliberately excludes the report body,
// which can be large, so opening the picker stays fast no matter how much
// has been saved.
function summarise(r, user) {
  return {
    id: r.id,
    workspaceId: r.workspaceId,
    name: r.name,
    ownerId: r.ownerId,
    savedAt: r.savedAt,
    publishedAt: r.publishedAt || null,
    publishedBy: r.publishedBy || null,
    hasUnpublishedChanges: !!r.publishedAt && r.savedAt > r.publishedAt,
    canEdit: ws.canEditReport(r, user),
    isOwner: ws.isOwner(r, user),
    // When it was last opened and its data last refreshed (Overview).
    activity: activityFor(r.id),
  };
}

function activityFor(id) {
  const a = activity.get(FILE, id);
  if (!a) return null;
  return {
    lastOpenedAt: a.lastOpenedAt || null, lastOpenedBy: a.lastOpenedBy || null, opens: a.opens || 0,
    lastRefreshAt: a.lastRefreshAt || null, lastRefreshBy: a.lastRefreshBy || null,
    lastRefreshStatus: a.lastRefreshStatus || null, lastRefreshMs: a.lastRefreshMs ?? null,
    lastRefreshRows: a.lastRefreshRows ?? null, lastGoodRefreshAt: a.lastGoodRefreshAt || null,
  };
}

/* ── List ───────────────────────────────────────────────────────────────── */

router.get('/api/reports', (req, res) => {
  const user = me(req);
  const { workspaceId } = req.query;
  const list = Object.values(load().reports)
    .filter(r => (workspaceId ? r.workspaceId === workspaceId : true))
    .filter(r => ws.canViewReport(r, user))
    .map(r => summarise(r, user))
    .sort((a, b) => new Date(b.savedAt) - new Date(a.savedAt));
  res.json({ reports: list });
});

/* ── Read ───────────────────────────────────────────────────────────────── */

// ?draft=1 asks for the author's working copy. Anyone who can't edit gets
// the published copy regardless of what they asked for — the parameter is a
// preference, never a way around the permission.
router.get('/api/reports/:id', (req, res) => {
  const user = me(req);
  const report = load().reports[req.params.id];
  if (!report) return res.status(404).json({ error: 'No report with that id — it may have been deleted.' });
  if (!ws.canViewReport(report, user)) {
    return res.status(403).json({ error: 'You do not have access to this report.' });
  }
  const wantsDraft = req.query.draft === '1' && ws.canEditReport(report, user);
  const body = wantsDraft ? report.data : (report.publishedData || report.data);
  res.json({
    ...summarise(report, user),
    data: body,
    servingDraft: wantsDraft,
  });
});

/* ── Activity ───────────────────────────────────────────────────────────── */

// The browser reports an open or a data refresh of a report it has on
// screen. Anyone who may view the report may record it; nothing else about
// the report changes (savedAt stays put).
router.post('/api/reports/:id/activity', (req, res) => {
  const user = me(req);
  const report = load().reports[req.params.id];
  if (!report) return res.status(404).json({ error: 'No report with that id.' });
  if (!ws.canViewReport(report, user)) return res.status(403).json({ error: 'You do not have access to this report.' });
  const { kind, status, ms, rows } = req.body || {};
  if (kind !== 'open' && kind !== 'refresh') return res.status(400).json({ error: "kind must be 'open' or 'refresh'." });
  if (kind === 'refresh' && status !== 'ok' && status !== 'failed') return res.status(400).json({ error: "status must be 'ok' or 'failed'." });
  try {
    activity.record(FILE, report.id, kind, user, { status, ms, rows });
  } catch (e) {
    return res.status(500).json({ error: 'Could not record activity.' });
  }
  res.json({ ok: true, activity: activityFor(report.id) });
});

/* ── Create ─────────────────────────────────────────────────────────────── */

router.post('/api/reports', storeMutation((req, res) => {
  const user = me(req);
  const { name, data, workspaceId } = req.body || {};
  if (!name || !String(name).trim()) return res.status(400).json({ error: 'Give the report a name.' });
  if (!data || typeof data !== 'object') return res.status(400).json({ error: 'Nothing to save — data is missing.' });
  if (!workspaceId) return res.status(400).json({ error: 'Pick a workspace to save into.' });
  if (!ws.canAuthorIn(workspaceId, user)) {
    return res.status(403).json({ error: 'You need contributor access to this workspace to create reports in it.' });
  }
  const store = load();
  const id = 'r' + Date.now() + Math.random().toString(36).slice(2, 6);
  store.reports[id] = {
    id, workspaceId,
    name: String(name).trim(),
    ownerId: user.username,
    data,
    publishedData: null, publishedAt: null, publishedBy: null,
    savedAt: new Date().toISOString(),
    savedBy: user.username,
  };
  save(store);
  res.json(summarise(store.reports[id], user));
}));

/* ── Update (saves the DRAFT only) ──────────────────────────────────────── */

router.put('/api/reports/:id', storeMutation((req, res) => {
  const user = me(req);
  const store = load();
  const existing = store.reports[req.params.id];
  if (!existing) return res.status(404).json({ error: 'No report with that id — it may have been deleted.' });
  if (!ws.canEditReport(existing, user)) {
    return res.status(403).json({ error: 'You do not have permission to change this report.' });
  }
  const { name, data } = req.body || {};
  if (typeof name === 'string' && name.trim()) existing.name = name.trim();
  if (data && typeof data === 'object') existing.data = data;
  existing.savedAt = new Date().toISOString();
  existing.savedBy = user.username;
  save(store);
  res.json(summarise(existing, user));
}));

/* ── Publish / Unpublish ────────────────────────────────────────────────── */

// Publishing deep-copies the draft. Storing a reference instead would mean
// the next draft edit silently mutated what viewers see, which is exactly
// the failure this whole mechanism exists to prevent.
router.post('/api/reports/:id/publish', storeMutation((req, res) => {
  const user = me(req);
  const store = load();
  const report = store.reports[req.params.id];
  if (!report) return res.status(404).json({ error: 'No report with that id.' });
  if (!ws.canPublishReport(report, user)) {
    return res.status(403).json({ error: 'You do not have permission to publish this report.' });
  }
  report.publishedData = JSON.parse(JSON.stringify(report.data));
  report.publishedAt = new Date().toISOString();
  report.publishedBy = user.username;
  save(store);
  res.json(summarise(report, user));
}));

router.post('/api/reports/:id/unpublish', storeMutation((req, res) => {
  const user = me(req);
  const store = load();
  const report = store.reports[req.params.id];
  if (!report) return res.status(404).json({ error: 'No report with that id.' });
  if (!ws.canPublishReport(report, user)) {
    return res.status(403).json({ error: 'You do not have permission to unpublish this report.' });
  }
  report.publishedData = null;
  report.publishedAt = null;
  report.publishedBy = null;
  save(store);
  res.json(summarise(report, user));
}));

/* ── Delete ─────────────────────────────────────────────────────────────── */

router.delete('/api/reports/:id', storeMutation((req, res) => {
  const user = me(req);
  const store = load();
  const existing = store.reports[req.params.id];
  if (!existing) return res.status(404).json({ error: 'No report with that id.' });
  if (!ws.canDeleteReport(existing, user)) {
    return res.status(403).json({ error: 'You do not have permission to delete this report.' });
  }
  delete store.reports[req.params.id];
  save(store);
  try { activity.remove(FILE, req.params.id); } catch (e) { /* activity is informational */ }
  res.json({ ok: true });
}));

/* ── Migration ──────────────────────────────────────────────────────────── */

// Reports saved before workspaces existed have no workspaceId and would be
// invisible to every permission check. Adopt them into the default
// workspace rather than leaving them stranded.
function migrateLegacyReports(defaultWorkspaceId) {
  return withStoreLock(() => {
  const store = load();
  let moved = 0;
  Object.values(store.reports).forEach(r => {
    if (!r.workspaceId) {
      r.workspaceId = defaultWorkspaceId;
      r.ownerId = r.ownerId || r.savedBy || 'system';
      // Pre-workspace reports were already visible to everyone, so publish
      // them — silently hiding work that used to be shared would be a
      // regression dressed up as a security improvement.
      if (!r.publishedAt) {
        r.publishedData = JSON.parse(JSON.stringify(r.data || {}));
        r.publishedAt = r.savedAt || new Date().toISOString();
        r.publishedBy = r.ownerId;
      }
      moved++;
    }
  });
  if (moved) save(store);
  return moved;
  });
}

// Deleting a workspace deletes the reports in it. Left behind, they were
// unreachable through any permission check yet still sitting in the file,
// and a workspace that later reused the id (a restored workspaces.json, for
// instance) would silently inherit them.
function deleteReportsInWorkspace(workspaceId) {
  return withStoreLock(() => {
    const store = load();
    const doomed = Object.values(store.reports).filter(r => r.workspaceId === workspaceId);
    doomed.forEach(r => { delete store.reports[r.id]; });
    if (doomed.length) save(store);
    if (doomed.length) { try { activity.remove(FILE, doomed.map(r => r.id)); } catch (e) { /* informational */ } }
    return doomed.length;
  });
}

module.exports = router;
module.exports.migrateLegacyReports = migrateLegacyReports;
module.exports.deleteReportsInWorkspace = deleteReportsInWorkspace;
