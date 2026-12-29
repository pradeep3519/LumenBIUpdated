// ── Data workspace ──────────────────────────────────────────────────────
// Three panels: Data Sources (left, grouped by where a table actually
// comes from, with real connection status) / Preview (center, searchable
// and sortable) / Column Information (right, populated on column click).
//
// Explicit state machine rather than scattered flags — the brief is
// specific that success/no-rows/connection-failed/metadata-failed must
// never contradict each other, which is much easier to guarantee with one
// state variable driving what renders than with independent booleans that
// could all be true at once by accident.

let dataViewState = 'idle'; // 'loading' | 'success' | 'no-rows' | 'connection-failed' | 'metadata-failed'
let dataViewError = '';
let dataViewSelectedTable = null;
let dataViewSelectedColumn = null;
let dataViewTableData = null; // { rows, numeric, dimensions }
let dataViewSearchQuery = '';
let dataViewSort = { col: null, dir: 'asc' };
let dataViewColumnFilters = {}; // col -> Set of allowed values
let dataSourceSearchQuery = '';
let dataSourceCollapsed = {};
const DATA_VIEW_ROW_LIMIT = 500;

async function renderDataView() {
  renderDataSourcesList();
  if (!dataViewSelectedTable && availableTables.length) {
    dataViewSelectedTable = currentTable || availableTables[0].key;
  }
  if (dataViewSelectedTable) await selectDataTable(dataViewSelectedTable);
  else renderDataPreview();
}

// ── Data Sources panel ────────────────────────────────────────────────
// Groups tables by where they actually come from — the SQL connection is
// one source no matter how many tables it has; each upload and the
// built-in sample set are their own sources — rather than a flat list.
function dataSourceGroups() {
  const groups = [];
  const sqlTables = availableTables.filter(t => t.source === 'sql');
  const uploadTables = availableTables.filter(t => t.source === 'upload');
  const sampleTables = availableTables.filter(t => t.source === 'sample');

  if (sqlTables.length) {
    groups.push({
      id: 'sql', name: dataSourceMeta.database || 'SQL Server', type: 'SQL Server',
      status: dataSourceMeta.sqlConnected === false ? 'Connection failed' : 'Connected',
      ok: dataSourceMeta.sqlConnected !== false,
      details: `Server: ${dataSourceMeta.server || 'unknown'} \u00b7 Database: ${dataSourceMeta.database || 'unknown'} \u00b7 Metadata storage: ${dataSourceMeta.backend || 'unknown'}`
        // Whether this list is the whole database or only the part this
        // person may read is exactly the kind of thing that should never be
        // left implicit.
        + (dataSourceMeta.permissions
            ? (dataSourceMeta.permissions.filtered
                ? ` \u00b7 Showing tables readable by ${dataSourceMeta.permissions.ranAs}`
                  + (dataSourceMeta.permissions.hiddenCount
                      ? ` (${dataSourceMeta.permissions.hiddenCount} hidden by SQL permissions)` : '')
                : ` \u00b7 Not filtered by user permissions (${dataSourceMeta.permissions.reason})`)
            : ''),
      tables: sqlTables,
    });
  }
  if (uploadTables.length) {
    groups.push({ id: 'upload', name: 'Uploaded Files', type: 'CSV / Excel', status: 'Connected', ok: true, details: 'Held in server memory for this session — not a live connection.', tables: uploadTables });
  }
  if (sampleTables.length) {
    groups.push({ id: 'sample', name: 'Sample Data', type: 'Built-in', status: 'Connected', ok: true, details: 'Seeded demo data, bundled with the app.', tables: sampleTables });
  }
  return groups;
}

