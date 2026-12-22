/* ===========================================================================
   public/js/overview.js — the Overview area: where everyone lands after
   signing in, and all a report reader needs.

   Two areas, switched from the top bar (Overview | Develop):
   - Overview: the report catalogue, when each report's data was last
     refreshed, recently active reports, and Ask a question. Opening a report
     shows it full-screen and read-only (the viewer).
   - Develop: the authoring app (Home, Model, Data, Report, ...). Shown only
     to people who can author somewhere: a contributor or admin in at least
     one workspace, or a system admin. The server enforces permissions
     regardless; this only decides what is offered.

   Report activity (last opened, last data refresh, by whom) is recorded on
   the server (POST /api/reports/:id/activity, services/reportActivity.js),
   so everyone sees the same refresh times.
   =========================================================================== */

let ovReports = [];          // summaries from /api/reports (all workspaces)
let ovSearch = '';
let ovWorkspace = 'all';
let ovSort = 'active';       // 'active' | 'name' | 'refreshed'
let ovLoading = false;
let lmViewerMode = false;
let ovAskTable = null;
let ovAskBusy = false;
const OV_ASK_KEY = 'lmAskSession';
const OV_STALE_MS = 24 * 3600e3;

// ── Who gets Develop ──────────────────────────────────────────────────────
function lmCanDevelop() {
  if (typeof iAmSystemAdmin !== 'undefined' && iAmSystemAdmin) return true;
  return (typeof myWorkspaces !== 'undefined' ? myWorkspaces : []).some(w => w.role === 'contributor' || w.role === 'admin');
}

