/* ===========================================================================
   services/tableAccess.js — who may see and use an uploaded file.

   An upload belongs to one workspace. Its members see it in the table list
   and can read its rows; contributors and admins of that workspace can
   upload into it and delete from it; system admins can do everything.
   Before 2026-12-21 every upload was visible to, and deletable by, every
   signed-in user.

   An upload with no workspace (one that predates this, if migration could
   not place it) is visible only to system admins, who can see everything.

   SQL tables are not decided here. Their boundary is the SQL login each
   query runs as (services/connectionFor.js). Sample tables are built in
   and visible to everyone.

   A table someone may not see is answered as "Unknown table", exactly like
   one that does not exist, so its name cannot be confirmed by guessing.
   =========================================================================== */

const fs = require('fs');
const ws = require('./workspaces');
const uploads = require('./uploads');
const { env } = require('../config/env');

const UPLOAD_PREFIX = 'upload:';

function uploadFor(tableKey) {
  if (!tableKey || !String(tableKey).startsWith(UPLOAD_PREFIX)) return null;
  return uploads.getUpload(String(tableKey).slice(UPLOAD_PREFIX.length)) || null;
}

const isUploadKey = key => !!key && String(key).startsWith(UPLOAD_PREFIX);

function canSeeUpload(upload, user) {
  if (!upload || !user) return false;
  // roleIn() gives a system admin 'admin' everywhere, including no workspace.
  return ws.canViewWorkspace(upload.workspaceId || null, user);
}

function canManageUpload(upload, user) {
  if (!upload || !user) return false;
  return ws.canAuthorIn(upload.workspaceId || null, user);
}

// For any table key: may this person read it? Non-upload keys pass here and
// are governed elsewhere (see the header).
function canReadTable(tableKey, user) {
  if (!isUploadKey(tableKey)) return true;
  return canSeeUpload(uploadFor(tableKey), user);
}

// Drops uploads this person may not see from a table list, and labels the
// ones they may with the workspace they belong to.
function filterTables(tables, user) {
  const names = Object.fromEntries(ws.listWorkspaces().map(w => [w.id, w.name]));
  return tables
    .filter(t => !isUploadKey(t.key) || canSeeUpload(uploadFor(t.key), user))
    .map(t => {
      if (!isUploadKey(t.key)) return t;
      const u = uploadFor(t.key);
      return { ...t, workspaceId: u.workspaceId || null, workspaceName: names[u.workspaceId] || null };
    });
}

/* ── Start-up migration ────────────────────────────────────────────────
   Uploads made before workspaces applied to them have no workspaceId. Each
   is placed where it is used: if saved reports in exactly ONE workspace
   refer to it, it goes there, so those reports keep working for the people
   who use them. Otherwise it goes to the default workspace ("General", or
   the oldest one if there is no General). Every decision is logged. */
function migrateUnassignedUploads() {
  const unassigned = uploads.listUploads().filter(u => !u.workspaceId);
  if (!unassigned.length) return [];
  const workspaces = ws.listWorkspaces();
  if (!workspaces.length) return [];
  const fallback = workspaces.find(w => w.name === 'General')
    || workspaces.slice().sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))[0];

  let reports = [];
  try {
    reports = Object.values(JSON.parse(fs.readFileSync(env.reportsFile, 'utf8')).reports || {});
  } catch (e) { /* no reports yet */ }

  const known = new Set(workspaces.map(w => w.id));
  const moves = [];
  for (const u of unassigned) {
    const needle = JSON.stringify(UPLOAD_PREFIX + u.key);
    const using = new Set(reports
      .filter(r => known.has(r.workspaceId))
      .filter(r => JSON.stringify(r.data || {}).includes(needle)
        || JSON.stringify(r.publishedData || {}).includes(needle))
      .map(r => r.workspaceId));
    const target = using.size === 1 ? [...using][0] : fallback.id;
    uploads.setUploadWorkspace(u.key, target);
    const why = using.size === 1 ? 'its reports are there'
      : using.size > 1 ? `reports in ${using.size} workspaces use it, so the default` : 'no report uses it, so the default';
    moves.push({ key: u.key, workspaceId: target, why });
    console.log(`[uploads] "${u.label}" now belongs to workspace "${(workspaces.find(w => w.id === target) || {}).name}" (${why}).`);
  }
  return moves;
}

module.exports = {
  isUploadKey, uploadFor, canSeeUpload, canManageUpload, canReadTable, filterTables,
  migrateUnassignedUploads,
};