function renderDataSourcesList() {
  const host = document.getElementById('dataSourcesList');
  if (!host) return;
  const q = dataSourceSearchQuery.toLowerCase();
  const groups = dataSourceGroups();
  host.innerHTML = '';
  if (!groups.length) { host.innerHTML = '<div class="mdl-explorer-empty" style="padding:10px;">No data sources available.</div>'; return; }

  groups.forEach(g => {
    const filteredTables = g.tables.filter(t => t.key.toLowerCase().includes(q) || t.label.toLowerCase().includes(q));
    if (q && !filteredTables.length) return;

    const section = document.createElement('div');
    section.className = 'mdl-explorer-section' + (dataSourceCollapsed[g.id] && !q ? ' collapsed' : '');
    const head = document.createElement('div');
    head.className = 'mdl-explorer-head';
    head.style.textTransform = 'none';
    head.style.letterSpacing = '0';
    head.innerHTML = `<svg class="chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><polyline points="6 9 12 15 18 9"/></svg>
      <span style="flex:1;min-width:0;">
        <div style="font-size:13px;font-weight:600;color:var(--text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escHtml(g.name)}</div>
        <div style="font-size:10px;color:var(--muted);display:flex;align-items:center;gap:5px;margin-top:1px;">
          <span class="status-dot ${g.ok ? 'ok' : 'pending'}" style="width:5px;height:5px;${g.ok ? '' : 'background:var(--danger);'}"></span>
          ${escHtml(g.type)} \u00b7 ${escHtml(g.status)} \u00b7 ${g.tables.length} table${g.tables.length === 1 ? '' : 's'}
        </div>
      </span>`;
    head.addEventListener('click', () => { dataSourceCollapsed[g.id] = !dataSourceCollapsed[g.id]; renderDataSourcesList(); });
    const details = document.createElement('span');
    details.className = 'mdl-explorer-add-btn';
    details.textContent = 'Details';
    details.style.fontSize = '10px';
    details.style.fontWeight = '600';
    details.title = g.details;
    details.addEventListener('click', e => { e.stopPropagation(); showToast(g.details); });
    head.appendChild(details);
    section.appendChild(head);

    const body = document.createElement('div');
    body.className = 'mdl-explorer-body';
    if (!g.ok) {
      body.innerHTML = `<div class="mdl-explorer-empty">Connection failed \u2014 tables can't be browsed until this is fixed.</div>`;
    } else if (!filteredTables.length) {
      body.innerHTML = '<div class="mdl-explorer-empty">No match.</div>';
    } else {
      filteredTables.forEach(t => {
        const item = document.createElement('div');
        // .selected, not .used: Model's .used means "already on the canvas"
        // and fades the item to 45%, which made the table being previewed
        // look disabled. Transform's query list already uses .selected.
        const isSelected = t.key === dataViewSelectedTable;
        item.className = 'mdl-tbl-item' + (isSelected ? ' selected' : '');
        if (isSelected) item.setAttribute('aria-current', 'true');
        item.title = t.description || t.label;
        item.innerHTML = `<span class="mdl-tbl-name">${escHtml(t.label)}</span><span class="mdl-tbl-rows">${t.rowCount != null ? t.rowCount.toLocaleString() : ''}</span>`;
        item.addEventListener('click', () => selectDataTable(t.key));
        body.appendChild(item);
      });
    }
    section.appendChild(body);
    host.appendChild(section);
  });
}

// ── Table selection / state machine ─────────────────────────────────────
// Selections can overlap (opening Data starts a load of its default table;
// a click can start another before it finishes). Each takes a number, and
// one that a newer selection has overtaken drops its result, the same rule
// as boot(). Without it the last response to arrive won: Data could
// highlight one table while previewing another, or show nothing.
let dataViewSeq = 0;

