// ── Ribbons and page heads ────────────────────────────────────────────────
// Each authoring workspace gets the same two strips the reference shows: a
// page head that names the document you are in and states its shape, and a
// grouped command ribbon.
//
// Every ribbon button calls a function that already exists elsewhere in this
// app. Nothing here computes, filters or aggregates anything — if a command
// has no implementation yet it is rendered disabled with a title explaining
// why, rather than wired to a stub that silently does nothing.

const LM_RIB_ICON = {
  chevup: '<polyline points="6 15 12 9 18 15"/>',
  chevdown: '<polyline points="6 9 12 15 18 9"/>',
  pagesize: '<rect x="3" y="5" width="18" height="14" rx="1"/><polyline points="7 9 7 8 8 8"/><polyline points="17 15 17 16 16 16"/>',
  newpage: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="12" y1="12" x2="12" y2="18"/><line x1="9" y1="15" x2="15" y2="15"/>',
  visual: '<rect x="3" y="3" width="18" height="18" rx="2"/><line x1="8" y1="17" x2="8" y2="11"/><line x1="12" y1="17" x2="12" y2="7"/><line x1="16" y1="17" x2="16" y2="13"/>',
  text: '<polyline points="4 7 4 4 20 4 20 7"/><line x1="9" y1="20" x2="15" y2="20"/><line x1="12" y1="4" x2="12" y2="20"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/>',
  shape: '<circle cx="12" cy="12" r="9"/>',
  slicer: '<line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/>',
  fields: '<line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/>',
  filter: '<polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/>',
  sigma: '<path d="M18 4H6l7 8-7 8h12"/>',
  save: '<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/>',
  newdoc: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="12" y1="12" x2="12" y2="18"/><line x1="9" y1="15" x2="15" y2="15"/>',
  refresh: '<path d="M1 4v6h6M23 20v-6h-6"/><path d="M20.49 9A9 9 0 0 0 5.64 5.64L1 10m22 4l-4.64 4.36A9 9 0 0 1 3.51 15"/>',
  grid: '<rect x="3" y="3" width="18" height="18" rx="1"/><line x1="9" y1="3" x2="9" y2="21"/><line x1="15" y1="3" x2="15" y2="21"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="3" y1="15" x2="21" y2="15"/>',
  align: '<line x1="3" y1="4" x2="3" y2="20"/><rect x="7" y="6" width="12" height="4" rx="1"/><rect x="7" y="14" width="8" height="4" rx="1"/>',
  select: '<path d="m3 3 7.5 18 2.5-7 7-2.5z"/>',
  bookmark: '<path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/>',
  zoom: '<circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>',
  zoomin: '<circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/><line x1="11" y1="8" x2="11" y2="14"/><line x1="8" y1="11" x2="14" y2="11"/>',
  zoomout: '<circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/><line x1="8" y1="11" x2="14" y2="11"/>',
  fit: '<polyline points="3 9 3 3 9 3"/><polyline points="21 9 21 3 15 3"/><polyline points="3 15 3 21 9 21"/><polyline points="21 15 21 21 15 21"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>',
  wand: '<path d="m15 4 1.5 3L20 8.5 16.5 10 15 13l-1.5-3L10 8.5 13.5 7z"/><line x1="3" y1="21" x2="12" y2="12"/>',
  layout: '<rect x="3" y="3" width="18" height="18" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/>',
  check: '<polyline points="20 6 9 17 4 12"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
  column: '<rect x="3" y="3" width="18" height="18" rx="2"/><line x1="12" y1="3" x2="12" y2="21"/>',
  sort: '<path d="M11 5h10M11 9h7M11 15h10M11 19h7"/><polyline points="3 8 6 5 9 8"/><polyline points="3 16 6 19 9 16"/>',
  export: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>',
  play: '<polygon points="5 3 19 12 5 21 5 3"/>',
  plan: '<path d="M3 3v18h18"/><polyline points="7 15 11 10 15 13 21 6"/>',
  code: '<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>',
  view: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/>',
  columns: '<rect x="3" y="3" width="7" height="18" rx="1"/><rect x="14" y="3" width="7" height="18" rx="1"/>',
  minus: '<line x1="5" y1="12" x2="19" y2="12"/>',
  top: '<polyline points="18 15 12 9 6 15"/>',
  dedup: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  type: '<polyline points="4 7 4 4 20 4 20 7"/><line x1="9" y1="20" x2="15" y2="20"/><line x1="12" y1="4" x2="12" y2="20"/>',
  split: '<path d="M8 3H5a2 2 0 0 0-2 2v3M16 3h3a2 2 0 0 1 2 2v3M8 21H5a2 2 0 0 1-2-2v-3M16 21h3a2 2 0 0 0 2-2v-3"/><line x1="12" y1="3" x2="12" y2="21"/>',
  group: '<rect x="3" y="4" width="18" height="5" rx="1"/><rect x="3" y="12" width="12" height="3" rx="1"/><rect x="3" y="17" width="12" height="3" rx="1"/>',
  merge: '<path d="M7 3v6a5 5 0 0 0 5 5h5"/><polyline points="14 11 18 14 14 17"/><path d="M17 3v3"/>',
  append: '<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>',
  branch: '<line x1="6" y1="3" x2="6" y2="15"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M18 9a9 9 0 0 1-9 9"/>',
  trend: '<polyline points="22 7 13.5 15.5 8.5 10.5 2 17"/><polyline points="16 7 22 7 22 13"/>',
  break: '<line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/>',
  people: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/>',
  compare: '<path d="M12 3v18"/><path d="M5 8 2 12l3 4"/><path d="m19 8 3 4-3 4"/>',
  outlier: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="1.5"/><circle cx="17" cy="7" r="1.5"/>',
  share: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.6" y1="10.5" x2="15.4" y2="6.5"/><line x1="8.6" y1="13.5" x2="15.4" y2="17.5"/>',
  db: '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/><path d="M3 12c0 1.66 4 3 9 3s9-1.34 9-3"/>',
};

function lmIcon(name) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">${LM_RIB_ICON[name] || ''}</svg>`;
}

// A command is { label, icon, run } or { label, icon, why } for one that has
// no implementation behind it yet. `seg` groups buttons into a segmented
// control; `active` marks the current choice.
function lmRibbonHTML(groups) {
  return groups.map(g => {
    const btns = g.items.map((it, i) => {
      if (it.sep) return '';
      const cls = 'lm-rbtn' + (it.active ? ' active' : '');
      const dis = it.why ? ' disabled title="' + escAttr(it.why) + '"' : (it.title ? ' title="' + escAttr(it.title) + '"' : '');
      return `<button class="${cls}" data-lm-cmd="${escAttr(g.key + ':' + i)}"${dis}>${it.icon ? lmIcon(it.icon) : ''}${escHtml(it.label)}</button>`;
    }).join('');
    return `<div class="lm-rgroup"><span class="lbl">${escHtml(g.label)}</span>${g.seg ? `<div class="lm-rseg">${btns}</div>` : btns}</div>`;
  }).join('');
}

