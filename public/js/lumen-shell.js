// ── Lumen shell ───────────────────────────────────────────────────────────
// Owns the three chrome surfaces that surround every workspace: the sidebar,
// the top bar and the status bar. It also owns routing, because two of the
// seven destinations (Home, Explore) are new surfaces that the original
// view-switch listener in calculations.js knows nothing about.
//
// Integration rule followed throughout: the legacy .view-tab buttons stay in
// the DOM (hidden by css/lumen.css) and this module CLICKS them rather than
// reimplementing what they do. Every render/teardown side effect that listener
// performs — initReportCanvas, renderModel, renderDataView, renderTransform… —
// therefore still happens, unchanged, and there is exactly one place that
// decides what a workspace does when it opens.

const LM_ICON = {
  home: '<path d="M3 9.5 12 3l9 6.5V20a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z"/>',
  explore: '<circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2 5-5 2 2-5z"/>',
  report: '<line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/>',
  model: '<circle cx="6" cy="7" r="3"/><circle cx="18" cy="7" r="3"/><circle cx="12" cy="18" r="3"/><path d="M8.6 8.6 10.6 15.6M15.4 8.6 13.4 15.6M9 7h6"/>',
  data: '<rect x="3" y="3" width="18" height="18" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="9" y1="9" x2="9" y2="21"/>',
  transform: '<rect x="4" y="2" width="16" height="20" rx="2"/><line x1="8" y1="7" x2="16" y2="7"/><line x1="8" y1="12" x2="16" y2="12"/><line x1="8" y1="17" x2="13" y2="17"/>',
  sql: '<polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/>',
  dashboard: '<rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/>',
  layout: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/>',
};

// `legacy` is the data-view value of the hidden .view-tab this destination
// drives. Home and Explore have none — they are rendered by this shell.
const LM_NAV = [
  // Overview is the reader's area (overview.js). Not in the sidebar: it is
  // reached from the Overview | Develop switch in the top bar.
  { id: 'overview', label: 'Overview', title: 'Overview', sub: null, hidden: true },
  { group: 'Workspace' },
  { id: 'home', label: 'Home', title: 'Home', sub: null },
  { id: 'explore', label: 'Explore', title: 'Explore', sub: 'Guided analysis' },
  { group: 'Author' },
  { id: 'report', label: 'Report', legacy: 'pivot', title: 'Report' },
  { id: 'model', label: 'Model', legacy: 'model', title: 'Model' },
  { id: 'data', label: 'Data', legacy: 'data', title: 'Data' },
  { id: 'transform', label: 'Transform', legacy: 'calc', title: 'Transform' },
  { id: 'sql', label: 'SQL', legacy: 'query', title: 'SQL' },
  { group: 'Present' },
  { id: 'dashboard', label: 'Dashboard', legacy: 'dash', title: 'Dashboard' },
  { id: 'layout', label: 'Layout', legacy: 'report', title: 'Paginated layout' },
];

let lmCurrentView = 'home';
// The start-up landing (below) only applies if nothing has navigated yet:
// a link, a script or a quick click that got there first wins.
let lmStartLandingDone = false;
let lmNavigatedEarly = false;
let lmStudioMode = false;

function lmNavDef(id) { return LM_NAV.find(n => n.id === id); }

function renderLumenNav() {
  const host = document.getElementById('lmNav');
  if (!host) return;
  host.innerHTML = LM_NAV.filter(n => !n.hidden).map(n => {
    if (n.group) return `<div class="lm-nav-group">${n.group}</div>`;
    return `<button class="lm-nav-item" data-lm-view="${n.id}" title="${n.label}">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">${LM_ICON[n.id] || ''}</svg>
      <span>${n.label}</span>
    </button>`;
  }).join('');
  host.querySelectorAll('.lm-nav-item').forEach(b => {
    b.addEventListener('click', () => lmGoto(b.dataset.lmView));
  });
}

function lmAnimateView(id) {
  const def = lmNavDef(id);
  const pageIds = {
    pivot: 'pivotViewWrap', model: 'modelViewWrap', data: 'dataViewWrap',
    calc: 'calcViewWrap', query: 'queryViewWrap', dash: 'dashViewWrap',
    report: 'reportViewWrap',
  };
  const targetId = def && def.legacy ? pageIds[def.legacy]
    : id === 'home' ? 'homeViewWrap' : id === 'overview' ? 'overviewViewWrap' : 'exploreViewWrap';
  const target = targetId && document.getElementById(targetId);
  if (!target || target.style.display === 'none') return;
  target.classList.remove('lm-view-enter');
  void target.offsetWidth;
  target.classList.add('lm-view-enter');
  target.addEventListener('animationend', () => target.classList.remove('lm-view-enter'), { once: true });
}