async function selectDataTable(key) {
  const seq = ++dataViewSeq;
  dataViewSelectedTable = key;
  dataViewSelectedColumn = null;
  dataViewSearchQuery = '';
  dataViewSort = { col: null, dir: 'asc' };
  dataViewColumnFilters = {};
  dataViewTableData = null;
  renderDataSourcesList();

  dataViewState = 'loading';
  renderDataPreview();
  renderColumnInfoPanel();

  // Already loaded (start-up loads the current table into tableCache):
  // show that instead of downloading the same table a second time (U18).
  const cached = dataViewCachedSource(key);
  if (cached) {
    dataViewTableData = cached;
    dataViewState = cached.rows.length ? 'success' : 'no-rows';
    renderDataPreview();
    renderColumnInfoPanel();
    return;
  }

  let fieldsResult;
  try {
    fieldsResult = await fetchApi('/api/fields?table=' + encodeURIComponent(key));
    if (seq !== dataViewSeq) return;
  } catch (e) {
    if (seq !== dataViewSeq) return;
    dataViewState = 'metadata-failed';
    dataViewError = e.message;
    renderDataPreview();
    return;
  }

  let dataResult;
  try {
    dataResult = await fetchApi('/api/data?table=' + encodeURIComponent(key));
    if (seq !== dataViewSeq) return;
  } catch (e) {
    if (seq !== dataViewSeq) return;
    dataViewState = 'connection-failed';
    dataViewError = e.message;
    renderDataPreview();
    return;
  }

  dataViewTableData = { rows: dataResult.data || [], numeric: fieldsResult.numeric || [], dimensions: fieldsResult.dimensions || [], truncated: !!dataResult.truncated, totalRows: dataResult.totalRows };
  dataViewState = dataViewTableData.rows.length ? 'success' : 'no-rows';
  renderDataPreview();
  // The panel was last drawn in the 'loading' state, so without this it kept
  // saying "Select a table" with a table open until a column was clicked.
  renderColumnInfoPanel();
}

// The source rows of a table already in tableCache, or null. Cached rows can
// also carry columns computed in the browser (DAX calculated columns,
// calculated columns); the Data view shows the source, so those are left
// out. Rows are copied only when there is something to leave out.
function dataViewCachedSource(key) {
  const c = typeof tableCache !== 'undefined' ? tableCache[key] : null;
  if (!c || c.rowsPending || !Array.isArray(c.rows) || !c.rows.length) return null;
  const computed = new Set([
    ...(typeof daxColumns !== 'undefined' ? daxColumns.filter(d => d.table === key).map(d => d.name) : []),
    ...(typeof calculatedColumns !== 'undefined' ? calculatedColumns.map(d => d.name) : []),
  ]);
  const keep = Object.keys(c.rows[0]).filter(k => !computed.has(k));
  const rows = keep.length === Object.keys(c.rows[0]).length
    ? c.rows
    : c.rows.map(r => { const o = {}; keep.forEach(k => { o[k] = r[k]; }); return o; });
  return {
    rows,
    truncated: !!c.truncated,
    totalRows: c.totalRows,
    numeric: (c.numeric || []).filter(n => !computed.has(n)),
    dimensions: (c.dimensions || []).filter(n => !computed.has(n)),
  };
}

// ── Column statistics (shared by the header row and the right panel) ────
function columnStats(rows, col, isNumeric) {
  const values = rows.map(r => r[col]);
  const filled = values.filter(v => v !== null && v !== undefined && v !== '');
  const nullPct = rows.length ? Math.round(((rows.length - filled.length) / rows.length) * 100) : 0;
  const distinct = new Set(filled.map(v => String(v))).size;
  const stats = { nullPct, distinct, min: null, max: null, avg: null };
  if (isNumeric) {
    const nums = filled.map(Number).filter(n => !isNaN(n));
    if (nums.length) {
      stats.min = Math.min(...nums);
      stats.max = Math.max(...nums);
      stats.avg = nums.reduce((a, b) => a + b, 0) / nums.length;
    }
  }
  return stats;
}

function columnTypeIcon(isNumeric) { return isNumeric ? '#' : 'A'; }

