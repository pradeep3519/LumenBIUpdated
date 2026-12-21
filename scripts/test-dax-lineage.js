/* ===========================================================================
   scripts/test-dax-lineage.js

   COLUMN LINEAGE: which table a field in a visual came from.

   Power BI never has to answer this question at query time. A field in a
   visual well is not the string "Strategy" — it is 'FundPerformance'[Strategy],
   carried from the moment it was dragged out of a Fields pane that is a tree
   BY TABLE. The query the visual generates qualifies every column, so an
   ambiguous name cannot reach the engine from a visual at all. Ambiguity is a
   formula-authoring problem, and only that.

   This app records the same lineage (v.fieldTables, written when a field is
   dropped) but the DAX bridge used to discard it and re-derive the owner from
   the loaded ROWS. Under DirectQuery, or simply before a table had been
   opened, no table had rows, so it found no owner, passed a bare "Strategy" to
   an engine that resolves against the DECLARED schema of every catalogued
   table, and the person got "Strategy exists in more than one table" from
   inside a chart — where there is nothing they can do about it.

   These checks pin down the two halves of the fix: the bridge considers
   exactly the tables the engine considers, and a recorded lineage always wins.

   Run:  node scripts/test-dax-lineage.js
   =========================================================================== */

const path = require('path');
const fs = require('fs');
const vm = require('vm');

const jsDir = path.join(__dirname, '..', 'public', 'js');
const DaxEval = require(path.join(jsDir, 'dax-eval.js'));

let fails = 0;
const check = (label, cond, detail) => {
  if (cond) console.log('  ok    ' + label);
  else { fails++; console.log('  FAIL  ' + label + (detail !== undefined ? '\n        ' + detail : '')); }
};

// ── The situation from the bug report, in miniature ────────────────────────
//
// Eleven catalogued tables collapse to the two that matter: a fact and a
// dimension, both carrying a Strategy column. That duplication is normal — a
// denormalised copy on the fact is how most warehouses ship — and it is
// exactly what makes a bare name unresolvable.
const FundPerformance = [
  { FundID: 1, Strategy: 'Credit',   NAV: 1000 },
  { FundID: 2, Strategy: 'Credit',   NAV: 2183 },
  { FundID: 3, Strategy: 'Global Macro', NAV: 3133 },
];
const Funds = [
  { FundID: 1, Strategy: 'Credit',   FundName: 'Alpha' },
  { FundID: 2, Strategy: 'Credit',   FundName: 'Beta'  },
  { FundID: 3, Strategy: 'Global Macro', FundName: 'Gamma' },
];

// A sandbox standing in for the browser page: the globals dax-bridge.js reads.
function loadBridge(env) {
  const ctx = Object.assign({
    console, DaxEval,
    availableTables: [], tableCache: {}, relationships: [],
    measures: [], daxColumns: [], fieldSource: {},
  }, env);
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(jsDir, 'dax-bridge.js'), 'utf8'), ctx);
  return ctx;
}

const catalogue = [
  { key: 'sql:dbo.FundPerformance', label: 'FundPerformance',
    numeric: ['NAV', 'FundID'], dimensions: ['Strategy'] },
  { key: 'sql:dbo.Funds', label: 'Funds',
    numeric: ['FundID'], dimensions: ['Strategy', 'FundName'] },
];

console.log('\nColumn lineage\n');

// ── 1. The reported bug: nothing loaded, so nothing to inspect ─────────────
// This is the DirectQuery case and the one that failed. The catalogue declares
// both tables; neither has rows. The old resolver looked only at rows, found
// none, and gave up.
{
  const b = loadBridge({ availableTables: catalogue, tableCache: {} });
  const model = b.getDaxModel();
  const owner = b.daxOwnerOf('Strategy', model);
  check('an owner is found from the DECLARED schema when no rows are loaded',
    owner === 'FundPerformance' || owner === 'Funds', 'got ' + JSON.stringify(owner));

  // And the whole path holds: a measure over a cell filtered by Strategy must
  // not throw, which is what the person actually saw.
  let threw = null;
  try {
    b.daxEvaluateMeasure({ id: 'm1', name: 'Sum_Of_Nav', lang: 'dax',
      expression: 'SUM(FundPerformance[NAV])', homeTable: 'sql:dbo.FundPerformance' },
      { Strategy: 'Credit' });
  } catch (e) { threw = e.message; }
  check('a cell filtered by an ambiguous column no longer throws', threw === null, threw);
}