// Routing. Legacy destinations delegate to the hidden tab; the two new ones
// hide every .view-page and show their own.
function lmGoto(id) {
  let def = lmNavDef(id);
  if (!def) return;
  if (!lmStartLandingDone) lmNavigatedEarly = true;
  // Develop is only for people who can author somewhere; once roles are
  // known, anyone else stays in Overview (and the report viewer).
  if (typeof lmCanDevelop === 'function' && typeof lmWorkspacesLoaded !== 'undefined' && lmWorkspacesLoaded
      && !lmCanDevelop() && id !== 'overview' && !(id === 'report' && typeof lmViewerMode !== 'undefined' && lmViewerMode)) {
    id = 'overview';
    def = lmNavDef(id);
  }
  if (lmStudioMode && id !== 'report') {
    lmStudioMode = false;
    document.body.classList.remove('lm-studio-mode');
  }
  if (typeof vaExitFocus === 'function' && typeof vaFocusedId !== 'undefined' && vaFocusedId) vaExitFocus();
  // Leaving the report viewer for anywhere else ends it.
  if (id !== 'report' && typeof lmExitViewer === 'function') lmExitViewer();
  document.body.classList.toggle('lm-overview-mode', id === 'overview');
  const home = document.getElementById('homeViewWrap');
  const explore = document.getElementById('exploreViewWrap');
  const overview = document.getElementById('overviewViewWrap');

  if (def.legacy) {
    if (home) home.style.display = 'none';
    if (explore) explore.style.display = 'none';
    if (overview) overview.style.display = 'none';
    const tab = document.querySelector(`.view-tab[data-view="${def.legacy}"]`);
    if (tab) tab.click();
  } else {
    document.querySelectorAll('.view-page').forEach(el => { el.style.display = 'none'; });
    document.querySelectorAll('.view-tab').forEach(b => b.classList.remove('active'));
    const wrap = id === 'home' ? home : id === 'overview' ? overview : explore;
    if (wrap) wrap.style.display = '';
    if (id === 'home' && typeof renderHome === 'function') renderHome();
    if (id === 'explore' && typeof renderExplore === 'function') renderExplore();
    if (id === 'overview' && typeof renderOverview === 'function') renderOverview();
  }

  lmAnimateView(id);

  lmCurrentView = id;
  document.querySelectorAll('.lm-nav-item').forEach(b => b.classList.toggle('active', b.dataset.lmView === id));
  updateWorkspaceTitle(id);
  lmSyncTopbarForView(id);
  try {
    localStorage.setItem('lmView', id);
    // Where Develop reopens when you switch back from Overview.
    if (id !== 'overview' && !(typeof lmViewerMode !== 'undefined' && lmViewerMode)) localStorage.setItem('lmDevelopView', id);
  } catch (e) { /* ignore */ }
  if (typeof lmSyncModeSwitch === 'function') lmSyncModeSwitch();
}

// A new report opens in a focused studio surface. It reuses the existing
// Report workspace and its save/publish controls while hiding the nav rail.
function openReportStudio() {
  if (typeof newReport !== 'function' || !newReport()) return false;
  lmStudioMode = true;
  document.body.classList.add('lm-studio-mode');
  const title = document.getElementById('workspaceTitle');
  if (title) title.textContent = 'Report Studio';
  lmSyncTopbarForView('report');
  return true;
}

function closeReportStudio() {
  lmStudioMode = false;
  document.body.classList.remove('lm-studio-mode');
  lmGoto('home');
}

// The legacy listener calls updateWorkspaceTitle() with ITS names ('pivot',
// 'calc', 'query', 'dash'). Accept both vocabularies so a switch triggered
// from the command palette lands on the right sidebar item too.
const LM_FROM_LEGACY = { pivot: 'report', calc: 'transform', query: 'sql', dash: 'dashboard', report: 'layout', model: 'model', data: 'data' };

function updateWorkspaceTitle(view) {
  const id = lmNavDef(view) ? view : (LM_FROM_LEGACY[view] || view);
  const def = lmNavDef(id);
  if (def && lmCurrentView !== id) {
    lmCurrentView = id;
    document.querySelectorAll('.lm-nav-item').forEach(b => b.classList.toggle('active', b.dataset.lmView === id));
    lmSyncTopbarForView(id);
  }
  const el = document.getElementById('workspaceTitle');
  if (!el) return;
  // The last crumb names the DOCUMENT you are in when there is one, and the
  // destination otherwise — the same rule the reference follows.
  const docName = (typeof currentReportName !== 'undefined' && currentReportName) ? currentReportName : null;
  const authoring = def && def.legacy;
  el.textContent = (authoring && docName) ? docName : (def ? def.title : view);
}

