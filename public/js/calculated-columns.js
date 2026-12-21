// ── Calculated Columns ───────────────────────────────────────────────────
// A calculated column adds a new field to every row of rawData, computed
// from a small expression over the other fields (e.g. "MarketValue - CostValue").
// Like saved calculations, these are stored as FORMULA + NAME, not a frozen
// value, so they recompute automatically whenever the underlying data changes.
//
// The expression language is deliberately tiny: field names, numbers,
// + - * / ( ) % comparison/ternary operators, and a small allow-list of
// built-in functions below — never arbitrary JS, never a method call on a
// field's value. It's compiled with `new Function`, scoped to ONLY the
// field names and functions actually referenced (never the whole row
// object, never arbitrary globals).

let calculatedColumns = []; // { id, name, expression, error }
let calcColSeq = 1;

// Dates in this app are always ISO strings like "2026-01-04" (both backends
// normalize them that way) with no time component — using the UTC getters
// specifically avoids an off-by-one-day bug near midnight in timezones
// behind UTC, which plain getFullYear()/getMonth()/getDate() would hit.
function calcColParseDate(v) {
  if (v === null || v === undefined || v === '') return null;
  const d = new Date(v);
  return isNaN(d.getTime()) ? null : d;
}
const CALC_COL_FUNCTIONS = {
  YEAR:    v => { const d = calcColParseDate(v); return d ? d.getUTCFullYear() : null; },
  MONTH:   v => { const d = calcColParseDate(v); return d ? d.getUTCMonth() + 1 : null; },   // 1-12
  DAY:     v => { const d = calcColParseDate(v); return d ? d.getUTCDate() : null; },         // day of month
  WEEKDAY: v => { const d = calcColParseDate(v); return d ? d.getUTCDay() : null; },           // 0=Sun..6=Sat
  ROUND:   (v, n) => { const num = Number(v); return Number.isNaN(num) ? null : Number(num.toFixed(n === undefined ? 0 : n)); },
  ABS:     v => { const num = Number(v); return Number.isNaN(num) ? null : Math.abs(num); },
  UPPER:   v => (v === null || v === undefined) ? null : String(v).toUpperCase(),
  LOWER:   v => (v === null || v === undefined) ? null : String(v).toLowerCase(),
};
const CALC_COL_FUNCTION_NAMES = Object.keys(CALC_COL_FUNCTIONS);

function extractIdentifiers(expr) {
  return [...new Set(expr.match(/[A-Za-z_$][A-Za-z0-9_$]*/g) || [])];
}

// An identifier is a function call, not a field reference, if it's
// immediately followed by "(" (ignoring whitespace) in the expression.
function identifierIsCalledAsFunction(expr, name) {
  const re = new RegExp('\\b' + name + '\\s*\\(');
  return re.test(expr);
}