// ── Tabbed ribbon (Power BI style) ────────────────────────────────────────
// A ribbon whose groups name a `tab` is drawn as tabs over large
// icon-over-label buttons, with each group's name underneath. Group keys and
// item positions are unchanged, so data-lm-cmd="ins:0" still means the same
// button. The active tab and the collapsed state survive the remount every
// few seconds (and a reload).
const LM_RIB_TAB_KEY = 'lmRibbonTabs';
function lmRibbonPrefs() {
  try { return JSON.parse(localStorage.getItem(LM_RIB_TAB_KEY) || '{}') || {}; } catch (e) { return {}; }
}
function lmSaveRibbonPrefs(p) { try { localStorage.setItem(LM_RIB_TAB_KEY, JSON.stringify(p)); } catch (e) { /* ignore */ } }

function lmTabbedRibbonHTML(hostId, groups) {
  const tabs = [...new Set(groups.map(g => g.tab))];
  const prefs = lmRibbonPrefs();
  const mine = prefs[hostId] || {};
  const active = tabs.includes(mine.tab) ? mine.tab : tabs[0];
  const collapsed = !!mine.collapsed;
  const tabStrip = `<div class="lm-rtabs" role="tablist">${tabs.map(t =>
    `<button type="button" role="tab" class="lm-rtab${t === active ? ' active' : ''}" data-lm-tab="${escAttr(t)}" aria-selected="${t === active}">${escHtml(t)}</button>`).join('')}
    <button type="button" class="lm-rcollapse" data-lm-collapse title="${collapsed ? 'Show the ribbon' : 'Collapse the ribbon'} (Ctrl+F1)" aria-label="${collapsed ? 'Show the ribbon' : 'Collapse the ribbon'}">${lmIcon(collapsed ? 'chevdown' : 'chevup')}</button></div>`;
  const body = groups.filter(g => g.tab === active).map(g => {
    const btns = g.items.map((it, i) => {
      if (it.sep) return '';
      const idx = g.items.indexOf(it);
      const cls = 'lm-rbig' + (it.active ? ' active' : '');
      const dis = it.why ? ' disabled title="' + escAttr(it.why) + '"' : ' title="' + escAttr(it.title || it.label) + '"';
      return `<button type="button" class="${cls}" data-lm-cmd="${escAttr(g.key + ':' + idx)}"${dis}>${it.icon ? lmIcon(it.icon) : ''}<span>${escHtml(it.label || it.title || '')}</span></button>`;
    }).join('');
    return `<div class="lm-rbgroup"><div class="lm-rbgroup-btns">${btns}</div><span class="lbl">${escHtml(g.label)}</span></div>`;
  }).join('');
  return { html: tabStrip + `<div class="lm-rbody"${collapsed ? ' hidden' : ''}>${body}</div>`, collapsed };
}

function lmMountRibbon(hostId, groups, build) {
  const host = document.getElementById(hostId);
  if (!host) return;
  // With a builder, tab and collapse clicks rebuild the groups, so states
  // like "Grid on" are current rather than as of the last mount.
  if (build) host.__lmRibBuild = build;
  const fresh = () => (host.__lmRibBuild ? host.__lmRibBuild() : groups);
  if (groups.some(g => g.tab)) {
    const { html, collapsed } = lmTabbedRibbonHTML(hostId, groups);
    host.classList.add('lm-ribbon-tabbed');
    host.classList.toggle('collapsed', collapsed);
    host.innerHTML = html;
    host.querySelectorAll('[data-lm-tab]').forEach(t => t.addEventListener('click', () => {
      const prefs = lmRibbonPrefs();
      // Clicking a tab while collapsed opens the ribbon on that tab.
      prefs[hostId] = { tab: t.dataset.lmTab, collapsed: false };
      lmSaveRibbonPrefs(prefs);
      lmMountRibbon(hostId, fresh());
    }));
    const col = host.querySelector('[data-lm-collapse]');
    if (col) col.addEventListener('click', () => lmToggleRibbonCollapsed(hostId, fresh()));
    // On a narrow screen the button row scrolls sideways, with the same
    // edge fades and mouse-wheel scrolling as a flat ribbon. The row is new
    // on every remount, so its scroll position is carried over.
    const body = host.querySelector('.lm-rbody');
    if (body) {
      body.scrollLeft = host.__lmRibScroll || 0;
      body.addEventListener('scroll', () => { host.__lmRibScroll = body.scrollLeft; }, { passive: true });
      lmWatchRibbonOverflow(body);
    }
  } else {
    host.classList.remove('lm-ribbon-tabbed', 'collapsed');
    host.innerHTML = lmRibbonHTML(groups);
  }
  host.querySelectorAll('[data-lm-cmd]').forEach(btn => {
    const [key, idx] = btn.dataset.lmCmd.split(':');
    const g = groups.find(x => x.key === key);
    const item = g && g.items[Number(idx)];
    if (!item || !item.run) return;
    btn.addEventListener('click', () => { try { item.run(); } catch (e) { showToast(e.message, 'error'); } });
  });
  if (!host.classList.contains('lm-ribbon-tabbed')) lmWatchRibbonOverflow(host);
}

function lmToggleRibbonCollapsed(hostId, groups) {
  const prefs = lmRibbonPrefs();
  const mine = prefs[hostId] || {};
  prefs[hostId] = { tab: mine.tab, collapsed: !mine.collapsed };
  lmSaveRibbonPrefs(prefs);
  lmMountRibbon(hostId, groups);
}

// A ribbon wider than its workspace scrolls sideways. Fades mark the edge
// with more commands beyond it, and an ordinary vertical mouse wheel scrolls
// it, because a mouse without a sideways wheel could not otherwise reach the
// commands past the edge. Wired once per host: the host survives the
// re-mount every few seconds, its buttons do not.
function lmUpdateRibbonFade(host) {
  const max = host.scrollWidth - host.clientWidth;
  host.classList.toggle('fade-l', max > 1 && host.scrollLeft > 1);
  host.classList.toggle('fade-r', max > 1 && host.scrollLeft < max - 1);
}