function lmSyncModeSwitch() {
  const sw = document.getElementById('lmModeSwitch');
  if (!sw) return;
  const overview = lmCurrentView === 'overview' || lmViewerMode;
  sw.querySelectorAll('button[data-mode]').forEach(b => {
    const on = (b.dataset.mode === 'overview') === overview;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  const dev = sw.querySelector('[data-mode="develop"]');
  if (dev) dev.hidden = !lmCanDevelop();
  document.body.classList.toggle('lm-no-develop', !lmCanDevelop());
}

function lmSetAppMode(mode) {
  if (mode === 'overview') { lmGoto('overview'); return; }
  if (!lmCanDevelop()) return;
  let last = 'home';
  try { last = localStorage.getItem('lmDevelopView') || 'home'; } catch (e) { /* ignore */ }
  if (!lmNavDef(last) || last === 'overview') last = 'home';
  lmGoto(last);
}

// ── Data ──────────────────────────────────────────────────────────────────
async function ovLoadReports() {
  ovLoading = true;
  try {
    const res = await fetch('/api/reports');
    const json = await res.json();
    ovReports = Array.isArray(json.reports) ? json.reports : [];
  } catch (e) {
    ovReports = [];
  }
  ovLoading = false;
}

const ovTime = s => (s ? new Date(s).getTime() : 0);
const ovActiveAt = r => Math.max(ovTime(r.activity && r.activity.lastOpenedAt), ovTime(r.activity && r.activity.lastRefreshAt), ovTime(r.savedAt));
const ovWsName = id => {
  const w = (typeof myWorkspaces !== 'undefined' ? myWorkspaces : []).find(x => x.id === id);
  return w ? w.name : 'Workspace';
};

// 'ok' | 'failed' | 'stale' | 'never', with the sentence to show.
function ovRefreshState(r) {
  const a = r.activity || {};
  if (!a.lastRefreshAt) return { state: 'never', text: 'Not refreshed yet' };
  const ago = typeof lmAgo === 'function' ? lmAgo(ovTime(a.lastRefreshAt)) : new Date(a.lastRefreshAt).toLocaleString();
  const by = a.lastRefreshBy ? ` by ${a.lastRefreshBy}` : '';
  if (a.lastRefreshStatus === 'failed') return { state: 'failed', text: `Refresh failed ${ago}${by}` };
  if (Date.now() - ovTime(a.lastRefreshAt) > OV_STALE_MS) return { state: 'stale', text: `Refreshed ${ago}${by}` };
  return { state: 'ok', text: `Refreshed ${ago}${by}` };
}

// ── Render ────────────────────────────────────────────────────────────────
async function renderOverview() {
  const host = document.getElementById('overviewViewWrap');
  if (!host) return;
  const hello = document.getElementById('ovHello');
  if (hello) {
    const h = new Date().getHours();
    const part = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
    const name = (document.getElementById('headerUsername') || {}).textContent || '';
    hello.textContent = name ? `${part}, ${name}` : part;
  }
  ovRenderAsk();
  ovRenderCatalogue(true);
  await ovLoadReports();
  if (lmCurrentView !== 'overview') return;
  ovRenderSummary();
  ovRenderRecent();
  ovRenderWorkspaceChips();
  ovRenderCatalogue();
  lmSyncModeSwitch();
}

function ovRenderSummary() {
  const host = document.getElementById('ovSummary');
  if (!host) return;
  const states = ovReports.map(ovRefreshState);
  const n = s => states.filter(x => x.state === s).length;
  const tiles = [
    ['Reports you can open', ovReports.length, 'all', ''],
    ['Refreshed in the last 24 h', n('ok'), 'ok', 'ok'],
    ['Refresh failed', n('failed'), 'failed', n('failed') ? 'failed' : ''],
    ['Older than 24 h or never refreshed', n('stale') + n('never'), 'stale', ''],
  ];
  host.innerHTML = tiles.map(([label, value, filter, tone]) => `
    <button class="ov-stat ${tone ? 'ov-stat-' + tone : ''}" data-filter="${filter}">
      <span class="ov-stat-value">${value}</span><span class="ov-stat-label">${escHtml(label)}</span>
    </button>`).join('');
  host.querySelectorAll('[data-filter]').forEach(b => b.addEventListener('click', () => {
    ovSort = b.dataset.filter === 'all' ? 'active' : 'refreshed';
    ovRefreshFilter = b.dataset.filter === 'all' ? null : b.dataset.filter;
    const sel = document.getElementById('ovSort');
    if (sel) sel.value = ovSort;
    ovRenderCatalogue();
    const cat = document.getElementById('ovCatalogue');
    if (cat) cat.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }));
}
let ovRefreshFilter = null;   // null | 'ok' | 'failed' | 'stale' (stale includes never)

function ovRenderRecent() {
  const host = document.getElementById('ovRecent');
  if (!host) return;
  const recent = ovReports.filter(r => r.activity && (r.activity.lastOpenedAt || r.activity.lastRefreshAt))
    .sort((a, b) => ovActiveAt(b) - ovActiveAt(a)).slice(0, 4);
  const section = host.closest('.ov-section');
  if (section) section.hidden = !recent.length;
  host.innerHTML = recent.map(r => {
    const a = r.activity;
    const opened = a.lastOpenedAt ? `Opened ${lmAgo(ovTime(a.lastOpenedAt))}${a.lastOpenedBy ? ' by ' + escHtml(a.lastOpenedBy) : ''}` : '';
    const rs = ovRefreshState(r);
    return `<button class="ov-recent-card" data-open="${escHtml(r.id)}">
      <span class="ov-recent-ws">${escHtml(ovWsName(r.workspaceId))}</span>
      <span class="ov-recent-name">${escHtml(r.name)}</span>
      <span class="ov-recent-meta">${opened}</span>
      <span class="ov-refresh ov-refresh-${rs.state}"><span class="ov-dot"></span>${escHtml(rs.text)}</span>
    </button>`;
  }).join('');
  host.querySelectorAll('[data-open]').forEach(b => b.addEventListener('click', () => overviewOpenReport(b.dataset.open)));
}

function ovRenderWorkspaceChips() {
  const host = document.getElementById('ovWsChips');
  if (!host) return;
  const ids = [...new Set(ovReports.map(r => r.workspaceId))];
  if (ovWorkspace !== 'all' && !ids.includes(ovWorkspace)) ovWorkspace = 'all';
  const chip = (id, label, count) => `<button class="ov-chip${ovWorkspace === id ? ' active' : ''}" data-ws="${escHtml(id)}">${escHtml(label)}<span>${count}</span></button>`;
  host.innerHTML = ids.length > 1
    ? chip('all', 'All workspaces', ovReports.length) + ids.map(id => chip(id, ovWsName(id), ovReports.filter(r => r.workspaceId === id).length)).join('')
    : '';
  host.querySelectorAll('[data-ws]').forEach(b => b.addEventListener('click', () => { ovWorkspace = b.dataset.ws; ovRenderWorkspaceChips(); ovRenderCatalogue(); }));
}

function ovFiltered() {
  const q = ovSearch.trim().toLowerCase();
  let list = ovReports.filter(r => (ovWorkspace === 'all' || r.workspaceId === ovWorkspace)
    && (!q || r.name.toLowerCase().includes(q) || ovWsName(r.workspaceId).toLowerCase().includes(q)));
  if (ovRefreshFilter) {
    list = list.filter(r => {
      const s = ovRefreshState(r).state;
      return ovRefreshFilter === 'stale' ? (s === 'stale' || s === 'never') : s === ovRefreshFilter;
    });
  }
  const by = {
    active: (a, b) => ovActiveAt(b) - ovActiveAt(a),
    name: (a, b) => a.name.localeCompare(b.name),
    refreshed: (a, b) => ovTime(b.activity && b.activity.lastRefreshAt) - ovTime(a.activity && a.activity.lastRefreshAt),
  }[ovSort] || (() => 0);
  return list.sort(by);
}

function ovRenderCatalogue(loading) {
  const host = document.getElementById('ovCatalogue');
  if (!host) return;
  const note = document.getElementById('ovFilterNote');
  if (note) {
    const label = { ok: 'refreshed in the last 24 h', failed: 'whose last refresh failed', stale: 'older than 24 h or never refreshed' }[ovRefreshFilter];
    note.hidden = !label;
    note.innerHTML = label ? `Showing reports ${label}. <button class="ov-link" id="ovClearFilter">Show all</button>` : '';
    const clr = document.getElementById('ovClearFilter');
    if (clr) clr.addEventListener('click', () => { ovRefreshFilter = null; ovRenderCatalogue(); });
  }
  if (loading && !ovReports.length) {
    host.innerHTML = '<div class="ov-cards">' + '<div class="ov-card ov-skeleton"></div>'.repeat(6) + '</div>';
    return;
  }
  const list = ovFiltered();
  if (!ovReports.length) {
    host.innerHTML = `<div class="ov-empty">
      <div class="ov-empty-title">No reports to show yet</div>
      <div>Reports appear here once someone publishes them to a workspace you belong to.${lmCanDevelop() ? ' You can build one in Develop.' : ''}</div>
      ${lmCanDevelop() ? '<button class="btn btn-primary btn-sm" id="ovBuildFirst">Build a report</button>' : ''}
    </div>`;
    const b = document.getElementById('ovBuildFirst');
    if (b) b.addEventListener('click', () => { if (typeof openReportStudio === 'function') openReportStudio(); });
    return;
  }
  if (!list.length) {
    host.innerHTML = `<div class="ov-empty"><div class="ov-empty-title">Nothing matches</div><div>Try a different search or workspace.</div></div>`;
    return;
  }
  // Grouped by workspace when showing all of them and sorting by name;
  // otherwise one list in the chosen order.
  const groups = (ovWorkspace === 'all' && ovSort === 'name' && new Set(list.map(r => r.workspaceId)).size > 1)
    ? [...new Set(list.map(r => r.workspaceId))].map(id => [ovWsName(id), list.filter(r => r.workspaceId === id)])
    : [[null, list]];
  host.innerHTML = groups.map(([title, items]) => `
    ${title ? `<div class="ov-group-title">${escHtml(title)}</div>` : ''}
    <div class="ov-cards">${items.map(ovCardHtml).join('')}</div>`).join('');
  host.querySelectorAll('[data-open]').forEach(el => el.addEventListener('click', e => {
    if (e.target.closest('[data-act]')) return;
    overviewOpenReport(el.dataset.open);
  }));
  host.querySelectorAll('[data-open]').forEach(el => el.addEventListener('keydown', e => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target === el) { e.preventDefault(); overviewOpenReport(el.dataset.open); }
  }));
  host.querySelectorAll('[data-act="fav"]').forEach(b => b.addEventListener('click', e => {
    e.stopPropagation();
    const r = ovReports.find(x => x.id === b.dataset.id);
    if (r && typeof lmToggleFavoriteQuiet === 'function') lmToggleFavoriteQuiet('report:' + r.id, r.name, 'report');
    ovRenderCatalogue();
  }));
  host.querySelectorAll('[data-act="edit"]').forEach(b => b.addEventListener('click', e => {
    e.stopPropagation();
    overviewEditReport(b.dataset.id);
  }));
}