// Preview and Publish only mean something on an authoring surface.
function lmSyncTopbarForView(id) {
  const def = lmNavDef(id) || {};
  const preview = document.getElementById('lmPreviewBtn');
  const publish = document.getElementById('publishBtn');
  const authoring = !!def.legacy;
  if (preview) preview.style.display = authoring ? '' : 'none';
  if (publish) publish.style.display = authoring ? '' : 'none';
  const sel = document.getElementById('tableSelect');
  if (sel) sel.style.display = (id === 'home') ? 'none' : '';
  const exit = document.getElementById('lmStudioExitBtn');
  if (exit) exit.style.display = lmStudioMode ? '' : 'none';
  if (sel && id === 'overview') sel.style.display = 'none';
}

// ── Save state ────────────────────────────────────────────────────────────
// Replaces shell.js's version so the indicator keeps its icon; shell.js's
// setInterval resolves the global by name at call time, so this wins.
function updateSaveStatusIndicator() {
  const el = document.getElementById('saveStatusIndicator');
  if (!el || typeof hasUnsavedChanges !== 'function') return;
  const dirty = hasUnsavedChanges();
  el.classList.toggle('dirty', dirty);
  const t = new Date();
  const hhmm = String(t.getHours()).padStart(2, '0') + ':' + String(t.getMinutes()).padStart(2, '0');
  el.innerHTML = dirty
    ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="12" cy="12" r="9"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>Unsaved'
    : `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><polyline points="20 6 9 17 4 12"/></svg>Saved ${el.dataset.at || hhmm}`;
  if (!dirty && !el.dataset.at) el.dataset.at = hhmm;
  if (dirty) delete el.dataset.at;
}

// ── Undo / redo ───────────────────────────────────────────────────────────
// Real, not decorative. collectWorkspaceSnapshot() already serialises
// everything a report is made of (that is what Save writes), and
// applyWorkspaceSnapshot() already restores it, so an undo stack is a ring
// buffer of those snapshots. Snapshots are taken on a trailing debounce so a
// drag that fires forty state changes lands as one undo step.
const LM_UNDO_LIMIT = 40;
let lmUndoStack = [];
let lmRedoStack = [];
let lmLastSnapshot = null;
let lmRestoring = false;

function lmSnapshotJSON() {
  if (typeof collectWorkspaceSnapshot !== 'function') return null;
  try { return JSON.stringify(collectWorkspaceSnapshot()); } catch (e) { return null; }
}

function lmCaptureUndoPoint() {
  if (lmRestoring) return;
  const now = lmSnapshotJSON();
  if (now === null || now === lmLastSnapshot) return;
  if (lmLastSnapshot !== null) {
    lmUndoStack.push(lmLastSnapshot);
    if (lmUndoStack.length > LM_UNDO_LIMIT) lmUndoStack.shift();
    lmRedoStack = [];
  }
  lmLastSnapshot = now;
  lmUpdateUndoButtons();
}

async function lmRestore(json) {
  if (typeof applyWorkspaceSnapshot !== 'function') return;
  lmRestoring = true;
  try { await applyWorkspaceSnapshot(JSON.parse(json)); }
  catch (e) { if (typeof showToast === 'function') showToast('Could not undo that step', 'error'); }
  lmLastSnapshot = lmSnapshotJSON();
  lmRestoring = false;
  lmUpdateUndoButtons();
}

async function lmUndo() {
  if (!lmUndoStack.length) return;
  const cur = lmSnapshotJSON();
  const prev = lmUndoStack.pop();
  if (cur !== null) lmRedoStack.push(cur);
  await lmRestore(prev);
  if (typeof showToast === 'function') showToast('Undid the last change', 'info');
}

async function lmRedo() {
  if (!lmRedoStack.length) return;
  const cur = lmSnapshotJSON();
  const next = lmRedoStack.pop();
  if (cur !== null) lmUndoStack.push(cur);
  await lmRestore(next);
  if (typeof showToast === 'function') showToast('Redid that change', 'info');
}

function lmUpdateUndoButtons() {
  const u = document.getElementById('lmUndoBtn');
  const r = document.getElementById('lmRedoBtn');
  if (u) { u.disabled = !lmUndoStack.length; u.title = lmUndoStack.length ? `Undo (${lmUndoStack.length} step${lmUndoStack.length === 1 ? '' : 's'})` : 'Nothing to undo'; }
  if (r) { r.disabled = !lmRedoStack.length; r.title = lmRedoStack.length ? `Redo (${lmRedoStack.length})` : 'Nothing to redo'; }
}

