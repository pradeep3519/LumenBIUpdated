/* ===========================================================================
   services/workspaces.js — workspaces, memberships and the permission rules.

   This is the ONE place that answers "is this person allowed to do this?".
   Every route asks these functions rather than re-deriving the rules, so a
   permission change happens in one file instead of six, and there is a
   single thing to read when auditing who can do what.

   Two layers of protection, deliberately kept separate:

     1. SQL Server decides which TABLES a person can read, via their own
        login. That is the real data boundary and it is enforced by the
        database, not by us.
     2. This file decides which REPORTS a person can see and change. That is
        an application concern — SQL Server has no idea what a report is.

   Neither layer substitutes for the other. A user might be permitted to read
   a table directly in SQL Studio while not being allowed to edit a report
   built on it, and vice versa.
   =========================================================================== */

const fs = require('fs');
const path = require('path');
const { env } = require('../config/env');

const FILE = env.workspacesFile || path.join(__dirname, '..', 'data', 'workspaces.json');

const ROLES = ['viewer', 'contributor', 'admin'];
// Ordered weakest → strongest so "at least this role" is a comparison
// rather than a list of equality checks that quietly rots as roles change.
const ROLE_RANK = { viewer: 1, contributor: 2, admin: 3 };

function emptyStore() {
  return { workspaces: {}, memberships: [], seq: 1 };
}

function load() {
  if (!fs.existsSync(FILE)) return emptyStore();
  try {
    const parsed = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return {
      workspaces: parsed.workspaces || {},
      memberships: Array.isArray(parsed.memberships) ? parsed.memberships : [],
      seq: parsed.seq || 1,
    };
  } catch (e) {
    console.error(`[workspaces] Could not parse ${FILE}: ${e.message}`);
    return emptyStore();
  }
}

