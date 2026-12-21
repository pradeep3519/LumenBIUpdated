/* ===========================================================================
   routes/workspaces.js — workspace and membership management.

   Every check here happens server-side. Hiding a button in the UI is a
   courtesy to the user, not a security control: anyone can call these
   endpoints directly with curl, so the rules have to hold here or they
   don't hold at all.
   =========================================================================== */

const express = require('express');
const ws = require('../services/workspaces');
const users = require('../services/users');

const router = express.Router();

const me = req => (req.session && req.session.user) || null;

function requireSystemAdmin(req, res, next) {
  if (!ws.isSystemAdmin(me(req))) {
    return res.status(403).json({ error: 'Only a system administrator can do that.' });
  }
  next();
}

/* ── Workspaces ─────────────────────────────────────────────────────────── */

// Lists only the workspaces this person actually belongs to. A system admin
// sees all of them, with their effective role marked.
// `systemAdmin` is reported at the TOP LEVEL as well as per workspace. The
// per-workspace flag is unreadable in the one case that matters: a system
// admin on a fresh install has no workspaces at all, so a list-derived flag
// is false, the client hides the admin entry point, and the only person able
// to create the first workspace is the one person who cannot reach the screen
// that creates it.
router.get('/api/workspaces', (req, res) => {
  const user = me(req);
  const systemAdmin = ws.isSystemAdmin(user);
  if (systemAdmin) {
    return res.json({
      systemAdmin: true,
      workspaces: ws.listWorkspaces().map(w => ({ ...w, role: 'admin', systemAdmin: true })),
    });
  }
  res.json({ systemAdmin: false, workspaces: ws.workspacesFor(user.username) });
});

router.post('/api/workspaces', requireSystemAdmin, (req, res) => {
  try {
    const { name, description } = req.body || {};
    res.json(ws.createWorkspace(name, description, me(req).username));
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

router.put('/api/workspaces/:id', (req, res) => {
  if (!ws.canManageWorkspace(req.params.id, me(req))) {
    return res.status(403).json({ error: 'You need to administer this workspace to change it.' });
  }
  try {
    res.json(ws.updateWorkspace(req.params.id, req.body || {}));
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

router.delete('/api/workspaces/:id', requireSystemAdmin, async (req, res) => {
  try {
    ws.deleteWorkspace(req.params.id);
    // Required here rather than at the top: routes/reports.js requires this
    // module's service too, and the report store is only needed on delete.
    const removedReports = require('./reports').deleteReportsInWorkspace(req.params.id);
    const removedUploads = await require('../services/uploads').removeUploadsInWorkspace(req.params.id);
    res.json({ ok: true, removedReports, removedUploads });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

/* ── Membership ─────────────────────────────────────────────────────────── */

router.get('/api/workspaces/:id/members', (req, res) => {
  if (!ws.canViewWorkspace(req.params.id, me(req))) {
    return res.status(403).json({ error: 'You are not a member of this workspace.' });
  }
  res.json({ members: ws.listMembers(req.params.id) });
});

router.put('/api/workspaces/:id/members/:username', (req, res) => {
  if (!ws.canManageWorkspace(req.params.id, me(req))) {
    return res.status(403).json({ error: 'You need to administer this workspace to change membership.' });
  }
  const { role } = req.body || {};
  // Don't hand out access to accounts that don't exist — a typo would
  // otherwise create a membership row that silently never applies to anyone.
  if (!users.findUser(req.params.username)) {
    return res.status(400).json({ error: `There is no user "${req.params.username}".` });
  }
  try {
    ws.setMember(req.params.id, req.params.username, role);
    res.json({ ok: true, members: ws.listMembers(req.params.id) });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

router.delete('/api/workspaces/:id/members/:username', (req, res) => {
  if (!ws.canManageWorkspace(req.params.id, me(req))) {
    return res.status(403).json({ error: 'You need to administer this workspace to change membership.' });
  }
  try {
    ws.removeMember(req.params.id, req.params.username);
    res.json({ ok: true, members: ws.listMembers(req.params.id) });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

/* ── Users (for the admin membership picker) ────────────────────────────── */

router.get('/api/users', (req, res) => {
  // Deliberately returns usernames and roles only — never password hashes.
  res.json({ users: users.listUsernames().map(u => ({ username: u.username, role: u.role })) });
});

module.exports = router;