function compileCalculatedColumn(expression, availableFields) {
  if (!/^[a-zA-Z0-9_ \t.+\-*/()%,<>=!&|?:'"]+$/.test(expression)) {
    throw new Error('Only field names, numbers, functions like YEAR(...), and + - * / ( ) % comparison operators are allowed.');
  }
  const idents = extractIdentifiers(expression);
  const fieldRefs = [];
  const functionRefs = [];
  const unknown = [];
  idents.forEach(id => {
    const calledAsFunction = identifierIsCalledAsFunction(expression, id);
    if (calledAsFunction) {
      if (CALC_COL_FUNCTION_NAMES.includes(id)) functionRefs.push(id);
      else unknown.push(`${id}() — unknown function. Available: ${CALC_COL_FUNCTION_NAMES.join(', ')}`);
    } else if (availableFields.includes(id)) {
      fieldRefs.push(id);
    } else {
      unknown.push(id);
    }
  });
  if (unknown.length) {
    throw new Error(`Unknown field(s)/function(s): ${unknown.join(', ')}. (Field names with spaces can't be used here.)`);
  }
  const allNames = [...fieldRefs, ...functionRefs];
  // eslint-disable-next-line no-new-func
  const fn = new Function(...allNames, `"use strict"; return (${expression});`);
  return row => {
    try {
      const args = [...fieldRefs.map(f => row[f]), ...functionRefs.map(f => CALC_COL_FUNCTIONS[f])];
      return fn(...args);
    }
    catch (e) { return null; }
  };
}

// Called once per render pass (see renderAllViews in boot.js). Idempotent —
// safe to call repeatedly, just overwrites the same fields each time.
function applyCalculatedColumns() {
  if (!calculatedColumns.length || !rawData.length) return;
  const baseFields = Object.keys(rawData[0]);
  calculatedColumns.forEach(col => {
    let compute;
    try {
      compute = compileCalculatedColumn(col.expression, baseFields.concat(calculatedColumns.filter(c => c !== col).map(c => c.name)));
      col.error = null;
    } catch (e) {
      col.error = e.message;
      return;
    }
    let allNumeric = true;
    rawData.forEach(row => {
      const v = compute(row);
      row[col.name] = v;
      if (typeof v !== 'number' || Number.isNaN(v)) allNumeric = false;
    });
    if (allNumeric) {
      fields.dimensions = fields.dimensions.filter(f => f !== col.name);
      if (!fields.numeric.includes(col.name)) fields.numeric.push(col.name);
    } else {
      fields.numeric = fields.numeric.filter(f => f !== col.name);
      if (!fields.dimensions.includes(col.name)) fields.dimensions.push(col.name);
    }
  });
}

function addCalculatedColumn() {
  const nameInput = document.getElementById('calcColName');
  const exprInput = document.getElementById('calcColExpr');
  const errorEl = document.getElementById('calcColError');
  errorEl.style.display = 'none';

  const name = nameInput.value.trim();
  const expression = exprInput.value.trim();
  if (!name || !expression) {
    errorEl.textContent = 'Give the column a name and an expression.';
    errorEl.style.display = 'block';
    return;
  }
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
    errorEl.textContent = 'Column name must start with a letter and contain no spaces (use letters, numbers, underscores).';
    errorEl.style.display = 'block';
    return;
  }
  if (calculatedColumns.some(c => c.name === name)) {
    errorEl.textContent = `A calculated column named "${name}" already exists.`;
    errorEl.style.display = 'block';
    return;
  }

  const baseFields = rawData.length ? Object.keys(rawData[0]) : [];
  try {
    compileCalculatedColumn(expression, baseFields.concat(calculatedColumns.map(c => c.name)));
  } catch (e) {
    errorEl.textContent = e.message;
    errorEl.style.display = 'block';
    return;
  }

  calculatedColumns.push({ id: 'ccol-' + (calcColSeq++), name, expression, error: null });
  nameInput.value = '';
  exprInput.value = '';
  renderAllViews();
  showToast(`Added calculated column "${name}"`, 'ok');
}

function deleteCalculatedColumn(id) {
  calculatedColumns = calculatedColumns.filter(c => c.id !== id);
  renderAllViews();
}

function renderCalculatedColumnsList() {
  const el = document.getElementById('calcColList');
  if (!el) return;
  el.innerHTML = '';
  if (!calculatedColumns.length) {
    const none = document.createElement('div');
    none.className = 'no-saved';
    none.textContent = 'None yet.';
    el.appendChild(none);
    return;
  }
  calculatedColumns.forEach(col => {
    const item = document.createElement('div');
    item.className = 'calc-col-item' + (col.error ? ' has-error' : '');
    item.title = col.error ? col.error : col.expression;
    const nameEl = document.createElement('span');
    nameEl.className = 'name';
    // textContent, so an icon needs the element rather than a string.
  nameEl.textContent = col.name;
  if (col.error) nameEl.prepend(iconEl('alert-triangle', { className: 'cc-err' }));
    const exprEl = document.createElement('span');
    exprEl.className = 'expr';
    exprEl.textContent = col.expression;
    const del = document.createElement('span');
    del.className = 'del';
    del.textContent = '×';
    del.addEventListener('click', () => deleteCalculatedColumn(col.id));
    item.appendChild(nameEl);
    item.appendChild(exprEl);
    item.appendChild(del);
    el.appendChild(item);
  });
}

document.addEventListener('DOMContentLoaded', () => {
  const btn = document.getElementById('calcColAddBtn');
  if (btn) btn.addEventListener('click', addCalculatedColumn);
});