// ── Preview grid ─────────────────────────────────────────────────────
function renderDataPreview() {
  const host = document.getElementById('dataGridWrap');
  const statusEl = document.getElementById('dataPreviewStatus');
  const searchInput = document.getElementById('dataPreviewSearch');
  if (!host) return;

  if (dataViewState === 'loading') {
    host.innerHTML = '<div class="loading"><div class="spinner"></div> Loading…</div>';
    if (statusEl) statusEl.textContent = '';
    if (searchInput) searchInput.disabled = true;
    return;
  }
  if (dataViewState === 'connection-failed') {
    host.innerHTML = `<div class="no-saved" style="padding:30px;text-align:center;color:var(--danger);">
      <div style="font-weight:600;margin-bottom:6px;">Connection failed.</div>
      <div style="font-size:12px;color:var(--muted);">${escHtml(dataViewError)}</div></div>`;
    if (statusEl) statusEl.textContent = '';
    if (searchInput) searchInput.disabled = true;
    return;
  }
  if (dataViewState === 'metadata-failed') {
    host.innerHTML = `<div class="no-saved" style="padding:30px;text-align:center;color:var(--danger);">
      <div style="font-weight:600;margin-bottom:6px;">Unable to load fields.</div>
      <div style="font-size:12px;color:var(--muted);">${escHtml(dataViewError)}</div></div>`;
    if (statusEl) statusEl.textContent = '';
    if (searchInput) searchInput.disabled = true;
    return;
  }
  if (!dataViewTableData) { host.innerHTML = ''; if (statusEl) statusEl.textContent = ''; return; }
  if (searchInput) searchInput.disabled = false;

  const { rows, numeric } = dataViewTableData;
  const sampleNotice = dataViewTableData.truncated
    ? `Preview sample: ${rows.length.toLocaleString()} rows loaded. Search, filters and column statistics apply to these rows only.` : '';
  const meta = availableTables.find(t => t.key === dataViewSelectedTable);
  const cols = rows.length ? Object.keys(rows[0]) : (meta ? [...numeric, ...dataViewTableData.dimensions] : []);

  if (dataViewState === 'no-rows') {
    host.innerHTML = '<div class="no-saved" style="padding:30px;text-align:center;">No rows returned.</div>';
    if (statusEl) statusEl.textContent = `Connected \u00b7 0 rows \u00b7 ${cols.length} field${cols.length === 1 ? '' : 's'}`;
    return;
  }

  // 'success' from here down.
  if (statusEl) statusEl.textContent = `Connected \u00b7 ${rows.length.toLocaleString()} row${rows.length === 1 ? '' : 's'} \u00b7 ${cols.length} field${cols.length === 1 ? '' : 's'}`;
  if (sampleNotice) {
    if (statusEl) statusEl.textContent = sampleNotice;
  }

  let filtered = rows;
  if (dataViewSearchQuery) {
    const q = dataViewSearchQuery.toLowerCase();
    filtered = rows.filter(r => cols.some(c => String(r[c] ?? '').toLowerCase().includes(q)));
  }
  Object.entries(dataViewColumnFilters).forEach(([col, allowed]) => {
    if (allowed && allowed.size) filtered = filtered.filter(r => allowed.has(String(r[col] ?? '')));
  });
  const activeFilterCount = Object.values(dataViewColumnFilters).filter(s => s && s.size).length;
  if (dataViewSort.col) {
    const c = dataViewSort.col, dir = dataViewSort.dir === 'asc' ? 1 : -1;
    filtered = filtered.slice().sort((a, b) => {
      const av = a[c], bv = b[c];
      if (av === bv) return 0;
      if (av === null || av === undefined) return 1;
      if (bv === null || bv === undefined) return -1;
      return (av > bv ? 1 : -1) * dir;
    });
  }
  const shown = filtered.slice(0, DATA_VIEW_ROW_LIMIT);

  let html = sampleNotice ? `<div role="status" style="font-size:12px;color:var(--warning);margin-bottom:8px;">${sampleNotice}</div>` : '';
  html += `<div style="font-size:11px;color:var(--muted);margin-bottom:8px;display:flex;align-items:center;gap:8px;">
    <span>Showing ${shown.length.toLocaleString()} of ${filtered.length.toLocaleString()}${filtered.length !== rows.length ? ` (filtered from ${rows.length.toLocaleString()})` : ''}</span>
    ${activeFilterCount ? `<span style="color:var(--accent);cursor:pointer;" id="dgClearFilters">${activeFilterCount} column filter${activeFilterCount === 1 ? '' : 's'} active \u2014 clear</span>` : ''}
  </div>`;
  html += '<div style="overflow:auto;border:1px solid var(--border);border-radius:var(--radius-card);"><table class="data-grid-table"><thead><tr>';
  cols.forEach(c => {
    const isNum = numeric.includes(c);
    const stats = columnStats(rows, c, isNum);
    const sortArrow = dataViewSort.col === c ? (dataViewSort.dir === 'asc' ? ' \u25b2' : ' \u25bc') : '';
    const hasFilter = dataViewColumnFilters[c] && dataViewColumnFilters[c].size > 0;
    html += `<th class="dg-sortable" data-col="${escAttr(c)}" style="cursor:pointer;">
        <div class="dg-col-head" style="display:flex;align-items:center;gap:4px;">
          <span class="dg-col-type">${columnTypeIcon(isNum)}</span><span style="flex:1;">${escHtml(c)}${sortArrow}</span>
          <span class="dg-col-filter-btn${hasFilter ? ' active' : ''}" data-filter-col="${escAttr(c)}" title="Filter this column">\u25bc</span>
        </div>
        <div class="dg-quality-track"><div class="dg-quality-fill" style="width:${100 - stats.nullPct}%"></div></div>
        <div style="font-size:9px;color:var(--muted);margin-top:2px;display:flex;gap:6px;">
          <span style="flex:1;">${stats.distinct.toLocaleString()} distinct</span>
          <span title="Share of rows that are not null">${100 - stats.nullPct}%</span>
        </div>
      </th>`;
  });
  html += '</tr></thead><tbody>';
  shown.forEach(row => {
    html += '<tr>';
    cols.forEach(c => {
      const v = row[c];
      const isNum = typeof v === 'number';
      html += `<td class="${isNum ? 'num-cell' : ''} ${dataViewSelectedColumn === c ? 'col-selected' : ''}">${v === null || v === undefined || v === '' ? '<span class="dg-null">\u2014</span>' : escHtml(String(v))}</td>`;
    });
    html += '</tr>';
  });
  html += '</tbody></table></div>';
  host.innerHTML = html;

  host.querySelectorAll('.dg-col-head').forEach(headEl => {
    headEl.addEventListener('click', e => {
      if (e.target.closest('.dg-col-filter-btn')) return; // handled separately below
      e.stopPropagation();
      const th = headEl.closest('.dg-sortable');
      dataViewSelectedColumn = th.dataset.col;
      renderColumnInfoPanel();
      renderDataPreview();
    });
  });
  host.querySelectorAll('.dg-col-filter-btn').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      openColumnFilterPicker(btn.dataset.filterCol, btn);
    });
  });
  const clearLink = document.getElementById('dgClearFilters');
  if (clearLink) clearLink.addEventListener('click', () => { dataViewColumnFilters = {}; renderDataPreview(); });
  host.querySelectorAll('.dg-sortable').forEach(th => {
    th.addEventListener('click', e => {
      if (e.target.closest('.dg-col-head')) return; // handled above — clicking the name selects, doesn't sort
      const c = th.dataset.col;
      if (dataViewSort.col === c) dataViewSort.dir = dataViewSort.dir === 'asc' ? 'desc' : 'asc';
      else dataViewSort = { col: c, dir: 'asc' };
      renderDataPreview();
    });
  });
}

