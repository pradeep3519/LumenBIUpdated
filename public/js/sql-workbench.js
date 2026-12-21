// ── SQL workbench ─────────────────────────────────────────────────────────
// The three surfaces around the editor: the database explorer, the run
// history, the query tabs, and the query-information panel.
//
// Everything reported here comes from a run that actually happened or from
// the connection the server declared in /api/tables. Nothing is estimated,
// and nothing is shown for a query that has not been run.

let sqlTabs = [{ id: 1, name: 'Untitled 1', sql: '' }];
let sqlTabId = 1;
let sqlTabSeq = 2;
let sqlHistory = [];
let sqlExpanded = new Set();
let sqlSort = { col: null, dir: 'asc' };
let sqlUnfilteredRows = null;

const SQL_ICON = {
  db: '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/><path d="M3 12c0 1.66 4 3 9 3s9-1.34 9-3"/>',
  table: '<rect x="3" y="3" width="18" height="18" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="9" y1="9" x2="9" y2="21"/>',
  view: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/>',
  fn: '<path d="M4 20s2-1 2-8 2-8 2-8"/><line x1="6" y1="12" x2="12" y2="12"/><path d="M14 8h6l-6 8h6"/>',
  proc: '<rect x="4" y="4" width="16" height="16" rx="2"/><polyline points="9 10 12 13 9 16"/><line x1="14" y1="16" x2="17" y2="16"/>',
  chev: '<polyline points="9 6 15 12 9 18"/>',
};
const sqlSvg = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;

// ── Explorer ─────────────────────────────────────────────────────────────
// Built from the same /api/tables catalogue the picker uses, so it cannot
// offer an object the server would refuse to serve. Views, functions and
// procedures are only listed when the catalogue actually reports them.
function renderSqlExplorer() {
  const host = document.getElementById('sqlObjTree');
  if (!host) return;
  const q = ((document.getElementById('sqlObjSearch') || {}).value || '').toLowerCase();
  const tables = (typeof availableTables !== 'undefined' ? availableTables : [])
    .filter(t => !q || t.label.toLowerCase().includes(q) || String(t.key).toLowerCase().includes(q));

  const meta = (typeof dataSourceMeta !== 'undefined') ? dataSourceMeta : {};
  const dbName = meta.database || 'Sample data';

  const kindOf = t => (/^sql:/.test(t.key) && /vw_|^v_/i.test(t.label)) ? 'view' : 'table';
  const groups = { table: [], view: [] };
  tables.forEach(t => groups[kindOf(t)].push(t));

  const section = (kind, label) => {
    const list = groups[kind];
    if (!list.length) return '';
    return `<div class="lm-sec" style="padding:8px 6px 4px;">${label} <span class="n">${list.length}</span></div>`
      + list.map(t => {
        const open = sqlExpanded.has(t.key);
        const cols = open ? sqlColumnsFor(t.key) : [];
        return `<button data-obj="${escAttr(t.key)}" class="${open ? 'on' : ''}">
            ${sqlSvg(SQL_ICON[kind === 'view' ? 'view' : 'table'])}
            <span style="overflow:hidden;text-overflow:ellipsis;">${escHtml(t.label)}</span>
            <span class="n">${Number(t.rowCount || 0).toLocaleString()}</span>
          </button>`
          + (open ? `<div class="cols">${cols.length
            ? cols.map(c => `<div title="Click to insert">${escHtml(c)}</div>`).join('')
            : '<div>columns load when the table is opened</div>'}</div>` : '');
      }).join('');
  };

  host.innerHTML = `<div class="lm-sec" style="padding:4px 6px;">${sqlSvg(SQL_ICON.db)} ${escHtml(dbName)}</div>`
    + section('table', 'Tables')
    + section('view', 'Views')
    + (tables.length ? '' : '<div class="lm-empty">No objects match.</div>');

  host.querySelectorAll('[data-obj]').forEach(b => b.addEventListener('click', () => {
    const key = b.dataset.obj;
    if (sqlExpanded.has(key)) sqlExpanded.delete(key); else sqlExpanded.add(key);
    renderSqlExplorer();
  }));
  host.querySelectorAll('.cols div').forEach(d => d.addEventListener('click', () => sqlInsert(d.textContent)));
}

