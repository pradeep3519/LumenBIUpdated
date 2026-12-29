// ── Boot ────────────────────────────────────────────────────────────────────
let currentTable = null;
let availableTables = [];
let dataSourceMeta = { database: null, server: null, sqlConnected: null, backend: null };

async function loadTableList() {
  try {
    const json = await fetchApi('/api/tables');
    if (!Array.isArray(json.tables)) throw new Error('no tables array');
    availableTables = json.tables;
    dataSourceMeta = { database: json.database || null, server: json.server || null, sqlConnected: json.sqlConnected, backend: json.backend || null, permissions: json.permissions || null };
    if (!currentTable) currentTable = json.defaultTable;
    populateTableSelect();
  } catch (e) {
    // Older single-table server (no /api/tables) — but saved queries still need
    // somewhere to appear, so only hide the picker if there is nothing to show.
    if (savedQueries.length) populateTableSelect();
    else document.getElementById('tableSelect').style.display = 'none';
  }
}

// Database tables and saved query results share one picker. Query results are
// keyed 'query:<id>' so the two can never collide with a real table name.
function populateTableSelect() {
  const sel = document.getElementById('tableSelect');
  if (!sel) return;
  sel.style.display = '';
  sel.innerHTML = '';
  availableTables.forEach(t => {
    const o = document.createElement('option');
    o.value = t.key;
    o.textContent = `${t.label} (${t.rowCount})`;
    o.title = t.description || '';
    if (t.key === currentTable) o.selected = true;
    sel.appendChild(o);
  });
  if (availableTables.length > 1) {
    const ag = document.createElement('optgroup');
    ag.label = 'Combined';
    const ao = document.createElement('option');
    ao.value = 'all';
    ao.textContent = 'All tables' + (relationships.length ? ' (via model)' : ' \u2014 no relationships yet');
    ao.title = relationships.length
      ? 'Every related table joined into one set of fields'
      : 'Define relationships in the Model tab to combine tables';
    if (currentTable === 'all') ao.selected = true;
    ag.appendChild(ao);
    sel.appendChild(ag);
  }
  // Defining a relationship used to add a combined "Customers + Sales +
  // Products" table here, and a visual had to be built on THAT to use fields
  // from more than one table. It no longer does: the tables stay separate and
  // a visual joins across them on demand through the relationships (see
  // model-resolve.js). The option is still offered when a report that predates
  // this is open, so those reports keep working rather than losing their
  // source, but nothing creates one any more.
  if (currentTable === 'model') {
    const mg = document.createElement('optgroup');
    mg.label = 'Legacy combined model';
    const o = document.createElement('option');
    o.value = 'model';
    o.textContent = relationshipLabel();
    o.title = 'A materialised join from an earlier version. New visuals do not need it — '
      + 'use fields from any related tables directly.';
    o.selected = true;
    mg.appendChild(o);
    sel.appendChild(mg);
  }
  if (savedQueries.length) {
    const group = document.createElement('optgroup');
    group.label = 'Saved queries';
    savedQueries.forEach(q => {
      const o = document.createElement('option');
      o.value = 'query:' + q.id;
      o.textContent = `${q.name} (${q.rows.length})`;
      o.title = q.sql;
      if ('query:' + q.id === currentTable) o.selected = true;
      group.appendChild(o);
    });
    sel.appendChild(group);
  }
  // The calculated-column panel picks its home table from the same catalogue,
  // and it is built before the catalogue arrives.
  if (typeof populateDaxColumnTables === 'function') populateDaxColumnTables();
}

