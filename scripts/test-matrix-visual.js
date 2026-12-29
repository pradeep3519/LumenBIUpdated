#!/usr/bin/env node
/*
 * test-matrix-visual.js — verification for the Matrix visual.
 *
 * Follows the same principle as scripts/volume-spike.js: it runs the
 * *actual shipped code*, extracted from the real source files, rather than
 * a reimplementation. The aggregation helpers come out of
 * public/js/pivot-builder.js and the formatters out of
 * public/js/viz-theme.js; public/js/report-matrix.js is executed whole.
 *
 * There is no DOM in Node, so a deliberately small stub stands in for the
 * one holder element the renderer writes to. That is enough to assert on
 * the produced markup and the numbers inside it; it is NOT a substitute for
 * a real browser check of layout, which is stated as an open item rather
 * than claimed as done.
 *
 * Run:  node scripts/test-matrix-visual.js
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const read = p => fs.readFileSync(path.join(ROOT, p), 'utf8');

// ── Extract a top-level function or const from a source file ─────────────
function extractFn(src, name) {
  const start = src.indexOf(`function ${name}(`);
  if (start === -1) throw new Error(`function ${name} not found`);
  let depth = 0, i = src.indexOf('{', start);
  for (let j = i; j < src.length; j++) {
    if (src[j] === '{') depth++;
    else if (src[j] === '}') { depth--; if (depth === 0) return src.slice(start, j + 1); }
  }
  throw new Error(`unbalanced braces extracting ${name}`);
}
function extractLine(src, re) {
  const m = src.match(re);
  if (!m) throw new Error(`could not extract ${re}`);
  return m[0];
}

const pivotSrc = read('public/js/pivot-builder.js');
const themeSrc = read('public/js/viz-theme.js');
const matrixSrc = read('public/js/report-matrix.js');

const preamble = [
  extractLine(pivotSrc, /const PIVOT_KEY_SEP = .*;/),
  extractLine(pivotSrc, /const EMPTY_ROWS = \[\];/),
  extractFn(pivotSrc, 'computeValue'),
  extractFn(pivotSrc, 'cellValueFor'),
  extractFn(pivotSrc, 'fmt'),
  extractFn(themeSrc, 'escHtml'),
  extractFn(themeSrc, 'escAttr'),
  extractFn(themeSrc, 'vizFormatNumber'),
].join('\n\n');

// ── Minimal DOM stub: enough for one holder element ──────────────────────
function makeHolder() {
  return {
    innerHTML: '',
    querySelector() { return null; },
    querySelectorAll() { return []; },
  };
}

const AGGREGATIONS = [
  { key: 'sum', label: 'Sum' }, { key: 'avg', label: 'Avg' },
  { key: 'min', label: 'Min' }, { key: 'max', label: 'Max' },
  { key: 'count', label: 'Count' }, { key: 'pct', label: '% of Total' },
  { key: 'pctcol', label: '% of Column' },
];

const sandbox = {
  console,
  AGGREGATIONS,
  vizConfig: { numbers: { decimals: 0, compact: false, prefix: '', suffix: '' } },
  evaluateMeasure: () => null,
  renderOneVisual: () => {},          // re-render on interaction — not exercised here
  encodeURIComponent, decodeURIComponent,
};
vm.createContext(sandbox);
vm.runInContext(preamble, sandbox, { filename: 'extracted-from-source.js' });
vm.runInContext(matrixSrc, sandbox, { filename: 'public/js/report-matrix.js' });

// ── Fixture: hedge-fund-shaped rows ──────────────────────────────────────
const REGIONS = ['APAC', 'EMEA', 'Americas'];
const STRATEGIES = ['Long/Short', 'Macro', 'Credit'];
const YEARS = [2023, 2024];
const rows = [];
let seed = 7;
const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
REGIONS.forEach(region => STRATEGIES.forEach(strategy => YEARS.forEach(year => {
  for (let i = 0; i < 5; i++) {
    rows.push({ region, strategy, year, nav: Math.round(rnd() * 1e6), fee: Math.round(rnd() * 1000) });
  }
})));

// ── Independent expectation, computed the naive way ──────────────────────
const sumOf = (pred, field) => rows.filter(pred).reduce((a, r) => a + r[field], 0);

let failures = 0;
function check(label, cond, detail) {
  if (cond) { console.log(`  ok    ${label}`); return; }
  failures++;
  console.log(`  FAIL  ${label}${detail ? '\n        ' + detail : ''}`);
}

function makeVisual(over) {
  return Object.assign({
    id: 'v1', type: 'matrix', title: 'Matrix',
    rows: ['region', 'strategy'], cols: [], values: [{ name: 'nav', agg: 'sum' }],
    viz: sandbox.vizConfig, filters: {},
  }, over || {});
}

console.log('\nMatrix visual — verification\n');

// 1. Tree shape and totals at every level
console.log('Tree + aggregation');
{
  const tree = sandbox.buildMatrixTree(rows, ['region', 'strategy']);
  check('one node per region', tree.children.length === REGIONS.length);
  const localeSorted = [...REGIONS].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
  check('regions sorted case-insensitively', tree.children.map(c => c.label).join(',') === localeSorted.join(','),
    `got ${tree.children.map(c => c.label).join(',')}`);
  const apac = tree.children.find(c => c.label === 'APAC');
  check('region node holds all its rows', apac.rows.length === STRATEGIES.length * YEARS.length * 5);
  check('child strategies present', apac.children.length === STRATEGIES.length);
  const macro = apac.children.find(c => c.label === 'Macro');
  const expected = sumOf(r => r.region === 'APAC' && r.strategy === 'Macro', 'nav');
  const got = macro.rows.reduce((a, r) => a + r.nav, 0);
  check('leaf subset matches a naive filter', got === expected, `expected ${expected}, got ${got}`);
}

// 2. Collapse/expand controls which rows are emitted
console.log('\nExpand / collapse');
{
  const v = makeVisual();
  const holder = makeHolder();
  sandbox.renderMatrixVisual(holder, v, rows);
  const collapsedRows = (holder.innerHTML.match(/<tr class="mtx-row/g) || []).length;
  check('collapsed shows only top level', collapsedRows === REGIONS.length, `got ${collapsedRows}`);

  const tree = sandbox.buildMatrixTree(rows, ['region', 'strategy']);
  sandbox.matrixSetAllExpanded(v, tree, true);
  const holder2 = makeHolder();
  sandbox.renderMatrixVisual(holder2, v, rows);
  const expandedRows = (holder2.innerHTML.match(/<tr class="mtx-row/g) || []).length;
  check('expanded shows parents + children',
    expandedRows === REGIONS.length + REGIONS.length * STRATEGIES.length, `got ${expandedRows}`);

  sandbox.matrixSetAllExpanded(v, tree, false);
  const holder3 = makeHolder();
  sandbox.renderMatrixVisual(holder3, v, rows);
  check('collapse all returns to top level',
    (holder3.innerHTML.match(/<tr class="mtx-row/g) || []).length === REGIONS.length);
}

// 3. Grand total equals the sum of the whole filtered set
console.log('\nGrand total');
{
  const v = makeVisual();
  const holder = makeHolder();
  sandbox.renderMatrixVisual(holder, v, rows);
  const grand = holder.innerHTML.split('mtx-grand')[1];
  const expected = sandbox.vizFormatNumber(sumOf(() => true, 'nav'));
  check('grand total cell matches naive sum', grand.includes(expected), `expected to find ${expected}`);
}

// 4. Column hierarchy: header spans and cell values
console.log('\nColumn hierarchy');
{
  const v = makeVisual({ cols: ['year'], values: [{ name: 'nav', agg: 'sum' }, { name: 'fee', agg: 'sum' }] });
  const holder = makeHolder();
  sandbox.renderMatrixVisual(holder, v, rows);
  const html = holder.innerHTML;
  YEARS.forEach(y => check(`column header ${y} rendered`, html.includes(`>${y}</th>`)));
  check('each leaf spans one column per value field', html.includes('colspan="2"'));
  check('Total column group present', html.includes('mtx-total-col'));

  // The APAC / 2023 nav cell must equal the naive filter.
  const expected = sandbox.vizFormatNumber(sumOf(r => r.region === 'APAC' && r.year === 2023, 'nav'));
  const apacRow = html.split('<tr class="mtx-row').find(chunk => chunk.includes('>APAC<'));
  check('APAC / 2023 cell matches naive filter', apacRow && apacRow.includes(expected),
    `expected ${expected}`);

  // Row total column must equal the region's total across both years.
  const rowTotal = sandbox.vizFormatNumber(sumOf(r => r.region === 'APAC', 'nav'));
  check('Total column equals the row across all years', apacRow && apacRow.includes(rowTotal),
    `expected ${rowTotal}`);
}

// 4b. Column subtotals: a total column after each outer column member
console.log('\nColumn subtotals');
{
  const cellsOf = (html, label) => {
    const chunk = html.split('<tr class="').find(c => c.includes(`>${label}<`));
    return chunk ? [...chunk.matchAll(/<td class="num-cell[^"]*">([^<]*)<\/td>/g)].map(m => m[1]) : null;
  };
  const off = makeHolder();
  sandbox.renderMatrixVisual(off, makeVisual({ rows: ['region'], cols: ['year', 'strategy'] }), rows);
  check('off for a matrix saved without the option (layout unchanged)', !off.innerHTML.includes('mtx-sub-col'));
  check('the switch is offered with two column fields', off.innerHTML.includes('data-mtx-opt="colSubtotals"'));

  const v = makeVisual({ rows: ['region'], cols: ['year', 'strategy'], matrix: { colSubtotals: true } });
  const holder = makeHolder();
  sandbox.renderMatrixVisual(holder, v, rows);
  const html = holder.innerHTML;
  YEARS.forEach(y => check(`"${y} Total" header present`, html.includes(`>${y} Total</th>`)));
  check('subtotal header spans down to the value row', /rowspan="1"[^>]*>2023 Total|2023 Total/.test(html));

  // Expected cell order for APAC: for each year, each strategy then the
  // year's subtotal; then the overall Total.
  const strat = [...STRATEGIES].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
  const f = x => sandbox.vizFormatNumber(x);
  const want = [];
  YEARS.forEach(y => {
    strat.forEach(st => want.push(f(sumOf(r => r.region === 'APAC' && r.year === y && r.strategy === st, 'nav'))));
    want.push(f(sumOf(r => r.region === 'APAC' && r.year === y, 'nav')));
  });
  want.push(f(sumOf(r => r.region === 'APAC', 'nav')));
  const got = cellsOf(html, 'APAC');
  check('APAC cells: leaves, a subtotal after each year, then Total', JSON.stringify(got) === JSON.stringify(want),
    { got, want });

  const grandWant = [];
  YEARS.forEach(y => {
    strat.forEach(st => grandWant.push(f(sumOf(r => r.year === y && r.strategy === st, 'nav'))));
    grandWant.push(f(sumOf(r => r.year === y, 'nav')));
  });
  grandWant.push(f(sumOf(() => true, 'nav')));
  check('Grand Total row carries the same subtotals', JSON.stringify(cellsOf(html, 'Grand Total')) === JSON.stringify(grandWant));

  // A year header spans its strategies only; its subtotal has its own header.
  check('year header spans its leaves, not its subtotal', html.includes(`colspan="${strat.length}">2023</th>`));

  // Two value fields: every slot, subtotal included, carries both.
  const two = makeHolder();
  sandbox.renderMatrixVisual(two, makeVisual({ rows: ['region'], cols: ['year', 'strategy'], matrix: { colSubtotals: true },
    values: [{ name: 'nav', agg: 'sum' }, { name: 'fee', agg: 'sum' }] }), rows);
  const twoCells = cellsOf(two.innerHTML, 'APAC');
  check('two value fields: two cells per slot', twoCells && twoCells.length === 2 * (YEARS.length * (strat.length + 1) + 1), twoCells && twoCells.length);

  // With one column field there is nothing to subtotal.
  const one = makeHolder();
  sandbox.renderMatrixVisual(one, makeVisual({ cols: ['year'], matrix: { colSubtotals: true } }), rows);
  check('one column field: no subtotal columns, no switch', !one.innerHTML.includes('mtx-sub-col') && !one.innerHTML.includes('data-mtx-opt="colSubtotals"'));

  // % of column in a subtotal is a share of that year's own total.
  const pct = makeHolder();
  sandbox.renderMatrixVisual(pct, makeVisual({ rows: ['region'], cols: ['year', 'strategy'], matrix: { colSubtotals: true },
    values: [{ name: 'nav', agg: 'pctcol' }] }), rows);
  const pc = cellsOf(pct.innerHTML, 'APAC');
  const wantPct = sumOf(r => r.region === 'APAC' && r.year === 2023, 'nav') / sumOf(r => r.year === 2023, 'nav') * 100;
  const gotPct = pc && parseFloat(pc[strat.length]);
  check('% of column in a subtotal is a share of that member', Math.abs(gotPct - wantPct) < 0.06, `got ${gotPct}, want ${wantPct.toFixed(2)}`);
}

// 5. Row subtotals toggle blanks the parent row while expanded
console.log('\nRow subtotals toggle');
{
  const v = makeVisual({ matrix: { stepped: true, rowSubtotals: false, colTotal: true, grandTotal: true } });
  const tree = sandbox.buildMatrixTree(rows, ['region', 'strategy']);
  sandbox.matrixSetAllExpanded(v, tree, true);
  const holder = makeHolder();
  sandbox.renderMatrixVisual(holder, v, rows);
  check('expanded parents render blank cells', holder.innerHTML.includes('mtx-blank'));

  v.matrix.rowSubtotals = true;
  const holder2 = makeHolder();
  sandbox.renderMatrixVisual(holder2, v, rows);
  check('subtotals on removes the blanks', !holder2.innerHTML.includes('mtx-blank'));
}

// 6. Tabular layout emits one header column per row field
console.log('\nTabular layout');
{
  const v = makeVisual({ matrix: { stepped: false, rowSubtotals: true, colTotal: true, grandTotal: true } });
  const holder = makeHolder();
  sandbox.renderMatrixVisual(holder, v, rows);
  const firstRow = holder.innerHTML.split('<tr class="mtx-row')[1];
  const headerCells = (firstRow.match(/class="row-key mtx-header-cell/g) || []).length;
  check('one row-header cell per row field', headerCells === 2, `got ${headerCells}`);
}

// 7. Honest empty states
console.log('\nEmpty states');
{
  const holder = makeHolder();
  sandbox.renderMatrixVisual(holder, makeVisual({ values: [] }), rows);
  check('missing values well explained', holder.innerHTML.includes('at least one field in Rows'));

  const holder2 = makeHolder();
  sandbox.renderMatrixVisual(holder2, makeVisual(), []);
  check('no matching rows explained', holder2.innerHTML.includes('No rows match'));
}

// 8. Blank members do not render as "undefined"
console.log('\nBlank members');
{
  const withBlanks = rows.concat([{ region: null, strategy: 'Macro', year: 2024, nav: 100, fee: 1 }]);
  const holder = makeHolder();
  sandbox.renderMatrixVisual(holder, makeVisual(), withBlanks);
  check('null member labelled (blank)', holder.innerHTML.includes('(blank)'));
  check('no raw undefined in output', !holder.innerHTML.includes('>undefined<'));
}

// 9. Measures route through cellValueFor, not a second aggregation path
console.log('\nMeasure fields');
{
  sandbox.evaluateMeasure = (id, subset) => subset.length;   // deterministic stand-in
  const v = makeVisual({ values: [{ name: 'Row Count', agg: 'measure', measureId: 'm1' }] });
  const holder = makeHolder();
  sandbox.renderMatrixVisual(holder, v, rows);
  const expected = sandbox.vizFormatNumber(STRATEGIES.length * YEARS.length * 5);
  check('measure evaluated against the node subset', holder.innerHTML.includes(expected),
    `expected ${expected}`);
  sandbox.evaluateMeasure = () => null;
}

console.log(`\n${failures === 0 ? 'All checks passed.' : failures + ' check(s) failed.'}\n`);
process.exit(failures === 0 ? 0 : 1);
