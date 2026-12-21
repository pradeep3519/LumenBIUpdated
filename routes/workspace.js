/* ===========================================================================
   routes/workspace.js — named, saveable/loadable "reports": a snapshot of
   saved calculations, calculated columns, the model, dashboard tiles, report
   builder layout, the active table, and the pivot layout, under a name the
   team can see in a list and pick from.

   This replaces the old single-slot "Save Workspace" (one blob, silently
   overwritten every save, nothing to browse). Old data/workspace.json, if
   present from before this change, is migrated into a report named
   "Workspace (migrated)" the first time this file is read, so nothing saved
   under the old system is lost.
   =========================================================================== */

const express = require('express');
const fs = require('fs');
const path = require('path');
const { env } = require('../config/env');

const router = express.Router();

function load() {
  if (!fs.existsSync(env.reportsFile)) {
    const migrated = migrateOldWorkspace();
    save(migrated);
    return migrated;
  }
  try {
    return JSON.parse(fs.readFileSync(env.reportsFile, 'utf8'));
  } catch (e) {
    console.error('[workspace] Could not parse reports file:', e.message);
    return { reports: {} };
  }
}

function migrateOldWorkspace() {
  const reports = {};
  if (fs.existsSync(env.workspaceFile)) {
    try {
      const old = JSON.parse(fs.readFileSync(env.workspaceFile, 'utf8'));
      if (old && old.data && Object.keys(old.data).length) {
        const id = 'migrated-' + Date.now();
        reports[id] = {
          id, name: 'Workspace (migrated)', data: old.data,
          savedAt: old.savedAt || new Date().toISOString(),
          savedBy: old.savedBy || 'unknown',
        };
        console.log('[workspace] Migrated the old single-slot workspace into a report named "Workspace (migrated)".');
      }
    } catch (e) {
      console.error('[workspace] Could not read old workspace.json during migration:', e.message);
    }
  }
  return { reports };
}

function save(data) {
  fs.mkdirSync(path.dirname(env.reportsFile), { recursive: true });
  fs.writeFileSync(env.reportsFile, JSON.stringify(data, null, 2));
}

function username(req) {
  return (req.session && req.session.user && req.session.user.username) || 'unknown';
}

// List view — deliberately excludes `data` (can be large) so the "My Reports"
// picker loads instantly regardless of how much is saved. Private reports
// are only listed for the person who saved them — everyone else's list
// just doesn't include them, same as a shared drive with a "only me" file.
router.get('/api/workspaces', (req, res) => {
  const { reports } = load();
  const me = username(req);
  const list = Object.values(reports)
    .filter(r => !r.isPrivate || r.savedBy === me)
    .map(r => ({ id: r.id, name: r.name, savedAt: r.savedAt, savedBy: r.savedBy, isPrivate: !!r.isPrivate }))
    .sort((a, b) => new Date(b.savedAt) - new Date(a.savedAt));
  res.json({ reports: list });
});

router.get('/api/workspaces/:id', (req, res) => {
  const { reports } = load();
  const report = reports[req.params.id];
  if (!report) return res.status(404).json({ error: 'No report with that id — it may have been deleted.' });
  if (report.isPrivate && report.savedBy !== username(req)) {
    return res.status(403).json({ error: 'This report is private to whoever saved it.' });
  }
  res.json(report);
});

router.post('/api/workspaces', (req, res) => {
  const { name, data, isPrivate } = req.body || {};
  if (!name || !String(name).trim()) return res.status(400).json({ error: 'Give the report a name.' });
  if (!data || typeof data !== 'object') return res.status(400).json({ error: 'Nothing to save — data is missing.' });
  const store = load();
  const id = 'r' + Date.now() + Math.random().toString(36).slice(2, 6);
  store.reports[id] = { id, name: String(name).trim(), data, isPrivate: !!isPrivate, savedAt: new Date().toISOString(), savedBy: username(req) };
  save(store);
  res.json({ id, savedAt: store.reports[id].savedAt });
});

router.put('/api/workspaces/:id', (req, res) => {
  const store = load();
  const existing = store.reports[req.params.id];
  if (!existing) return res.status(404).json({ error: 'No report with that id — it may have been deleted.' });
  if (existing.isPrivate && existing.savedBy !== username(req)) {
    return res.status(403).json({ error: 'Only the person who saved this private report can update it.' });
  }
  const { name, data, isPrivate } = req.body || {};
  if (typeof name === 'string' && name.trim()) existing.name = name.trim();
  if (data && typeof data === 'object') existing.data = data;
  if (typeof isPrivate === 'boolean') existing.isPrivate = isPrivate;
  existing.savedAt = new Date().toISOString();
  existing.savedBy = username(req);
  save(store);
  res.json({ id: existing.id, savedAt: existing.savedAt });
});

router.delete('/api/workspaces/:id', (req, res) => {
  const store = load();
  const existing = store.reports[req.params.id];
  if (!existing) return res.status(404).json({ error: 'No report with that id.' });
  if (existing.isPrivate && existing.savedBy !== username(req)) {
    return res.status(403).json({ error: 'Only the person who saved this private report can delete it.' });
  }
  delete store.reports[req.params.id];
  save(store);
  res.json({ ok: true });
});

module.exports = router;