// Re-runs a saved query so the data is current. Falls back to the rows captured
// at save time if the query now fails -- better to show slightly old data with a
// warning than to blank the report entirely.
async function loadSavedQuery(id) {
  const q = savedQueries.find(x => x.id === id);
  if (!q) throw new Error('That saved query no longer exists.');
  try {
    const res = await fetch('/api/query', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sql: q.sql }),
    });
    const json = JSON.parse(await res.text());
    if (!res.ok || json.error) throw new Error(json.error || `HTTP ${res.status}`);
    q.rows = json.rows;
    // Keep whatever measure/dimension choices were made at save time; only add
    // columns the query has started returning since.
    const cols = json.rows.length ? Object.keys(json.rows[0]) : [];
    const known = new Set([...q.numeric, ...q.dimensions]);
    cols.filter(c => !known.has(c)).forEach(c => {
      (json.numeric.includes(c) ? q.numeric : q.dimensions).push(c);
    });
    q.numeric = q.numeric.filter(c => cols.includes(c));
    q.dimensions = q.dimensions.filter(c => cols.includes(c));
  } catch (e) {
    showToast('Could not re-run "' + q.name + '" — showing the saved copy', 'error');
  }
  return q;
}

// Switching tables invalidates everything that references a column name:
// pivot zones, filters, saved calculations, report rows and columns. Clearing
// them is the honest option — silently keeping a filter on a column the new
// table doesn't have would produce an empty report with no explanation.
function resetAllStateForTableSwitch() {
  zones = { rows: [], columns: [], values: [] };
  sortState = { col: null, dir: 'asc' };
  drillPath = [];
  drillHierarchy = [];
  // The server-side aggregate cache is keyed by the request, not the table,
  // so a table switch has to drop it explicitly.
  if (typeof invalidateServerAggregate === 'function') invalidateServerAggregate();
  reportFilters = {};
  visualFilters = { main: {} };
  savedCalcs = [];
  selectedFormula = null;
  calcInputs = {};
  rbColumns = [];
  rbRows = [];
  dashTiles = [];
  dashSelectedId = null;
  // relationships deliberately survive: they describe the model, not the report
  if (pivotChartInstance) { pivotChartInstance.destroy(); pivotChartInstance = null; }
  if (calcChartInstance) { calcChartInstance.destroy(); calcChartInstance = null; }
  const fp = document.getElementById('formulaParams');
  if (fp) fp.style.display = 'none';
  const cr = document.getElementById('calcResults');
  if (cr) cr.innerHTML = '';
}

// Surfaces the backend's own error text. When a query fails server-side the
// useful information is in the response body, not in whatever the UI does next.
async function fetchApi(url) {
  let res;
  try {
    res = await fetch(url);
  } catch (e) {
    throw new Error(`Could not reach ${url} - the server may have stopped. (${e.message})`);
  }
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch (e) {
    throw new Error(`${url} returned HTTP ${res.status} but not JSON. First 200 chars: ${text.slice(0, 200)}`);
  }
  if (!res.ok) throw new Error(`${url} returned HTTP ${res.status}: ${json.error || text.slice(0, 200)}`);
  if (json.error) throw new Error(`Server error from ${url}: ${json.error}`);
  return json;
}

// boot() is called from several places (start-up, the table picker, refresh,
// loading a report) and they can overlap. Each call takes a number; a call
// that a newer one has overtaken drops its result instead of writing it.
// Without this a slower, older load could land last: currentTable said one
// table while rawData held another's rows, and a visual built then mixed the
// two. Seen as an intermittent e2e-matrix failure.
let bootSeq = 0;
const bootSuperseded = seq => seq !== bootSeq;

// The last load's error message, or null when it succeeded. boot() shows
// the error itself and does not throw, so refreshData() and the Overview's
// refresh record read this instead.
let lmLastLoadError = null;

