/* ============================================================================
   DAX calculated columns
   ============================================================================
   A calculated column belongs to a table. That is not bookkeeping — it is the
   definition. The expression is evaluated once per row OF THAT TABLE, in a
   row context, and the result is stored on the row like any other column.

   Two consequences, both of which surprise people and both of which are
   correct:

     • `Sales[Qty] * Sales[Price]` is legal here and an error in a measure.
       Here there is a current row to read; in a measure there is not.

     • `SUM(Sales[Amount])` inside a calculated column gives the SAME grand
       total on every row. A row context does not filter anything, so nothing
       has narrowed the SUM. This is why `Sales[Amount] / SUM(Sales[Amount])`
       is the idiomatic "share of total" column.

   The old calculated columns had no table at all: they were computed against
   whichever table happened to be loaded and written onto `rawData`. Those
   keep working — they carry no `lang`, and `applyCalculatedColumns()` still
   handles them — but nothing new is written that way.

   MATERIALISED, DELIBERATELY

   The results are written onto the cached rows rather than computed on
   demand. A calculated column is a column: the join planner, the pivot
   engine, the Fields pane, filters, slicers and the DAX engine itself all
   expect to find it by looking at a row. Computing it lazily would mean
   teaching every one of those about a second kind of column.
   ========================================================================== */

// { id, name, table (app table key), expression, lang:'dax', dataType, error }
let daxColumns = [];
let daxColumnSeq = 1;

// Which (table, column) pairs this module has written, so a rename or delete
// can take its old values off the rows instead of leaving them behind.
const daxColumnApplied = new Map();      // "tableKey|name" -> true

function daxColumnKey(col) { return col.table + '|' + col.name; }

// ── Ordering ───────────────────────────────────────────────────────────────
// A calculated column may reference another one on the same table, so they
// have to be computed in dependency order. A cycle is reported on the columns
// involved rather than hanging.
function daxColumnOrder(cols) {
  const byName = {};
  cols.forEach(c => { byName[c.name] = c; });

  const state = {};        // name -> 'visiting' | 'done'
  const out = [];
  const cyclic = new Set();

  const deps = col => {
    try {
      const info = DaxParse.collectRefs(DaxParse.parse(col.expression));
      return info.refs
        .map(r => r.name)
        .filter(n => byName[n] && byName[n] !== col && byName[n].table === col.table);
    } catch (e) { return []; }
  };

  const visit = (col, stack) => {
    if (state[col.name] === 'done') return;
    if (state[col.name] === 'visiting') { cyclic.add(col.name); return; }
    state[col.name] = 'visiting';
    deps(col).forEach(d => visit(byName[d], stack.concat([col.name])));
    state[col.name] = 'done';
    out.push(col);
  };

  cols.forEach(c => visit(c, []));
  return { ordered: out, cyclic };
}

// ── Applying ───────────────────────────────────────────────────────────────
/**
 * Compute every DAX calculated column whose table is loaded, and write the
 * results onto that table's cached rows.
 *
 * Called after a table loads, after the model changes, and after a column is
 * added or edited. Cheap to call repeatedly: a table with no calculated
 * columns costs one lookup.
 */
function applyDaxColumns(onlyTable) {
  if (typeof DaxEval === 'undefined' || !daxColumns.length) return;

  const byTable = {};
  daxColumns.forEach(c => {
    if (onlyTable && c.table !== onlyTable) return;
    (byTable[c.table] = byTable[c.table] || []).push(c);
  });

  Object.keys(byTable).forEach(tableKey => {
    const cached = typeof tableCache !== 'undefined' ? tableCache[tableKey] : null;
    if (!cached || cached.rowsPending || !cached.rows.length) return;

    // The model has to be rebuilt from rows that do NOT yet contain the
    // columns being computed, or a column would see a stale copy of itself.
    invalidateDaxModel();
    const model = getDaxModel();
    if (!model) return;
    const names = daxTableNames();
    const daxName = names.byKey[tableKey];
    if (!daxName || !model.hasTable(daxName)) return;

    const { ordered, cyclic } = daxColumnOrder(byTable[tableKey]);

    ordered.forEach(col => {
      if (cyclic.has(col.name)) {
        col.error = 'This column refers to itself, directly or through another column.';
        return;
      }
      try {
        // Each column is computed against a model that already includes the
        // ones before it, which is what dependency order is for.
        invalidateDaxModel();
        const m = getDaxModel();
        const values = m.evaluateColumn(daxName, col.expression);
        cached.rows.forEach((row, i) => { row[col.name] = values[i]; });
        daxColumnApplied.set(daxColumnKey(col), true);
        col.error = null;
        col.dataType = daxColumnTypeOf(values);
        registerDaxColumnField(tableKey, col.name, col.dataType);
      } catch (e) {
        col.error = e.message;
        // A column that failed must not leave last run's values behind, or the
        // report keeps showing numbers from a formula that no longer exists.
        cached.rows.forEach(row => { delete row[col.name]; });
        daxColumnApplied.delete(daxColumnKey(col));
        unregisterDaxColumnField(tableKey, col.name);
      }
    });

    invalidateDaxModel();
  });
}

