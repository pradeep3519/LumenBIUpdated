// ── Measures ──────────────────────────────────────────────────────────────
// A calculated column computes a new value PER ROW, before aggregation. A
// measure is the opposite: a formula computed AFTER aggregation, combining
// whole-group totals — "NetAmount / Quantity" as a measure gives the
// average price per group; the same expression as a calculated column would
// give a meaningless per-row ratio. Power BI draws exactly this line between
// calculated columns and DAX measures, and it's a real distinction, not
// just two ways of writing the same thing.

let measures = [];   // { id, name, expression, homeTable, description, displayFolder, format, formatString }
let editingMeasureId = null;
let measureSeq = 1;

function extractMeasureIdentifiers(expr) {
  return [...new Set(expr.match(/[A-Za-z_$][A-Za-z0-9_$]*/g) || [])];
}

// Compiles a measure's expression into a function that, given a set of rows
// (a subset/group from the pivot), sums each referenced field across those
// rows and evaluates the expression against those sums. Every identifier
// must be a NUMERIC field — summing a text column has no meaning, so that's
// rejected at definition time rather than silently producing NaN later.
function compileMeasure(expression, availableNumericFields) {
  if (!/^[a-zA-Z0-9_ \t.+\-*/()%,<>=!&|]+$/.test(expression)) {
    throw new Error('Only field names, numbers, and + - * / ( ) % comparison operators are allowed.');
  }
  const idents = extractMeasureIdentifiers(expression);
  const unknown = idents.filter(id => !availableNumericFields.includes(id));
  if (unknown.length) {
    throw new Error(`Unknown or non-numeric field(s): ${unknown.join(', ')}. Measures can only reference numeric fields.`);
  }
  // eslint-disable-next-line no-new-func
  const fn = new Function(...idents, `"use strict"; return (${expression});`);
  return rows => {
    const sums = idents.map(f => rows.reduce((acc, r) => {
      const v = Number(r[f]);
      return acc + (Number.isNaN(v) ? 0 : v);
    }, 0));
    try {
      const result = fn(...sums);
      return typeof result === 'number' && Number.isFinite(result) ? result : null;
    } catch (e) {
      return null;
    }
  };
}

// Called from pivot-builder.js's cellValueFor whenever a value field's
// agg === 'measure'. Recompiling on every cell is wasteful for a big table,
// so compiled functions are cached per measure id and invalidated whenever
// the measure list changes.
const measureCompileCache = {};

function invalidateMeasureCache(id) {
  if (id) delete measureCompileCache[id];
  else Object.keys(measureCompileCache).forEach(k => delete measureCompileCache[k]);
}

// `fieldTables` is the visual's column lineage — field name -> app table key,
// recorded when the field was dropped into the well. It travels with the cell
// filters because a filter on "Strategy" is meaningless without knowing WHICH
// Strategy, and the visual is the only thing that knows.
function evaluateMeasure(measureId, rows, cellFilters, fieldTables) {
  const measure = measures.find(m => m.id === measureId);
  if (!measure) return null;

  // A DAX measure goes to the real engine, with the cell's filter context.
  // A measure written in the older expression language keeps its old meaning
  // until somebody converts it — reinterpreting it silently would change
  // numbers in reports that have already been signed off.
  if (typeof daxLangOf === 'function' && daxLangOf(measure) === 'dax') {
    try {
      return daxEvaluateMeasure(measure, cellFilters || {},
        fieldTables || (typeof daxLineageHints === 'function' ? daxLineageHints(null) : {}));
    } catch (e) {
      if (typeof daxReportOnce === 'function') daxReportOnce(measure, e);
      return null;
    }
  }

  try {
    if (!measureCompileCache[measureId]) {
      const availableNumericFields = rawData.length ? Object.keys(rawData[0]).filter(f => typeof rawData[0][f] === 'number' || (fields.numeric || []).includes(f)) : (fields.numeric || []);
      measureCompileCache[measureId] = compileMeasure(measure.expression, fields.numeric || availableNumericFields);
    }
    return measureCompileCache[measureId](rows);
  } catch (e) {
    return null;
  }
}