async function boot() {
  const seq = ++bootSeq;
  lmLastLoadError = null;
  // reportArea belonged to the old single-result Pivot Builder; the Report
  // workspace now shows its own loading state per-visual on the canvas, so
  // this is guarded rather than removed outright — boot() is shared by
  // every workspace and must not break when Report's DOM has changed.
  const area = document.getElementById('reportArea');
  if (area) area.innerHTML = '<div class="loading"><div class="spinner"></div> Loading data…</div>';
  try {
    await loadTableList();
    if (bootSuperseded(seq)) return;

    if (currentTable === 'all') {
      const result = await buildUnifiedModel();
      if (bootSuperseded(seq)) return;
      rawData = result.rows;
      fields = { numeric: result.numeric, dimensions: result.dimensions };
      const tableCount = new Set(Object.values(fieldSource)).size;
      document.getElementById('refreshInfo').innerHTML =
        `<span class="refresh-dot"></span>All tables \u00b7 ${tableCount} joined \u00b7 ${rawData.length} rows \u00b7 ${new Date().toLocaleTimeString()}`;
      populateTableSelect();
      renderAllViews();
      return;
    }

    if (currentTable === 'model') {
      const result = await buildModelResult();
      if (bootSuperseded(seq)) return;
      if (!result) throw new Error('The model has no relationships yet.');
      rawData = result.rows;
      fields = { numeric: result.numeric, dimensions: result.dimensions };
      // buildUnifiedModel fills fieldSource as it joins; do the same here so the
      // fields pane can group by table for this source as well.
      if (!Object.keys(fieldSource).length) {
        [...result.numeric, ...result.dimensions].forEach(c => { fieldSource[c] = relationshipLabel(); });
      }
      document.getElementById('refreshInfo').innerHTML =
        `<span class="refresh-dot"></span>${escHtml(relationshipLabel())} \u00b7 ${rawData.length} rows \u00b7 ${new Date().toLocaleTimeString()}`;
      populateTableSelect();
      renderAllViews();
      return;
    }

    if (currentTable && currentTable.startsWith('query:')) {
      const saved = await loadSavedQuery(currentTable.slice(6));
      if (bootSuperseded(seq)) return;
      rawData = saved.rows;
      fields = { numeric: [...saved.numeric], dimensions: [...saved.dimensions] };
      fieldSource = {};
      [...saved.numeric, ...saved.dimensions].forEach(c => { fieldSource[c] = saved.name; });
      unrelatedTables = [];
      document.getElementById('refreshInfo').innerHTML =
        `<span class="refresh-dot"></span>${escHtml(saved.name)} · ${rawData.length} rows · ${new Date().toLocaleTimeString()}`;
      populateTableSelect();
      renderAllViews();
      return;
    }

    const q = currentTable ? `?table=${encodeURIComponent(currentTable)}` : '';
    const [dj, fj] = await Promise.all([fetchApi('/api/data' + q), fetchApi('/api/fields' + q)]);
    if (bootSuperseded(seq)) return;
    if (!Array.isArray(dj.data)) {
      throw new Error('/api/data did not return a "data" array. It returned: ' + JSON.stringify(dj).slice(0, 200));
    }
    if (!Array.isArray(fj.numeric) || !Array.isArray(fj.dimensions)) {
      throw new Error('/api/fields must return "numeric" and "dimensions" arrays. It returned: ' + JSON.stringify(fj).slice(0, 200));
    }
    rawData = dj.data;
    fields  = fj;
    // A truncated table must never look like a complete one — every total
    // and average downstream would be wrong, and nothing on screen would
    // say so. Surface it prominently and keep it visible in the header.
    if (dj.truncated) {
      rawDataTruncation = { returned: dj.returnedRows, total: dj.totalRows };
      const range = Number.isFinite(dj.totalRows) ? ` of ${dj.totalRows.toLocaleString()} rows` : ' rows; more rows exist (full count not requested)';
      showToast(`Loaded the first ${dj.returnedRows.toLocaleString()}${range} \u2014 browser totals use this sample. Use Report for full-table aggregates.`, 'warn');
    } else {
      rawDataTruncation = null;
    }
    // A single source is still shown as one group in the tree, so the pane
    // looks and behaves the same either way.
    fieldSource = {};
    [...fields.numeric, ...fields.dimensions].forEach(c => { fieldSource[c] = currentTable; });
    unrelatedTables = [];

    // The DAX model reads its rows from `tableCache`, and until now the only
    // thing that ever filled that was fetchTableForModel() — which the Model
    // tab and multi-table visuals call, and a plain single-table load does not.
    // So the one table you were actually LOOKING AT was the one table the DAX
    // model did not have. `SUM(FundPerformance[NAV])` aggregated zero rows and
    // came back BLANK, which the bridge turns into null and the visual renders
    // as an empty cell, while dragging NAV in directly worked fine because a
    // visual reads `rawData`. Two row stores, one of them invisible to DAX.
    //
    // The same array rather than a copy, deliberately: a calculated column
    // materialised onto one is then visible through the other, and there is no
    // second copy of a large table to keep in step.
    //
    // Only for a real catalogued table. 'all', 'model' and 'query:…' put a
    // JOINED result in rawData, which is not the rows of any single table and
    // must never be presented to the engine as though it were.
    if (currentTable && typeof tableCache !== 'undefined'
        && currentTable !== 'all' && currentTable !== 'model'
        && !String(currentTable).startsWith('query:')) {
      tableCache[currentTable] = {
        rows: rawData,
        numeric: fields.numeric || [],
        dimensions: fields.dimensions || [],
        truncated: !!dj.truncated,
        totalRows: dj.totalRows,
        rowsPending: false,
      };
      if (typeof invalidateDaxModel === 'function') invalidateDaxModel();
      if (typeof applyDaxColumns === 'function') applyDaxColumns(currentTable);
    }
  } catch(e) {
    if (bootSuperseded(seq)) return;
    lmLastLoadError = (e && e.message) || String(e);
    rawData = [];
    fields = { numeric: [], dimensions: [] };
    document.getElementById('refreshInfo').innerHTML = '<span class="refresh-dot" style="background:var(--danger);"></span>Load failed';
    const errArea = document.getElementById('reportArea');
    if (errArea) errArea.innerHTML =
      `<div class="empty-state" style="padding:50px 20px;">
         <div class="big-icon">${icon('alert-triangle')}</div>
         <h3>Could not load data</h3>
         <p style="max-width:640px;margin:0 auto;text-align:left;background:var(--surface2);padding:14px;border-radius:8px;font-family:monospace;font-size:12px;color:var(--danger);white-space:pre-wrap;word-break:break-word;">${escHtml(e.message)}</p>
         <p style="margin-top:14px;">Check the terminal window running the server \u2014 the full error is usually printed there.</p>
       </div>`;
    else showToast('Could not load data: ' + e.message, 'error');
    showToast('Data load failed \u2014 see the message on screen', 'error');
    return;
  }

  const tblMeta = availableTables.find(t => t.key === currentTable);
  document.getElementById('refreshInfo').innerHTML =
    `<span class="refresh-dot"></span>${tblMeta ? escHtml(tblMeta.key) + ' · ' : ''}${rawData.length} rows · ${new Date().toLocaleTimeString()}`;
  renderAllViews();
}

