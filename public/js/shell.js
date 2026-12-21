// ── Shell components: WorkspaceHeader, UserMenu, StatusIndicator ──────────
// These render/update the pieces of the header that change with context
// (which workspace you're in, which table is loaded, whether there are
// unsaved changes) — kept in one module so the shell's behavior isn't
// scattered across whichever file happened to trigger a change.

const WORKSPACE_TITLES = {
  pivot: 'Report', model: 'Model', data: 'Data', query: 'SQL',
  calc: 'Transform', dash: 'Dashboard', report: 'Layout',
};

// WorkspaceHeader — current workspace name + current table, updated on
// every view switch and every table change rather than left static.
function updateWorkspaceTitle(view) {
  const el = document.getElementById('workspaceTitle');
  if (el) el.textContent = WORKSPACE_TITLES[view] || view;
}

function updateHeaderSubtitle() {
  const el = document.getElementById('headerSubtitle');
  if (!el) return;
  const meta = (typeof availableTables !== 'undefined' ? availableTables : []).find(t => t.key === currentTable);
  el.textContent = meta ? meta.label : '';
}

// StatusIndicator — save state, reusing the same hasUnsavedChanges() the
// Reports button's dot already tracks, just surfaced as a labelled
// indicator instead of a bare dot so it reads the same way the refresh
// status next to it does.
// A toast fades; the fact that you are looking at part of a table does not.
// This stays in the header for as long as it is true.
function updateTruncationIndicator() {
  const el = document.getElementById('truncationWarning');
  if (!el) return;
  if (typeof rawDataTruncation === 'undefined' || !rawDataTruncation) { el.style.display = 'none'; return; }
  el.style.display = '';
  el.innerHTML = `<span class="status-dot pending"></span>${rawDataTruncation.returned.toLocaleString()} of ${rawDataTruncation.total.toLocaleString()} rows`;
  el.title = 'This table was capped to keep the browser responsive. Anything computed '
    + 'in the browser covers only the loaded rows. Aggregates pushed to SQL cover the whole table.';
}

function updateSaveStatusIndicator() {
  const el = document.getElementById('saveStatusIndicator');
  if (!el || typeof hasUnsavedChanges !== 'function') return;
  const dirty = hasUnsavedChanges();
  el.innerHTML = dirty
    ? '<span class="status-dot pending"></span>Unsaved'
    : '<span class="status-dot ok"></span>Saved';
}

// UserMenu — a real dropdown instead of everything sitting permanently
// visible in the header. Closes on outside click or Escape, matching
// standard menu behavior.
function initUserMenu() {
  const trigger = document.getElementById('userMenuTrigger');
  const dropdown = document.getElementById('userMenuDropdown');
  if (!trigger || !dropdown) return;

  const close = () => { dropdown.style.display = 'none'; };
  const toggle = e => {
    e.stopPropagation();
    dropdown.style.display = dropdown.style.display === 'none' ? 'block' : 'none';
  };
  trigger.addEventListener('click', toggle);
  document.addEventListener('click', e => {
    if (dropdown.style.display !== 'none' && !dropdown.contains(e.target) && e.target !== trigger) close();
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });

  // Menu items that act (upload, data sources, logout) should close the
  // menu behind them rather than leave it hanging open over the result.
  dropdown.querySelectorAll('.user-menu-item').forEach(item => {
    item.addEventListener('click', close);
  });
}

document.addEventListener('DOMContentLoaded', () => {
  initUserMenu();
  updateWorkspaceTitle('pivot'); // matches the .view-tab.active default in the markup
  setInterval(updateSaveStatusIndicator, 4000);
  setInterval(updateTruncationIndicator, 2000);
  initResponsiveDrawers();
});

// ── Responsive drawers (below 1280px) ───────────────────────────────────
// One generic mechanism shared by every workspace's secondary panel,
// rather than six one-off implementations — a panel toggle button per
// workspace's main area, a shared backdrop, and a resize listener that
// switches drawer mode on/off as the viewport crosses 1280px.
const DRAWER_PANELS = [
  { selector: '.sidebar', side: 'left', label: 'Fields' },
  { selector: '.model-side', side: 'left', label: 'Tables' },
  { selector: '.calc-sidebar', side: 'left', label: 'Fields' },
  { selector: '.viz-pane', side: 'right', label: 'Format' },
  // The Report workspace's whole right rail — Filters, Visualizations and
  // Fields together — is one drawer. Below drawer width the three panes
  // stack inside it rather than sitting side by side.
  { selector: '.pbi-rail', side: 'right', label: 'Filters, visuals and fields' },
  { selector: '.dash-side', side: 'right', label: 'Properties' },
  { selector: '.rb-sidebar', side: 'right', label: 'Fields' },
];