// ── Status bar ────────────────────────────────────────────────────────────
function lmUpdateStatusBar() {
  const set = (id, txt) => { const el = document.getElementById(id); if (el && el.textContent !== txt) el.textContent = txt; };
  const tables = (typeof availableTables !== 'undefined' && availableTables) ? availableTables.length : 0;
  const rels = (typeof relationships !== 'undefined' && relationships) ? relationships.length : 0;
  const meas = ((typeof measures !== 'undefined' && measures) ? measures.length : 0)
    + ((typeof savedCalcs !== 'undefined' && savedCalcs) ? savedCalcs.length : 0);

  const ready = tables > 0;
  const dot = document.getElementById('lmModelDot');
  if (dot) dot.className = 'dot' + (ready ? '' : ' warn');
  set('lmModelState', ready ? 'Model ready' : 'No table loaded');
  set('lmTablesSeg', `${tables} table${tables === 1 ? '' : 's'}`);
  set('lmRelsSeg', `${rels} relationship${rels === 1 ? '' : 's'}`);
  set('lmMeasuresSeg', `${meas} measure${meas === 1 ? '' : 's'}`);

  const meta = (typeof dataSourceMeta !== 'undefined') ? dataSourceMeta : {};
  const direct = !!meta.sqlConnected;
  set('lmStorageSeg', direct ? 'DirectQuery' : 'Import storage');
  set('lmConnSeg', meta.server ? `${meta.server} / ${meta.database || '—'}` : (meta.backend || 'sample data'));
  set('lmLastRefreshSeg', typeof lastRefreshAt !== 'undefined' ? `Last refresh ${timeAgoLabel(lastRefreshAt)}` : '—');

  const env = document.getElementById('lmEnvBadge');
  if (env) {
    const isLocal = /^(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(location.hostname) || location.hostname === '';
    env.textContent = isLocal ? 'DEV' : 'PROD';
  }
}

// ── Refresh label ─────────────────────────────────────────────────────────
function lmUpdateRefreshLabel() {
  const el = document.getElementById('lmRefreshedLabel');
  if (!el || typeof lastRefreshAt === 'undefined') return;
  el.textContent = 'Refreshed ' + timeAgoLabel(lastRefreshAt);
}

// ── Theme ─────────────────────────────────────────────────────────────────
// The reference ships light. Dark is the palette this app used to have, kept
// reachable rather than deleted.
function lmApplyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  const lbl = document.getElementById('lmThemeLabel');
  if (lbl) lbl.textContent = theme === 'dark' ? 'Switch to light' : 'Switch to dark';
  try { localStorage.setItem('lmTheme', theme); } catch (e) { /* ignore */ }
  // Chart.js reads colours once per render, so anything on screen has to be
  // re-drawn for the new palette to take.
  if (typeof renderAllViews === 'function') { try { renderAllViews(); } catch (e) { /* ignore */ } }
}

function lmToggleTheme() {
  const cur = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
  lmApplyTheme(cur === 'dark' ? 'light' : 'dark');
}

// ── Preview ───────────────────────────────────────────────────────────────
function lmTogglePreview() {
  const btn = document.getElementById('lmPreviewBtn');
  if (typeof setReportMode !== 'function' || typeof reportEditMode === 'undefined') {
    if (typeof showToast === 'function') showToast('Preview applies to the Report canvas', 'info');
    return;
  }
  if (lmCurrentView !== 'report') lmGoto('report');
  const goingToPreview = reportEditMode !== false;
  setReportMode(goingToPreview ? 'view' : 'edit');
  if (btn) {
    btn.classList.toggle('outline', goingToPreview);
    btn.classList.toggle('ghost', !goingToPreview);
    btn.lastChild.textContent = goingToPreview ? ' Editing' : ' Preview';
  }
}

// ── Notifications ─────────────────────────────────────────────────────────
// Backed by things that actually went wrong this session rather than a badge
// that is always on: failed refreshes, and unsaved work.
let lmNotices = [];
function lmPushNotice(text, tone) {
  lmNotices.unshift({ text, tone: tone || 'info', at: Date.now() });
  lmNotices = lmNotices.slice(0, 20);
  const dot = document.getElementById('lmBellDot');
  if (dot) dot.style.display = '';
}

function lmShowNotices() {
  const dot = document.getElementById('lmBellDot');
  if (dot) dot.style.display = 'none';
  if (!lmNotices.length) { if (typeof showToast === 'function') showToast('Nothing needs your attention', 'ok'); return; }
  lmNotices.slice(0, 4).forEach((n, i) => {
    setTimeout(() => { if (typeof showToast === 'function') showToast(n.text, n.tone); }, i * 90);
  });
}

