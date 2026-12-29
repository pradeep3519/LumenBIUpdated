// ── Team features: who's signed in, uploading a file, saving the workspace ──
// Loaded last, after every other view module, so the render functions it
// calls (renderRbColumns, renderDashboard, etc.) already exist.

async function initAuthUI() {
  try {
    const res = await fetch('/api/me');
    const json = await res.json();
    if (json.user) {
      document.getElementById('headerUsername').textContent = json.user.username;
      document.getElementById('headerUser').style.display = 'flex';
      const avatar = document.getElementById('userAvatar');
      if (avatar) avatar.textContent = json.user.username.slice(0, 1);
      if (json.user.role === 'admin') {
        const dsBtn = document.getElementById('dataSourcesBtn');
        if (dsBtn) dsBtn.style.display = 'inline-flex';
      }
      renderIdentity(json.user, json.sqlConnection || {});
      renderSqlLoginItems(json.user, json.sqlConnection || {});
    }
  } catch (e) {
    console.error('Could not load session info:', e);
  }
  const logoutBtn = document.getElementById('logoutBtn');
  if (logoutBtn) {
    logoutBtn.addEventListener('click', async () => {
      await fetch('/api/logout', { method: 'POST' });
      window.location.href = '/login';
    });
  }
}

// Since the SQL Server login became the account, "who am I" and "whose
// database permissions am I querying under" are normally the same answer.
// They differ in exactly one case — a local account on an instance that has
// a database — and that is the case worth showing, because the person gets
// the shared application account's data access rather than their own.
function renderIdentity(user, conn) {
  const nameEl = document.getElementById('lmIdentityName');
  const srcEl = document.getElementById('lmIdentitySrc');
  if (!nameEl || !srcEl) return;
  nameEl.textContent = user.username;
  nameEl.title = user.username + ' \u00b7 ' + (user.role || 'member');

  const viaSql = !!conn.connected;
  const attached = viaSql && conn.source !== 'sql';
  srcEl.className = 'lm-identity-src' + (viaSql ? '' : ' shared');
  const where = conn.server ? conn.server + (conn.database ? ' / ' + conn.database : '') : 'this instance';
  srcEl.innerHTML = '<span class="dot"></span>' + escHtml(viaSql
    ? (attached ? 'SQL login ' + (conn.as || '') + ' \u00b7 your own permissions' : 'SQL Server login \u00b7 your own permissions')
    : conn.detached ? 'SQL login ' + (conn.attachedAs || '') + ' disconnected'
    : (conn.server ? 'App account \u00b7 shared database login' : 'App account'));
  srcEl.title = viaSql
    ? 'Queries run as ' + (conn.as || user.username) + ' on ' + where + ', so SQL Server\u2019s table permissions decide what you can read.'
    : conn.detached
      ? 'Your SQL login was disconnected (it was idle, or the server restarted). Nothing runs against the database until you connect it again or stop using it.'
      : 'Signed in with an account held by this app. Queries run on the shared application login, not your own database permissions.';
}

// "Use my SQL login": offered to an app-account session on an instance with
// a database, so its queries can run under the person's own permissions
// without signing out (POST /api/sql-connect). The password goes straight
// to the server and is never kept in the page.
function renderSqlLoginItems(user, conn) {
  const host = document.getElementById('lmSqlLoginItems');
  if (!host) return;
  const attached = conn.connected && conn.source !== 'sql';
  const items = [];
  if (conn.attachable && !attached) items.push(['lmSqlConnectBtn', 'database', conn.detached ? 'Reconnect SQL login\u2026' : 'Use my SQL login\u2026']);
  if (attached || conn.detached) items.push(['lmSqlDisconnectBtn', 'x', 'Stop using SQL login']);
  host.innerHTML = items.map(([id, ic, label]) =>
    `<button class="user-menu-item" id="${id}">${icon(ic)}<span>${escHtml(label)}</span></button>`).join('');
  const c = document.getElementById('lmSqlConnectBtn');
  const hideMenu = () => { const dd = document.getElementById('userMenuDropdown'); if (dd) dd.style.display = 'none'; };
  if (c) c.addEventListener('click', () => { hideMenu(); openSqlLoginDialog(conn.attachedAs || '', conn); });
  const d = document.getElementById('lmSqlDisconnectBtn');
  if (d) d.addEventListener('click', async () => {
    hideMenu();
    const res = await fetch('/api/sql-disconnect', { method: 'POST' });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) { showToast(json.error || 'Could not stop using the SQL login.', 'error'); return; }
    showToast('Queries now run on the shared application login', 'info');
    await afterSqlLoginChange();
  });
}