function lmWatchRibbonOverflow(host) {
  if (!host.dataset.lmOverflowWired) {
    host.dataset.lmOverflowWired = '1';
    host.addEventListener('scroll', () => lmUpdateRibbonFade(host), { passive: true });
    host.addEventListener('wheel', e => {
      if (host.scrollWidth <= host.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      e.preventDefault();
      host.scrollLeft += e.deltaY;
    }, { passive: false });
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => lmUpdateRibbonFade(host)).observe(host);
  }
  lmUpdateRibbonFade(host);
}

const lmCall = (name, ...args) => () => {
  if (typeof window[name] !== 'function') { showToast('That command is not available on this screen', 'info'); return; }
  window[name](...args);
};

// ── Ribbon definitions, one per workspace ────────────────────────────────
function lmReportRibbon() {
  return [
    { key: 'edit', label: 'Report', tab: 'Home', items: [
      { label: 'New', icon: 'newdoc', run: lmCall('newReport') },
      { label: 'Save', icon: 'save', run: lmCall('openReportsModal') },
    ] },
    { key: 'ins', label: 'Insert', tab: 'Insert', items: [
      { label: 'Visual', icon: 'visual', run: lmCall('addReportVisual') },
      { label: 'Text box', icon: 'text', run: lmCall('addReportVisual', 'textbox') },
      { label: 'Image', icon: 'image', run: lmCall('addReportVisual', 'image') },
      { label: 'Shape', icon: 'shape', run: lmCall('addReportVisual', 'shape') },
      { label: 'Slicer', icon: 'slicer', run: lmCall('addReportVisual', 'slicer') },
      { label: 'New page', icon: 'newpage', run: lmCall('addReportPage') },
    ] },
    { key: 'data', label: 'Data', tab: 'Home', items: [
      { label: 'Fields', icon: 'fields', run: () => lmRevealPane('paneFields') },
      { label: 'Filters', icon: 'filter', run: () => lmRevealPane('paneFilters') },
      { label: 'Visualizations', icon: 'visual', run: () => lmRevealPane('paneViz') },
      { label: 'New measure', icon: 'sigma', run: lmCall('openMeasureModal') },
    ] },
    { key: 'view', label: 'Page view', tab: 'View', items: [
      { label: lmZoomModeLabel(), icon: 'zoom', run: () => lmZoomMenu(lmRibAnchor('report', 'view:0')) },
      { label: 'Grid', icon: 'grid', active: lmCanvasGrid, run: lmToggleCanvasGrid },
      { label: 'Align', icon: 'align', run: () => lmAlignMenu(lmRibAnchor('report', 'view:2')) },
      { label: 'Select', icon: 'select', run: lmSelectAllVisuals },
      { label: 'Bookmarks', icon: 'bookmark', run: lmBookmarksMenu },
      { label: 'Page size', icon: 'pagesize', title: 'Page size: ' + (typeof rptPageSizeLabel === 'function' ? rptPageSizeLabel(typeof currentPage === 'function' ? currentPage() : null) : ''), run: lmPageSizeMenu },
    ] },
    { key: 'act', label: 'Share', tab: 'Home', items: [
      { label: 'Refresh', icon: 'refresh', run: lmCall('refreshData') },
      { label: 'Export', icon: 'export', run: () => lmPopupMenu(lmRibAnchor('report', 'act:1'), [
        ['Excel — the data behind each visual', () => exportReportExcel()],
        ['PDF — every page as it looks', () => exportReportPDF()],
      ]) },
    ] },
  ];
}

// Canvas zoom. The report canvas is laid out in CSS pixels, so a zoom is a
// transform on the page element with the origin pinned top-left; visual
// coordinates are untouched, which is what keeps a zoomed drag correct.
// Canvas zoom lives in canvas-zoom.js — it needs the wrapper, the content
// extent and a resize listener, which is more than a ribbon entry should own.
// lmCanvasZoom, lmZoomLabel, lmZoomMenu and lmReapplyZoom come from there.

function lmModelRibbon() {
  return [
    { key: 'rel', label: 'Relationships', items: [
      { label: 'New relationship', icon: 'link', run: lmNewRelationship },
      { label: 'Autodetect', icon: 'wand', run: lmAutodetectRelationships },
    ] },
    { key: 'calc', label: 'Calculations', items: [
      { label: 'New measure', icon: 'sigma', run: lmCall('openMeasureModal') },
      { label: 'Calculated column', icon: 'column', run: lmCall('addCalculatedColumn') },
    ] },
    { key: 'lay', label: 'Layout', items: [
      { label: 'Auto layout', icon: 'layout', run: lmCall('autoArrangeModel') },
      { label: '', icon: 'zoomin', title: 'Zoom in', run: () => lmModelZoom(0.1) },
      { label: '', icon: 'zoomout', title: 'Zoom out', run: () => lmModelZoom(-0.1) },
      { label: 'Fit', icon: 'fit', run: lmCall('fitModelToView') },
    ] },
    { key: 'mdl', label: 'Model', items: [
      { label: 'Validate', icon: 'check', run: lmValidateModel },
      { label: 'Roles', icon: 'shield', run: lmCall('addModelRole') },
    ] },
  ];
}

function lmDataRibbon() {
  return [
    { key: 'tbl', label: 'Table', items: [
      { label: 'New column', icon: 'column', run: lmCall('addCalculatedColumn') },
      { label: 'New measure', icon: 'sigma', run: lmCall('openMeasureModal') },
    ] },
    { key: 'view', label: 'View', items: [
      { label: 'Filter', icon: 'filter', run: lmDataFilter },
      { label: 'Sort', icon: 'sort', run: lmDataSort },
    ] },
    { key: 'data', label: 'Data', items: [
      { label: 'Refresh', icon: 'refresh', run: lmCall('refreshData') },
      { label: 'Export', icon: 'export', run: lmCall('exportExcel') },
    ] },
  ];
}

function lmTransformRibbon() {
  const act = n => () => {
    if (typeof TRANSFORM_ACTIONS !== 'object' || !TRANSFORM_ACTIONS[n]) { showToast('That transform is not available', 'info'); return; }
    TRANSFORM_ACTIONS[n]();
  };
  return [
    { key: 'cols', label: 'Manage columns', items: [
      { label: 'Choose', icon: 'columns', run: act('Remove') },
      { label: 'Remove', icon: 'minus', run: act('Remove') },
    ] },
    { key: 'rows', label: 'Reduce rows', items: [
      { label: 'Keep top', icon: 'top', run: lmKeepTopRows },
      { label: 'Remove duplicates', icon: 'dedup', run: lmRemoveDuplicateRows },
    ] },
    { key: 'tf', label: 'Transform', items: [
      { label: 'Data type', icon: 'type', run: act('Change Type') },
      { label: 'Split column', icon: 'split', run: act('Split') },
      { label: 'Group by', icon: 'group', run: act('Group') },
    ] },
    { key: 'comb', label: 'Combine', items: [
      { label: 'Merge queries', icon: 'merge', run: act('MergeQueries') },
      { label: 'Append', icon: 'append', run: act('AppendQueries') },
    ] },
    { key: 'add', label: 'Add column', items: [
      { label: 'Custom column', icon: 'branch', run: act('AddColumn') },
      { label: 'Conditional', icon: 'branch', run: lmConditionalColumn },
    ] },
  ];
}