// ── Sidebar collapse ──────────────────────────────────────────────────────
function lmToggleSidebar() {
  const railed = document.body.classList.toggle('lm-rail');
  try { localStorage.setItem('lmRail', railed ? '1' : '0'); } catch (e) { /* ignore */ }
  // Chart.js canvases inside the workspaces size to their container.
  window.dispatchEvent(new Event('resize'));
}

// ── Init ──────────────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  renderLumenNav();

  try { if (localStorage.getItem('lmRail') === '1') document.body.classList.add('lm-rail'); } catch (e) { /* ignore */ }
  let theme = 'light';
  try { theme = localStorage.getItem('lmTheme') || 'light'; } catch (e) { /* ignore */ }
  document.documentElement.setAttribute('data-theme', theme);
  const lbl = document.getElementById('lmThemeLabel');
  if (lbl) lbl.textContent = theme === 'dark' ? 'Switch to light' : 'Switch to dark';

  const on = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener('click', fn); };
  on('lmCollapseBtn', lmToggleSidebar);
  on('lmStudioExitBtn', closeReportStudio);
  on('lmUndoBtn', lmUndo);
  on('lmRedoBtn', lmRedo);
  on('lmThemeBtn', lmToggleTheme);
  on('lmFontsBtn', () => { if (typeof openFontSettings === 'function') openFontSettings(); });
  on('lmPreviewBtn', lmTogglePreview);
  on('lmBellBtn', lmShowNotices);

  const kbd = document.getElementById('lmKbdHint');
  if (kbd) kbd.textContent = /Mac|iPhone|iPad/.test(navigator.platform || '') ? '⌘K' : 'Ctrl K';

  document.addEventListener('keydown', e => {
    if (!(e.ctrlKey || e.metaKey)) return;
    const k = e.key.toLowerCase();
    if (k === 'z' && !e.shiftKey) { e.preventDefault(); lmUndo(); }
    else if ((k === 'z' && e.shiftKey) || k === 'y') { e.preventDefault(); lmRedo(); }
  });

  setInterval(lmCaptureUndoPoint, 1500);
  setInterval(lmUpdateStatusBar, 2000);
  setInterval(lmUpdateRefreshLabel, 5000);
  lmUpdateUndoButtons();

  // Land on Home unless the last session ended somewhere else. Deferred a
  // tick so boot()'s first table load has started and Home has data to show.
  setTimeout(() => {
    // Everyone lands on Overview after signing in; a reload goes back to
    // where you were (overview.js, lmIsFreshSignIn).
    let start = 'overview';
    const fresh = typeof lmIsFreshSignIn === 'function' ? lmIsFreshSignIn() : true;
    if (!fresh) { try { start = localStorage.getItem('lmView') || 'overview'; } catch (e) { /* ignore */ } }
    if (!lmNavDef(start)) start = 'overview';
    if (!lmNavigatedEarly) lmGoto(start);
    lmStartLandingDone = true;
    lmUpdateStatusBar();
    lmLastSnapshot = lmSnapshotJSON();
  }, 350);
});

// ── Report right rail ─────────────────────────────────────────────────────
// 2026-12-29, Pradeep's choice: a pane that slides out over the canvas from
// an icon strip on the right edge (#rptToolStrip), with a pin to dock it the
// way it used to sit. One pane holds the tools (Build, Format, Analytics,
// Interact or Filters, one at a time) with Fields always below a divider,
// because fields are dragged into the wells, the Filters pane and the canvas.
//
// State, remembered in localStorage.lmRail: which pane and tool, open or
// not, pinned or not, and the divider. The older shape ({ collapsed }) is
// read as open = !collapsed.
//
// The functions other code calls keep their names and meaning:
//   lmSetRailTab(paneId)        paneViz | paneFilters to the front
//   lmSetRailCollapsed(bool)    true closes the pane, false opens it
//   lmRevealPane(paneId)        open, bring that pane forward, focus search
//   lmSetRailFieldsHeight(px)   the divider
//   lmUpdateRailFilterCount()   the badge on the Filters tool
const LM_RAIL_KEY = 'lmRail';
const LM_RAIL_TABS = ['paneViz', 'paneFilters'];
const LM_RAIL_FIELDS_MIN = 120;   // px, matches .pbi-pane-fields min-height
const LM_RAIL_TOP_MIN = 160;      // px, matches the top pane's min-height
const LM_VIZ_TOOLS = ['build', 'format', 'analytics', 'interactions'];

function lmRailState() {
  try { return JSON.parse(localStorage.getItem(LM_RAIL_KEY) || '{}') || {}; }
  catch (e) { return {}; }
}