// Columns are only known for a table that has been loaded into the browser.
// Saying so is better than inventing a schema.
function sqlColumnsFor(key) {
  if (typeof currentTable !== 'undefined' && key === currentTable
    && typeof rawData !== 'undefined' && rawData.length) return Object.keys(rawData[0]);
  if (typeof tableCache !== 'undefined' && tableCache && tableCache[key] && tableCache[key].rows && tableCache[key].rows.length) {
    return Object.keys(tableCache[key].rows[0]);
  }
  return [];
}

function sqlInsert(text) {
  const ed = document.getElementById('qEditor');
  if (!ed) return;
  const at = ed.selectionStart || ed.value.length;
  ed.value = ed.value.slice(0, at) + text + ed.value.slice(at);
  ed.focus();
  ed.selectionStart = ed.selectionEnd = at + text.length;
  sqlSyncEditor();
}

// ── Tabs ─────────────────────────────────────────────────────────────────
function renderSqlTabs() {
  const host = document.getElementById('sqlTabs');
  if (!host) return;
  host.innerHTML = sqlTabs.map(t => `<button class="lm-qtab ${t.id === sqlTabId ? 'on' : ''}" data-tab="${t.id}">
      ${escHtml(t.name)}${sqlTabs.length > 1 ? `<span class="x" data-close="${t.id}">&times;</span>` : ''}
    </button>`).join('')
    + '<button class="add" id="sqlAddTab" title="New query tab">+</button>'
    + '<button class="lm-btn primary run" id="sqlRunTop">Run</button>';

  host.querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', e => {
    if (e.target.dataset.close) { sqlCloseTab(Number(e.target.dataset.close)); return; }
    sqlSelectTab(Number(b.dataset.tab));
  }));
  const add = document.getElementById('sqlAddTab');
  if (add) add.addEventListener('click', () => {
    sqlSaveCurrentTab();
    sqlTabs.push({ id: sqlTabSeq, name: 'Untitled ' + sqlTabSeq, sql: '' });
    sqlSelectTab(sqlTabSeq++);
  });
  const run = document.getElementById('sqlRunTop');
  if (run) run.addEventListener('click', () => runQuery());
}

function sqlCurrentTab() { return sqlTabs.find(t => t.id === sqlTabId); }
function sqlSaveCurrentTab() {
  const t = sqlCurrentTab();
  const ed = document.getElementById('qEditor');
  if (t && ed) t.sql = ed.value;
}
function sqlSelectTab(id) {
  sqlSaveCurrentTab();
  sqlTabId = id;
  const t = sqlCurrentTab();
  const ed = document.getElementById('qEditor');
  if (t && ed) ed.value = t.sql;
  renderSqlTabs();
  sqlSyncEditor();
}
function sqlCloseTab(id) {
  if (sqlTabs.length <= 1) return;
  const i = sqlTabs.findIndex(t => t.id === id);
  sqlTabs.splice(i, 1);
  if (sqlTabId === id) sqlTabId = sqlTabs[Math.max(0, i - 1)].id;
  sqlSelectTab(sqlTabId);
}

// ── Editor gutter ────────────────────────────────────────────────────────
function sqlSyncEditor() {
  const ed = document.getElementById('qEditor');
  const gutter = document.getElementById('qGutter');
  if (!ed || !gutter) return;
  const n = Math.max(1, ed.value.split('\n').length);
  gutter.textContent = Array.from({ length: n }, (_, i) => i + 1).join('\n');
  gutter.scrollTop = ed.scrollTop;
}