function lmSqlRibbon() {
  const mac = /Mac|iPhone|iPad/.test(navigator.platform || '');
  return [
    { key: 'run', label: 'Run', items: [
      { label: `Execute (${mac ? '⌘' : 'Ctrl'}⏎)`, icon: 'play', run: lmCall('runQuery') },
      { label: 'Explain plan', icon: 'plan', run: lmCall('explainQuery') },
    ] },
    { key: 'q', label: 'Query', items: [
      { label: 'Save as view', icon: 'save', run: lmCall('focusSaveAsView') },
      { label: 'Format', icon: 'code', run: lmFormatSql },
    ] },
    { key: 'res', label: 'Results', items: [
      { label: 'Filter', icon: 'filter', run: lmSqlResultFilter },
      { label: 'Sort', icon: 'sort', run: () => showToast('Click a result column header to sort by it', 'info') },
      { label: 'Export CSV', icon: 'export', run: lmSqlExportCsv },
      { label: 'Load to model', icon: 'db', run: lmCall('focusSaveAsView') },
    ] },
  ];
}

function lmExploreRibbon() {
  return [
    { key: 'an', label: 'Analysis', seg: true, items: ['trend', 'breakdown', 'contributors', 'compare', 'outliers'].map(k => ({
      label: k[0].toUpperCase() + k.slice(1),
      active: (typeof exploreMode !== 'undefined') && exploreMode === k,
      run: () => setExploreMode(k),
    })) },
    { key: 'act', label: 'Actions', items: [
      { label: 'Save as report', icon: 'save', run: () => exploreOpenAsReport(true) },
      { label: 'Share', icon: 'share', run: lmShareCurrent },
      { label: 'Export', icon: 'export', run: () => lmPopupMenu(document.querySelector('#exploreRibbon [data-lm-cmd="act:2"]'), [
        ['Excel — summary, trend, breakdown and rows', () => exploreExportExcel()],
        ['PDF — this page as it looks', () => exploreExportPDF()],
      ]) },
    ] },
  ];
}

// The ribbon buttons are identified by "group:index", which repeats across
// workspaces — every hidden workspace has its own "view:0". An unscoped
// lookup found the first one in the page, often a hidden one, so menus
// opened from it were placed at the top-left corner, off their button.
function lmRibAnchor(ws, cmd) {
  return document.querySelector(`#lmRibbon-${ws} [data-lm-cmd="${cmd}"]`)
    || document.querySelector(`[data-lm-cmd="${cmd}"]`);
}

// ── Command implementations that had no home before ──────────────────────
// Grid on also means snap on: visuals moved or resized on the canvas land on
// the same 20px lines the grid draws (see lmSnap in report-canvas-ui.js). The
// choice is remembered per browser, so turning it off sticks across reloads.
const LM_GRID_KEY = 'lmCanvasGrid';
let lmCanvasGrid = (() => {
  try { return localStorage.getItem(LM_GRID_KEY) !== 'off'; } catch (e) { return true; }
})();

function lmApplyCanvasGrid() {
  document.body.classList.toggle('lm-nogrid', !lmCanvasGrid);
}

function lmToggleCanvasGrid() {
  lmCanvasGrid = !lmCanvasGrid;
  try { localStorage.setItem(LM_GRID_KEY, lmCanvasGrid ? 'on' : 'off'); } catch (e) { /* preference only */ }
  lmApplyCanvasGrid();
  lmRefreshChrome();
  showToast(lmCanvasGrid ? 'Grid and snap on' : 'Grid and snap off', 'info');
}
if (typeof document !== 'undefined') {
  if (document.body) lmApplyCanvasGrid();
  else document.addEventListener('DOMContentLoaded', lmApplyCanvasGrid);
}

function lmFocusPanel(selector, label) {
  const el = document.querySelector(selector);
  if (!el) { showToast(label + ' panel is not open on this screen', 'info'); return; }
  el.classList.add('open');
  el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  el.animate([{ outlineOffset: '-2px', outline: '2px solid var(--accent)' }, { outlineOffset: '-2px', outline: '2px solid transparent' }], { duration: 900 });
}

function lmSelectAllVisuals() {
  if (typeof currentPage !== 'function' || typeof selectedVisualIds === 'undefined') { showToast('Nothing to select here', 'info'); return; }
  const page = currentPage();
  if (!page || !page.visuals.length) { showToast('This page has no visuals yet', 'info'); return; }
  selectedVisualIds = page.visuals.map(v => v.id);
  if (typeof renderReportCanvas === 'function') renderReportCanvas();
  if (typeof renderPropertiesPanel === 'function') renderPropertiesPanel();
  showToast(`Selected ${selectedVisualIds.length} visuals`, 'ok');
}

function lmAlignMenu(anchor) {
  if (typeof selectedVisualIds === 'undefined' || selectedVisualIds.length < 2) {
    showToast('Select two or more visuals to align them', 'info'); return;
  }
  lmPopupMenu(anchor, [
    ['Align left', () => alignSelectedVisuals('left')],
    ['Align center', () => alignSelectedVisuals('centerH')],
    ['Align right', () => alignSelectedVisuals('right')],
    ['Align top', () => alignSelectedVisuals('top')],
    ['Align middle', () => alignSelectedVisuals('centerV')],
    ['Align bottom', () => alignSelectedVisuals('bottom')],
    ['Distribute horizontally', () => distributeSelectedVisuals('horizontal')],
    ['Distribute vertically', () => distributeSelectedVisuals('vertical')],
  ]);
}

// Bookmarks — a named capture of the current page's filter state, which is
// exactly what the underlying reportFilters/visualFilters objects are. Kept
// in the report snapshot so they survive a save.
let lmBookmarks = [];