function ovCardHtml(r) {
  const rs = ovRefreshState(r);
  const a = r.activity || {};
  const fav = typeof lmIsFavorite === 'function' && lmIsFavorite('report:' + r.id);
  const badge = !r.publishedAt ? '<span class="ov-badge ov-badge-draft" title="Only you and workspace admins can see it until it is published">Draft</span>'
    : r.hasUnpublishedChanges && r.canEdit ? '<span class="ov-badge" title="You have changes that are not published yet">Unpublished changes</span>' : '';
  const detail = a.lastRefreshAt && a.lastRefreshStatus === 'ok' && a.lastRefreshRows != null
    ? `${Number(a.lastRefreshRows).toLocaleString()} rows${a.lastRefreshMs != null ? ' in ' + (a.lastRefreshMs < 1000 ? a.lastRefreshMs + ' ms' : (a.lastRefreshMs / 1000).toFixed(1) + ' s') : ''}` : '';
  return `<div class="ov-card" role="button" tabindex="0" data-open="${escHtml(r.id)}" aria-label="Open ${escHtml(r.name)}">
    <div class="ov-card-top">
      <span class="ov-card-icon">${typeof icon === 'function' ? icon('bar-chart') : ''}</span>
      <span class="ov-card-ws">${escHtml(ovWsName(r.workspaceId))}</span>
      <button class="ov-fav${fav ? ' on' : ''}" data-act="fav" data-id="${escHtml(r.id)}" title="${fav ? 'Remove from favourites' : 'Add to favourites'}" aria-pressed="${fav}">
        <svg viewBox="0 0 24 24" fill="${fav ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="m12 2 3.1 6.3 6.9 1-5 4.9 1.2 6.9L12 17.8 5.8 21.1 7 14.2l-5-4.9 6.9-1z"/></svg>
      </button>
    </div>
    <div class="ov-card-name">${escHtml(r.name)} ${badge}</div>
    <div class="ov-refresh ov-refresh-${rs.state}" title="${escHtml(detail)}"><span class="ov-dot"></span>${escHtml(rs.text)}</div>
    <div class="ov-card-foot">
      <span>${a.lastOpenedAt ? 'Opened ' + lmAgo(ovTime(a.lastOpenedAt)) : 'Saved ' + lmAgo(ovTime(r.savedAt))}</span>
      ${r.canEdit && lmCanDevelop() ? `<button class="ov-link" data-act="edit" data-id="${escHtml(r.id)}">Edit</button>` : ''}
    </div>
  </div>`;
}