function openSqlLoginDialog(prefill, conn) {
  document.querySelectorAll('.lm-sql-login-dialog').forEach(el => el.remove());
  const where = conn && conn.server
    ? conn.server + (conn.database ? ' / ' + conn.database : '') : 'this instance\u2019s database';
  const modal = document.createElement('div');
  modal.className = 'modal-bg lm-sql-login-dialog';
  modal.style.display = 'flex';
  modal.innerHTML = `<form class="modal" style="width:360px;" autocomplete="on">
    <h3 style="margin-bottom:6px;">Use my SQL login</h3>
    <p class="model-hint" style="margin:0 0 12px;">Queries will run as this login on ${escHtml(where)}, so SQL Server\u2019s own permissions decide what you can read. You stay signed in as ${escHtml((document.getElementById('lmIdentityName') || {}).textContent || 'yourself')}.</p>
    <label class="rpt-props-label" for="lmSqlUser">SQL login</label>
    <input class="field-search" id="lmSqlUser" name="username" autocomplete="username" value="${escAttr(prefill)}" style="width:100%;margin-bottom:8px;"/>
    <label class="rpt-props-label" for="lmSqlPass">Password</label>
    <input class="field-search" id="lmSqlPass" name="password" type="password" autocomplete="current-password" style="width:100%;"/>
    <div class="lm-sql-login-error" role="alert" style="color:var(--danger);font-size:12px;min-height:16px;margin-top:8px;"></div>
    <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:8px;">
      <button type="button" class="btn btn-ghost btn-sm" data-cancel>Cancel</button>
      <button type="submit" class="btn btn-primary btn-sm" data-ok>Connect</button>
    </div></form>`;
  document.body.appendChild(modal);
  const close = () => modal.remove();
  modal.querySelector('[data-cancel]').addEventListener('click', close);
  modal.addEventListener('click', e => { if (e.target === modal) close(); });
  modal.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
  (prefill ? modal.querySelector('#lmSqlPass') : modal.querySelector('#lmSqlUser')).focus();
  modal.querySelector('form').addEventListener('submit', async e => {
    e.preventDefault();
    const user = modal.querySelector('#lmSqlUser').value.trim();
    const passEl = modal.querySelector('#lmSqlPass');
    const errEl = modal.querySelector('.lm-sql-login-error');
    if (!user || !passEl.value) { errEl.textContent = 'Enter the SQL login and its password.'; return; }
    const ok = modal.querySelector('[data-ok]');
    ok.disabled = true; ok.textContent = 'Connecting\u2026'; errEl.textContent = '';
    let res, json = {};
    try {
      res = await fetch('/api/sql-connect', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sqlUsername: user, sqlPassword: passEl.value }) });
      json = await res.json().catch(() => ({}));
    } catch (err) { json = { error: 'Could not reach the server.' }; }
    passEl.value = '';
    if (!res || !res.ok) {
      ok.disabled = false; ok.textContent = 'Connect';
      errEl.textContent = json.error || 'Could not connect.';
      passEl.focus();
      return;
    }
    close();
    showToast(`Queries now run as ${json.as}`, 'ok');
    await afterSqlLoginChange();
  });
}

// Everything loaded so far was read as the previous login, so it goes and
// the current table is read again under the new one.
async function afterSqlLoginChange() {
  try {
    const json = await (await fetch('/api/me')).json();
    if (json.user) { renderIdentity(json.user, json.sqlConnection || {}); renderSqlLoginItems(json.user, json.sqlConnection || {}); }
  } catch (_) { /* the menu keeps its last state */ }
  if (typeof tableCache !== 'undefined') Object.keys(tableCache).forEach(k => { delete tableCache[k]; });
  if (typeof transformSourceCache !== 'undefined') Object.keys(transformSourceCache).forEach(k => { delete transformSourceCache[k]; });
  if (typeof invalidateModelCache === 'function') invalidateModelCache();
  if (typeof loadTableList === 'function') await loadTableList();
  if (typeof boot === 'function') await boot();
}

function initUploadUI() {
  const btn = document.getElementById('uploadBtn');
  const input = document.getElementById('uploadInput');
  if (!btn || !input) return;
  btn.addEventListener('click', () => input.click());
  input.addEventListener('change', async () => {
    const file = input.files[0];
    if (!file) return;
    // An upload belongs to a workspace, like a report: its members see it.
    const workspaceId = typeof currentWorkspaceId !== 'undefined' ? currentWorkspaceId : null;
    if (!workspaceId) {
      showToast('Pick a workspace before uploading. The file will be shared with that workspace.', 'warn');
      input.value = '';
      return;
    }
    btn.disabled = true;
    const original = btn.innerHTML;
    btn.textContent = 'Uploading…';
    try {
      const formData = new FormData();
      formData.append('workspaceId', workspaceId);
      formData.append('file', file);
      const res = await fetch('/api/uploads', { method: 'POST', body: formData });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Upload failed.');
      const wsName = (typeof currentWorkspace === 'function' && currentWorkspace()) ? currentWorkspace().name : '';
      showToast(`Uploaded "${file.name}" — ${json.rowCount} rows${wsName ? ', shared with ' + wsName : ''}`, 'ok');
      await loadTableList();
      currentTable = json.key;
      await boot();
    } catch (e) {
      showToast(e.message, 'error');
    } finally {
      btn.disabled = false;
      btn.innerHTML = original;
      input.value = '';
    }
  });
}