// ── After a run ──────────────────────────────────────────────────────────
function lmSqlAfterRun(status, sql, result) {
  const t = sqlCurrentTab();
  if (t) {
    t.sql = sql;
    // Name the tab after the query once it has run, the way the reference
    // labels tabs by what they do rather than "Untitled".
    if (/^Untitled/.test(t.name)) t.name = sqlGuessName(sql);
    renderSqlTabs();
  }
  sqlHistory.unshift({
    sql, status, at: result.startedAt || Date.now(),
    ms: result.elapsedMs != null ? result.elapsedMs : 0,
    rows: result.rows ? result.rows.length : 0,
    error: result.error || null,
  });
  sqlHistory = sqlHistory.slice(0, 20);
  sqlUnfilteredRows = result.rows || null;
  sqlSort = { col: null, dir: 'asc' };
  renderSqlHistory();
  renderSqlInfo(status, sql, result);
  const meta = document.getElementById('qResultMeta');
  if (meta) {
    meta.textContent = status === 'ok'
      ? `${result.rows.length} rows · ${result.elapsedMs} ms`
      : `failed after ${result.elapsedMs} ms`;
  }
}

function sqlGuessName(sql) {
  const from = /from\s+([\[\]\w.]+)/i.exec(sql);
  const name = from ? from[1].replace(/[\[\]]/g, '').split('.').pop() : 'Query';
  return name.slice(0, 22);
}

function renderSqlHistory() {
  const host = document.getElementById('sqlHistList');
  const count = document.getElementById('sqlHistCount');
  if (count) count.textContent = String(sqlHistory.length);
  if (!host) return;
  if (!sqlHistory.length) {
    host.innerHTML = '<div class="lm-empty" style="padding:10px 12px;">Nothing run yet this session.</div>';
    return;
  }
  host.innerHTML = sqlHistory.map((h, i) => {
    const t = new Date(h.at);
    const time = String(t.getHours()).padStart(2, '0') + ':' + String(t.getMinutes()).padStart(2, '0');
    const tone = h.status === 'ok' ? 'var(--muted)' : 'var(--danger)';
    return `<button data-hist="${i}">
      <span class="q">${escHtml(h.sql.replace(/\s+/g, ' ').slice(0, 64))}</span>
      <span class="m" style="color:${tone};">${time} · ${h.ms} ms${h.status === 'ok' ? ` · ${h.rows} rows` : ' · failed'}</span>
    </button>`;
  }).join('');
  host.querySelectorAll('[data-hist]').forEach(b => b.addEventListener('click', () => {
    const ed = document.getElementById('qEditor');
    if (ed) { ed.value = sqlHistory[Number(b.dataset.hist)].sql; ed.focus(); sqlSyncEditor(); }
  }));
}