// ── Viewer ────────────────────────────────────────────────────────────────
let ovLastActivityPost = Promise.resolve();
function ovRecordActivity(id, body) {
  if (!id) return Promise.resolve();
  ovLastActivityPost = fetch(`/api/reports/${encodeURIComponent(id)}/activity`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }).catch(() => { /* informational */ });
  return ovLastActivityPost;
}

async function overviewOpenReport(id) {
  if (typeof hasUnsavedChanges === 'function' && hasUnsavedChanges({ only: typeof NEW_REPORT_CLEARS !== 'undefined' ? NEW_REPORT_CLEARS : undefined })
      && !confirm('The report open in Develop has unsaved changes. Open this one anyway? The unsaved changes will be lost.')) return false;
  const ok = await loadReport(id, { published: true, quiet: true });
  if (!ok) return false;
  lmEnterViewer();
  return true;
}

function lmEnterViewer() {
  lmViewerMode = true;
  document.body.classList.add('lm-viewer-mode');
  lmGoto('report');
  if (typeof setReportMode === 'function') setReportMode('view');
  ovRenderViewerBar();
  lmSyncModeSwitch();
}

function lmExitViewer() {
  if (!lmViewerMode) return;
  lmViewerMode = false;
  document.body.classList.remove('lm-viewer-mode');
  if (typeof setReportMode === 'function' && typeof reportEditMode !== 'undefined' && !reportEditMode) setReportMode('edit');
}

