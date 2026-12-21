// ── Governance: workspaces, publishing, administration ───────────────────
// The backend already enforces every rule here. This layer's job is to make
// the rules visible and obvious BEFORE someone hits a 403 — showing a
// viewer a Save button that always fails is worse than not showing it.
//
// Nothing here is a security control. Anyone can call the API directly, so
// permission decisions live in services/workspaces.js; this only reflects
// them.

let myWorkspaces = [];        // [{ id, name, description, role }]
let currentWorkspaceId = null;
let allUsersCache = [];
// Whether this person is a SYSTEM administrator, which is a different thing
// from their role in any one workspace. Read from the server rather than
// inferred from the workspace list, because the list is empty in exactly the
// case where the answer matters most.
let iAmSystemAdmin = false;

function currentWorkspace() {
  return myWorkspaces.find(w => w.id === currentWorkspaceId) || null;
}

// Effective role in the current workspace, or null if not a member.
function myRole() {
  const w = currentWorkspace();
  return w ? w.role : null;
}

const canAuthorHere = () => ['contributor', 'admin'].includes(myRole());
const canAdminHere = () => myRole() === 'admin';

async function loadMyWorkspaces() {
  try {
    const res = await fetch('/api/workspaces');
    const json = await res.json();
    myWorkspaces = json.workspaces || [];
    iAmSystemAdmin = !!json.systemAdmin;
    // Prefer the workspace this person last used. Defaulting to whichever
    // happens to be first is disorienting when someone belongs to several —
    // they'd land somewhere arbitrary and wonder where their reports went.
    if (!myWorkspaces.some(w => w.id === currentWorkspaceId)) {
      const remembered = rememberedWorkspaceId();
      currentWorkspaceId = myWorkspaces.some(w => w.id === remembered)
        ? remembered
        : (myWorkspaces.length ? myWorkspaces[0].id : null);
    }
  } catch (e) {
    console.error('Could not load workspaces:', e.message);
    myWorkspaces = [];
    iAmSystemAdmin = false;
  }
  renderWorkspacePicker();
  applyRoleToUI();
}

function renderWorkspacePicker() {
  const sel = document.getElementById('workspacePicker');
  if (!sel) return;
  if (!myWorkspaces.length) {
    // Two different situations that used to read identically. An admin with
    // no workspaces has to create one; everyone else has to be given access
    // by somebody. Saying "no access" to the person who grants access is how
    // you get someone convinced the feature does not exist.
    sel.innerHTML = iAmSystemAdmin
      ? '<option value="">No workspaces yet — create one</option>'
      : '<option value="">No workspace access — ask an admin</option>';
    sel.disabled = true;
    sel.title = iAmSystemAdmin
      ? 'Nothing has been created yet. Open Workspaces & access to make the first one.'
      : 'Reports are saved into a workspace. A system administrator has to add you to one.';
    return;
  }
  sel.title = '';
  sel.disabled = false;
  sel.innerHTML = myWorkspaces
    .map(w => `<option value="${escAttr(w.id)}"${w.id === currentWorkspaceId ? ' selected' : ''}>${escHtml(w.name)}</option>`)
    .join('');
  const badge = document.getElementById('workspaceRoleBadge');
  if (badge) {
    const role = myRole();
    badge.textContent = role || '';
    badge.className = 'ws-role-badge' + (role ? ' role-' + role : '');
    badge.title = role === 'viewer'
      ? 'You can open published reports in this workspace, but not change them.'
      : role === 'contributor'
      ? 'You can build and publish your own reports in this workspace.'
      : role === 'admin'
      ? 'You administer this workspace and can edit any report in it.'
      : '';
  }
}

// Viewers get a read-only app rather than buttons that 403. The backend
// still rejects the calls — this just stops people walking into a wall.
function applyRoleToUI() {
  const readOnly = !!currentWorkspaceId && !canAuthorHere();
  document.body.classList.toggle('ws-readonly', readOnly);
  const saveBtn = document.getElementById('reportsBtn');
  if (saveBtn) {
    saveBtn.title = readOnly
      ? 'You have viewer access to this workspace — you can open reports but not save them.'
      : 'Save this as a named report, or load one your team saved earlier';
  }
  const adminItem = document.getElementById('workspaceAdminBtn');
  if (adminItem) {
    // System admins always need the entry point; workspace admins need it
    // for the workspace they administer. This used to read the flag off the
    // workspace LIST, which is empty on a fresh install — so the one person
    // who could create the first workspace was the one person the button was
    // hidden from, and the app looked like it had no workspaces feature.
    adminItem.style.display = (iAmSystemAdmin || canAdminHere()) ? '' : 'none';
  }
}