// ── Reports (named workspace snapshots) ─────────────────────────────────
// Captures everything needed to reconstruct what someone was looking at:
// which table was active, the pivot layout, saved calculations, calculated
// columns, the model's relationships/canvas, dashboard tiles, and the
// report builder layout. Saved under a name so the team can browse and pick
// one back up, instead of one silently-overwritten auto-slot.
let currentReportId = null;
let currentReportName = null;

function collectWorkspaceSnapshot() {
  return {
    currentTable: typeof currentTable !== 'undefined' ? currentTable : null,
    zones: typeof zones !== 'undefined' ? zones : { rows: [], columns: [], values: [] },
    pivotViewMode: typeof pivotViewMode !== 'undefined' ? pivotViewMode : 'table',
    pivotChartType: typeof pivotChartType !== 'undefined' ? pivotChartType : 'column',
    reportPages: typeof reportPages !== 'undefined' ? reportPages : [],
    currentPageId: typeof currentPageId !== 'undefined' ? currentPageId : null,
    savedCalcs: typeof savedCalcs !== 'undefined' ? savedCalcs : [],
    calculatedColumns: typeof calculatedColumns !== 'undefined' ? calculatedColumns : [],
    rbColumns: typeof rbColumns !== 'undefined' ? rbColumns : [],
    rbRows: typeof rbRows !== 'undefined' ? rbRows : [],
    relationships: typeof relationships !== 'undefined' ? relationships : [],
    modelCards: typeof modelCards !== 'undefined' ? modelCards : [],
    dashTiles: typeof dashTiles !== 'undefined' ? dashTiles : [],
    reportBrand: typeof reportBrand !== 'undefined' ? reportBrand : undefined,
    // Bookmarks belong to the report. They used to live only in a page
    // variable, lost on reload and never shared with the report.
    bookmarks: typeof lmBookmarks !== 'undefined' ? lmBookmarks : [],
    // Report theme: the font every visual uses unless it overrides it.
    reportTheme: typeof reportTheme !== 'undefined' ? reportTheme : undefined,
    // The rest of the model (2026-12-29). Tables and relationships were saved
    // but measures, hierarchies, parameters and roles were not, so a report
    // whose visuals used a DAX measure reopened with the measure gone.
    measures: typeof measures !== 'undefined' ? measures : [],
    modelHierarchies: typeof modelHierarchies !== 'undefined' ? modelHierarchies : [],
    modelParameters: typeof modelParameters !== 'undefined' ? modelParameters : [],
    modelRoles: typeof modelRoles !== 'undefined' ? modelRoles : [],
    // Table and column properties set in Model (description, hidden, format,
    // sort by, default summarization), which were not saved either.
    modelTableMeta: typeof modelTableMeta !== 'undefined' ? modelTableMeta : {},
    modelColumnMeta: typeof modelColumnMeta !== 'undefined' ? modelColumnMeta : {},
  };
}

// Restores the model collections a snapshot carries. A report saved before
// they were stored has none of these keys; what is in memory is then left
// as it was, which is exactly what happened before this existed. Each id
// counter is moved past the ids that came back, so a new item never reuses
// one.
function applyModelExtrasSnapshot(snap) {
  const bump = (list, prefix, cur) => list.reduce((n, x) => {
    const k = parseInt(String(x && x.id || '').replace(prefix, ''), 10);
    return Number.isFinite(k) && k >= n ? k + 1 : n;
  }, cur);
  if (Array.isArray(snap.measures) && typeof measures !== 'undefined') {
    measures = snap.measures;
    if (typeof measureSeq !== 'undefined') measureSeq = bump(measures, 'measure-', measureSeq);
    if (typeof invalidateMeasureCache === 'function') invalidateMeasureCache();
    if (typeof invalidateDaxModel === 'function') invalidateDaxModel();
  }
  if (Array.isArray(snap.modelHierarchies) && typeof modelHierarchies !== 'undefined') {
    modelHierarchies = snap.modelHierarchies;
    if (typeof modelHierSeq !== 'undefined') modelHierSeq = bump(modelHierarchies, 'hier', modelHierSeq);
  }
  if (Array.isArray(snap.modelParameters) && typeof modelParameters !== 'undefined') {
    modelParameters = snap.modelParameters;
    if (typeof modelParamSeq !== 'undefined') modelParamSeq = bump(modelParameters, 'param', modelParamSeq);
  }
  if (Array.isArray(snap.modelRoles) && typeof modelRoles !== 'undefined') {
    modelRoles = snap.modelRoles;
    if (typeof modelRoleSeq !== 'undefined') modelRoleSeq = bump(modelRoles, 'role', modelRoleSeq);
  }
  if (snap.modelTableMeta && typeof snap.modelTableMeta === 'object' && typeof modelTableMeta !== 'undefined') modelTableMeta = snap.modelTableMeta;
  if (snap.modelColumnMeta && typeof snap.modelColumnMeta === 'object' && typeof modelColumnMeta !== 'undefined') modelColumnMeta = snap.modelColumnMeta;
  if (typeof renderMeasuresList === 'function') { try { renderMeasuresList(); } catch (e) { /* view not mounted */ } }
  if (typeof renderModelExplorer === 'function') { try { renderModelExplorer(); } catch (e) { /* view not mounted */ } }
}