function ovRenderViewerBar() {
  const bar = document.getElementById('lmViewerBar');
  if (!bar) return;
  const r = ovReports.find(x => x.id === currentReportId) || {};
  const rs = r.id ? ovRefreshState(r) : { state: 'never', text: '' };
  const canEdit = r.canEdit && lmCanDevelop();
  bar.innerHTML = `
    <button class="lm-btn ghost" id="lmViewerBack" title="Back to Overview">${typeof icon === 'function' ? '<span class="ov-back-ic">' + icon('arrow-right') + '</span>' : ''}Overview</button>
    <div class="lm-viewer-title">
      <span class="lm-viewer-name">${escHtml(currentReportName || r.name || 'Report')}</span>
      <span class="lm-viewer-ws">${escHtml(r.workspaceId ? ovWsName(r.workspaceId) : '')}</span>
    </div>
    <span class="ov-refresh ov-refresh-${rs.state}" id="lmViewerRefreshed"><span class="ov-dot"></span>${escHtml(rs.text)}</span>
    <span style="flex:1"></span>
    <button class="lm-btn ghost" id="lmViewerRefresh" title="Fetch the latest data from the source">${typeof icon === 'function' ? icon('zap') : ''}Refresh data</button>
    <button class="lm-btn ghost" id="lmViewerExport" title="Download this report">${typeof icon === 'function' ? icon('download') : ''}Export</button>
    ${canEdit ? `<button class="lm-btn primary" id="lmViewerEdit" title="Open the editable copy in Develop">Edit report</button>` : ''}`;
  const on = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener('click', fn); };
  on('lmViewerBack', () => lmGoto('overview'));
  on('lmViewerRefresh', async () => {
    const b = document.getElementById('lmViewerRefresh');
    if (b) { b.disabled = true; b.classList.add('busy'); }
    try { await refreshData(); } finally {
      if (b) { b.disabled = false; b.classList.remove('busy'); }
      await ovLastActivityPost;   // the refresh record, so the time shown is this one
      await ovLoadReports();
      ovRenderViewerBar();
    }
  });
  on('lmViewerExport', () => {
    const anchor = document.getElementById('lmViewerExport');
    if (typeof lmPopupMenu === 'function') {
      lmPopupMenu(anchor, [
        ['Excel: the data behind each visual', () => exportReportExcel()],
        ['PDF: every page as it looks', () => exportReportPDF()],
      ]);
    }
  });
  on('lmViewerEdit', () => overviewEditReport(currentReportId));
}