// localStorage is blocked in some embedded/sandboxed contexts — a saved
// preference is never worth breaking the page over.
function rememberedWorkspaceId() {
  try { return localStorage.getItem('pivotReporter.workspaceId'); } catch (e) { return null; }
}
function rememberWorkspaceId(id) {
  try { localStorage.setItem('pivotReporter.workspaceId', id); } catch (e) { /* ignore */ }
}

async function switchWorkspace(id) {
  currentWorkspaceId = id;
  rememberWorkspaceId(id);
  renderWorkspacePicker();
  applyRoleToUI();
  if (typeof renderReportsList === 'function') await renderReportsList();
  showToast(`Switched to ${escHtml((currentWorkspace() || {}).name || '')}`);
}

/* ── Publish ─────────────────────────────────────────────────────────────
   The distinction that matters to a user: Save keeps your work; Publish
   pushes it to everyone else. Both are shown, never conflated. */

async function publishCurrentReport() {
  if (!currentReportId) { showToast('Save the report first'); return; }
  try {
    const res = await fetch(`/api/reports/${encodeURIComponent(currentReportId)}/publish`, { method: 'POST' });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || 'Could not publish.');
    showToast('Published — everyone in this workspace now sees this version', 'ok');
    await renderReportsList();
    updatePublishState(json);
  } catch (e) {
    showToast(e.message, 'error');
  }
}

async function unpublishCurrentReport() {
  if (!currentReportId) return;
  if (!confirm('Unpublish this report? Viewers will no longer be able to open it.')) return;
  try {
    const res = await fetch(`/api/reports/${encodeURIComponent(currentReportId)}/unpublish`, { method: 'POST' });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || 'Could not unpublish.');
    showToast('Unpublished — this report is now visible only to you and workspace admins');
    await renderReportsList();
    updatePublishState(json);
  } catch (e) {
    showToast(e.message, 'error');
  }
}

// Reflects publish state in the header so "are my changes live?" is
// answerable at a glance rather than by opening a dialog.
function updatePublishState(summary) {
  const el = document.getElementById('publishState');
  if (!el) return;
  if (!currentReportId || !summary) { el.style.display = 'none'; return; }
  el.style.display = '';
  if (!summary.publishedAt) {
    el.innerHTML = '<span class="status-dot pending"></span>Draft — not published';
    el.title = 'Only you and workspace admins can see this report.';
  } else if (summary.hasUnpublishedChanges) {
    el.innerHTML = '<span class="status-dot pending"></span>Unpublished changes';
    el.title = 'Others still see the last published version. Publish to update it.';
  } else {
    el.innerHTML = '<span class="status-dot ok"></span>Published';
    el.title = `Published by ${summary.publishedBy || 'unknown'}.`;
  }
}

/* ── Admin ───────────────────────────────────────────────────────────── */

async function openWorkspaceAdmin() {
  document.getElementById('wsAdminModal').style.display = 'flex';
  await loadMyWorkspaces();
  await refreshUsersCache();
  renderWorkspaceAdminList();
}

function closeWorkspaceAdmin() {
  document.getElementById('wsAdminModal').style.display = 'none';
}

async function refreshUsersCache() {
  try {
    const res = await fetch('/api/users');
    const json = await res.json();
    allUsersCache = json.users || [];
  } catch (e) { allUsersCache = []; }
}

function renderWorkspaceAdminList() {
  const host = document.getElementById('wsAdminList');
  if (!host) return;
  const isSysAdmin = myWorkspaces.some(w => w.systemAdmin);
  host.innerHTML = '';

  if (isSysAdmin) {
    const create = document.createElement('div');
    create.style.cssText = 'display:flex;gap:6px;margin-bottom:14px;';
    create.innerHTML = `<input class="field-search" id="wsNewName" placeholder="New workspace name" style="flex:1;"/>
      <button class="btn btn-primary btn-sm" id="wsCreateBtn">Create</button>`;
    host.appendChild(create);
    create.querySelector('#wsCreateBtn').addEventListener('click', createWorkspaceFromUI);
  }

  if (!myWorkspaces.length) {
    host.insertAdjacentHTML('beforeend', '<div class="mdl-explorer-empty">You do not administer any workspaces.</div>');
    return;
  }

  myWorkspaces.forEach(w => {
    if (w.role !== 'admin') return;
    const card = document.createElement('div');
    card.className = 'ws-admin-card';
    card.innerHTML = `<div class="ws-admin-head">
        <span class="ws-admin-name">${escHtml(w.name)}</span>
        <span class="ws-admin-meta">${escHtml(w.description || '')}</span>
      </div>
      <div class="rpt-props-label" style="margin-top:8px;">Members</div>
      <div class="ws-member-list" id="wsMembers-${escAttr(w.id)}">Loading…</div>
      <div style="display:flex;gap:6px;margin-top:8px;">
        <select class="chart-type-select" id="wsAddUser-${escAttr(w.id)}" style="flex:1;"></select>
        <select class="chart-type-select" id="wsAddRole-${escAttr(w.id)}" style="width:120px;">
          <option value="viewer">Viewer</option>
          <option value="contributor">Contributor</option>
          <option value="admin">Admin</option>
        </select>
        <button class="btn btn-ghost btn-sm" data-add-member="${escAttr(w.id)}">Add</button>
      </div>`;
    host.appendChild(card);

    const userSel = card.querySelector(`#wsAddUser-${CSS.escape(w.id)}`);
    if (userSel) userSel.innerHTML = allUsersCache.map(u => `<option value="${escAttr(u.username)}">${escHtml(u.username)}</option>`).join('');
    card.querySelector('[data-add-member]').addEventListener('click', () => {
      const u = card.querySelector(`#wsAddUser-${CSS.escape(w.id)}`).value;
      const r = card.querySelector(`#wsAddRole-${CSS.escape(w.id)}`).value;
      setWorkspaceMember(w.id, u, r);
    });
    loadMembers(w.id);
  });
}

