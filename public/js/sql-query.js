// ── SQL Query window ──────────────────────────────────────────────────────
// A saved query stores the SQL, not just the rows it returned. Selecting it in
// the table picker re-runs it, so the data reflects the database as it is now
// rather than as it was when you first ran it.
let savedQueries = [];
let savedQuerySeq = 1;
let lastQueryResult = null;   // { rows, numeric, dimensions, sql }

async function runQuery() {
  const sqlText = document.getElementById('qEditor').value.trim();
  const status = document.getElementById('qStatus');
  const badge = document.getElementById('qResultBadge');
  // The results area is always present in the workbench layout; there is no
  // separate panel to reveal any more, so this is a no-op stand-in kept so
  // the flow below reads the same as it did.
  const panel = document.getElementById('qResultPanel') || { style: {} };
  if (!sqlText) { status.className = 'q-status err'; status.textContent = 'Type a query first.'; return; }

  const startedAt = Date.now();
  status.className = 'q-status';
  status.textContent = 'Running…';
  panel.style.display = 'none';
  document.getElementById('qExplainPanel').style.display = 'none';

  try {
    const res = await fetch('/api/query', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sql: sqlText }),
    });
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); }
    catch (e) { throw new Error(`Server returned HTTP ${res.status} but not JSON: ${text.slice(0, 200)}`); }
    if (!res.ok || json.error) throw new Error(json.error || `HTTP ${res.status}`);

    lastQueryResult = {
      rows: json.rows, numeric: json.numeric, dimensions: json.dimensions, sql: sqlText,
      elapsedMs: json.elapsedMs, truncated: !!json.truncated, maxRows: json.maxRows,
      startedAt: startedAt, rowsScanned: json.rowsScanned || null,
    };
    status.className = 'q-status ok';
    status.textContent = `${json.rows.length} row${json.rows.length === 1 ? '' : 's'} in ${json.elapsedMs} ms`
      + (json.truncated ? ` (capped at ${json.maxRows} \u2014 add a WHERE or TOP clause)` : '');
    badge.className = 'q-result-badge ok';
    badge.textContent = 'Succeeded';
    panel.style.display = '';
    renderQueryTypes();
    renderQueryPreview();
    if (typeof lmSqlAfterRun === 'function') lmSqlAfterRun('ok', sqlText, lastQueryResult);
  } catch (e) {
    lastQueryResult = null;
    status.className = 'q-status err';
    status.textContent = '';
    badge.className = 'q-result-badge err';
    badge.textContent = 'Failed';
    panel.style.display = '';
    document.getElementById('qTypes').innerHTML = '';
    document.getElementById('qPreview').innerHTML = `<div class="q-error">${escHtml(e.message)}</div>`;
    if (typeof lmSqlAfterRun === 'function') {
      lmSqlAfterRun('failed', sqlText, { elapsedMs: Date.now() - startedAt, error: e.message, startedAt });
    }
  }
}

// Compiles the query without running it — SQL Server's SHOWPLAN_ALL mode
// returns the estimated plan instead of any data, so this is genuinely
// read-only even for a query you're not confident about yet.
async function explainQuery() {
  const sqlText = document.getElementById('qEditor').value.trim();
  const explainPanel = document.getElementById('qExplainPanel');
  const explainPreview = document.getElementById('qExplainPreview');
  if (!sqlText) { showToast('Type a query first'); return; }

  explainPanel.style.display = '';
  explainPreview.innerHTML = '<div class="loading" style="padding:16px;"><div class="spinner"></div> Compiling…</div>';
  try {
    const res = await fetch('/api/query/explain', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sql: sqlText }),
    });
    const json = await res.json();
    if (!res.ok || json.error) throw new Error(json.error || `HTTP ${res.status}`);
    renderExplainPlan(json.plan || []);
  } catch (e) {
    explainPreview.innerHTML = `<div class="q-error">${escHtml(e.message)}</div>`;
  }
}

function renderExplainPlan(rows) {
  const el = document.getElementById('qExplainPreview');
  if (!rows.length) {
    el.innerHTML = '<div class="no-saved" style="padding:12px;">No plan returned.</div>';
    return;
  }
  const cols = Object.keys(rows[0]);
  let html = '<table><thead><tr>' + cols.map(c =>
    `<th onclick="lmSortSqlResults('${escAttr(c)}')" title="Sort by ${escAttr(c)}">${escHtml(c)}</th>`).join('') + '</tr></thead><tbody>';
  rows.forEach(r => {
    html += '<tr>' + cols.map(c => {
      const v = r[c];
      const isNum = typeof v === 'number';
      return `<td class="${isNum ? 'num-cell' : ''}">${v == null ? '\u2014' : escHtml(isNum ? fmt(v) : String(v))}</td>`;
    }).join('') + '</tr>';
  });
  html += '</tbody></table>';
  el.innerHTML = html;
}

// "Save as View" in the toolbar reuses the exact same save flow as the
// existing name-input-plus-button below the results — no second save
// mechanism, just a shortcut into the one that already exists.
function focusSaveAsView() {
  if (!lastQueryResult) { showToast('Run a query first'); return; }
  const input = document.getElementById('qSaveName');
  input.scrollIntoView({ behavior: 'smooth', block: 'center' });
  input.focus();
}