// Order matters here: the active table has to be loaded (via boot()) BEFORE
// the pivot layout is reapplied, since zones reference field names that only
// exist once that table's data has actually arrived. Similarly, the model
// canvas and dashboard tiles reference OTHER tables by key — those get
// pre-fetched into tableCache before rendering, or a saved model/dashboard
// looks broken/empty even though the relationships and tiles themselves
// really did save correctly.
async function applyWorkspaceSnapshot(snap) {
  if (!snap || typeof snap !== 'object') return;

  if (Array.isArray(snap.savedCalcs)) savedCalcs = snap.savedCalcs;
  if (Array.isArray(snap.calculatedColumns)) calculatedColumns = snap.calculatedColumns;
  if (Array.isArray(snap.rbColumns)) rbColumns = snap.rbColumns;
  if (Array.isArray(snap.rbRows)) rbRows = snap.rbRows;
  if (Array.isArray(snap.relationships)) relationships = snap.relationships;
  if (Array.isArray(snap.modelCards)) modelCards = snap.modelCards;
  if (Array.isArray(snap.dashTiles)) dashTiles = snap.dashTiles;
  if (snap.reportBrand) reportBrand = snap.reportBrand;
  // A report saved before bookmarks were stored has none; clear the previous
  // report's rather than carrying them over.
  if (typeof lmBookmarks !== 'undefined') lmBookmarks = Array.isArray(snap.bookmarks) ? snap.bookmarks : [];
  // Same for the theme: an older report has none, so it gets the default.
  if (typeof reportTheme !== 'undefined') reportTheme = Object.assign({ font: null }, snap.reportTheme || {});
  // Before any visual renders: a visual's value can be a measure.
  applyModelExtrasSnapshot(snap);

  if (snap.currentTable) {
    currentTable = snap.currentTable;
    try { await boot(); } catch (e) { console.error('Could not load the saved table:', e.message); }
    if (typeof updateHeaderSubtitle === 'function') updateHeaderSubtitle();
  }
  if (snap.zones) zones = snap.zones;
  if (snap.pivotViewMode) pivotViewMode = snap.pivotViewMode;
  if (snap.pivotChartType) pivotChartType = snap.pivotChartType;

  if (Array.isArray(snap.reportPages) && snap.reportPages.length) {
    reportPages = snap.reportPages;
    currentPageId = snap.currentPageId && reportPages.some(p => p.id === currentPageId)
      ? snap.currentPageId : reportPages[0].id;
    // Keep the sequence counters ahead of anything restored, so new
    // pages/visuals never collide with ids that came back from a save.
    if (typeof reportPageSeq !== 'undefined') {
      reportPages.forEach(p => { const n = parseInt(String(p.id).replace('page', ''), 10); if (n >= reportPageSeq) reportPageSeq = n + 1; });
    }
    if (typeof reportVisualSeq !== 'undefined') {
      reportPages.forEach(p => (p.visuals || []).forEach(v => {
        const n = parseInt(String(v.id).replace('visual', ''), 10);
        if (n >= reportVisualSeq) reportVisualSeq = n + 1;
      }));
    }
  } else if (typeof newPage === 'function' && typeof newVisualSpec === 'function') {
    // Migration path: a report saved before the Report Canvas existed (or
    // before this snapshot fix) only has the old single zones/pivotViewMode
    // shape. Rebuild it as one page with one visual rather than silently
    // losing whatever the person had built.
    const hasOldContent = snap.zones && ((snap.zones.rows || []).length || (snap.zones.columns || []).length || (snap.zones.values || []).length);
    const page = newPage('Page 1');
    if (hasOldContent) {
      const chartType = snap.pivotViewMode === 'table' ? 'table' : (snap.pivotChartType || 'column');
      const v = newVisualSpec(chartType, 24, 24);
      v.title = 'Migrated report';
      v.rows = snap.zones.rows || [];
      v.cols = snap.zones.columns || [];
      v.values = snap.zones.values || [];
      v.w = 640; v.h = 420;
      page.visuals = [v];
    }
    reportPages = [page];
    currentPageId = page.id;
  }

  // Warm the caches for every OTHER table the model and dashboard reference,
  // so they render with real data on the first paint instead of "loading"
  // or blank. Errors are swallowed per-table (e.g. a table since deleted) —
  // renderModelCanvas/renderDashboard both handle a missing table gracefully.
  const modelTableKeys = (modelCards || []).map(c => c.table);
  const tileTableKeys = (dashTiles || []).map(t => t.tableKey).filter(Boolean);
  await Promise.all([...new Set([...modelTableKeys, ...tileTableKeys])]
    .map(key => (typeof fetchTableForModel === 'function' ? fetchTableForModel(key).catch(() => {}) : Promise.resolve())));

  // Dashboard is part of Report now (rptPageFromDashboard): a saved
  // dashboard arrives as a page called "Dashboard", once. The tiles are
  // cleared, so the next save stores the page and the conversion never
  // repeats. A report that was only a dashboard had an empty Page 1 in
  // front of it; the Dashboard page takes its place.
  if (Array.isArray(dashTiles) && dashTiles.length && typeof rptPageFromDashboard === 'function') {
    const page = rptPageFromDashboard(dashTiles);
    if (reportPages.length === 1 && !(reportPages[0].visuals || []).length) {
      reportPages = [page];
      currentPageId = page.id;
    } else {
      reportPages.push(page);
    }
    dashTiles = [];
  }

  renderAllViews();
  if (typeof renderModelCanvas === 'function') renderModelCanvas();
  if (typeof renderModelTableList === 'function') renderModelTableList();
}