function daxColumnTypeOf(values) {
  let sawValue = false;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v === null || v === undefined || v === '') continue;
    sawValue = true;
    if (typeof v !== 'number' && isNaN(Number(v))) return 'text';
  }
  return sawValue ? 'number' : 'text';
}

// The Fields pane and the table picker read `availableTables`, so a
// calculated column has to appear there or it exists only inside the engine.
function registerDaxColumnField(tableKey, name, type) {
  const meta = (typeof availableTables !== 'undefined' ? availableTables : [])
    .find(t => t.key === tableKey);
  if (!meta) return;
  meta.numeric = (meta.numeric || []).filter(c => c !== name);
  meta.dimensions = (meta.dimensions || []).filter(c => c !== name);
  if (type === 'number') meta.numeric.push(name);
  else meta.dimensions.push(name);

  // …and the currently-loaded table's own field lists, which several older
  // screens read directly rather than going through availableTables.
  if (typeof currentTable !== 'undefined' && tableKey === currentTable && typeof fields !== 'undefined') {
    fields.numeric = (fields.numeric || []).filter(c => c !== name);
    fields.dimensions = (fields.dimensions || []).filter(c => c !== name);
    if (type === 'number') fields.numeric.push(name);
    else fields.dimensions.push(name);
  }
}

function unregisterDaxColumnField(tableKey, name) {
  const meta = (typeof availableTables !== 'undefined' ? availableTables : [])
    .find(t => t.key === tableKey);
  if (meta) {
    meta.numeric = (meta.numeric || []).filter(c => c !== name);
    meta.dimensions = (meta.dimensions || []).filter(c => c !== name);
  }
  if (typeof fields !== 'undefined') {
    fields.numeric = (fields.numeric || []).filter(c => c !== name);
    fields.dimensions = (fields.dimensions || []).filter(c => c !== name);
  }
}

// ── CRUD ───────────────────────────────────────────────────────────────────
function addDaxColumn(spec) {
  const name = String(spec.name || '').trim();
  const table = spec.table;
  const expression = String(spec.expression || '').trim();

  if (!name) return { ok: false, error: 'Give the column a name.' };
  if (!table) return { ok: false, error: 'Choose the table this column belongs to.' };
  if (!expression) return { ok: false, error: 'Give the column a formula.' };

  const model = getDaxModel();
  const names = daxTableNames();
  const daxName = names.byKey[table];

  // A calculated column must not collide with a real one, or with another
  // calculated column on the same table.
  if (model && daxName && model.columnsOf(daxName).indexOf(name) !== -1
      && !daxColumns.some(c => c.table === table && c.name === name && c.id === spec.id)) {
    return { ok: false, error: '"' + name + '" is already a column of ' + daxName + '.' };
  }
  const clash = daxColumns.find(c => c.table === table && c.name === name && c.id !== spec.id);
  if (clash) return { ok: false, error: 'That table already has a calculated column called "' + name + '".' };

  const check = daxValidate(expression, { mode: 'column', homeTable: daxName });
  if (!check.valid) return { ok: false, error: check.error, result: check };

  if (spec.id) {
    const existing = daxColumns.find(c => c.id === spec.id);
    if (existing) {
      if (existing.name !== name || existing.table !== table) {
        removeDaxColumnValues(existing);
      }
      Object.assign(existing, { name, table, expression, lang: 'dax' });
    }
  } else {
    daxColumns.push({
      id: 'dcol-' + (daxColumnSeq++), name, table, expression, lang: 'dax',
      dataType: null, error: null,
    });
  }

  applyDaxColumns(table);
  return { ok: true };
}