function addMeasure() {
  const nameInput = document.getElementById('measureNameInput');
  const exprInput = document.getElementById('measureExprInput');
  const errorEl = document.getElementById('measureError');
  errorEl.style.display = 'none';

  const name = nameInput.value.trim();
  const expression = exprInput.value.trim();
  if (!name || !expression) {
    errorEl.textContent = 'Give the measure a name and an expression.';
    errorEl.style.display = 'block';
    return;
  }
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
    errorEl.textContent = 'Measure name must start with a letter and contain no spaces.';
    errorEl.style.display = 'block';
    return;
  }
  const clash = measures.find(m => m.name === name && m.id !== editingMeasureId);
  if (clash) {
    errorEl.textContent = `A measure named "${name}" already exists.`;
    errorEl.style.display = 'block';
    return;
  }
  // New measures are DAX. The old expression language is still evaluated for
  // measures that already exist, but nothing new is written in it — see the
  // note in dax-bridge.js about why the two are kept apart rather than one
  // being silently reinterpreted as the other.
  const lang = (typeof daxValidate === 'function') ? 'dax' : 'legacy';

  if (lang === 'dax') {
    const check = daxValidate(expression);
    if (!check.valid) {
      errorEl.innerHTML = escHtml(check.error)
        + (check.kind === 'function'
          ? '' : '<br><span style="opacity:.75;">Measures are DAX. For example: '
            + '<code>DIVIDE(SUM(Sales[Amount]), SUM(Sales[Qty]))</code></span>');
      errorEl.style.display = 'block';
      return;
    }
  } else {
    try {
      compileMeasure(expression, fields.numeric || []);
    } catch (e) {
      errorEl.textContent = e.message;
      errorEl.style.display = 'block';
      return;
    }
  }

  const extra = {
    lang,
    homeTable: document.getElementById('measureHomeTable').value || currentTable,
    description: document.getElementById('measureDescription').value.trim(),
    displayFolder: document.getElementById('measureDisplayFolder').value.trim(),
    format: document.getElementById('measureFormat').value,
    formatString: document.getElementById('measureFormatString').value.trim(),
  };

  if (editingMeasureId) {
    const m = measures.find(x => x.id === editingMeasureId);
    if (m) {
      const nameChanged = m.name !== name;
      Object.assign(m, { name, expression, ...extra });
      if (nameChanged) {
        // A rename must propagate anywhere the old name was already
        // referenced, or the Values well and the expression cache would
        // silently point at a measure that no longer exists.
        zones.values.forEach(v => { if (v.agg === 'measure' && v.measureId === m.id) v.name = name; });
      }
      invalidateMeasureCache(m.id);
    }
    showToast(`Updated measure "${name}"`, 'ok');
  } else {
    measures.push({ id: 'measure-' + (measureSeq++), name, expression, ...extra });
    showToast(`Added measure "${name}"`, 'ok');
  }
  // The engine caches a model built from the measure list, so a new or edited
  // measure has to drop it — otherwise the formula just saved is evaluated
  // against a model that predates it.
  if (typeof invalidateDaxModel === 'function') { invalidateDaxModel(); daxClearReported(); }
  resetMeasureForm();
  renderMeasuresList();
  if (typeof renderModelExplorer === 'function') renderModelExplorer();
}

function resetMeasureForm() {
  editingMeasureId = null;
  document.getElementById('measureNameInput').value = '';
  document.getElementById('measureExprInput').value = '';
  document.getElementById('measureDescription').value = '';
  document.getElementById('measureDisplayFolder').value = '';
  document.getElementById('measureFormat').value = 'general';
  document.getElementById('measureFormatString').value = '';
  document.getElementById('measureAddBtn').textContent = '+ Add Measure';
  const homeSel = document.getElementById('measureHomeTable');
  if (homeSel) homeSel.value = currentTable || '';
  if (typeof syncDaxMeasureHome === 'function') syncDaxMeasureHome();
}

