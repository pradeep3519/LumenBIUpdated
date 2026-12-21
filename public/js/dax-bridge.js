/* ============================================================================
   DAX in Lumen BI — the bridge
   ============================================================================
   dax-parse.js and dax-eval.js know nothing about this app. This file is what
   connects them: it builds a DaxModel out of the tables and relationships the
   app already has, translates a visual's cell into a filter context, and keeps
   the older expression language working for measures written before any of
   this existed.

   THE CELL IS THE FILTER CONTEXT

   The pivot engine computes a cell by narrowing rows to a row/column combo —
   Category = "Bikes", Year = 2025. That combo IS the filter context, and it
   has to reach the engine as columns and values rather than as pre-filtered
   rows. If all the engine received were the surviving rows, CALCULATE(...,
   ALL(Products)) could not undo the filter it is there to undo, and every
   percent-of-total measure would return 100%.

   BACKWARDS COMPATIBILITY, WHICH MATTERS HERE

   Measures written before today use a tiny expression language: bare column
   names, summed per group, evaluated as arithmetic. `NetAmount / Quantity`
   means SUM(NetAmount) / SUM(Quantity) there.

   That string is also *syntactically* valid DAX — and in DAX it means
   something else entirely (bare column references, which are an error outside
   a row context). Silently reinterpreting existing measures would change
   numbers in reports people have already signed off. So every measure carries
   a `lang`: 'legacy' for anything that predates this, 'dax' for anything
   written from now on. Nothing is reinterpreted without being converted, and
   the converter is explicit about what it produced.
   ========================================================================== */

// ── Building the model ─────────────────────────────────────────────────────
// Rebuilt when the tables or relationships change, not per evaluation: the
// engine indexes columns on first use and that work should be reused across
// every cell of a matrix.
let daxModelCache = null;
let daxModelSignature = null;

function daxTableLabel(key) {
  const meta = (typeof availableTables !== 'undefined' ? availableTables : []).find(t => t.key === key);
  if (meta && meta.label) return meta.label;
  return String(key).replace(/^[a-z]+:/, '').replace(/^dbo\./, '');
}

// DAX refers to tables by name, the app by key, and two sources can produce
// the same label ("FundPerformance" from SQL and from sample data). The map
// is built once and both directions are kept, so a formula written against a
// name still resolves to exactly one key.
function daxTableNames() {
  const byName = {};
  const byKey = {};
  // Every table in the catalogue, not only the ones whose rows happen to be
  // in memory. A formula has to be writable and checkable against a table
  // before anybody has opened it.
  const cataloguedKeys = (typeof availableTables !== 'undefined' ? availableTables : []).map(t => t.key);
  const cachedKeys = Object.keys(typeof tableCache !== 'undefined' ? tableCache : {});
  const loaded = [...new Set(cataloguedKeys.concat(cachedKeys))];
  loaded.forEach(key => {
    let name = daxTableLabel(key);
    if (byName[name] && byName[name] !== key) {
      // Two tables want the same name. The second keeps its key as a suffix
      // rather than quietly shadowing the first.
      name = name + ' (' + key.split(':')[0] + ')';
    }
    byName[name] = key;
    byKey[key] = name;
  });
  return { byName, byKey };
}

function daxModelSignatureNow() {
  const loaded = Object.keys(typeof tableCache !== 'undefined' ? tableCache : {})
    .filter(k => tableCache[k] && !tableCache[k].rowsPending)
    .map(k => k + ':' + tableCache[k].rows.length)
    .sort()
    .join('|');
  const rels = (typeof relationships !== 'undefined' ? relationships : [])
    .filter(r => r.active !== false)
    .map(r => [r.fromTable, r.toTable, JSON.stringify(r.clauses), r.crossFilter || 'single'].join('~'))
    .sort()
    .join('|');
  const ms = (typeof measures !== 'undefined' ? measures : [])
    .map(m => m.id + ':' + m.expression + ':' + (m.lang || 'legacy') + ':' + (m.homeTable || ''))
    .join('|');
  const cc = (typeof daxColumns !== 'undefined' ? daxColumns : [])
    .map(c => c.id + ':' + c.table + ':' + c.name + ':' + c.expression)
    .join('|');
  return loaded + '#' + rels + '#' + ms + '#' + cc;
}