function closeAllDrawers() {
  DRAWER_PANELS.forEach(p => {
    document.querySelectorAll(p.selector).forEach(el => el.classList.remove('open'));
  });
  const backdrop = document.getElementById('drawerBackdrop');
  if (backdrop) backdrop.classList.remove('open');
}

function togglePanelDrawer(selector) {
  const panels = document.querySelectorAll(selector);
  if (!panels.length) return;
  // Only one of any duplicated-class panel is ever actually visible at a
  // time (the other belongs to a hidden view-page) — toggling all matching
  // instances is harmless for the hidden one and correct for the visible.
  const willOpen = ![...panels].some(el => el.classList.contains('open'));
  closeAllDrawers();
  if (willOpen) {
    panels.forEach(el => el.classList.add('open'));
    const backdrop = document.getElementById('drawerBackdrop');
    if (backdrop) backdrop.classList.add('open');
  }
}

function initResponsiveDrawers() {
  if (!document.getElementById('drawerBackdrop')) {
    const backdrop = document.createElement('div');
    backdrop.id = 'drawerBackdrop';
    backdrop.className = 'drawer-backdrop';
    backdrop.addEventListener('click', closeAllDrawers);
    document.body.appendChild(backdrop);
  }

  // A toggle button is injected once per panel INSTANCE that exists in the
  // DOM (there can be more than one sharing a class — .model-side is reused
  // by both the Model and Data workspaces), placed as the first child of
  // its own <main> sibling so each gets its own working toggle rather than
  // only whichever instance querySelector happened to find first.
  DRAWER_PANELS.forEach(p => {
    document.querySelectorAll(p.selector).forEach(panel => {
      if (!panel.parentElement) return;
      const main = [...panel.parentElement.children].find(c => c !== panel && c.tagName === 'MAIN');
      if (!main || main.querySelector('.panel-toggle-btn[data-for="' + p.selector + '"]')) return;
      const btn = document.createElement('button');
      btn.className = 'panel-toggle-btn';
      btn.dataset.for = p.selector;
      btn.title = p.label;
      btn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:14px;height:14px;"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/></svg>';
      btn.addEventListener('click', () => togglePanelDrawer(p.selector));
      main.insertBefore(btn, main.firstChild);
    });
  });

  const applyMode = () => {
    const drawerMode = window.innerWidth <= 1279;
    document.body.classList.toggle('drawer-mode', drawerMode);
    if (!drawerMode) closeAllDrawers();
  };
  window.addEventListener('resize', applyMode);
  applyMode();
}

/* ── Properties panels that become drawers below 1280px ──────────────────
   Model's properties panel and Data's column panel are the same component
   (.mdl-editor). At desktop width they are a fixed column on the right.
   Below 1280px a fixed 270-300px column of mostly instructions squeezed the
   canvas or grid, so there they are a drawer instead: hidden while they have
   nothing worth showing, sliding in when they do, with a close button.

   "Nothing worth showing" is marked by the page, not guessed here: any
   element with class mdl-editor-idle inside the panel means idle. The panel
   is observed rather than each render path being changed, so every way of
   filling it behaves alike.

   watchPropertiesDrawer(hostId, onClose): onClose clears whatever the panel
   is showing (and re-renders), and is what the close button calls. */
function watchPropertiesDrawer(hostId, onClose) {
  const host = document.getElementById(hostId);
  if (!host || host.dataset.drawerWatched) return;
  host.dataset.drawerWatched = '1';
  host.classList.add('props-drawer');
  const update = () => {
    const shown = [...host.children].filter(c => !c.classList.contains('mdl-editor-close'));
    host.classList.toggle('has-content', shown.length > 0 && !host.querySelector('.mdl-editor-idle'));
    if (!host.querySelector(':scope > .mdl-editor-close')) {
      const close = document.createElement('button');
      close.className = 'mdl-editor-close';
      close.type = 'button';
      close.title = 'Close';
      close.setAttribute('aria-label', 'Close panel');
      close.textContent = '\u00d7';
      close.addEventListener('click', onClose);
      host.insertBefore(close, host.firstChild);
    }
  };
  new MutationObserver(update).observe(host, { childList: true });
  update();
}