// Page size, as in Power BI's Canvas settings. Presets, plus a custom size.
function lmPageSizeMenu() {
  const page = typeof currentPage === 'function' ? currentPage() : null;
  if (!page) return;
  const anchor = lmRibAnchor('report', 'view:5');
  const cur = page.size;
  const items = LM_PAGE_SIZES.map(p => [
    (cur && cur.w === p.w && cur.h === p.h ? '\u2713 ' : '\u2003') + p.label,
    () => setReportPageSize(p.w, p.h),
  ]);
  items.push([(cur && !LM_PAGE_SIZES.some(p => p.w === cur.w && p.h === cur.h) ? '\u2713 ' : '\u2003') + 'Custom size\u2026', () => {
    const now = rptPageSize(page);
    const ans = prompt('Page size in pixels, width \u00d7 height', now.w + ' x ' + now.h);
    if (!ans) return;
    const m = ans.match(/(\d+)\s*[x\u00d7*, ]\s*(\d+)/i);
    if (!m) { showToast('Type the size as width x height, for example 1280 x 720', 'warn'); return; }
    setReportPageSize(Number(m[1]), Number(m[2]));
  }]);
  lmPopupMenu(anchor, items);
}

function lmBookmarksMenu() {
  const anchor = lmRibAnchor('report', 'view:4');
  const items = [['+ Add bookmark from current filters', lmAddBookmark]];
  lmBookmarks.forEach((b, i) => items.push([b.name, () => lmApplyBookmark(i), () => lmRemoveBookmark(i)]));
  if (!lmBookmarks.length) items.push(['No bookmarks yet', null]);
  lmPopupMenu(anchor, items);
}

// Filter state is { field: Set(values) } (visual filters one level deeper,
// per visual). A Set does not survive JSON: it becomes {}, so bookmarks used
// to capture no filters at all, and applying one handed the filter code {}
// where it calls .has(), which threw. Stored as arrays, rebuilt as Sets.
const lmFieldsOut = f => Object.fromEntries(Object.entries(f || {})
  .map(([k, v]) => [k, [...(v instanceof Set ? v : Array.isArray(v) ? v : [])].map(String)]));
const lmFieldsIn = f => Object.fromEntries(Object.entries(f || {})
  .map(([k, v]) => [k, new Set((Array.isArray(v) ? v : []).map(String))]));
const lmPerVisual = (f, fn) => Object.fromEntries(Object.entries(f || {}).map(([vid, fields]) => [vid, fn(fields)]));

function lmAddBookmark() {
  const name = prompt('Name this bookmark', 'View ' + (lmBookmarks.length + 1));
  if (!name) return;
  lmBookmarks.push({
    name,
    reportFilters: lmFieldsOut(typeof reportFilters !== 'undefined' ? reportFilters : {}),
    visualFilters: lmPerVisual(typeof visualFilters !== 'undefined' ? visualFilters : {}, lmFieldsOut),
    pageId: typeof currentPageId !== 'undefined' ? currentPageId : null,
  });
  showToast(`Bookmarked "${name}"`, 'ok');
}

// Removing is an ordinary unsaved change to the report: not saving undoes it.
function lmRemoveBookmark(i) {
  const b = lmBookmarks[i];
  if (!b) return;
  lmBookmarks = lmBookmarks.filter((_, k) => k !== i);
  showToast(`Removed bookmark "${b.name}"`, 'info');
}

function lmApplyBookmark(i) {
  const b = lmBookmarks[i];
  if (!b) return;
  if (typeof reportFilters !== 'undefined') reportFilters = lmFieldsIn(b.reportFilters);
  if (typeof visualFilters !== 'undefined') {
    visualFilters = lmPerVisual(b.visualFilters, lmFieldsIn);
    if (!visualFilters.main) visualFilters.main = {};
  }
  if (b.pageId && typeof currentPageId !== 'undefined') currentPageId = b.pageId;
  if (typeof renderAllViews === 'function') renderAllViews();
  if (typeof renderPageFilterChips === 'function') renderPageFilterChips();
  showToast(`Applied "${b.name}"`, 'ok');
}

function lmPopupMenu(anchor, items) {
  document.querySelectorAll('.lm-popup').forEach(m => m.remove());
  const menu = document.createElement('div');
  menu.className = 'lm-popup';
  const r = anchor ? anchor.getBoundingClientRect() : { left: 200, bottom: 100 };
  menu.style.cssText = `position:fixed;left:${r.left}px;top:${r.bottom + 5}px;z-index:500;background:var(--lm-surface);
    border:1px solid var(--border);border-radius:var(--radius);box-shadow:var(--shadow-float);padding:4px;min-width:200px;`;
  // Each item is [label, onClick] or [label, onClick, onRemove]; with
  // onRemove the row gets a remove button beside it (used by Bookmarks).
  items.forEach(([label, fn, onRemove]) => {
    const b = document.createElement('button');
    b.textContent = label;
    b.disabled = !fn;
    b.style.cssText = `display:block;width:100%;text-align:left;padding:6px 9px;background:transparent;border:none;
      font-family:inherit;font-size:12.5px;color:var(--text);border-radius:var(--radius);cursor:${fn ? 'pointer' : 'default'};opacity:${fn ? 1 : .55};`;
    b.addEventListener('mouseenter', () => { if (fn) b.style.background = 'var(--surface2)'; });
    b.addEventListener('mouseleave', () => { b.style.background = 'transparent'; });
    if (fn) b.addEventListener('click', () => { menu.remove(); fn(); });
    if (!onRemove) { menu.appendChild(b); return; }
    const row = document.createElement('div');
    row.className = 'lm-popup-row';
    row.style.cssText = 'display:flex;align-items:center;gap:2px;';
    b.style.flex = '1';
    const x = document.createElement('button');
    x.className = 'lm-popup-remove';
    x.type = 'button';
    x.title = `Remove "${label}"`;
    x.setAttribute('aria-label', `Remove ${label}`);
    x.innerHTML = icon('x', { size: 12 });
    x.style.cssText = `flex:none;width:26px;height:26px;display:inline-flex;align-items:center;justify-content:center;
      background:transparent;border:none;color:var(--muted);border-radius:var(--radius);cursor:pointer;`;
    x.addEventListener('mouseenter', () => { x.style.background = 'var(--surface2)'; x.style.color = 'var(--text)'; });
    x.addEventListener('mouseleave', () => { x.style.background = 'transparent'; x.style.color = 'var(--muted)'; });
    x.addEventListener('click', e => { e.stopPropagation(); menu.remove(); onRemove(); });
    row.appendChild(b); row.appendChild(x);
    menu.appendChild(row);
  });
  document.body.appendChild(menu);
  // Keep it on screen. The Export button sits at the right end of the
  // ribbon, and a 200px menu opened from its left edge ran off the window,
  // leaving the options half visible or unreachable.
  const mr = menu.getBoundingClientRect();
  const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
  if (mr.right > vw - 8) menu.style.left = Math.max(8, (anchor ? r.right : vw) - mr.width) + 'px';
  if (mr.bottom > vh - 8) menu.style.top = Math.max(8, r.top - mr.height - 5) + 'px';
  setTimeout(() => document.addEventListener('click', function h(e) {
    if (!menu.contains(e.target)) { menu.remove(); document.removeEventListener('click', h); }
  }), 0);
}