function getDaxModel() {
  if (typeof DaxEval === 'undefined') return null;
  const sig = daxModelSignatureNow();
  if (daxModelCache && daxModelSignature === sig) return daxModelCache;

  const names = daxTableNames();
  const tables = {};
  const columns = {};
  Object.keys(names.byKey).forEach(key => {
    const name = names.byKey[key];
    const cached = (typeof tableCache !== 'undefined') ? tableCache[key] : null;
    if (cached && !cached.rowsPending) tables[name] = cached.rows;
    // The table currently open lives in `rawData`. boot() writes it to
    // tableCache too, so this rarely fires — but the two must never be able to
    // disagree, because the failure mode when they do is a measure that
    // silently aggregates nothing rather than an error anybody can see.
    if (!tables[name] && typeof currentTable !== 'undefined' && key === currentTable
        && typeof rawData !== 'undefined' && rawData.length) {
      tables[name] = rawData;
    }
    // The schema is declared either way, so a formula against a table that is
    // not loaded yet validates instead of reading as an unknown column.
    const meta = (typeof availableTables !== 'undefined' ? availableTables : []).find(t => t.key === key);
    const cols = meta
      ? [...(meta.numeric || []), ...(meta.dimensions || [])]
      : (cached && cached.rows.length ? Object.keys(cached.rows[0]) : []);
    if (cols.length) columns[name] = cols;
  });

  // A relationship in this app is fromTable -> toTable with clauses. The
  // engine wants the MANY side as `from` and the ONE side as `to`, because
  // that is the direction filters travel. Which side is which is decided by
  // row count: the smaller table is the dimension. Guessing is unavoidable
  // until the Model tab records cardinality explicitly, and this is the guess
  // that is right for every star schema.
  const rels = [];
  (typeof relationships !== 'undefined' ? relationships : [])
    .filter(r => r.active !== false)
    .forEach(r => {
      const fromName = names.byKey[r.fromTable];
      const toName = names.byKey[r.toTable];
      if (!fromName || !toName) return;
      (r.clauses || []).forEach(c => {
        const fromRows = (tables[fromName] || []).length;
        const toRows = (tables[toName] || []).length;
        const manyFirst = fromRows >= toRows;
        rels.push({
          fromTable: manyFirst ? fromName : toName,
          fromColumn: manyFirst ? c.fromCol : c.toCol,
          toTable: manyFirst ? toName : fromName,
          toColumn: manyFirst ? c.toCol : c.fromCol,
          bidirectional: r.crossFilter === 'both',
          active: true,
        });
      });
    });

  const ms = {};
  const measureHome = {};
  (typeof measures !== 'undefined' ? measures : []).forEach(m => {
    if (daxLangOf(m) !== 'dax') return;
    ms[m.name] = m.expression;
    // The table a measure belongs to, so an unqualified column inside it
    // resolves there — however deeply that measure is referenced from.
    const home = names.byKey[m.homeTable];
    if (home) measureHome[m.name] = home;
  });

  // A calculated column is a column of its table from the moment it is
  // written, before it has been computed. Declaring it here is what lets a
  // formula reference another calculated column and still validate.
  (typeof daxColumns !== 'undefined' ? daxColumns : []).forEach(c => {
    const name = names.byKey[c.table];
    if (!name) return;
    if (!columns[name]) columns[name] = [];
    if (columns[name].indexOf(c.name) === -1) columns[name].push(c.name);
  });

  daxModelCache = new DaxEval.DaxModel({
    tables, columns, relationships: rels, measures: ms, measureHome,
  });
  daxModelCache._names = names;
  daxModelSignature = sig;
  return daxModelCache;
}

function invalidateDaxModel() {
  daxModelCache = null;
  daxModelSignature = null;
}

// A measure written before the engine existed keeps its old meaning until
// somebody converts it. `lang` is only ever set explicitly.
function daxLangOf(measure) {
  return measure && measure.lang === 'dax' ? 'dax' : 'legacy';
}