// Rendering is guarded separately from loading. A bug in one panel should
// surface as a display problem, not masquerade as a failed fetch and throw
// away data that loaded perfectly well.
function renderAllViews() {
  try {
    applyCalculatedColumns();
    renderReportFilterBar();
    if (typeof initReportCanvas === 'function') {
      initReportCanvas();
      if (typeof renderReportFieldsPanel === 'function') renderReportFieldsPanel();
      if (typeof renderPageFilterChips === 'function') renderPageFilterChips();
    }
    renderCalcFieldList();
    renderFormulaPicker();
    renderRbFieldList();
    renderSavedCalcLists();
    renderRbColumns();
    renderRbRows();
    renderRbPreview();
    renderDashboard();
    renderDashSide();
    renderCalculatedColumnsList();
  } catch(e) {
    // Data is fine; something in the UI failed. Say so plainly and keep the data.
    showErrorBanner('Display error after loading ' + rawData.length + ' rows: ' + e.message);
  }
}

async function refreshData() {
  document.getElementById('refreshInfo').innerHTML = '<span class="refresh-dot"></span>Refreshing…';
  if (typeof clearTableCache === 'function') clearTableCache();
  await boot();
  // boot() reports a failed load on the page and returns normally; saying
  // "Data refreshed" after that was wrong.
  if (lmLastLoadError) { showToast('Refresh failed: ' + lmLastLoadError, 'error'); return; }
  if (typeof lastRefreshAt !== 'undefined') lastRefreshAt = Date.now();
  showToast('Data refreshed', 'ok');
}