async function overviewEditReport(id) {
  if (!lmCanDevelop()) return;
  lmExitViewer();
  const ok = await loadReport(id);
  if (ok !== false) lmGoto('report');
}

// ── Ask a question ────────────────────────────────────────────────────────
// Runs Explore's own interpreter and answer (rule-based, explained, never an
// external AI service) against the chosen dataset. For a SQL Server table
// that data comes from the database through the person's own connection.
function ovSourceLabel(key) {
  if (!key) return '';
  if (key.startsWith('sql:')) return 'SQL Server';
  if (key.startsWith('sample:')) return 'Sample data';
  if (key.startsWith('upload:')) return 'Uploaded file';
  if (key.startsWith('query:')) return 'Saved query';
  return 'Dataset';
}

function ovAskSession() {
  try { return JSON.parse(sessionStorage.getItem(OV_ASK_KEY) || '[]'); } catch (e) { return []; }
}
function ovSaveAskSession(list) {
  try { sessionStorage.setItem(OV_ASK_KEY, JSON.stringify(list.slice(-12))); } catch (e) { /* ignore */ }
}

function ovRenderAsk() {
  const sel = document.getElementById('ovAskTable');
  const tables = (typeof availableTables !== 'undefined' ? availableTables : []).filter(t => t.key !== 'all');
  if (sel) {
    if (!ovAskTable || !tables.some(t => t.key === ovAskTable)) {
      ovAskTable = (typeof currentTable !== 'undefined' && tables.some(t => t.key === currentTable)) ? currentTable
        : (tables.find(t => t.key.startsWith('sql:')) || tables[0] || {}).key || null;
    }
    sel.innerHTML = tables.map(t => `<option value="${escHtml(t.key)}"${t.key === ovAskTable ? ' selected' : ''}>${escHtml(t.label)} (${ovSourceLabel(t.key)})</option>`).join('')
      || '<option value="">No datasets yet</option>';
    if (!sel.dataset.bound) {
      sel.dataset.bound = '1';
      sel.addEventListener('change', () => { ovAskTable = sel.value; ovRenderAskSuggestions(); ovRenderAskSource(); });
    }
  }
  const input = document.getElementById('ovAskInput');
  if (input && !input.dataset.bound) {
    input.dataset.bound = '1';
    input.addEventListener('keydown', e => { if (e.key === 'Enter' && input.value.trim()) overviewAsk(input.value.trim()); });
  }
  const send = document.getElementById('ovAskSend');
  if (send && !send.dataset.bound) {
    send.dataset.bound = '1';
    send.addEventListener('click', () => { if (input && input.value.trim()) overviewAsk(input.value.trim()); });
  }
  const clear = document.getElementById('ovAskClear');
  if (clear && !clear.dataset.bound) {
    clear.dataset.bound = '1';
    clear.addEventListener('click', () => { ovSaveAskSession([]); ovRenderAskThread(); });
  }
  ovRenderAskSource();
  ovRenderAskSuggestions();
  ovRenderAskThread();
}

function ovRenderAskSource() {
  const el = document.getElementById('ovAskSource');
  if (!el) return;
  const live = ovAskTable && ovAskTable.startsWith('sql:');
  el.className = 'ov-ask-source' + (live ? ' live' : '');
  el.innerHTML = ovAskTable
    ? `<span class="ov-dot"></span>${live ? 'Answers come straight from the database, with your own SQL permissions' : 'Answers come from ' + escHtml(ovSourceLabel(ovAskTable).toLowerCase())}`
    : 'No dataset available yet';
}