// ── 2. The bridge and the engine must consider the same tables ─────────────
// The two lists diverging IS the bug, so it is worth checking directly rather
// than only through its symptom.
{
  const b = loadBridge({ availableTables: catalogue, tableCache: {} });
  const model = b.getDaxModel();
  let engineSaw = null;
  try { model.findColumn('Strategy'); } catch (e) { engineSaw = e.message; }
  check('the engine still refuses to guess a bare column when AUTHORING',
    engineSaw && /more than one table/.test(engineSaw), engineSaw);
  check('...while the bridge resolves the same name for a VISUAL',
    b.daxOwnerOf('Strategy', model) !== null);
}

// ── 3. Recorded lineage wins over any ranking ─────────────────────────────
// This is the half that makes the answer CORRECT rather than merely
// non-erroring. The person dragged Strategy out of Funds; the filter has to
// land on Funds, whatever the row counts say.
{
  const b = loadBridge({
    availableTables: catalogue,
    tableCache: {
      'sql:dbo.FundPerformance': { rows: FundPerformance },
      'sql:dbo.Funds': { rows: Funds },
    },
  });
  const model = b.getDaxModel();
  check('a lineage hint decides the owner',
    b.daxOwnerOf('Strategy', model, 'sql:dbo.Funds') === 'Funds');
  check('the other hint decides it the other way',
    b.daxOwnerOf('Strategy', model, 'sql:dbo.FundPerformance') === 'FundPerformance');
  check('a hint for a table that does not carry the column is ignored, not obeyed',
    b.daxOwnerOf('NAV', model, 'sql:dbo.Funds') === 'FundPerformance');
}

// ── 4. The filter actually filters ────────────────────────────────────────
// Resolving the name is pointless if the resulting filter is dropped. Credit
// is 1000 + 2183 = 3183, which is the number in the screenshot.
{
  const b = loadBridge({
    availableTables: catalogue,
    tableCache: { 'sql:dbo.FundPerformance': { rows: FundPerformance }, 'sql:dbo.Funds': { rows: Funds } },
  });
  const measure = { id: 'm1', name: 'Sum_Of_Nav', lang: 'dax',
    expression: 'SUM(FundPerformance[NAV])', homeTable: 'sql:dbo.FundPerformance' };
  const v = b.daxEvaluateMeasure(measure, { Strategy: 'Credit' },
    { Strategy: 'sql:dbo.FundPerformance' });
  check('the cell filter narrows the measure to its own row', v === 3183, 'got ' + v);

  const all = b.daxEvaluateMeasure(measure, {}, {});
  check('and a grand-total cell, with no filters, is the whole column',
    all === 6316, 'got ' + all);
}

// ── 5. Deterministic when there is genuinely nothing to go on ─────────────
// A visual has to render, so an unresolvable name is picked rather than
// thrown — but the same way every time, or a report changes its numbers
// between refreshes for no reason the person can see.
{
  const b = loadBridge({
    availableTables: catalogue,
    tableCache: { 'sql:dbo.FundPerformance': { rows: FundPerformance }, 'sql:dbo.Funds': { rows: Funds } },
  });
  const model = b.getDaxModel();
  const picks = new Set();
  for (let i = 0; i < 5; i++) picks.add(b.daxOwnerOf('Strategy', model));
  check('an unhinted ambiguous column resolves the same way every time', picks.size === 1,
    [...picks].join(', '));
}

// ── 6. A column no table carries is dropped, not fatal ────────────────────
// A joined result set can expose a column that belongs to no single table.
// The engine ignores a filter it cannot place; it must not error.
{
  const b = loadBridge({
    availableTables: catalogue,
    tableCache: { 'sql:dbo.FundPerformance': { rows: FundPerformance } },
  });
  const model = b.getDaxModel();
  check('an unknown column has no owner', b.daxOwnerOf('NotAColumn', model) === null);
  let threw = null;
  try {
    b.daxEvaluateMeasure({ id: 'm1', name: 'Sum_Of_Nav', lang: 'dax',
      expression: 'SUM(FundPerformance[NAV])', homeTable: 'sql:dbo.FundPerformance' },
      { NotAColumn: 'x' });
  } catch (e) { threw = e.message; }
  check('and filtering by it is ignored rather than fatal', threw === null, threw);
}