function removeDaxColumnValues(col) {
  const cached = typeof tableCache !== 'undefined' ? tableCache[col.table] : null;
  if (cached && cached.rows) cached.rows.forEach(row => { delete row[col.name]; });
  daxColumnApplied.delete(daxColumnKey(col));
  unregisterDaxColumnField(col.table, col.name);
}

function deleteDaxColumn(id) {
  const col = daxColumns.find(c => c.id === id);
  if (!col) return;
  removeDaxColumnValues(col);
  daxColumns = daxColumns.filter(c => c.id !== id);
  invalidateDaxModel();
  if (typeof renderAllViews === 'function') renderAllViews();
}

// A preview of the first few rows, so the formula can be checked against real
// values before it is saved. Far more useful than a validity tick alone.
function previewDaxColumn(table, expression, limit) {
  const names = daxTableNames();
  const daxName = names.byKey[table];
  const model = getDaxModel();
  if (!model || !daxName || !model.hasTable(daxName)) {
    return { ok: false, error: 'That table has not loaded yet.' };
  }
  const rows = model.tableNamed(daxName);
  if (!rows.length) return { ok: false, error: 'That table has no rows loaded yet.' };
  try {
    const n = limit || 5;
    const values = model.evaluateColumn(daxName, expression, { limit: n });
    return { ok: true, values, rows: rows.slice(0, values.length) };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

// Recompute after any table load, so a column on a table that was not in
// memory when it was written fills in as soon as the data arrives.
if (typeof window !== 'undefined') {
  const previousFetch = typeof fetchTableForModel === 'function' ? fetchTableForModel : null;
  if (previousFetch) {
    window.fetchTableForModel = function (key) {
      return previousFetch.apply(this, arguments).then(result => {
        if (daxColumns.some(c => c.table === key)) applyDaxColumns(key);
        return result;
      });
    };
  }
}

// ── The calculated-column panel ────────────────────────────────────────────
// Same editor as the measure dialog, in column mode — so a bare [Column] is
// offered first and does not read as an error, and the home table is the one
// selected here rather than whatever happens to be loaded.

let daxColumnEditingId = null;
let daxColumnEditor = null;

function initDaxColumnUI() {
  const expr = document.getElementById('calcColExpr');
  const tableSel = document.getElementById('calcColTable');
  const addBtn = document.getElementById('calcColAddBtn');
  const cancelBtn = document.getElementById('calcColCancelBtn');
  if (!expr || expr._daxEditor) return;

  // The picker is filled FIRST: the editor's home table is read from it, and
  // an empty select would hand the editor nothing to resolve columns against.
  populateDaxColumnTables();

  daxColumnEditor = attachDaxEditor(expr, {
    mode: 'column',
    homeTable: tableSel ? tableSel.value : null,
    onValidity: () => renderDaxColumnPreview(),
  });

  if (tableSel) {
    tableSel.addEventListener('change', () => {
      daxColumnEditor.setContext('column', tableSel.value);
      renderDaxColumnPreview();
    });
  }
  expr.addEventListener('input', () => {
    clearTimeout(daxColumnEditor._previewTimer);
    daxColumnEditor._previewTimer = setTimeout(renderDaxColumnPreview, 350);
  });

  if (addBtn) {
    // The old handler saved into the legacy list. Replacing the node drops
    // every listener attached to it rather than leaving two handlers racing.
    const fresh = addBtn.cloneNode(true);
    addBtn.parentNode.replaceChild(fresh, addBtn);
    fresh.addEventListener('click', saveDaxColumnFromForm);
  }
  if (cancelBtn) cancelBtn.addEventListener('click', resetDaxColumnForm);
}

// Someone wrote a bare column reference in the measure dialog. That is not a
// measure — it is a calculated column. Rather than explaining the difference,
// this carries the formula over to the panel that can accept it.
function moveMeasureToCalculatedColumn(expression, tableKey) {
  if (typeof closeMeasureModal === 'function') closeMeasureModal();
  if (typeof lmGoto === 'function') lmGoto('data');

  const expr = document.getElementById('calcColExpr');
  const tableSel = document.getElementById('calcColTable');
  if (!expr || !tableSel) return;

  resetDaxColumnForm();
  if (tableKey && [...tableSel.options].some(o => o.value === tableKey)) {
    tableSel.value = tableKey;
  }
  expr.value = String(expression || '').trim();
  if (daxColumnEditor) {
    daxColumnEditor.setContext('column', tableSel.value);
    daxColumnEditor.checkNow();
  }
  renderDaxColumnPreview();
  const nameEl = document.getElementById('calcColName');
  if (nameEl) nameEl.focus();
  if (typeof showToast === 'function') {
    showToast('Moved to calculated columns — give it a name and save.', 'ok');
  }
}

function populateDaxColumnTables() {
  const sel = document.getElementById('calcColTable');
  if (!sel) return;
  const names = daxTableNames();
  const previous = sel.value;
  sel.innerHTML = '';
  (typeof availableTables !== 'undefined' ? availableTables : []).forEach(t => {
    const o = document.createElement('option');
    o.value = t.key;
    o.textContent = names.byKey[t.key] || t.label;
    sel.appendChild(o);
  });
  if (previous && [...sel.options].some(o => o.value === previous)) sel.value = previous;
  else if (typeof currentTable !== 'undefined'
           && [...sel.options].some(o => o.value === currentTable)) sel.value = currentTable;

  // Filling the picker can change which table is selected, and the editor
  // resolves unqualified columns against exactly that table.
  if (daxColumnEditor && daxColumnEditor.homeTable !== sel.value) {
    daxColumnEditor.setContext('column', sel.value);
  }
}

function renderDaxColumnPreview() {
  const host = document.getElementById('calcColPreview');
  const expr = document.getElementById('calcColExpr');
  const tableSel = document.getElementById('calcColTable');
  if (!host || !expr || !tableSel) return;

  const formula = expr.value.trim();
  if (!formula) { host.style.display = 'none'; return; }

  const result = previewDaxColumn(tableSel.value, formula, 5);
  if (!result.ok) {
    // The formula is mid-edit most of the time, so a failed preview is normal
    // and is not shouted about — the status line already says what is wrong.
    host.style.display = 'none';
    return;
  }

  const names = daxTableNames();
  const daxName = names.byKey[tableSel.value];
  const model = getDaxModel();
  // A label column for the preview, so a row can be recognised.
  const labelCol = (model.columnsOf(daxName) || []).find(c => {
    const v = (result.rows[0] || {})[c];
    return typeof v === 'string' && v.length && v.length < 40;
  });

  host.innerHTML = '<div class="dax-preview-head">First ' + result.values.length + ' rows</div>'
    + '<table>' + result.values.map((v, i) => {
      const label = labelCol ? String(result.rows[i][labelCol]) : 'Row ' + (i + 1);
      const shown = (v === null || v === undefined || v === '')
        ? '(blank)'
        : (typeof v === 'number' ? v.toLocaleString(undefined, { maximumFractionDigits: 2 }) : String(v));
      return '<tr><td title="' + escAttr(label) + '">' + escHtml(label) + '</td>'
        + '<td title="' + escAttr(String(shown)) + '">' + escHtml(shown) + '</td></tr>';
    }).join('') + '</table>';
  host.style.display = '';
}

function saveDaxColumnFromForm() {
  const nameEl = document.getElementById('calcColName');
  const exprEl = document.getElementById('calcColExpr');
  const tableEl = document.getElementById('calcColTable');
  const errEl = document.getElementById('calcColError');
  if (!nameEl || !exprEl || !tableEl) return;
  errEl.style.display = 'none';

  const name = nameEl.value.trim();
  if (!/^[A-Za-z_][A-Za-z0-9_ ]*$/.test(name)) {
    errEl.textContent = 'Column name must start with a letter. Letters, numbers, spaces and underscores.';
    errEl.style.display = 'block';
    return;
  }

  const result = addDaxColumn({
    id: daxColumnEditingId, name, table: tableEl.value, expression: exprEl.value.trim(),
  });
  if (!result.ok) {
    errEl.textContent = result.error;
    errEl.style.display = 'block';
    return;
  }

  const col = daxColumns.find(c => c.name === name && c.table === tableEl.value);
  if (col && col.error) {
    errEl.textContent = col.error;
    errEl.style.display = 'block';
    return;
  }

  showToast((daxColumnEditingId ? 'Updated' : 'Added') + ' calculated column "' + name + '"', 'ok');
  resetDaxColumnForm();
  renderDaxColumnList();
  if (typeof renderAllViews === 'function') renderAllViews();
}

function editDaxColumn(id) {
  const col = daxColumns.find(c => c.id === id);
  if (!col) return;
  daxColumnEditingId = id;
  document.getElementById('calcColName').value = col.name;
  document.getElementById('calcColExpr').value = col.expression;
  const tableSel = document.getElementById('calcColTable');
  if (tableSel) tableSel.value = col.table;
  document.getElementById('calcColAddBtn').textContent = 'Save changes';
  document.getElementById('calcColCancelBtn').style.display = '';
  if (daxColumnEditor) {
    daxColumnEditor.setContext('column', col.table);
    daxColumnEditor.checkNow();
  }
  renderDaxColumnPreview();
}

function resetDaxColumnForm() {
  daxColumnEditingId = null;
  const name = document.getElementById('calcColName');
  const expr = document.getElementById('calcColExpr');
  if (name) name.value = '';
  if (expr) expr.value = '';
  const add = document.getElementById('calcColAddBtn');
  if (add) add.textContent = '+ Add Calculated Column';
  const cancel = document.getElementById('calcColCancelBtn');
  if (cancel) cancel.style.display = 'none';
  const err = document.getElementById('calcColError');
  if (err) err.style.display = 'none';
  const preview = document.getElementById('calcColPreview');
  if (preview) preview.style.display = 'none';
  if (daxColumnEditor) daxColumnEditor.checkNow();
}

// The list shows the table each column belongs to, because that is now the
// thing that decides what the formula means.
function renderDaxColumnList() {
  const el = document.getElementById('calcColList');
  if (!el) return;
  const names = daxTableNames();

  const legacy = (typeof calculatedColumns !== 'undefined' ? calculatedColumns : []);
  if (!daxColumns.length && !legacy.length) {
    el.innerHTML = '<div class="no-saved" style="font-size:11px;padding:6px 0;">No calculated columns yet.</div>';
    return;
  }

  el.innerHTML =
    daxColumns.map(c => `
      <div class="saved-calc-item${c.error ? ' has-error' : ''}">
        <div style="flex:1;min-width:0;">
          <div class="sc-name">${escHtml(c.name)}
            <span style="font-weight:400;color:var(--muted);font-size:10px;">
              · ${escHtml(names.byKey[c.table] || c.table)}</span>
          </div>
          <div class="sc-expr" title="${escAttr(c.expression)}">${escHtml(c.expression)}</div>
          ${c.error ? '<div class="sc-expr" style="color:var(--danger);">' + escHtml(c.error) + '</div>' : ''}
        </div>
        <span class="sc-action" data-edit="${escAttr(c.id)}" title="Edit">✎</span>
        <span class="sc-action" data-del="${escAttr(c.id)}" title="Delete">×</span>
      </div>`).join('')
    + legacy.map(c => `
      <div class="saved-calc-item">
        <div style="flex:1;min-width:0;">
          <div class="sc-name">${escHtml(c.name)}
            <span style="font-weight:400;color:var(--muted);font-size:10px;"> · older formula</span>
          </div>
          <div class="sc-expr" title="${escAttr(c.expression)}">${escHtml(c.expression)}</div>
        </div>
        <span class="sc-action" data-legacy-del="${escAttr(c.id)}" title="Delete">×</span>
      </div>`).join('');

  el.querySelectorAll('[data-edit]').forEach(b =>
    b.addEventListener('click', () => editDaxColumn(b.dataset.edit)));
  el.querySelectorAll('[data-del]').forEach(b =>
    b.addEventListener('click', () => {
      deleteDaxColumn(b.dataset.del);
      renderDaxColumnList();
    }));
  el.querySelectorAll('[data-legacy-del]').forEach(b =>
    b.addEventListener('click', () => {
      if (typeof deleteCalculatedColumn === 'function') deleteCalculatedColumn(b.dataset.legacyDel);
      renderDaxColumnList();
    }));
}

if (typeof window !== 'undefined') {
  const boot = () => { initDaxColumnUI(); renderDaxColumnList(); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
}