async function createWorkspaceFromUI() {
  const name = document.getElementById('wsNewName').value.trim();
  if (!name) { showToast('Give the workspace a name'); return; }
  try {
    const res = await fetch('/api/workspaces', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || 'Could not create workspace.');
    showToast(`Created "${name}"`, 'ok');
    await loadMyWorkspaces();
    renderWorkspaceAdminList();
  } catch (e) {
    showToast(e.message, 'error');
  }
}

async function loadMembers(workspaceId) {
  const host = document.getElementById('wsMembers-' + workspaceId);
  if (!host) return;
  try {
    const res = await fetch(`/api/workspaces/${encodeURIComponent(workspaceId)}/members`);
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || 'Could not load members.');
    renderMembers(workspaceId, json.members || []);
  } catch (e) {
    host.innerHTML = `<div class="mdl-explorer-empty">${escHtml(e.message)}</div>`;
  }
}

function renderMembers(workspaceId, members) {
  const host = document.getElementById('wsMembers-' + workspaceId);
  if (!host) return;
  if (!members.length) { host.innerHTML = '<div class="mdl-explorer-empty">No members.</div>'; return; }
  host.innerHTML = '';
  members.forEach(m => {
    const row = document.createElement('div');
    row.className = 'ws-member-row';
    row.innerHTML = `<span class="ws-member-name">${escHtml(m.username)}</span>
      <select class="chart-type-select ws-member-role" style="width:118px;">
        <option value="viewer"${m.role === 'viewer' ? ' selected' : ''}>Viewer</option>
        <option value="contributor"${m.role === 'contributor' ? ' selected' : ''}>Contributor</option>
        <option value="admin"${m.role === 'admin' ? ' selected' : ''}>Admin</option>
      </select>
      <span class="ws-member-remove" title="Remove from workspace">\u00d7</span>`;
    row.querySelector('.ws-member-role').addEventListener('change', e =>
      setWorkspaceMember(workspaceId, m.username, e.target.value));
    row.querySelector('.ws-member-remove').addEventListener('click', () =>
      removeWorkspaceMember(workspaceId, m.username));
    host.appendChild(row);
  });
}

async function setWorkspaceMember(workspaceId, user, role) {
  try {
    const res = await fetch(`/api/workspaces/${encodeURIComponent(workspaceId)}/members/${encodeURIComponent(user)}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role }),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || 'Could not update membership.');
    renderMembers(workspaceId, json.members || []);
    showToast(`${user} is now ${role} in this workspace`);
    await loadMyWorkspaces();
  } catch (e) {
    showToast(e.message, 'error');
    loadMembers(workspaceId);
  }
}

async function removeWorkspaceMember(workspaceId, user) {
  try {
    const res = await fetch(`/api/workspaces/${encodeURIComponent(workspaceId)}/members/${encodeURIComponent(user)}`, { method: 'DELETE' });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || 'Could not remove member.');
    renderMembers(workspaceId, json.members || []);
    showToast(`Removed ${user}`);
    await loadMyWorkspaces();
  } catch (e) {
    // The most likely failure is the last-admin guard, which is a rule
    // worth surfacing verbatim rather than flattening to "failed".
    showToast(e.message, 'error');
  }
}

function initGovernanceUI() {
  const picker = document.getElementById('workspacePicker');
  if (picker) picker.addEventListener('change', e => switchWorkspace(e.target.value));
  const adminBtn = document.getElementById('workspaceAdminBtn');
  if (adminBtn) adminBtn.addEventListener('click', openWorkspaceAdmin);
  const pubBtn = document.getElementById('publishBtn');
  if (pubBtn) pubBtn.addEventListener('click', publishCurrentReport);
}

document.addEventListener('DOMContentLoaded', initGovernanceUI);