// ── 7. fieldSource is read as lineage where there is no visual object ─────
// The Pivot Builder has no visual; the same record lives in the global
// `fieldSource`. It holds a display LABEL for the joined-model and
// saved-query sources, and a label must not be mistaken for a table key.
{
  const b = loadBridge({
    availableTables: catalogue,
    fieldSource: { Strategy: 'sql:dbo.Funds', NAV: 'All tables (via model)' },
  });
  const hints = b.daxLineageHints(null);
  check('a real table key is kept as lineage', hints.Strategy === 'sql:dbo.Funds');
  check('a display label is not', hints.NAV === undefined, JSON.stringify(hints));
}

// ── 8. A table with a schema but no rows ──────────────────────────────────
// This app loads one table at a time, and the DAX model declares the schema of
// every catalogued table so a formula can be validated before its data exists.
// The cost: tableNamed() returns [] for a declared-but-unloaded table, so SUM
// over it is BLANK — which in a rendered cell is indistinguishable from a
// measure that is legitimately zero. A measure that works looks broken.
//
// The bridge must SPOT that and ask for the rows, rather than returning a
// blank nobody can interpret.
{
  const fetched = [];
  const b = loadBridge({
    availableTables: catalogue,
    tableCache: {},                       // nothing loaded: the reported case
    fetchTableForModel: key => { fetched.push(key); return Promise.resolve(); },
    renderAllViews: () => {},
    Promise,
  });
  const model = b.getDaxModel();
  const measure = { id: 'm1', name: 'SumOfNAV', lang: 'dax',
    expression: 'SUM(FundPerformance[NAV])', homeTable: 'sql:dbo.FundPerformance' };

  check('a table with a schema but no rows is spotted',
    b.daxUnloadedTables(model, measure.expression).join(',') === 'FundPerformance');
  b.daxEvaluateMeasure(measure, {}, {});
  check('...and its rows are requested rather than silently aggregating nothing',
    fetched.join(',') === 'sql:dbo.FundPerformance', fetched.join(',') || '(nothing requested)');

  // Once per page load, not once per cell. A matrix asks several hundred times.
  for (let i = 0; i < 20; i++) b.daxEvaluateMeasure(measure, {}, {});
  check('and requested only once, however many cells ask', fetched.length === 1,
    fetched.length + ' requests');
}

// ── 9. Tables are read out of the parsed form, not the text ───────────────
{
  const b = loadBridge({ availableTables: catalogue, tableCache: {} });
  const model = b.getDaxModel();
  check('a table name inside a string literal is not a reference',
    b.daxTablesReferenced(model, 'IF(FundPerformance[NAV] > 0, "Funds[FundName]", "")')
      .join(',') === 'FundPerformance');
  check('a measure referenced from another measure carries its tables in', (() => {
    const b2 = loadBridge({
      availableTables: catalogue,
      tableCache: { 'sql:dbo.FundPerformance': { rows: FundPerformance } },
      measures: [{ id: 'a', name: 'Inner', lang: 'dax', expression: 'SUM(Funds[FundID])',
                   homeTable: 'sql:dbo.Funds' }],
    });
    const m2 = b2.getDaxModel();
    return b2.daxTablesReferenced(m2, '[Inner] * 2').indexOf('Funds') !== -1;
  })());
}

// ── 10. A loaded table is evaluated, not re-fetched ──────────────────────
{
  const fetched = [];
  const b = loadBridge({
    availableTables: catalogue,
    tableCache: { 'sql:dbo.FundPerformance': { rows: FundPerformance } },
    fetchTableForModel: key => { fetched.push(key); return Promise.resolve(); },
    renderAllViews: () => {},
    Promise,
  });
  const v = b.daxEvaluateMeasure({ id: 'm1', name: 'SumOfNAV', lang: 'dax',
    expression: 'SUM(FundPerformance[NAV])', homeTable: 'sql:dbo.FundPerformance' }, {}, {});
  check('a loaded table is evaluated', v === 6316, 'got ' + v);
  check('and not re-fetched', fetched.length === 0, fetched.join(','));
}

console.log('\n' + (fails ? fails + ' FAILURES' : 'all checks passed') + '\n');
process.exit(fails ? 1 : 0);