function lmSaveRailState(patch) {
  const state = Object.assign(lmRailState(), patch);
  try { localStorage.setItem(LM_RAIL_KEY, JSON.stringify(state)); } catch (e) { /* private mode */ }
}

function lmRailEl() { return document.getElementById('pbiRail'); }
function lmRailDrawerMode() { return document.body.classList.contains('drawer-mode'); }

function lmRailIsOpen() {
  const rail = lmRailEl();
  if (!rail) return false;
  return lmRailDrawerMode() ? rail.classList.contains('open') : !rail.classList.contains('collapsed');
}

function lmRailIsPinned() {
  const rail = lmRailEl();
  return !!(rail && rail.classList.contains('pinned'));
}

// The tool in front: Filters, or whichever Visualizations mode is active.
function lmCurrentTool() {
  const rail = lmRailEl();
  if (rail && rail.dataset.tab === 'paneFilters') return 'filters';
  return (typeof reportPropsTab !== 'undefined' && reportPropsTab) || 'build';
}

const LM_TOOL_TITLES = {
  build: 'Build visual', format: 'Format visual', analytics: 'Analytics',
  interactions: 'Interactions', filters: 'Filters',
};

// Title in the pane head, and which strip button reads as "on".
function lmSyncToolStrip() {
  const rail = lmRailEl();
  const strip = document.getElementById('rptToolStrip');
  if (!rail || !strip) return;
  const open = lmRailIsOpen();
  const tool = lmCurrentTool();
  strip.querySelectorAll('.lm-tool').forEach(b => {
    const on = open && b.dataset.tool === tool;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  const title = document.getElementById('railTitle');
  if (title) title.textContent = LM_TOOL_TITLES[tool] || 'Build visual';
  const pin = document.getElementById('railPinBtn');
  if (pin) {
    const pinned = lmRailIsPinned();
    pin.classList.toggle('on', pinned);
    pin.setAttribute('aria-pressed', pinned ? 'true' : 'false');
    pin.title = pinned ? 'Unpin: let the pane float over the canvas' : 'Pin: keep the pane beside the canvas';
  }
  strip.classList.toggle('rail-open', open);
}

function lmSetRailTab(paneId, opts) {
  const rail = lmRailEl();
  if (!rail || !LM_RAIL_TABS.includes(paneId)) return;
  rail.dataset.tab = paneId;
  if (!opts || opts.remember !== false) lmSaveRailState({ tab: paneId });
  lmSyncToolStrip();
}

// true closes the pane, false opens it. Below 1280px the pane is a drawer
// with a backdrop (shell.js); above, it floats or, pinned, docks.
function lmSetRailCollapsed(collapsed, opts) {
  const rail = lmRailEl();
  if (!rail) return;
  if (lmRailDrawerMode()) {
    rail.classList.toggle('open', !collapsed);
    const backdrop = document.getElementById('drawerBackdrop');
    if (backdrop) backdrop.classList.toggle('open', !collapsed);
  }
  rail.classList.toggle('collapsed', !!collapsed);
  if (!opts || opts.remember !== false) lmSaveRailState({ open: !collapsed, collapsed: !!collapsed });
  lmSyncToolStrip();
  // A pinned pane changes the canvas width; canvas-zoom's ResizeObserver
  // refits it. A floating one leaves the canvas alone.
}

function lmSetRailPinned(pinned) {
  const rail = lmRailEl();
  if (!rail) return;
  rail.classList.toggle('pinned', !!pinned);
  const app = rail.closest('.rpt-app');
  if (app) app.classList.toggle('rail-pinned', !!pinned);
  lmSaveRailState({ pinned: !!pinned });
  lmSyncToolStrip();
}

// Opens the pane at a tool. With toggle, clicking the tool that is already
// in front closes the pane instead, as a side bar's icons do.
function lmOpenTool(tool, opts) {
  const o = opts || {};
  if (o.toggle && lmRailIsOpen() && tool === lmCurrentTool()) { lmSetRailCollapsed(true); return; }
  if (tool === 'fields') {
    lmSetRailCollapsed(false);
    lmSetFieldsFolded(false);
    const search = document.getElementById('rptFieldSearch');
    if (search) search.focus();
    lmFlash(document.getElementById('paneFields'));
    return;
  }
  if (tool === 'filters') lmSetRailTab('paneFilters');
  else if (LM_VIZ_TOOLS.includes(tool)) {
    lmSetRailTab('paneViz');
    if (typeof switchReportPropsTab === 'function' && (typeof reportPropsTab === 'undefined' || reportPropsTab !== tool)) switchReportPropsTab(tool);
    lmSaveRailState({ tool });
  }
  lmSetRailCollapsed(false);
  lmSyncToolStrip();
}

function lmFlash(el) {
  if (!el) return;
  el.classList.remove('lm-flash');
  void el.offsetWidth;  // restart the animation
  el.classList.add('lm-flash');
}

// Kept under its old name: the ribbon calls it for all three panes. Open the
// pane, bring the right part forward, put the cursor in its search box.
function lmRevealPane(paneId) {
  if (paneId === 'paneFields') { lmOpenTool('fields'); return; }
  if (paneId === 'paneFilters') lmOpenTool('filters');
  else if (paneId === 'paneViz') { lmSetRailTab('paneViz'); lmSetRailCollapsed(false); }
  const pane = document.getElementById(paneId);
  if (!pane) return;
  lmFlash(pane);
  const input = pane.querySelector('input[type="text"], input[type="search"]');
  if (input) input.focus();
}

// Fields height in px, clamped so neither section drops below its minimum.
function lmSetRailFieldsHeight(px, opts) {
  const rail = lmRailEl();
  if (!rail) return;
  const head = rail.querySelector('.pbi-rail-head');
  const room = rail.clientHeight - (head ? head.offsetHeight : 0) - LM_RAIL_TOP_MIN;
  const h = Math.max(LM_RAIL_FIELDS_MIN, Math.min(px, room));
  rail.style.setProperty('--rail-fields-h', h + 'px');
  if (!opts || opts.remember !== false) lmSaveRailState({ fieldsH: h });
}

// How many filters are actually doing something, across the visual, page
// and report scopes. Shown on the Filters tool, so they stay in view with
// the pane shut, and in the Filters pane's own head.
function lmUpdateRailFilterCount() {
  const badge = document.getElementById('railFilterCount');
  if (!badge || typeof fltScopeState !== 'function' || typeof fltIsActive !== 'function') return;
  let n = 0;
  (typeof FLT_SCOPES !== 'undefined' ? FLT_SCOPES : []).forEach(scope => {
    const st = fltScopeState(scope.key);
    if (!st) return;
    const fields = new Set([...Object.keys(st.values || {}), ...Object.keys(st.meta || {})]);
    fields.forEach(f => { if (fltIsActive(st.values, st.meta, f)) n++; });
  });
  badge.textContent = n ? String(n) : '';
  badge.hidden = !n;
  const tool = badge.closest('.lm-tool');
  if (tool) tool.title = n ? `Filters: ${n} active` : 'Filters: none active';
  const head = document.getElementById('fltPaneCount');
  if (head) head.textContent = n ? `${n} filter${n === 1 ? '' : 's'} narrowing the data` : 'Nothing is filtered';
}

function wireRail() {
  const rail = lmRailEl();
  if (!rail || rail.dataset.wired) return;
  rail.dataset.wired = '1';
  const state = lmRailState();

  const closeBtn = document.getElementById('railCollapseBtn');
  const pinBtn = document.getElementById('railPinBtn');
  if (typeof icon === 'function') {
    if (closeBtn) closeBtn.innerHTML = icon('x');
    if (pinBtn) pinBtn.innerHTML = icon('pin');
  }
  if (closeBtn) closeBtn.addEventListener('click', () => lmSetRailCollapsed(true));
  if (pinBtn) pinBtn.addEventListener('click', () => lmSetRailPinned(!lmRailIsPinned()));

  const strip = document.getElementById('rptToolStrip');
  const tools = strip ? [...strip.querySelectorAll('.lm-tool')] : [];
  tools.forEach((b, i) => {
    b.addEventListener('click', () => lmOpenTool(b.dataset.tool, { toggle: true }));
    // Up and Down move along the strip.
    b.addEventListener('keydown', e => {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault();
      tools[(i + (e.key === 'ArrowDown' ? 1 : tools.length - 1)) % tools.length].focus();
    });
    // Dragging a field over a tool opens it, so a field can be dropped on
    // the Filters pane while Build is in front.
    let openTimer = null;
    b.addEventListener('dragenter', e => {
      e.preventDefault();
      b.classList.add('drag-over');
      clearTimeout(openTimer);
      openTimer = setTimeout(() => lmOpenTool(b.dataset.tool), 350);
    });
    b.addEventListener('dragover', e => e.preventDefault());
    b.addEventListener('dragleave', () => { b.classList.remove('drag-over'); clearTimeout(openTimer); });
    b.addEventListener('drop', e => { e.preventDefault(); b.classList.remove('drag-over'); clearTimeout(openTimer); lmOpenTool(b.dataset.tool); });
  });

  lmSetRailTab(LM_RAIL_TABS.includes(state.tab) ? state.tab : 'paneViz', { remember: false });
  if (LM_VIZ_TOOLS.includes(state.tool) && typeof reportPropsTab !== 'undefined') reportPropsTab = state.tool;
  lmSetRailPinned(!!state.pinned);
  const open = state.open !== undefined ? !!state.open : !state.collapsed;
  // In the drawer (below 1280px) the pane starts shut whatever was saved;
  // a drawer that opens by itself covers the whole report.
  lmSetRailCollapsed(lmRailDrawerMode() ? true : !open, { remember: false });

  // Esc puts a floating pane away. A pinned one stays: it was pinned to.
  // Capture phase, so the cross-filter's own Esc (report-visual-actions.js)
  // still sees its state: while something is cross-filtered, Esc clears
  // that first and leaves the pane open.
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || !lmRailIsOpen() || lmRailIsPinned()) return;
    if (!rail.offsetParent && !lmRailDrawerMode()) return;               // Report not on screen
    const t = document.activeElement;
    const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
    if (typing && !rail.contains(t)) return;
    if (typeof reportCrossFilter !== 'undefined' && reportCrossFilter) return;
    if (document.querySelector('.lm-popup, .rpt-context-menu, .lm-field-picker, .rpt-add-visual-menu') ||
        [...document.querySelectorAll('.modal-bg')].some(m => m.offsetParent)) return;
    lmSetRailCollapsed(true);
    const back = strip && strip.querySelector('.lm-tool.on, .lm-tool');
    if (rail.contains(t) && back) back.focus();
  }, true);

  // Divider: drag with the mouse, or focus it and use the arrow keys.
  const split = document.getElementById('railSplit');
  if (split) {
    split.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      e.preventDefault();
      split.setPointerCapture(e.pointerId);
      split.classList.add('dragging');
      const bottom = rail.getBoundingClientRect().bottom;
      const move = ev => lmSetRailFieldsHeight(bottom - ev.clientY, { remember: false });
      const up = ev => {
        split.classList.remove('dragging');
        split.removeEventListener('pointermove', move);
        split.removeEventListener('pointerup', up);
        split.removeEventListener('pointercancel', up);
        lmSetRailFieldsHeight(bottom - ev.clientY);
      };
      split.addEventListener('pointermove', move);
      split.addEventListener('pointerup', up);
      split.addEventListener('pointercancel', up);
    });
    split.addEventListener('keydown', e => {
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      e.preventDefault();
      const fields = document.getElementById('paneFields');
      lmSetRailFieldsHeight(fields.offsetHeight + (e.key === 'ArrowUp' ? 24 : -24));
    });
    // A remembered height is re-applied once the rail has a real height
    // (it is 0 while the Report view is hidden), and re-clamped on resize.
    if (state.fieldsH && typeof ResizeObserver === 'function') {
      const ro = new ResizeObserver(() => {
        if (!rail.clientHeight) return;
        const saved = lmRailState().fieldsH;
        if (saved) lmSetRailFieldsHeight(saved, { remember: false });
      });
      ro.observe(rail);
    }
  }
  // Fields folds down to its title, giving the tool above all the height.
  // Opening Fields from the strip unfolds it.
  const fieldsHead = document.querySelector('#paneFields .pbi-pane-head');
  if (fieldsHead && !fieldsHead.querySelector('.pbi-fields-fold')) {
    const fold = document.createElement('button');
    fold.type = 'button';
    fold.className = 'pbi-fields-fold';
    fieldsHead.appendChild(fold);
    const paint = () => {
      const folded = rail.classList.contains('fields-folded');
      fold.innerHTML = (folded ? 'Show' : 'Hide') + (typeof icon === 'function' ? icon('chevron-down') : '');
      fold.setAttribute('aria-expanded', String(!folded));
      fold.title = folded ? 'Show the field list' : 'Hide the field list, to give the pane above more room';
    };
    fieldsHead.addEventListener('click', () => lmSetFieldsFolded(!rail.classList.contains('fields-folded')));
    rail.__paintFold = paint;
    lmSetFieldsFolded(!!state.fieldsFolded, { remember: false });
  }
  lmUpdateRailFilterCount();
  lmSyncToolStrip();
}

function lmSetFieldsFolded(folded, opts) {
  const rail = lmRailEl();
  if (!rail) return;
  rail.classList.toggle('fields-folded', !!folded);
  if (rail.__paintFold) rail.__paintFold();
  if (!opts || opts.remember !== false) lmSaveRailState({ fieldsFolded: !!folded });
}

// lumen-shell.js loads after viz-pane.js, so viz-pane's report wiring cannot
// see wireRail when it runs. Self-wiring here keeps the ordering question
// out of it entirely.
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', wireRail);
} else {
  wireRail();
}