// opts.published: open the copy everyone else sees (the Overview viewer),
// even for the author. opts.quiet: no toast. Returns true when loaded.
async function loadReport(id, opts) {
  const o = opts || {};
  try {
    // Ask for the draft. The server downgrades this to the published copy
    // for anyone without edit rights, so it is a preference, not a bypass —
    // which means the caller doesn't have to know the person's role.
    const res = await fetch(`/api/reports/${encodeURIComponent(id)}${o.published ? '' : '?draft=1'}`);
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || 'Could not load that report.');
    await applyWorkspaceSnapshot(json.data);
    currentReportId = json.id;
    currentReportName = json.name;
    document.getElementById('reportNameInput').value = json.name;
    if (json.workspaceId && typeof currentWorkspaceId !== 'undefined') {
      currentWorkspaceId = json.workspaceId;
      if (typeof renderWorkspacePicker === 'function') renderWorkspacePicker();
      if (typeof applyRoleToUI === 'function') applyRoleToUI();
    }
    if (typeof updatePublishState === 'function') updatePublishState(json);
    markWorkspaceSaved();
    if (!o.quiet) {
      showToast(json.servingDraft
        ? `Loaded "${json.name}"`
        : `Loaded published "${json.name}" (read-only)`, 'ok');
    }
    closeReportsModal();
    // Overview shows when each report was last opened.
    if (typeof ovRecordActivity === 'function') ovRecordActivity(json.id, { kind: 'open' });
    return true;
  } catch (e) {
    showToast(e.message, 'error');
    return false;
  }
}

/* ── New report ─────────────────────────────────────────────────────────
   There was no way to start a report. "Create report" on Home only switched
   to the Report canvas, which is wherever the last report left it — the boot
   loader opens the most recently saved one — so it landed on that report's
   visuals. Clearing them by hand and pressing Save then OVERWROTE that report,
   because Save updates in place while the name is unchanged; the only escape
   was knowing to type a different name, and even then the new report was a
   copy of the old one's pages.

   A new report keeps the MODEL — tables, relationships, calculated columns,
   measures and saved calculations are the workspace's semantic layer, which
   is what "a blank canvas on a model" means — and starts everything that
   belongs to one report fresh: one empty page, no dashboard tiles or layout
   rows, no report-wide filters, and no saved identity, so the first Save asks
   for a name and creates a new record instead of updating another one. */