function lmNewRelationship() {
  if (typeof modelCards === 'undefined' || modelCards.length < 2) {
    showToast('Add at least two tables to the model canvas first', 'info'); return;
  }
  // The real dialog: pick both tables and columns. It used to live only on a
  // second "New relationship" button on the canvas, which duplicated this
  // ribbon command; the ribbon only showed a hint.
  if (typeof startNewRelationshipFlow === 'function') { startNewRelationshipFlow(); return; }
  showToast('Drag a column from one table card onto a column in another to create the relationship', 'info');
  const canvas = document.querySelector('.mdl-canvas');
  if (canvas) canvas.animate([{ outline: '2px solid var(--accent)' }, { outline: '2px solid transparent' }], { duration: 1100 });
}

async function lmAutodetectRelationships() {
  if (typeof autoRelate !== 'function' || typeof modelCards === 'undefined') { showToast('Model canvas not ready', 'info'); return; }
  if (!modelCards.length) { showToast('Add tables to the model canvas first', 'info'); return; }
  const before = (typeof relationships !== 'undefined' ? relationships.length : 0);
  let tried = 0;
  const canvasTables = new Set(modelCards.map(card => card.table));

  // SQL Server knows the exact key even when the two column names differ.
  // Use those constraints before falling back to the existing name matcher.
  try {
    const { relationships: discovered = [] } = await fetchApi('/api/metadata/relationships');
      // SQL Server reports one row per column in a foreign key. Keep all
      // columns from the same constraint together so composite keys remain
      // an ANDed set of join clauses in the model.
      const constraints = new Map();
      for (const rel of discovered) {
        const key = rel.name || `${rel.from && rel.from.table}:${rel.from && rel.from.column}->${rel.to && rel.to.table}:${rel.to && rel.to.column}`;
        if (!constraints.has(key)) constraints.set(key, { ...rel, clauses: [] });
        constraints.get(key).clauses.push({ fromCol: rel.from.column, toCol: rel.to.column });
      }
      for (const rel of constraints.values()) {
      const fromTable = rel.from && rel.from.table;
      const toTable = rel.to && rel.to.table;
      if (!canvasTables.has(fromTable) || !canvasTables.has(toTable)) continue;
      const pairExists = relationships.some(existing =>
        (existing.fromTable === fromTable && existing.toTable === toTable)
        || (existing.fromTable === toTable && existing.toTable === fromTable));
      if (pairExists) continue;
      relationships.push({
        id: 'rel' + (relSeq++), fromTable, toTable,
          clauses: rel.clauses,
        type: 'left', active: true,
      });
    }
  } catch (e) {
    // Name-based detection remains available when the server has no SQL
    // metadata backend (sample mode, older deployments, or local accounts).
  }

  for (let i = 0; i < modelCards.length; i++) {
    for (let j = i + 1; j < modelCards.length; j++) {
      tried++;
      const a = modelCards[i].table, b = modelCards[j].table;
      const linked = relationships.some(rel =>
        (rel.fromTable === a && rel.toTable === b)
        || (rel.fromTable === b && rel.toTable === a));
      if (!linked) {
        try { autoRelate(a, b); } catch (e) { /* pair has no obvious key */ }
      }
    }
  }
  const added = (typeof relationships !== 'undefined' ? relationships.length : 0) - before;
  if (added) {
    renderModelCanvas();
    renderJoinEditor();
    populateTableSelect();
    invalidateAndRefresh();
  }
  showToast(added
    ? `Autodetect added ${added} relationship${added === 1 ? '' : 's'} from ${tried} table pairs`
    : `Checked ${tried} table pairs — no new matching keys found`, added ? 'ok' : 'info');
}

function lmModelZoom(delta) {
  if (typeof setModelZoom !== 'function') return;
  const cur = (typeof modelZoom !== 'undefined') ? modelZoom : 1;
  setModelZoom(Math.min(2, Math.max(0.4, cur + delta)));
}

async function lmValidateModel() {
  if (typeof validateModel !== 'function') { showToast('Validation is not available', 'info'); return; }
  await validateModel();
  const chip = document.getElementById('lmModelValidChip');
  if (chip) {
    const t = new Date();
    chip.className = 'lm-chip ok';
    chip.textContent = 'Validated ' + String(t.getHours()).padStart(2, '0') + ':' + String(t.getMinutes()).padStart(2, '0');
  }
}

function lmDataFilter() {
  const first = document.querySelector('#dataViewWrap th[data-col], #dataViewWrap .dv-col-head');
  if (typeof openColumnFilterPicker === 'function' && first && first.dataset.col) {
    openColumnFilterPicker(first.dataset.col, first); return;
  }
  showToast('Click the filter icon in a column header to filter it', 'info');
}

function lmDataSort() {
  showToast('Click a column header in the preview to sort by it', 'info');
}

function lmKeepTopRows() {
  if (typeof addTransformStep !== 'function') { showToast('Open the Transform workspace first', 'info'); return; }
  const n = parseInt(prompt('Keep how many rows from the top?', '1000') || '', 10);
  if (!n || n < 1) return;
  addTransformStep('keepTop', { n });
}

function lmRemoveDuplicateRows() {
  if (typeof addTransformStep !== 'function') { showToast('Open the Transform workspace first', 'info'); return; }
  // Empty cols means "every column must match", which is the Power Query
  // default and the safe one — narrowing it silently would drop rows that
  // differ in a column the person did not consider.
  addTransformStep('removeDuplicates', { cols: [] });
}

function lmConditionalColumn() {
  if (typeof TRANSFORM_ACTIONS === 'object' && TRANSFORM_ACTIONS.AddColumn) {
    TRANSFORM_ACTIONS.AddColumn();
    showToast('Use an if/then expression, e.g. [Qty] > 10 ? "Bulk" : "Standard"', 'info');
    return;
  }
  showToast('Custom column is not available on this screen', 'info');
}

// Minimal, predictable SQL formatter: newline before the major clauses,
// indent the select list. It never rewrites the query's meaning.
function lmFormatSql() {
  const ed = document.getElementById('qEditor');
  if (!ed || !ed.value.trim()) { showToast('Nothing to format', 'info'); return; }
  const KW = ['SELECT', 'FROM', 'WHERE', 'GROUP BY', 'HAVING', 'ORDER BY', 'INNER JOIN', 'LEFT JOIN', 'RIGHT JOIN', 'FULL JOIN', 'JOIN', 'UNION ALL', 'UNION', 'WITH'];
  let sql = ed.value.replace(/\s+/g, ' ').trim();
  KW.forEach(k => {
    sql = sql.replace(new RegExp('\\s' + k.replace(' ', '\\s+') + '\\s', 'gi'), '\n' + k + ' ');
  });
  sql = sql.replace(/^\s*select\s/i, 'SELECT ');
  sql = sql.split('\n').map(l => l.trim()).join('\n');
  sql = sql.replace(/,\s*/g, ',\n    ');
  ed.value = sql;
  showToast('Formatted', 'ok');
}