// A small value picker, independent of the Pivot Builder's filter modal
// (that one is wired to zones/rawData specific to the pivot workspace) —
// this operates purely on the Data workspace's own already-fetched rows.
function openColumnFilterPicker(col, anchorEl) {
  document.querySelectorAll('.dg-filter-popup').forEach(el => el.remove());
  const { rows } = dataViewTableData;
  const distinctValues = [...new Set(rows.map(r => r[col]).filter(v => v !== null && v !== undefined && v !== ''))]
    .map(String).sort();
  const current = dataViewColumnFilters[col];
  const popup = document.createElement('div');
  popup.className = 'dg-filter-popup rpt-add-visual-menu';
  const rect = anchorEl.getBoundingClientRect();
  popup.style.left = Math.min(rect.left, window.innerWidth - 240) + 'px';
  popup.style.top = (rect.bottom + 6) + 'px';
  popup.style.maxHeight = '280px';
  popup.style.overflowY = 'auto';
  popup.style.padding = '8px';
  popup.innerHTML = `
    <input class="field-search" id="dgFilterSearch" placeholder="Search values…" style="width:100%;margin-bottom:6px;"/>
    <div style="display:flex;gap:6px;margin-bottom:6px;">
      <span style="font-size:11px;color:var(--accent);cursor:pointer;" id="dgFilterAll">Select all</span>
      <span style="font-size:11px;color:var(--muted);cursor:pointer;" id="dgFilterNone">Clear</span>
    </div>
    <div id="dgFilterOptions"></div>`;
  document.body.appendChild(popup);

  const renderOptions = q => {
    const optsHost = popup.querySelector('#dgFilterOptions');
    const list = q ? distinctValues.filter(v => v.toLowerCase().includes(q.toLowerCase())) : distinctValues;
    optsHost.innerHTML = list.slice(0, 300).map(v => {
      const checked = !current || current.size === 0 || current.has(v);
      return `<label style="display:flex;align-items:center;gap:6px;padding:3px 4px;font-size:12px;cursor:pointer;">
        <input type="checkbox" value="${escAttr(v)}" ${checked ? 'checked' : ''}/> ${escHtml(v)}</label>`;
    }).join('') || '<div class="mdl-explorer-empty">No match.</div>';
  };
  renderOptions('');
  popup.querySelector('#dgFilterSearch').addEventListener('input', e => renderOptions(e.target.value));
  popup.querySelector('#dgFilterAll').addEventListener('click', () => {
    popup.querySelectorAll('#dgFilterOptions input').forEach(cb => cb.checked = true);
  });
  popup.querySelector('#dgFilterNone').addEventListener('click', () => {
    popup.querySelectorAll('#dgFilterOptions input').forEach(cb => cb.checked = false);
  });

  const apply = () => {
    const checked = [...popup.querySelectorAll('#dgFilterOptions input:checked')].map(cb => cb.value);
    if (checked.length === distinctValues.length || checked.length === 0) delete dataViewColumnFilters[col];
    else dataViewColumnFilters[col] = new Set(checked);
    popup.remove();
    renderDataPreview();
  };
  const outsideClick = e => { if (!popup.contains(e.target) && e.target !== anchorEl) { document.removeEventListener('click', outsideClick); apply(); } };
  setTimeout(() => document.addEventListener('click', outsideClick), 0);
}