// ── Writing a reference the parser will accept ─────────────────────────────
// This app's table labels are display names — "Holdings (quarterly
// positions)", "Fund Performance (monthly NAV)". DAX only accepts a bare
// table name when it looks like an identifier; anything else has to be
// single-quoted, with internal quotes doubled. Anything that offers the user
// a reference to paste has to go through here, or the first formula they
// write fails to parse for a reason that is not their fault.
function daxQuoteTable(name) {
  if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return name;
  return "'" + String(name).replace(/'/g, "''") + "'";
}

// A full, paste-ready column reference for a table key and column.
function daxRef(tableKey, column) {
  const names = daxTableNames();
  const name = names.byKey[tableKey] || daxTableLabel(tableKey);
  return daxQuoteTable(name) + '[' + column + ']';
}

// The reference for a column as the FIELDS PANE knows it — used by the
// measure editor's field list, where the person has picked a field and wants
// the formula text for it.
function daxRefForField(column, tableKey) {
  if (tableKey) return daxRef(tableKey, column);
  const model = getDaxModel();
  if (!model) return '[' + column + ']';
  const owner = daxOwnerOf(column, model);
  return owner ? daxQuoteTable(owner) + '[' + column + ']' : '[' + column + ']';
}

// ── Column lineage: which table a field in a visual came from ──────────────
// Power BI never hits this problem, and the reason decides the shape of
// everything below. A field in a Power BI visual well is not the string
// "Strategy" — it is a column reference, 'FundPerformance'[Strategy], carried
// from the moment it was dragged out of the Fields pane (a tree BY TABLE, so
// the table is known at pick time) all the way into the SUMMARIZECOLUMNS the
// visual generates. Two tables with a Strategy column give two DIFFERENT
// fields that merely display the same word. Ambiguity is therefore a
// formula-AUTHORING problem only. It cannot arise from a visual, because a
// visual never refers to a column by name.
//
// This app records the same thing already — `v.fieldTables`, written by
// noteFieldTable() the moment a field is dropped, read back by
// tableOwningField(). The DAX path was throwing it away and re-deriving the
// owner from the data, which is how a matrix over eleven tables ends up asking
// the engine to resolve a bare "Strategy" and getting an ambiguity error the
// person cannot act on from inside a chart.
//
// Returns field name -> app table KEY.
function daxLineageHints(v) {
  if (v && typeof visualFieldPrefs === 'function') return visualFieldPrefs(v);
  // The Pivot Builder and the Dashboard have no visual object; `fieldSource`
  // is the same record kept globally. It holds a display LABEL rather than a
  // key for the joined-model and saved-query sources, so only real keys are
  // trusted — a label would resolve to nothing and quietly do no good.
  if (typeof fieldSource !== 'undefined' && fieldSource) {
    const keys = new Set((typeof availableTables !== 'undefined' ? availableTables : []).map(t => t.key));
    const out = {};
    Object.keys(fieldSource).forEach(f => { if (keys.has(fieldSource[f])) out[f] = fieldSource[f]; });
    return out;
  }
  return {};
}

// ── Evaluating a measure for one cell ──────────────────────────────────────
/**
 * cellFilters is the visual's own description of the cell:
 *   { 'Strategy': 'Credit', 'Year': 2025 }
 * `hints` is that visual's lineage for the same fields:
 *   { 'Strategy': 'sql:dbo.FundPerformance' }
 * Every filter is qualified before it reaches the engine, exactly as Power BI
 * qualifies every column in the query it generates. Nothing is sent as a bare
 * name that the engine would have to guess at.
 */
function daxEvaluateMeasure(measure, cellFilters, hints) {
  const model = getDaxModel();
  if (!model) return null;

  const lineage = hints || {};
  const filters = {};
  Object.keys(cellFilters || {}).forEach(col => {
    const v = cellFilters[col];
    if (v === undefined) return;
    const owner = daxOwnerOf(col, model, lineage[col]);
    // No owner means no table in the model carries that column at all — a
    // column of a joined result set, say. Left bare, the engine finds nothing
    // and drops it, which is the right outcome and not an error.
    filters[owner ? daxQuoteTable(owner) + '[' + col + ']' : col] = [v];
  });

  // Rows missing rather than filtered to nothing: fetch and re-render. Without
  // this the cell just renders empty and says nothing, which is exactly how a
  // working measure looks like a broken one.
  const unloaded = daxUnloadedTables(model, measure.expression);
  if (unloaded.length) {
    daxRequestTables(model, unloaded);
    return null;
  }

  const home = measure.homeTable ? daxTableNames().byKey[measure.homeTable] : null;
  const value = model.evaluate(measure.expression, { filters, homeTable: home });
  if (DaxEval.isBlank(value)) return null;
  return value;
}

// Which DAX table a column belongs to.
//
// `hint` is the app table KEY the visual recorded when the field was dropped.
// When it is present and that table really carries the column, it wins: that
// is lineage rather than a guess, and it is the whole point of the mechanism.
//
// Without a hint this falls back to inspecting the model, and the rule that
// matters is that it must consider EXACTLY the tables the engine considers.
// The previous version looked only at tables whose ROWS were in memory, so
// under DirectQuery — or simply before a table had been opened — it found no
// candidate, returned null, and passed the bare name to an engine that
// resolves against the declared schema of every catalogued table. That
// mismatch is what produced "Strategy exists in more than one table" from a
// visual that knew perfectly well which table it meant.
function daxOwnerOf(column, model, hint) {
  if (hint) {
    const name = daxTableNames().byKey[hint];
    if (name && model.hasTable(name) && model.columnsOf(name).indexOf(column) !== -1) return name;
  }
  // The same universe as DaxModel.findColumn: loaded tables AND declared
  // schemas. These two lists must not diverge again.
  const all = new Set(Object.keys(model.tables).concat(Object.keys(model.columns)));
  const hits = [...all].filter(t => model.columnsOf(t).indexOf(column) !== -1);
  if (!hits.length) return null;
  if (hits.length === 1) return hits[0];
  // Still ambiguous, and a visual has to render, so this picks rather than
  // throws — but it picks the SAME table every time. Rows loaded beats schema
  // only; then the smaller table, which for a grouping column is the dimension
  // rather than a denormalised copy on the fact; then the name, so the answer
  // never depends on the order keys happen to arrive in.
  const rank = t => {
    const rows = model.tables[t];
    return [rows && rows.length ? 0 : 1, rows ? rows.length : Infinity, t];
  };
  return hits.sort((a, b) => {
    const ra = rank(a), rb = rank(b);
    if (ra[0] !== rb[0]) return ra[0] - rb[0];
    if (ra[1] !== rb[1]) return ra[1] - rb[1];
    return ra[2] < rb[2] ? -1 : 1;
  })[0];
}

// ── A measure over a table whose rows are not loaded ───────────────────────
// This app loads one table at a time; the DAX model declares the SCHEMA of
// every catalogued table so a formula can be written and validated before its
// data has ever been fetched. The cost is that `tableNamed()` hands back an
// empty array for a declared-but-unloaded table, so SUM over it is BLANK —
// indistinguishable, in a rendered cell, from a measure that is simply zero.
//
// Power BI never shows this because its model holds every table at once. The
// nearest honest equivalent here is to go and GET the table, then re-render.
// So an unloaded table is a fetch, not a blank: the visual fills in a moment
// later, the way a related table already does for a multi-table visual.

// Every table name an expression refers to, from the parsed form rather than
// by matching text — `"Funds[x]"` inside a string literal is not a reference.
function daxTablesReferenced(model, expression) {
  const out = new Set();
  let ast;
  try { ast = model.astFor(expression); } catch (e) { return []; }
  const walk = node => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) return node.forEach(walk);
    if ((node.kind === 'ref' || node.kind === 'tableref') && node.table) out.add(node.table);
    // A measure referenced from another measure carries its own tables in.
    if (node.kind === 'ref' && !node.table && model.measures &&
        Object.prototype.hasOwnProperty.call(model.measures, node.name)) {
      daxTablesReferenced(model, model.measures[node.name]).forEach(t => out.add(t));
    }
    Object.keys(node).forEach(k => { if (k !== 'kind') walk(node[k]); });
  };
  walk(ast);
  return [...out];
}