// Write-then-rename, so a crash mid-write cannot leave workspaces.json
// truncated. A corrupt file loads as an empty store, which would drop every
// membership at once.
function save(store) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  const temp = `${FILE}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(temp, JSON.stringify(store, null, 2));
    fs.renameSync(temp, FILE);
  } catch (err) {
    try { fs.unlinkSync(temp); } catch (cleanupErr) { /* temp may not exist */ }
    throw err;
  }
}

const norm = u => String(u || '').toLowerCase();

/* ── Workspace CRUD ─────────────────────────────────────────────────────── */

function listWorkspaces() {
  return Object.values(load().workspaces);
}

function getWorkspace(id) {
  return load().workspaces[id] || null;
}

function createWorkspace(name, description, createdBy) {
  const store = load();
  const trimmed = String(name || '').trim();
  if (!trimmed) throw new Error('Give the workspace a name.');
  if (Object.values(store.workspaces).some(w => w.name.toLowerCase() === trimmed.toLowerCase())) {
    throw new Error(`A workspace named "${trimmed}" already exists.`);
  }
  const id = 'ws' + (store.seq++);
  store.workspaces[id] = {
    id, name: trimmed,
    description: String(description || '').trim(),
    createdBy, createdAt: new Date().toISOString(),
  };
  // Whoever creates a workspace administers it. Without this a system admin
  // could create a workspace they then have no membership in, which reads
  // as a bug the first time someone hits it.
  store.memberships.push({ workspaceId: id, username: createdBy, role: 'admin' });
  save(store);
  return store.workspaces[id];
}

function updateWorkspace(id, fields) {
  const store = load();
  const ws = store.workspaces[id];
  if (!ws) throw new Error('No workspace with that id.');
  if (typeof fields.name === 'string' && fields.name.trim()) ws.name = fields.name.trim();
  if (typeof fields.description === 'string') ws.description = fields.description.trim();
  save(store);
  return ws;
}

function deleteWorkspace(id) {
  const store = load();
  if (!store.workspaces[id]) throw new Error('No workspace with that id.');
  delete store.workspaces[id];
  store.memberships = store.memberships.filter(m => m.workspaceId !== id);
  save(store);
}

/* ── Membership ─────────────────────────────────────────────────────────── */

function listMembers(workspaceId) {
  return load().memberships.filter(m => m.workspaceId === workspaceId);
}

function workspacesFor(usernameStr) {
  const store = load();
  const mine = store.memberships.filter(m => norm(m.username) === norm(usernameStr));
  return mine
    .map(m => ({ ...store.workspaces[m.workspaceId], role: m.role }))
    .filter(w => w && w.id);
}

function setMember(workspaceId, usernameStr, role) {
  if (!ROLES.includes(role)) throw new Error(`Role must be one of: ${ROLES.join(', ')}.`);
  const store = load();
  if (!store.workspaces[workspaceId]) throw new Error('No workspace with that id.');
  const existing = store.memberships.find(
    m => m.workspaceId === workspaceId && norm(m.username) === norm(usernameStr));
  if (existing) existing.role = role;
  else store.memberships.push({ workspaceId, username: usernameStr, role });
  save(store);
}

function removeMember(workspaceId, usernameStr) {
  const store = load();
  const remaining = store.memberships.filter(
    m => !(m.workspaceId === workspaceId && norm(m.username) === norm(usernameStr)));
  // Refuse to remove the last admin. A workspace nobody can administer can
  // only be fixed by editing JSON on the server, which is not a state to
  // let someone click their way into by accident.
  const adminsLeft = remaining.filter(m => m.workspaceId === workspaceId && m.role === 'admin');
  if (!adminsLeft.length) throw new Error('That is the workspace\u2019s only admin — promote someone else first.');
  store.memberships = remaining;
  save(store);
}

/* ── Permission checks ──────────────────────────────────────────────────── */

// A system admin (users.json role === 'admin') can administer everything.
// Kept explicit rather than implied so it's obvious while reading a check.
function isSystemAdmin(user) {
  return !!user && user.role === 'admin';
}

function roleIn(workspaceId, user) {
  if (!user) return null;
  if (isSystemAdmin(user)) return 'admin';
  const m = load().memberships.find(
    x => x.workspaceId === workspaceId && norm(x.username) === norm(user.username));
  return m ? m.role : null;
}

function hasAtLeast(workspaceId, user, minRole) {
  const role = roleIn(workspaceId, user);
  if (!role) return false;
  return ROLE_RANK[role] >= ROLE_RANK[minRole];
}

const canViewWorkspace   = (wsId, user) => hasAtLeast(wsId, user, 'viewer');
const canAuthorIn        = (wsId, user) => hasAtLeast(wsId, user, 'contributor');
const canManageWorkspace = (wsId, user) => hasAtLeast(wsId, user, 'admin');

/* ── Report-level permissions ───────────────────────────────────────────── */
/*
   The distinction that protects people from each other:

     - PUBLISHED content is what viewers see. It only changes when someone
       deliberately publishes.
     - DRAFT content is the author's working copy. Editing it never disturbs
       anyone else's view.

   So a contributor editing their report cannot break what the rest of the
   workspace is looking at, which is the whole point of the exercise.
*/

function canViewReport(report, user) {
  if (!report) return false;
  if (!canViewWorkspace(report.workspaceId, user)) return false;
  // An unpublished report is only visible to its author and workspace admins
  // — a viewer seeing a half-finished draft in the list would be noise at
  // best and misleading at worst.
  if (!report.publishedAt) return isOwner(report, user) || canManageWorkspace(report.workspaceId, user);
  return true;
}

function isOwner(report, user) {
  return !!user && !!report && norm(report.ownerId) === norm(user.username);
}

function canEditReport(report, user) {
  if (!report || !user) return false;
  if (canManageWorkspace(report.workspaceId, user)) return true;
  return isOwner(report, user) && canAuthorIn(report.workspaceId, user);
}

const canPublishReport = canEditReport;
const canDeleteReport  = canEditReport;

/* ── First-run setup and migration ──────────────────────────────────────── */

// Called at startup. Creates a default workspace if none exist.
//
// `adoptExistingUsers` is the important argument. On an UPGRADE — where
// reports already existed and everyone could see them — every user is added
// as a contributor, because silently revoking access people already had
// would be a regression dressed up as a security improvement.
//
// On a FRESH install there is no prior access to preserve, so only the
// administrator is added. Adding everyone would mean a brand new
// installation starts out permissive, which is the opposite of what a
// governance feature should do. Access is then granted deliberately.
function ensureDefaultWorkspace(allUsernames, adminUsername, adoptExistingUsers) {
  const store = load();
  if (Object.keys(store.workspaces).length) return null;
  const owner = adminUsername || (allUsernames && allUsernames[0]) || 'system';
  const id = 'ws' + (store.seq++);
  store.workspaces[id] = {
    id, name: 'General',
    description: adoptExistingUsers
      ? 'Created during the upgrade to workspaces; holds reports that predate them.'
      : 'Default workspace. Grant people access from Workspaces & access.',
    createdBy: owner, createdAt: new Date().toISOString(),
  };
  store.memberships.push({ workspaceId: id, username: owner, role: 'admin' });
  if (adoptExistingUsers) {
    (allUsernames || []).forEach(u => {
      if (norm(u) !== norm(owner)) store.memberships.push({ workspaceId: id, username: u, role: 'contributor' });
    });
  }
  save(store);
  return store.workspaces[id];
}

module.exports = {
  ROLES,
  listWorkspaces, getWorkspace, createWorkspace, updateWorkspace, deleteWorkspace,
  listMembers, workspacesFor, setMember, removeMember,
  isSystemAdmin, roleIn, hasAtLeast,
  canViewWorkspace, canAuthorIn, canManageWorkspace,
  canViewReport, canEditReport, canPublishReport, canDeleteReport, isOwner,
  ensureDefaultWorkspace,
};