function ovRenderAskSuggestions() {
  const host = document.getElementById('ovAskSuggestions');
  if (!host) return;
  const t = (typeof availableTables !== 'undefined' ? availableTables : []).find(x => x.key === ovAskTable);
  // Years, months and ids are numbers nobody adds up; keep them out of the
  // measure slot, and ids out of the category slot.
  const idish = c => /(^|_)(id|key|code)$/i.test(c) || /[a-z](Id|ID|Key|Code)$/.test(c);
  const timeish = c => /^(year|month|day|quarter|week|yearmonth|monthnum|period)$/i.test(c.replace(/[\s_]/g, ''));
  const nums = ((t && t.numeric) || []).filter(c => !idish(c) && !timeish(c));
  const dims = ((t && t.dimensions) || []).filter(d => !idish(d));
  const m = nums[0], m2 = nums[1], d = dims[0], d2 = dims[1];
  const out = [];
  if (m && d) out.push(`Top 5 ${d} by ${m}`);
  if (m && d2) out.push(`Which ${d2} drove the change in ${m}?`);
  if (m) out.push(`How has ${m} changed over the last 12 months?`);
  if (m2 && d) out.push(`Compare ${m2} across ${d}`);
  host.innerHTML = out.map((s, i) => `<button class="ov-sug" data-i="${i}">${escHtml(s)}</button>`).join('');
  host.querySelectorAll('[data-i]').forEach(b => b.addEventListener('click', () => overviewAsk(out[Number(b.dataset.i)])));
}

function ovRenderAskThread() {
  const host = document.getElementById('ovAskThread');
  if (!host) return;
  const list = ovAskSession();
  const clear = document.getElementById('ovAskClear');
  if (clear) clear.hidden = !list.length;
  if (!list.length) {
    host.innerHTML = `<div class="ov-ask-empty">Ask about your data in plain words: a total, a ranking, a comparison or a trend. Try one of these to start.</div>`;
    return;
  }
  host.innerHTML = list.map((m, i) => `
    <div class="ov-q">${escHtml(m.q)}</div>
    <div class="ov-a${m.error ? ' ov-a-error' : ''}">
      <div class="ov-a-meta">${escHtml(m.table || '')}${m.source ? ' · ' + escHtml(m.source) : ''}</div>
      <div class="ov-a-text">${escHtml(m.answer)}</div>
      ${m.bars && m.bars.length ? `<div class="ov-bars">${m.bars.map(b => `
        <div class="ov-bar-row" title="${escHtml(b.label)}: ${escHtml(b.text)}">
          <span class="ov-bar-label">${escHtml(b.label)}</span>
          <span class="ov-bar-track"><span class="ov-bar-fill" style="width:${Math.max(2, Math.round(b.pct))}%"></span></span>
          <span class="ov-bar-value">${escHtml(b.text)}</span>
        </div>`).join('')}</div>` : ''}
      ${m.calc ? `<details class="ov-calc"><summary>Show calculation</summary><code>${escHtml(m.calc)}</code></details>` : ''}
      ${!m.error && lmCanDevelop() ? `<button class="ov-link" data-explore="${i}">Open in Explore</button>` : ''}
    </div>`).join('');
  host.querySelectorAll('[data-explore]').forEach(b => b.addEventListener('click', async () => {
    const m = list[Number(b.dataset.explore)];
    if (!m) return;
    await ovUseTable(m.key);
    lmGoto('explore');
    if (typeof exploreAsk === 'function') exploreAsk(m.q);
  }));
  host.scrollTop = host.scrollHeight;
}

async function ovUseTable(key) {
  if (!key || (typeof currentTable !== 'undefined' && currentTable === key && rawData && rawData.length)) return;
  currentTable = key;
  const sel = document.getElementById('tableSelect');
  if (sel) sel.value = key;
  await boot();
}

