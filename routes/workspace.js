/* ===========================================================================
   routes/workspace.js — one-time migration of the pre-report "Save
   Workspace" file. It no longer serves any HTTP routes.

   History: this file used to answer GET/POST/PUT/DELETE /api/workspaces[/:id]
   for saved reports, reading and writing the same data/reports.json that
   routes/reports.js now governs. When workspaces arrived, routes/workspaces.js
   took over those paths and was mounted first, which shadowed four of the
   five handlers. The fifth, GET /api/workspaces/:id, was never shadowed:
   given a report id it returned the full report to ANY signed-in user,
   checking only the old isPrivate flag and none of the workspace membership
   or draft rules. Someone with no access to a workspace could read every
   report in it. The frontend stopped calling these routes long ago, so they
   are removed rather than patched; routes/reports.js is the only report API.

   What survives is the migration: an old data/workspace.json (the single
   save slot from before named reports existed) is turned into a report named
   "Workspace (migrated)" the first time the server starts without a
   reports.json. server.js calls it before workspace setup, so the migrated
   report has no workspaceId yet and is adopted into the default workspace by
   routes/reports.js migrateLegacyReports, like any other pre-workspace report.
   =========================================================================== */

const express = require('express');
const fs = require('fs');
const path = require('path');
const { env } = require('../config/env');

function migrateOldWorkspaceFile() {
  if (fs.existsSync(env.reportsFile) || !fs.existsSync(env.workspaceFile)) return 0;
  try {
    const old = JSON.parse(fs.readFileSync(env.workspaceFile, 'utf8'));
    if (!old || !old.data || !Object.keys(old.data).length) return 0;
    const id = 'migrated-' + Date.now();
    const reports = {
      [id]: {
        id, name: 'Workspace (migrated)', data: old.data,
        savedAt: old.savedAt || new Date().toISOString(),
        savedBy: old.savedBy || 'unknown',
      },
    };
    fs.mkdirSync(path.dirname(env.reportsFile), { recursive: true });
    fs.writeFileSync(env.reportsFile, JSON.stringify({ reports }, null, 2));
    console.log('[workspace] Migrated the old single-slot workspace into a report named "Workspace (migrated)".');
    return 1;
  } catch (e) {
    console.error('[workspace] Could not read old workspace.json during migration:', e.message);
    return 0;
  }
}

// Kept as an empty router so existing app.use() lines stay valid.
const router = express.Router();

module.exports = router;
module.exports.migrateOldWorkspaceFile = migrateOldWorkspaceFile;