function renderQueryTypes() {
  const el = document.getElementById('qTypes');
  el.innerHTML = '';
  if (!lastQueryResult || !lastQueryResult.rows.length) return;
  Object.keys(lastQueryResult.rows[0]).forEach(col => {
    const isNum = lastQueryResult.numeric.includes(col);
    const chip = document.createElement('div');
    chip.className = 'q-type-chip ' + (isNum ? 'is-num' : 'is-dim');
    const name = document.createElement('span');
    name.textContent = col;
    const badge = document.createElement('span');
    badge.className = 'q-badge';
    badge.textContent = isNum ? 'measure' : 'dimension';
    chip.appendChild(name);
    chip.appendChild(badge);
    chip.title = 'Click to switch between measure and dimension';
    chip.addEventListener('click', () => {
      const r = lastQueryResult;
      if (r.numeric.includes(col)) {
        r.numeric = r.numeric.filter(c => c !== col);
        r.dimensions = [...r.dimensions, col];
      } else {
        r.dimensions = r.dimensions.filter(c => c !== col);
        r.numeric = [...r.numeric, col];
      }
      renderQueryTypes();
    });
    el.appendChild(chip);
  });
}

function renderQueryPreview() {
  const el = document.getElementById('qPreview');
  if (!lastQueryResult || !lastQueryResult.rows.length) {
    el.innerHTML = '<div class="no-saved" style="padding:12px;">The query ran but returned no rows.</div>';
    return;
  }
  const rows = lastQueryResult.rows;
  const cols = Object.keys(rows[0]);
  const shown = rows.slice(0, 50);
  let html = '<table><thead><tr>' + cols.map(c =>
    `<th onclick="lmSortSqlResults('${escAttr(c)}')" title="Sort by ${escAttr(c)}">${escHtml(c)}</th>`).join('') + '</tr></thead><tbody>';
  shown.forEach(r => {
    html += '<tr>' + cols.map(c => {
      const v = r[c];
      const isNum = typeof v === 'number';
      return `<td class="${isNum ? 'num-cell' : ''}">${v == null ? '\u2014' : escHtml(isNum ? fmt(v) : String(v))}</td>`;
    }).join('') + '</tr>';
  });
  html += '</tbody></table>';
  if (rows.length > shown.length) {
    html += `<div style="padding:9px 12px;font-size:11px;color:var(--muted);">Showing first ${shown.length} of ${rows.length} rows. All ${rows.length} are saved.</div>`;
  }
  el.innerHTML = html;
}

function saveQueryAsTable() {
  const nameEl = document.getElementById('qSaveName');
  const name = nameEl.value.trim();
  if (!lastQueryResult) { showToast('Run a query first'); return; }
  if (!name) { showToast('Give the table a name first'); return; }
  if (savedQueries.some(q => q.name.toLowerCase() === name.toLowerCase())) { showToast('A saved table already uses that name'); return; }
  if (!lastQueryResult.rows.length) { showToast('That query returned no rows'); return; }

  savedQueries.push({
    id: 'q' + (savedQuerySeq++),
    name,
    sql: lastQueryResult.sql,
    rows: lastQueryResult.rows,
    numeric: [...lastQueryResult.numeric],
    dimensions: [...lastQueryResult.dimensions],
  });
  nameEl.value = '';
  renderSavedQueries();
  populateTableSelect();
  showToast(`Saved "${name}" \u2014 pick it in the table list at the top`);
}

function deleteSavedQuery(id) {
  savedQueries = savedQueries.filter(q => q.id !== id);
  renderSavedQueries();
  populateTableSelect();
  if (currentTable === 'query:' + id) {
    currentTable = availableTables.length ? availableTables[0].key : null;
    resetAllStateForTableSwitch();
    boot();
  }
}

function renderSavedQueries() {
  const el = document.getElementById('qSavedList');
  if (!el) return;
  el.innerHTML = '';
  if (!savedQueries.length) {
    const none = document.createElement('div');
    none.className = 'no-saved';
    none.textContent = 'Nothing saved yet. Run a query above, then save it.';
    el.appendChild(none);
    return;
  }
  savedQueries.forEach(q => {
    const item = document.createElement('div');
    item.className = 'q-saved-item';
    const n = document.createElement('span'); n.className = 'q-saved-name'; n.textContent = q.name;
    const sqlEl = document.createElement('span'); sqlEl.className = 'q-saved-sql'; sqlEl.textContent = q.sql.replace(/\s+/g, ' '); sqlEl.title = q.sql;
    const rc = document.createElement('span'); rc.className = 'q-saved-rows'; rc.textContent = q.rows.length + ' rows';
    const edit = document.createElement('span'); edit.className = 'q-saved-del'; edit.textContent = '\u270e'; edit.title = 'Load this SQL back into the editor';
    edit.addEventListener('click', () => { document.getElementById('qEditor').value = q.sql; showToast('Loaded into the editor'); });
    const del = document.createElement('span'); del.className = 'q-saved-del'; del.textContent = '\u00d7'; del.title = 'Delete';
    del.addEventListener('click', () => deleteSavedQuery(q.id));
    item.appendChild(n); item.appendChild(sqlEl); item.appendChild(rc); item.appendChild(edit); item.appendChild(del);
    el.appendChild(item);
  });
}

