// ── Command palette ──────────────────────────────────────────────────────
// Ctrl/Cmd+K jumps to any view, switches to any table, or opens any saved
// report by typing a few letters — the same "just start typing" pattern
// most modern BI/dev tools use once there are enough views and tables that
// clicking through the rail and dropdown gets slow.

const CMDP_VIEWS = [
  { view: 'pivot', label: 'Report (Pivot Builder)' },
  { view: 'model', label: 'Model' },
  { view: 'data', label: 'Data' },
  { view: 'query', label: 'SQL Query' },
  { view: 'calc', label: 'Transform (Calculations)' },
  { view: 'report', label: 'Report Builder (Layout)' },
];

let cmdPaletteItems = [];
let cmdPaletteActiveIndex = 0;

// Registry icons, not glyphs or emoji (CLAUDE.md).
function cmdPaletteIcon(kind) {
  const name = { view: 'arrow-right', table: 'table', report: 'file' }[kind];
  return typeof icon === 'function' && name ? icon(name, { size: 14 }) : '';
}

async function buildCmdPaletteItems() {
  const items = CMDP_VIEWS.map(v => ({ kind: 'view', label: v.label, meta: 'View', action: () => jumpToView(v.view) }));

  (availableTables || []).forEach(t => {
    items.push({ kind: 'table', label: t.label, meta: t.source === 'sql' ? 'SQL table' : t.source === 'upload' ? 'Upload' : 'Sample', action: () => jumpToTable(t.key) });
  });

  try {
    const res = await fetch('/api/reports' + (currentWorkspaceId ? `?workspaceId=${encodeURIComponent(currentWorkspaceId)}` : ''));
    const json = await res.json();
    (json.reports || []).forEach(r => {
      items.push({ kind: 'report', label: r.name, meta: `Report \u00b7 ${r.ownerId}`, action: () => loadReport(r.id) });
    });
  } catch (e) {
    console.error('Command palette could not load saved reports:', e.message);
  }

  return items;
}

function jumpToView(view) {
  const btn = [...document.querySelectorAll('.view-tab')].find(b => b.dataset.view === view);
  if (btn) btn.click();
}

async function jumpToTable(key) {
  jumpToView('pivot');
  currentTable = key;
  await boot();
}

function renderCmdPaletteResults(filtered) {
  const host = document.getElementById('cmdPaletteResults');
  host.innerHTML = '';
  if (!filtered.length) {
    host.innerHTML = '<div class="no-saved" style="padding:20px;text-align:center;">No matches.</div>';
    return;
  }
  let lastKind = null;
  filtered.forEach((item, i) => {
    if (item.kind !== lastKind) {
      const label = document.createElement('div');
      label.className = 'cmdp-group-label';
      label.textContent = item.kind === 'view' ? 'Views' : item.kind === 'table' ? 'Tables' : 'Reports';
      host.appendChild(label);
      lastKind = item.kind;
    }
    const row = document.createElement('div');
    row.className = 'cmdp-item' + (i === cmdPaletteActiveIndex ? ' active' : '');
    row.innerHTML = `<span class="cmdp-icon">${cmdPaletteIcon(item.kind)}</span><span class="cmdp-label">${escHtml(item.label)}</span><span class="cmdp-meta">${escHtml(item.meta)}</span>`;
    row.addEventListener('click', () => runCmdPaletteItem(item));
    row.addEventListener('mouseenter', () => { cmdPaletteActiveIndex = i; renderCmdPaletteResults(filtered); });
    host.appendChild(row);
  });
}

let cmdPaletteFiltered = [];

function filterCmdPalette(query) {
  const q = query.trim().toLowerCase();
  cmdPaletteFiltered = q ? cmdPaletteItems.filter(i => i.label.toLowerCase().includes(q)) : cmdPaletteItems;
  cmdPaletteActiveIndex = 0;
  renderCmdPaletteResults(cmdPaletteFiltered);
}

function runCmdPaletteItem(item) {
  closeCmdPalette();
  item.action();
}

async function openCmdPalette() {
  const modal = document.getElementById('cmdPaletteModal');
  modal.style.display = 'flex';
  const input = document.getElementById('cmdPaletteInput');
  input.value = '';
  input.focus();
  document.getElementById('cmdPaletteResults').innerHTML = '<div class="loading" style="padding:20px;"><div class="spinner"></div> Loading…</div>';
  cmdPaletteItems = await buildCmdPaletteItems();
  filterCmdPalette('');
}

function closeCmdPalette() {
  document.getElementById('cmdPaletteModal').style.display = 'none';
}

function initCmdPalette() {
  document.addEventListener('keydown', e => {
    const isPaletteShortcut = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k';
    if (isPaletteShortcut) { e.preventDefault(); openCmdPalette(); return; }

    const modal = document.getElementById('cmdPaletteModal');
    if (!modal || modal.style.display === 'none') return;
    if (e.key === 'Escape') { closeCmdPalette(); return; }
    if (e.key === 'ArrowDown') { e.preventDefault(); cmdPaletteActiveIndex = Math.min(cmdPaletteActiveIndex + 1, cmdPaletteFiltered.length - 1); renderCmdPaletteResults(cmdPaletteFiltered); return; }
    if (e.key === 'ArrowUp') { e.preventDefault(); cmdPaletteActiveIndex = Math.max(cmdPaletteActiveIndex - 1, 0); renderCmdPaletteResults(cmdPaletteFiltered); return; }
    if (e.key === 'Enter') { e.preventDefault(); const item = cmdPaletteFiltered[cmdPaletteActiveIndex]; if (item) runCmdPaletteItem(item); }
  });

  const input = document.getElementById('cmdPaletteInput');
  if (input) input.addEventListener('input', () => filterCmdPalette(input.value));

  const bg = document.getElementById('cmdPaletteModal');
  if (bg) bg.addEventListener('click', e => { if (e.target === bg) closeCmdPalette(); });
}

document.addEventListener('DOMContentLoaded', initCmdPalette);