async function overviewAsk(question) {
  if (ovAskBusy || !question) return;
  const input = document.getElementById('ovAskInput');
  const status = document.getElementById('ovAskStatus');
  const key = ovAskTable;
  const t = (typeof availableTables !== 'undefined' ? availableTables : []).find(x => x.key === key);
  const list = ovAskSession();
  const entry = { q: question, key, table: t ? t.label : '', source: ovSourceLabel(key), at: Date.now() };
  ovAskBusy = true;
  if (status) { status.hidden = false; status.textContent = key && key.startsWith('sql:') ? 'Querying the database…' : 'Working it out…'; }
  try {
    if (!key) throw new Error('There is no dataset to ask about yet.');
    await ovUseTable(key);
    if (typeof exploreAsk !== 'function') throw new Error('Ask is not available.');
    exploreAsk(question);
    const it = exploreLastAsk && exploreLastAsk.interp;
    const text = ((document.getElementById('exploreAnalysis') || {}).textContent || '').trim();
    if (!it || !it.understood) {
      entry.error = true;
      entry.answer = text || `I could not match that to a column in ${entry.table}. Try naming a number and a category, like the suggestions below.`;
    } else {
      entry.answer = text || 'No answer for that question.';
      entry.calc = typeof exploreLastCalc === 'string' ? exploreLastCalc : '';
      if (exploreDimension && typeof exploreGroup === 'function') {
        let groups = exploreGroup(exploreRows(false, exploreDimension), exploreDimension)
          .filter(g => Number.isFinite(g.value)).sort((a, b) => b.value - a.value);
        if (exploreTopN && exploreTopN.dir === 'bottom') groups = groups.reverse();
        groups = groups.slice(0, (exploreTopN && exploreTopN.n) || 6);
        const max = Math.max(...groups.map(g => Math.abs(g.value)), 0) || 1;
        entry.bars = groups.map(g => ({ label: String(g.key), pct: Math.abs(g.value) / max * 100, text: exploreFmt(g.value) }));
      }
    }
  } catch (e) {
    entry.error = true;
    entry.answer = e.message || 'Something went wrong answering that.';
  }
  list.push(entry);
  ovSaveAskSession(list);
  ovAskBusy = false;
  if (status) status.hidden = true;
  if (input) input.value = '';
  // ovUseTable may have reloaded tables; keep the picker honest.
  ovRenderAsk();
}

// ── Start-up ──────────────────────────────────────────────────────────────
// Keep Develop's visibility right once workspaces (and so roles) arrive.
// Wrapped at load time, not on DOMContentLoaded, so the first load that
// governance.js starts cannot slip past it.
let lmWorkspacesLoaded = false;
if (typeof loadMyWorkspaces === 'function' && !loadMyWorkspaces.__lmWrapped) {
  const ovInnerLoadWs = loadMyWorkspaces;
  window.loadMyWorkspaces = async function (...a) {
    const out = await ovInnerLoadWs.apply(this, a);
    lmWorkspacesLoaded = true;
    lmSyncModeSwitch();
    if (!lmCanDevelop() && lmCurrentView !== 'overview' && !lmViewerMode) lmGoto('overview');
    else if (lmCurrentView === 'overview') renderOverview();
    return out;
  };
  window.loadMyWorkspaces.__lmWrapped = true;
}

// Signing in starts a new tab session, so "first view in this tab" is the
// sign-in landing. A reload keeps sessionStorage and restores where you were.
function lmIsFreshSignIn() {
  try {
    if (sessionStorage.getItem('lmTabStarted')) return false;
    sessionStorage.setItem('lmTabStarted', '1');
    return true;
  } catch (e) { return true; }
}

document.addEventListener('DOMContentLoaded', () => {
  const sw = document.getElementById('lmModeSwitch');
  if (sw) sw.querySelectorAll('button[data-mode]').forEach(b => b.addEventListener('click', () => lmSetAppMode(b.dataset.mode)));
  const search = document.getElementById('ovSearch');
  if (search) search.addEventListener('input', () => { ovSearch = search.value; ovRenderCatalogue(); });
  const sort = document.getElementById('ovSort');
  if (sort) sort.addEventListener('change', () => { ovSort = sort.value; ovRenderCatalogue(); });
});