function renderSqlInfo(status, sql, result) {
  const row = (k, v) => `<div class="lm-inforow"><span class="k">${escHtml(k)}</span><span class="v" title="${escAttr(String(v))}">${escHtml(String(v))}</span></div>`;
  const exec = document.getElementById('sqlExecInfo');
  const conn = document.getElementById('sqlConnInfo');
  const meta = (typeof dataSourceMeta !== 'undefined') ? dataSourceMeta : {};

  if (exec) {
    if (!status) exec.innerHTML = '<div class="lm-empty" style="padding:6px 12px;">No query has run yet.</div>';
    else {
      const t = new Date(result.startedAt || Date.now());
      exec.innerHTML = row('Status', status === 'ok' ? 'Succeeded' : 'Failed')
        + (status === 'ok' ? row('Rows returned', result.rows.length.toLocaleString()) : row('Error', result.error || '—'))
        + row('Elapsed', (result.elapsedMs != null ? result.elapsedMs : 0) + ' ms')
        + (result.rowsScanned ? row('Rows scanned', Number(result.rowsScanned).toLocaleString()) : '')
        + (result.truncated ? row('Capped at', Number(result.maxRows).toLocaleString()) : '')
        + row('Started', t.toTimeString().slice(0, 8));
    }
  }
  if (conn) {
    conn.innerHTML = row('Server', meta.server || 'sample (in-process)')
      + row('Database', meta.database || '—')
      + row('Mode', meta.sqlConnected ? 'DirectQuery' : 'Import');
  }

  // Objects referenced: parsed out of the query text, then matched against
  // the catalogue. Anything not in the catalogue is still listed, marked
  // unknown, rather than quietly dropped.
  const refs = document.getElementById('sqlObjRefs');
  const refCount = document.getElementById('sqlObjRefCount');
  if (refs) {
    const found = [];
    const re = /\b(?:from|join)\s+([\[\]\w.]+)/gi;
    let m;
    while ((m = re.exec(sql || ''))) {
      const name = m[1].replace(/[\[\]]/g, '');
      if (!found.includes(name)) found.push(name);
    }
    if (refCount) refCount.textContent = String(found.length);
    const known = (typeof availableTables !== 'undefined' ? availableTables : []);
    refs.innerHTML = found.length
      ? found.map(n => {
        const hit = known.find(t => String(t.key).toLowerCase().endsWith(n.toLowerCase()) || t.label.toLowerCase() === n.toLowerCase());
        return `<div class="lm-inforow"><span class="k" style="font-family:var(--font-mono);">${escHtml(n)}</span>
          <span class="v">${hit ? Number(hit.rowCount || 0).toLocaleString() + ' rows' : 'not in catalogue'}</span></div>`;
      }).join('')
      : '<div class="lm-empty" style="padding:2px 0;">—</div>';
  }
  const savedCount = document.getElementById('sqlSavedCount');
  if (savedCount) savedCount.textContent = String((typeof savedQueries !== 'undefined' ? savedQueries.length : 0));
}

// ── Result grid: sort and filter ─────────────────────────────────────────
function lmSortSqlResults(col) {
  if (!lastQueryResult || !lastQueryResult.rows.length) return;
  sqlSort = { col, dir: sqlSort.col === col && sqlSort.dir === 'asc' ? 'desc' : 'asc' };
  const dir = sqlSort.dir === 'asc' ? 1 : -1;
  lastQueryResult.rows = [...lastQueryResult.rows].sort((a, b) => {
    const x = a[col], y = b[col];
    if (x === y) return 0;
    if (x === null || x === undefined) return 1;
    if (y === null || y === undefined) return -1;
    if (typeof x === 'number' && typeof y === 'number') return (x - y) * dir;
    return String(x).localeCompare(String(y)) * dir;
  });
  renderQueryPreview();
}

function lmFilterSqlResults(term) {
  if (!lastQueryResult) return;
  if (sqlUnfilteredRows === null) sqlUnfilteredRows = lastQueryResult.rows;
  const t = String(term || '').toLowerCase();
  lastQueryResult.rows = !t ? sqlUnfilteredRows
    : sqlUnfilteredRows.filter(r => Object.values(r).some(v => String(v).toLowerCase().includes(t)));
  renderQueryPreview();
  const meta = document.getElementById('qResultMeta');
  if (meta) meta.textContent = `${lastQueryResult.rows.length} of ${sqlUnfilteredRows.length} rows`;
}

document.addEventListener('DOMContentLoaded', () => {
  renderSqlTabs();
  renderSqlExplorer();
  renderSqlHistory();
  renderSqlInfo(null, '', {});
  sqlSyncEditor();

  const ed = document.getElementById('qEditor');
  if (ed) {
    ed.addEventListener('input', sqlSyncEditor);
    ed.addEventListener('scroll', () => {
      const g = document.getElementById('qGutter');
      if (g) g.scrollTop = ed.scrollTop;
    });
  }
  const search = document.getElementById('sqlObjSearch');
  if (search) search.addEventListener('input', renderSqlExplorer);

  // The catalogue arrives after boot, so refresh the explorer once it has.
  let seen = -1;
  setInterval(() => {
    const n = (typeof availableTables !== 'undefined' ? availableTables.length : 0);
    if (n !== seen) { seen = n; renderSqlExplorer(); }
  }, 2000);
});