function newReport(opts) {
  const quiet = !!(opts && opts.quiet);
  if (typeof currentWorkspaceId !== 'undefined' && currentWorkspaceId
      && typeof canAuthorHere === 'function' && !canAuthorHere()) {
    showToast('You can view reports in this workspace but not create them', 'warn');
    return false;
  }
  // Only what a new report clears counts; see NEW_REPORT_CLEARS.
  if (hasUnsavedChanges({ only: NEW_REPORT_CLEARS }) && !confirm(
    `${currentReportName ? '"' + currentReportName + '"' : 'This report'} has unsaved changes. ` +
    'Start a new report anyway? The unsaved changes will be lost.')) {
    return false;
  }

  Object.keys(reportChartInstances || {}).forEach(id => {
    try { reportChartInstances[id] && reportChartInstances[id].destroy(); } catch (e) { /* already gone */ }
  });
  reportChartInstances = {};
  const page = newPage('Page 1');
  reportPages = [page];
  currentPageId = page.id;
  selectedVisualIds = [];
  if (typeof dashTiles !== 'undefined') dashTiles = [];
  if (typeof dashCrossFilter !== 'undefined') dashCrossFilter = null;
  if (typeof rbRows !== 'undefined') rbRows = [];
  if (typeof rbColumns !== 'undefined') rbColumns = [];
  if (typeof reportFilters !== 'undefined') reportFilters = {};
  if (typeof reportAdvFilters !== 'undefined') reportAdvFilters = {};
  if (typeof reportSlicerSelection !== 'undefined') reportSlicerSelection = { field: null, values: new Set() };
  if (typeof reportBrand !== 'undefined') reportBrand = { show: true, title: 'Dashboard', subtitle: '' };
  if (typeof lmBookmarks !== 'undefined') lmBookmarks = [];
  if (typeof reportTheme !== 'undefined') reportTheme = { font: null };
  if (typeof reportEditMode !== 'undefined' && !reportEditMode && typeof setReportMode === 'function') setReportMode('edit');

  currentReportId = null;
  currentReportName = null;
  const nameInput = document.getElementById('reportNameInput');
  if (nameInput) nameInput.value = '';
  if (typeof updatePublishState === 'function') updatePublishState(null);

  // A blank report is the baseline: nothing to lose until something is added.
  markWorkspaceSaved();
  // `quiet` is for callers that fill the new report straight away (Explore's
  // Save as report) and navigate and announce it themselves.
  if (quiet) return true;
  if (typeof lmGoto === 'function') lmGoto('report');
  renderAllViews();
  showToast('New report — add a visual, then Save to name it', 'info');
  return true;
}

async function deleteReport(id, name) {
  try {
    const res = await fetch(`/api/reports/${encodeURIComponent(id)}`, { method: 'DELETE' });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error);
    if (currentReportId === id) { currentReportId = null; currentReportName = null; }
    showToast(`Deleted "${name}"`);
    await renderReportsList();
  } catch (e) {
    showToast(e.message, 'error');
  }
}