function lmSqlResultFilter() {
  const box = document.getElementById('lmSqlResultFilter');
  if (!box) { showToast('Run a query first', 'info'); return; }
  box.style.display = box.style.display === 'none' ? '' : 'none';
  if (box.style.display !== 'none') box.querySelector('input').focus();
}

function lmSqlExportCsv() {
  const rows = (typeof lastQueryResult !== 'undefined' && lastQueryResult) ? lastQueryResult.rows : null;
  if (!rows || !rows.length) { showToast('Run a query first', 'info'); return; }
  const cols = Object.keys(rows[0]);
  const esc = v => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const csv = [cols.join(',')].concat(rows.map(r => cols.map(c => esc(r[c])).join(','))).join('\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
  const a = document.createElement('a');
  a.href = url; a.download = 'query-results.csv';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast(`Exported ${rows.length} rows`, 'ok');
}

function lmShareCurrent() {
  const url = location.origin + location.pathname;
  if (navigator.clipboard) {
    navigator.clipboard.writeText(url).then(
      () => showToast('Link copied. Publish the report so others see this version.', 'ok'),
      () => showToast(url, 'info'));
  } else showToast(url, 'info');
}

// ── Page heads ───────────────────────────────────────────────────────────
// Injected once as the first child of each workspace, then refreshed on a
// timer so the counts stay honest as the model changes underneath.
const LM_PAGEHEADS = [
  { wrap: 'pivotViewWrap', ribbon: lmReportRibbon, id: 'report' },
  { wrap: 'modelViewWrap', ribbon: lmModelRibbon, id: 'model' },
  { wrap: 'dataViewWrap', ribbon: lmDataRibbon, id: 'data' },
  { wrap: 'calcViewWrap', ribbon: lmTransformRibbon, id: 'transform' },
  { wrap: 'queryViewWrap', ribbon: lmSqlRibbon, id: 'sql' },
  { wrap: 'dashViewWrap', ribbon: null, id: 'dashboard' },
  { wrap: 'reportViewWrap', ribbon: null, id: 'layout' },
];

function lmInstallChrome() {
  LM_PAGEHEADS.forEach(p => {
    const wrap = document.getElementById(p.wrap);
    if (!wrap || wrap.querySelector(':scope > .lm-pagehead')) return;
    const head = document.createElement('div');
    head.className = 'lm-pagehead';
    head.innerHTML = `<h1 id="lmHead-${p.id}"></h1><span class="sub" id="lmSub-${p.id}"></span>
      <div class="right" id="lmHeadRight-${p.id}"></div>`;
    wrap.insertBefore(head, wrap.firstChild);
    if (p.ribbon) {
      const rib = document.createElement('div');
      rib.className = 'lm-ribbon';
      rib.id = 'lmRibbon-' + p.id;
      wrap.insertBefore(rib, head.nextSibling);
    }
  });
  lmRefreshChrome();
}

function lmTableLabel(key) {
  const t = (typeof availableTables !== 'undefined' ? availableTables : []).find(x => x.key === key);
  return t ? t.label : (key || '—');
}

function lmNowHHMM() {
  const t = new Date();
  return String(t.getHours()).padStart(2, '0') + ':' + String(t.getMinutes()).padStart(2, '0');
}

// The page heads (title, subtitle, right-hand chips) and the ribbons are
// refreshed separately. Heads are cheap text and follow the data on every
// render (see lmWatchHeadTriggers below); ribbons are re-mounted, which is
// heavier, so they stay on the 3-second timer with the time-based text.
function lmRefreshChrome() {
  lmRefreshHeads();
  lmRemountRibbons();
}

// Prefix for a subtitle: the table's label, or nothing if no table is known
// yet. lmTableLabel() falls back to "—", which put "— —" in the subtitles.
function lmTablePrefix(key) {
  return key ? lmTableLabel(key) + ' \u2014 ' : '';
}

function lmRefreshHeads() {
  const set = (id, txt) => { const el = document.getElementById(id); if (el) el.textContent = txt; };
  const html = (id, s) => { const el = document.getElementById(id); if (el) el.innerHTML = s; };

  const table = typeof currentTable !== 'undefined' ? currentTable : null;
  const rowCount = (typeof rawData !== 'undefined' && Array.isArray(rawData)) ? rawData.length : 0;
  const rels = (typeof relationships !== 'undefined' ? relationships.length : 0);
  const meas = ((typeof measures !== 'undefined' ? measures.length : 0) + (typeof savedCalcs !== 'undefined' ? savedCalcs.length : 0));
  const tables = (typeof availableTables !== 'undefined' ? availableTables.length : 0);

  // Report
  const pages = (typeof reportPages !== 'undefined' ? reportPages : []);
  const pageIdx = pages.findIndex(p => p.id === (typeof currentPageId !== 'undefined' ? currentPageId : null));
  set('lmHead-report', (typeof currentReportName !== 'undefined' && currentReportName) ? currentReportName : 'Untitled report');
  set('lmSub-report', pages.length
    ? `Page ${(pageIdx < 0 ? 0 : pageIdx) + 1} of ${pages.length}${table ? ' \u00b7 ' + lmTableLabel(table) + ' model' : ''}`
    : (table ? `${lmTableLabel(table)} model` : ''));
  const editing = (typeof reportEditMode === 'undefined') || reportEditMode !== false;
  html('lmHeadRight-report',
    `<div class="lm-seg" id="lmReportModeSeg">
       <button data-mode="edit" class="${editing ? 'active' : ''}">Edit</button>
       <button data-mode="view" class="${editing ? '' : 'active'}">View</button>
     </div>
     <span class="lm-chip">${lmCanvasGrid ? 'Snap on' : 'Snap off'} · ${lmZoomModeLabel()}</span>`);
  const seg = document.getElementById('lmReportModeSeg');
  if (seg) seg.querySelectorAll('button').forEach(b => b.addEventListener('click', () => {
    if (typeof setReportMode === 'function') setReportMode(b.dataset.mode);
    lmRefreshChrome();
  }));

  // Model
  // Tables in the model are the ones on the canvas, the same count as the
  // Model status bar; the catalogue size said "5 tables" beside "2 tables".
  const inModel = (typeof modelCards !== 'undefined' ? modelCards.length : 0);
  const shape = !inModel ? 'no tables added yet'
    : rels >= inModel - 1 && inModel > 2 ? 'star schema' : (rels ? 'related tables' : 'no relationships yet');
  set('lmHead-model', 'Model');
  set('lmSub-model', `${shape[0].toUpperCase() + shape.slice(1)} \u00b7 ${inModel} table${inModel === 1 ? '' : 's'} \u00b7 ${rels} relationship${rels === 1 ? '' : 's'} \u00b7 ${meas} measure${meas === 1 ? '' : 's'}`);
  if (!document.getElementById('lmModelValidChip')) {
    html('lmHeadRight-model', '<span class="lm-chip" id="lmModelValidChip">Not validated</span>');
  }

  // Data
  set('lmHead-data', 'Data');
  // The table Data is previewing, which need not be the app's active table.
  // This read rawData, so previewing Holdings said "Fund Performance — 180
  // rows". While a table loads there is nothing to count yet; say so.
  const dvKey = (typeof dataViewSelectedTable !== 'undefined' && dataViewSelectedTable) || null;
  const dvRows = (typeof dataViewTableData !== 'undefined' && dataViewTableData && Array.isArray(dataViewTableData.rows))
    ? dataViewTableData.rows.length : null;
  if (dvKey && dvRows === null) {
    set('lmSub-data', `${lmTablePrefix(dvKey)}loading\u2026`);
  } else {
    const n = dvKey ? dvRows : rowCount;
    const profiled = Math.min(1000, n);
    set('lmSub-data', `${lmTablePrefix(dvKey || table)}${n.toLocaleString()} rows \u00b7 profiled on ${profiled.toLocaleString()}-row sample`);
  }
  const direct = (typeof dataSourceMeta !== 'undefined' && dataSourceMeta.sqlConnected);
  html('lmHeadRight-data', `<span class="lm-chip">${direct ? 'DirectQuery' : 'Import'} · refreshed ${typeof lastRefreshAt !== 'undefined' ? timeAgoLabel(lastRefreshAt) : '—'}</span>`);

  // Transform
  const q = (typeof currentTransformQuery === 'function') ? currentTransformQuery() : null;
  const steps = q && Array.isArray(q.steps) ? q.steps.length : 0;
  const qname = q ? q.name : (table ? lmTableLabel(table) : 'No query selected');
  set('lmHead-transform', 'Transform');
  set('lmSub-transform', `${qname} — ${steps} applied step${steps === 1 ? '' : 's'}, preview refreshed ${lmNowHHMM()}`);

  // SQL
  const meta = (typeof dataSourceMeta !== 'undefined') ? dataSourceMeta : {};
  set('lmHead-sql', 'SQL');
  // A server name alone is not a connection: DB_SERVER defaults to localhost
  // even in sample mode, which read "localhost / — — Import".
  set('lmSub-sql', meta.server && meta.database
    ? `${meta.server} / ${meta.database} \u00b7 ${meta.sqlConnected ? 'DirectQuery' : 'Import'}`
    : 'Sample data \u00b7 no SQL Server connected');
  html('lmHeadRight-sql', meta.sqlConnected
    ? '<span class="lm-chip ok">Connected</span>'
    : '<span class="lm-chip warn">Sample mode</span>');

  // Dashboard / Layout
  const tiles = (typeof dashTiles !== 'undefined' ? dashTiles.length : 0);
  set('lmHead-dashboard', 'Dashboard');
  set('lmSub-dashboard', `${tiles} tile${tiles === 1 ? '' : 's'}${table ? ' \u00b7 ' + lmTableLabel(table) : ''}`);
  set('lmHead-layout', 'Paginated layout');
  set('lmSub-layout', `${(typeof rbRows !== 'undefined' ? rbRows.length : 0)} rows · ${(typeof rbColumns !== 'undefined' ? rbColumns.length : 0)} columns`);

}

// Ribbons are re-mounted rather than patched, because several of their
// buttons show state (Edit/View, Grid on/off, the Explore mode).
function lmRemountRibbons() {
  LM_PAGEHEADS.forEach(p => { if (p.ribbon) lmMountRibbon('lmRibbon-' + p.id, p.ribbon(), p.ribbon); });
  if (document.getElementById('exploreRibbon')) lmMountRibbon('exploreRibbon', lmExploreRibbon());
}

/* Heads follow the data. They were refreshed only by the 3-second timer, so
   after anything changed they could be stale for up to 3 seconds: "0 rows ·
   profiled on 0-row sample" with 180 rows on screen, "0 tables" with two on
   the Model canvas. Each render function below changes something a head
   describes; once the page has loaded, each is wrapped to schedule a head
   refresh, coalesced to one per frame. Wrapping here, in one list, keeps
   the shell's concern out of every workspace file. A function that is not
   defined on this page is skipped. */
const LM_HEAD_TRIGGERS = [
  'renderAllViews', 'renderReportCanvas', 'renderModelCanvas', 'renderDataPreview',
  'renderTransformAll', 'renderAppliedSteps', 'renderDashboard', 'renderRbPreview', 'lmGoto',
];
let lmHeadsQueued = false;
function lmScheduleHeads() {
  if (lmHeadsQueued) return;
  lmHeadsQueued = true;
  requestAnimationFrame(() => { lmHeadsQueued = false; lmRefreshHeads(); });
}
function lmWatchHeadTriggers() {
  LM_HEAD_TRIGGERS.forEach(name => {
    const orig = window[name];
    if (typeof orig !== 'function' || orig.__lmHeadsWrapped) return;
    const wrapped = function () {
      const out = orig.apply(this, arguments);
      lmScheduleHeads();
      if (out && typeof out.then === 'function') out.then(lmScheduleHeads, () => {});
      return out;
    };
    wrapped.__lmHeadsWrapped = true;
    window[name] = wrapped;
  });
}

document.addEventListener('DOMContentLoaded', () => {
  lmInstallChrome();
  // After every script's own DOMContentLoaded work, so all the functions in
  // LM_HEAD_TRIGGERS exist; a load listener runs after those.
  window.addEventListener('load', lmWatchHeadTriggers);
  setInterval(lmRefreshChrome, 3000);
});

// Ctrl+F1 collapses / shows the Report ribbon, as in Power BI.
document.addEventListener('keydown', e => {
  if (!(e.ctrlKey && e.key === 'F1')) return;
  if (typeof lmCurrentView === 'undefined' || lmCurrentView !== 'report') return;
  e.preventDefault();
  lmToggleRibbonCollapsed('lmRibbon-report', lmReportRibbon());
});