// Declared in the model but holding no rows. An empty array from `tables` and
// no entry at all mean the same thing here.
function daxUnloadedTables(model, expression) {
  return daxTablesReferenced(model, expression).filter(name => {
    if (!model.hasTable(name)) return false;          // an unknown table is a validation error, not this
    const rows = model.tables[name];
    return !rows || !rows.length;
  });
}

// Fetched once per table per page load. A table that is genuinely empty must
// not be requested again on the next cell, or a matrix would fire one request
// per rendered cell forever.
const daxRequested = new Set();
function daxRequestTables(model, names) {
  const toFetch = [];
  names.forEach(name => {
    const key = (model._names && model._names.byName) ? model._names.byName[name] : null;
    if (!key || daxRequested.has(key)) return;
    daxRequested.add(key);
    toFetch.push(key);
  });
  if (!toFetch.length || typeof fetchTableForModel !== 'function') return;
  Promise.all(toFetch.map(k => fetchTableForModel(k)))
    .then(() => {
      invalidateDaxModel();
      // Re-render everything rather than guessing which view is on screen:
      // the same measure can be in a matrix, a dashboard tile and the pivot
      // builder at once, and all three were showing blanks.
      if (typeof renderAllViews === 'function') renderAllViews();
    })
    .catch(e => console.warn('[dax] could not load a table a measure needs: ' + e.message));
}