async function saveReport() {
  const nameInput = document.getElementById('reportNameInput');
  const name = nameInput.value.trim();
  if (!name) { showToast('Give the report a name first', 'error'); return; }
  const btn = document.getElementById('reportSaveBtn');
  btn.disabled = true;
  const original = btn.textContent;
  btn.textContent = 'Saving…';
  try {
    const data = collectWorkspaceSnapshot();
    // Update in place if this is the report we already have open AND the
    // name hasn't changed to something new — otherwise this is a fresh save
    // (either the first save, or "save as" via a new name), so create one.
    const isUpdate = currentReportId && name === currentReportName;
    if (!isUpdate && !currentWorkspaceId) {
      throw new Error('Pick a workspace before saving.');
    }
    const res = await fetch(isUpdate ? `/api/reports/${encodeURIComponent(currentReportId)}` : '/api/reports', {
      method: isUpdate ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(isUpdate ? { name, data } : { name, data, workspaceId: currentWorkspaceId }),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || 'Save failed.');
    currentReportId = json.id || currentReportId;
    currentReportName = name;
    markWorkspaceSaved();
    if (typeof updatePublishState === 'function') updatePublishState(json);
    // Saving deliberately does NOT publish. Say so once here rather than
    // letting someone assume their edit is live for the whole team.
    showToast(json.publishedAt && json.hasUnpublishedChanges
      ? `Saved "${name}" — publish to update what others see`
      : `Saved "${name}"`, 'ok');
    await renderReportsList();
  } catch (e) {
    showToast(e.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = original;
  }
}

async function renderReportsList() {
  const host = document.getElementById('reportsList');
  if (!host) return;
  host.innerHTML = '<div class="loading" style="padding:20px;"><div class="spinner"></div> Loading…</div>';
  try {
    const wsQuery = currentWorkspaceId ? `?workspaceId=${encodeURIComponent(currentWorkspaceId)}` : '';
    const res = await fetch('/api/reports' + wsQuery);
    const json = await res.json();
    if (!res.ok) throw new Error(json.error);
    host.innerHTML = '';
    if (!json.reports.length) {
      host.innerHTML = typeof canAuthorHere === 'function' && !canAuthorHere()
        ? '<div class="no-saved" style="padding:20px;text-align:center;">No published reports in this workspace yet.</div>'
        : '<div class="no-saved" style="padding:20px;text-align:center;">No reports saved yet. Name this one above and click Save.</div>';
      return;
    }
    json.reports.forEach(r => {
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;align-items:center;gap:10px;padding:10px 12px;background:var(--surface2);border-radius:8px;margin-bottom:6px;' + (r.id === currentReportId ? 'outline:1px solid var(--accent);' : '');
      const info = document.createElement('div');
      info.style.cssText = 'flex:1;min-width:0;cursor:pointer;';
      // Publish state is the first thing an author needs to know about a
      // report, so it sits on the row rather than behind a click.
      const state = !r.publishedAt
        ? '<span class="rpt-state draft">Draft</span>'
        : r.hasUnpublishedChanges
        ? '<span class="rpt-state pending">Unpublished changes</span>'
        : '<span class="rpt-state live">Published</span>';
      info.innerHTML = `<div style="font-weight:600;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;display:flex;align-items:center;gap:6px;">${escHtml(r.name)}${state}</div>
        <div style="font-size:11px;color:var(--muted);">${escHtml(r.ownerId)} \u00b7 ${new Date(r.savedAt).toLocaleString()}</div>`;
      info.addEventListener('click', () => loadReport(r.id));
      row.appendChild(info);
      // Only offer delete to people the server would actually allow; the
      // server still checks, this just avoids a button that always fails.
      if (r.canEdit) {
        const del = document.createElement('span');
        del.textContent = '\u00d7';
        del.title = 'Delete this report';
        del.style.cssText = 'cursor:pointer;color:var(--muted);font-size:18px;padding:0 4px;';
        del.addEventListener('click', e => {
          e.stopPropagation();
          if (confirm(`Delete "${r.name}"? This can't be undone.`)) deleteReport(r.id, r.name);
        });
        row.appendChild(del);
      }
      host.appendChild(row);
    });
  } catch (e) {
    host.innerHTML = `<div class="no-saved" style="padding:20px;color:var(--danger);">${escHtml(e.message)}</div>`;
  }
}

function openReportsModal() {
  document.getElementById('reportsModal').style.display = 'flex';
  renderReportsList();
}

function closeReportsModal() {
  document.getElementById('reportsModal').style.display = 'none';
}

// On boot, silently load whichever report was most recently saved, so
// reloading the page (or coming back tomorrow) picks up where the team left
// off rather than starting blank. Explicit loads from the list still work
// the same way at any point after that.
async function loadMostRecentReportOnBoot() {
  try {
    if (typeof loadMyWorkspaces === 'function') await loadMyWorkspaces();
    const wsQuery = currentWorkspaceId ? `?workspaceId=${encodeURIComponent(currentWorkspaceId)}` : '';
    const res = await fetch('/api/reports' + wsQuery);
    const json = await res.json();
    if (!res.ok || !json.reports || !json.reports.length) return;
    const mostRecent = json.reports[0]; // already sorted newest-first by the server
    const full = await fetch(`/api/reports/${encodeURIComponent(mostRecent.id)}?draft=1`).then(r => r.json());
    await applyWorkspaceSnapshot(full.data);
    currentReportId = full.id;
    currentReportName = full.name;
    const nameInput = document.getElementById('reportNameInput');
    if (nameInput) nameInput.value = full.name;
    if (typeof updatePublishState === 'function') updatePublishState(full);
    showToast(`Loaded "${full.name}" \u00b7 last saved by ${full.savedBy || full.ownerId}`);
  } catch (e) {
    console.error('Could not load a saved report on boot:', e.message);
  } finally {
    // Whether or not a report existed to load, THIS is the baseline "nothing
    // to lose yet" state — a fresh empty session is just as much a starting
    // point as a freshly-loaded one.
    markWorkspaceSaved();
  }
}

// ── Auto-refresh ──────────────────────────────────────────────────────────
// Re-pulls the active table on an interval, and keeps the header's status
// text showing how long it's been since the last refresh (matching the
// "last refresh 2 min ago" pattern from the reference design) whether or
// not auto-refresh is even on — a manual refresh should update that text too.
let autoRefreshTimer = null;
let lastRefreshAt = Date.now();

function timeAgoLabel(ms) {
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 10) return 'just now';
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  return `${Math.round(m / 60)}h ago`;
}

function setAutoRefreshInterval(seconds) {
  if (autoRefreshTimer) { clearInterval(autoRefreshTimer); autoRefreshTimer = null; }
  localStorage_setSafe('autoRefreshSeconds', String(seconds));
  if (seconds > 0) {
    autoRefreshTimer = setInterval(() => { refreshData(); }, seconds * 1000);
  }
}

// Artifacts/sandboxed contexts sometimes block localStorage entirely —
// fail quietly rather than break the whole page over a saved preference.
function localStorage_setSafe(key, value) {
  try { localStorage.setItem(key, value); } catch (e) { /* ignore */ }
}
function localStorage_getSafe(key) {
  try { return localStorage.getItem(key); } catch (e) { return null; }
}

function initAutoRefresh() {
  const select = document.getElementById('autoRefreshSelect');
  if (select) {
    const saved = parseInt(localStorage_getSafe('autoRefreshSeconds') || '0', 10);
    select.value = String(saved);
    if (saved > 0) setAutoRefreshInterval(saved);
    select.addEventListener('change', () => setAutoRefreshInterval(parseInt(select.value, 10)));
  }

  // Ticks the "Xs ago" text independent of whether auto-refresh is on, so a
  // manual Refresh click is reflected too.
  setInterval(() => {
    const el = document.getElementById('refreshInfo');
    if (el && !el.textContent.includes('Refreshing')) {
      el.innerHTML = `<span class="refresh-dot"></span>Refreshed ${timeAgoLabel(lastRefreshAt)}`;
    }
  }, 5000);
}

function initWorkspaceUI() {
  const btn = document.getElementById('reportsBtn');
  if (btn) btn.addEventListener('click', openReportsModal);
  const saveBtn = document.getElementById('reportSaveBtn');
  if (saveBtn) saveBtn.addEventListener('click', saveReport);
}

// ── Unsaved-changes tracking ─────────────────────────────────────────────
// Directly targets the "I built a dashboard, closed the tab, and it was
// gone" problem: snapshot what was last saved/loaded, and if the current
// state has drifted from it, warn before letting the tab close, and let
// Ctrl/Cmd+S save without reaching for the mouse. A JSON-string comparison
// against a periodic snapshot is simpler and far less invasive than
// instrumenting every place zones/savedCalcs/dashTiles/etc. can change.
let lastSavedSnapshotJSON = null;

function markWorkspaceSaved() {
  try { lastSavedSnapshotJSON = JSON.stringify(collectWorkspaceSnapshot()); }
  catch (e) { console.error('Could not snapshot workspace state:', e.message); }
}

// `only` limits the comparison to the snapshot keys a caller is about to
// throw away. Starting a new report clears the report's pages, dashboard
// tiles, layout and branding, and keeps the active table, pivot layout,
// calculations and model. Comparing everything made "Create report" ask to
// discard work it was not going to touch: switching tables alone triggered
// it, but only when the switch came after the page had settled, so the same
// action answered differently depending on timing.
function hasUnsavedChanges(opts) {
  if (lastSavedSnapshotJSON === null) return false; // nothing loaded/saved yet this session — nothing to lose
  const only = opts && opts.only;
  try {
    if (!only) return JSON.stringify(collectWorkspaceSnapshot()) !== lastSavedSnapshotJSON;
    const pick = snap => JSON.stringify(only.map(k => snap[k]));
    return pick(collectWorkspaceSnapshot()) !== pick(JSON.parse(lastSavedSnapshotJSON));
  } catch (e) { return false; }
}

// What newReport() clears. Keep in step with its body.
const NEW_REPORT_CLEARS = ['reportPages', 'currentPageId', 'dashTiles', 'rbRows', 'rbColumns', 'reportBrand', 'bookmarks', 'reportTheme'];

function initUnsavedChangesGuard() {
  window.addEventListener('beforeunload', e => {
    if (!hasUnsavedChanges()) return;
    e.preventDefault();
    e.returnValue = ''; // required for the browser's native confirmation dialog to show
  });

  // Visible indicator, not just a silent beforeunload trap — a small dot on
  // the Reports button so "you have unsaved work" is discoverable without
  // having to try to close the tab first.
  setInterval(() => {
    const btn = document.getElementById('reportsBtn');
    if (!btn) return;
    btn.classList.toggle('has-unsaved', hasUnsavedChanges());
  }, 4000);

  document.addEventListener('keydown', e => {
    const isSaveShortcut = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's';
    if (!isSaveShortcut) return;
    e.preventDefault();
    const nameInput = document.getElementById('reportNameInput');
    if (currentReportName || (nameInput && nameInput.value.trim())) {
      saveReport();
    } else {
      // Nothing saved yet this session — there's no name to save under, so
      // open the picker and let them type one rather than silently no-op.
      openReportsModal();
      if (nameInput) nameInput.focus();
      showToast('Name this report, then press Ctrl/Cmd+S again to save it');
    }
  });
}

document.addEventListener('DOMContentLoaded', () => {
  initAuthUI();
  initUploadUI();
  initWorkspaceUI();
  initUnsavedChangesGuard();
  initAutoRefresh();
});