function editMeasure(id) {
  const m = measures.find(x => x.id === id);
  if (!m) return;
  editingMeasureId = id;
  document.getElementById('measureNameInput').value = m.name;
  document.getElementById('measureExprInput').value = m.expression;
  document.getElementById('measureDescription').value = m.description || '';
  document.getElementById('measureDisplayFolder').value = m.displayFolder || '';
  document.getElementById('measureFormat').value = m.format || 'general';
  document.getElementById('measureFormatString').value = m.formatString || '';
  const homeSel = document.getElementById('measureHomeTable');
  if (homeSel) homeSel.value = m.homeTable || currentTable || '';
  if (typeof syncDaxMeasureHome === 'function') syncDaxMeasureHome();
  document.getElementById('measureAddBtn').textContent = 'Save Measure';
  document.getElementById('measureNameInput').focus();
}

function deleteMeasure(id) {
  measures = measures.filter(m => m.id !== id);
  invalidateMeasureCache(id);
  // A deleted measure that's already sitting in a report's Values well would
  // silently compute nothing — pull it out so the report stays honest about
  // what it can actually show, rather than showing blank/dash cells forever.
  zones.values = zones.values.filter(v => !(v.agg === 'measure' && v.measureId === id));
  if (editingMeasureId === id) resetMeasureForm();
  renderMeasuresList();
  renderZonePills();
  renderReport();
  if (typeof renderModelExplorer === 'function') renderModelExplorer();
}

function addMeasureToValues(id) {
  const measure = measures.find(m => m.id === id);
  if (!measure) return;
  zones.values.push({ name: measure.name, agg: 'measure', measureId: id });
  renderZonePills();
  renderReport();
  closeMeasureModal();
  showToast(`Added "${measure.name}" to Values`);
}

function renderMeasuresList() {
  const host = document.getElementById('measuresList');
  if (!host) return;
  host.innerHTML = '';
  if (!measures.length) {
    const none = document.createElement('div');
    none.className = 'no-saved';
    none.textContent = 'No measures defined yet.';
    host.appendChild(none);
    return;
  }
  measures.forEach(m => {
    const item = document.createElement('div');
    item.className = 'calc-col-item';
    item.title = m.expression;
    item.style.cursor = 'pointer';
    const nameEl = document.createElement('span');
    nameEl.className = 'name';
    nameEl.textContent = m.name;
    const exprEl = document.createElement('span');
    exprEl.className = 'expr';
    exprEl.textContent = (m.displayFolder ? `[${m.displayFolder}] ` : '') + m.expression;
    const add = document.createElement('span');
    add.textContent = '+';
    add.title = 'Add to Values';
    add.style.cssText = 'cursor:pointer;color:var(--accent);font-weight:700;margin-right:6px;';
    add.addEventListener('click', e => { e.stopPropagation(); addMeasureToValues(m.id); });
    const del = document.createElement('span');
    del.className = 'del';
    del.textContent = '×';
    del.addEventListener('click', e => { e.stopPropagation(); deleteMeasure(m.id); });
    item.appendChild(nameEl);
    item.appendChild(exprEl);
    item.appendChild(add);
    item.appendChild(del);
    item.addEventListener('click', () => editMeasure(m.id));
    host.appendChild(item);
  });
}

function populateMeasureHomeTableOptions() {
  const sel = document.getElementById('measureHomeTable');
  if (!sel || typeof availableTables === 'undefined') return;
  const previous = sel.value;
  sel.innerHTML = availableTables.map(t => `<option value="${t.key}">${t.label}</option>`).join('');
  if (previous && [...sel.options].some(o => o.value === previous)) sel.value = previous;
  else if (currentTable && [...sel.options].some(o => o.value === currentTable)) sel.value = currentTable;
  if (typeof syncDaxMeasureHome === 'function') syncDaxMeasureHome();
}

function openMeasureModal(id) {
  document.getElementById('measureModal').style.display = 'flex';
  populateMeasureHomeTableOptions();
  renderMeasuresList();
  if (id) editMeasure(id); else resetMeasureForm();
}

function closeMeasureModal() {
  document.getElementById('measureModal').style.display = 'none';
  resetMeasureForm();
}

document.addEventListener('DOMContentLoaded', () => {
  const btn = document.getElementById('measureAddBtn');
  if (btn) btn.addEventListener('click', addMeasure);
});