// Errors are reported once per measure rather than once per cell — a broken
// measure in a matrix would otherwise print several hundred identical lines.
const daxReported = new Set();
function daxReportOnce(measure, e) {
  const key = measure.id + ':' + e.message;
  if (daxReported.has(key)) return;
  daxReported.add(key);
  console.warn('[dax] ' + measure.name + ': ' + e.message);
  if (typeof showToast === 'function') showToast(measure.name + ' — ' + e.message, 'error');
}
function daxClearReported() { daxReported.clear(); daxRequested.clear(); }

// ── Validation for the measure editor ──────────────────────────────────────
function daxValidate(expression, options) {
  const model = getDaxModel();
  if (!model) return { valid: false, error: 'The DAX engine has not loaded.' };
  const opts = Object.assign({}, options);
  // Callers pass an app table KEY; the engine works in table names.
  if (opts.homeTable && !model.hasTable(opts.homeTable)) {
    opts.homeTable = daxTableNames().byKey[opts.homeTable] || opts.homeTable;
  }
  return model.validate(expression, opts);
}

function daxSupportedFunctions() {
  return typeof DaxEval !== 'undefined' ? DaxEval.supportedFunctions() : [];
}

// ── Converting a legacy measure ────────────────────────────────────────────
// `NetAmount / Quantity` under the old rules means SUM(NetAmount) divided by
// SUM(Quantity). Written as DAX that is DIVIDE(SUM(T[NetAmount]),
// SUM(T[Quantity])) — and DIVIDE rather than `/` because the old engine
// returned null on a zero denominator rather than erroring.
function daxConvertLegacy(expression, tableName) {
  const model = getDaxModel();
  if (!model) return null;

  // The caller may hand over a display name, a already-quoted name, or a
  // table key. All three have to work, because all three are what the app
  // has lying around at different call sites.
  let table = tableName || Object.keys(model.tables)[0];
  if (!table) return null;
  if (table[0] === "'" && table[table.length - 1] === "'") {
    table = table.slice(1, -1).replace(/''/g, "'");
  }
  if (!model.hasTable(table)) {
    const names = daxTableNames();
    table = names.byKey[table] || table;
  }
  if (!model.hasTable(table)) return null;

  const columns = new Set(model.columnsOf(table));
  const quoted = daxQuoteTable(table);
  const wrapped = expression.replace(/[A-Za-z_][A-Za-z0-9_]*/g, word => {
    if (!columns.has(word)) return word;
    return 'SUM(' + quoted + '[' + word + '])';
  });

  // A top-level division becomes DIVIDE so the zero case stays safe.
  const parts = splitTopLevel(wrapped, '/');
  if (parts.length === 2) return 'DIVIDE(' + parts[0].trim() + ', ' + parts[1].trim() + ')';
  return wrapped;
}

function splitTopLevel(expr, op) {
  const out = [];
  let depth = 0, start = 0;
  for (let i = 0; i < expr.length; i++) {
    const c = expr[i];
    if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (c === op && depth === 0) { out.push(expr.slice(start, i)); start = i + 1; }
  }
  out.push(expr.slice(start));
  return out;
}

// The model has to be rebuilt when relationships change, and the Model tab
// already has one place that announces that.
if (typeof window !== 'undefined') {
  const previous = typeof invalidateModelJoins === 'function' ? invalidateModelJoins : null;
  window.invalidateModelJoins = function () {
    invalidateDaxModel();
    daxClearReported();
    if (previous) previous.apply(this, arguments);
  };
}