// ── Column Information panel (right) ─────────────────────────────────
function renderColumnInfoPanel() {
  const host = document.getElementById('dataColumnPanel');
  if (!host) return;
  if (dataViewState !== 'success' && dataViewState !== 'no-rows') { host.innerHTML = '<div class="mdl-editor-empty mdl-editor-idle">Select a table, then click a column header for its profile.</div>'; return; }
  if (!dataViewTableData) { host.innerHTML = '<div class="mdl-editor-empty mdl-editor-idle">Select a table, then click a column header for its profile.</div>'; return; }

  const { rows, numeric } = dataViewTableData;
  const meta = availableTables.find(t => t.key === dataViewSelectedTable);
  const cols = rows.length ? Object.keys(rows[0]) : [...numeric, ...dataViewTableData.dimensions];

  // The table summary alone is idle: below 1280px the panel is a drawer
  // (watchPropertiesDrawer in shell.js) and should only slide over the grid
  // once someone picks a column to profile.
  const idle = !(dataViewSelectedColumn && cols.includes(dataViewSelectedColumn));
  let html = `${idle ? '<div class="mdl-editor-idle" hidden></div>' : ''}<div class="rpt-props-label">Table</div>
    <div style="font-size:13px;font-weight:600;margin-bottom:12px;">${escHtml((meta && meta.label) || dataViewSelectedTable)}</div>
    <div class="rpt-props-section">
      <div class="rpt-props-label">Rows</div><div class="model-hint" style="margin:0;">${rows.length.toLocaleString()}</div>
    </div>
    <div class="rpt-props-section">
      <div class="rpt-props-label">Columns</div><div class="model-hint" style="margin:0;">${cols.length}</div>
    </div>`;

  if (dataViewSelectedColumn && cols.includes(dataViewSelectedColumn)) {
    const c = dataViewSelectedColumn;
    const isNum = numeric.includes(c);
    const stats = columnStats(rows, c, isNum);
    const samples = [...new Set(rows.map(r => r[c]).filter(v => v !== null && v !== undefined && v !== ''))].slice(0, 5);
    html += `<div style="height:1px;background:var(--border);margin:14px 0;"></div>
      <div class="rpt-props-label">Selected column</div>
      <div style="font-size:13px;font-weight:600;margin-bottom:2px;font-family:var(--font-mono);">${escHtml(c)}</div>
      <div class="model-hint" style="margin:0 0 10px;">${isNum ? 'Numeric' : 'Text / Dimension'}</div>
      <div class="rpt-props-section"><div class="rpt-props-label">Null %</div><div class="model-hint" style="margin:0;">${stats.nullPct}%</div></div>
      <div class="rpt-props-section"><div class="rpt-props-label">Distinct values</div><div class="model-hint" style="margin:0;">${stats.distinct.toLocaleString()}</div></div>`;
    if (isNum && stats.min !== null) {
      html += `<div class="rpt-props-section"><div class="rpt-props-label">Min</div><div class="model-hint" style="margin:0;">${fmt(stats.min)}</div></div>
        <div class="rpt-props-section"><div class="rpt-props-label">Max</div><div class="model-hint" style="margin:0;">${fmt(stats.max)}</div></div>
        <div class="rpt-props-section"><div class="rpt-props-label">Average</div><div class="model-hint" style="margin:0;">${fmt(stats.avg)}</div></div>`;
    }
    html += `<div class="rpt-props-section"><div class="rpt-props-label">Sample values</div>
      <div class="model-hint" style="margin:0;">${samples.map(v => escHtml(String(v))).join(', ') || '\u2014'}</div></div>`;
  }
  host.innerHTML = html;
}

function clearDataColumnSelection() {
  dataViewSelectedColumn = null;
  renderColumnInfoPanel();
  renderDataPreview();
}

function initDataViewToolbar() {
  if (typeof watchPropertiesDrawer === 'function') watchPropertiesDrawer('dataColumnPanel', clearDataColumnSelection);
  const searchSource = document.getElementById('dataSourceSearch');
  const searchPreview = document.getElementById('dataPreviewSearch');
  if (searchSource) searchSource.addEventListener('input', e => { dataSourceSearchQuery = e.target.value; renderDataSourcesList(); });
  if (searchPreview) searchPreview.addEventListener('input', e => { dataViewSearchQuery = e.target.value; renderDataPreview(); });
}
document.addEventListener('DOMContentLoaded', initDataViewToolbar);
