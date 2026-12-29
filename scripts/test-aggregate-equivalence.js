#!/usr/bin/env node
/*
 * test-aggregate-equivalence.js
 *
 * The one question that matters about server-side aggregation:
 * does pushing the GROUP BY into SQL Server produce the SAME numbers the
 * in-browser engine would have produced from the raw rows?
 *
 * If it doesn't, the feature is worse than useless — it makes a report
 * silently disagree with itself depending on which engine happened to run.
 *
 * So this test does not check SQL strings. It:
 *   1. generates raw fact rows,
 *   2. simulates SQL Server exactly (GROUP BY the row+column keys, then
 *      SUM / MIN / MAX / COUNT(*) / COUNT(col) per group),
 *   3. runs the REAL shipped client engine over the raw rows,
 *   4. runs the REAL shipped client engine over the aggregated rows using
 *      the rewritten value fields the routing layer produces,
 *   5. asserts every cell AND every roll-up matches.
 *
 * Step 4 is where the interesting bug lives: an average of pre-averaged
 * groups is unweighted and wrong. That is why an avg is pushed down as
 * SUM + COUNT and reassembled as a ratio, and why this test checks
 * subtotals and grand totals, not just leaf cells.
 *
 * Run:  node scripts/test-aggregate-equivalence.js
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const read = p => fs.readFileSync(path.join(ROOT, p), 'utf8');

function extractFn(src, name) {
  const start = src.indexOf('function ' + name + '(');
  if (start === -1) throw new Error('function ' + name + ' not found');
  let depth = 0;
  for (let j = src.indexOf('{', start); j < src.length; j++) {
    if (src[j] === '{') depth++;
    else if (src[j] === '}') { depth--; if (depth === 0) return src.slice(start, j + 1); }
  }
  throw new Error('unbalanced braces extracting ' + name);
}
const grab = (src, re) => { const m = src.match(re); if (!m) throw new Error('missing ' + re); return m[0]; };

const pivotSrc = read('public/js/pivot-builder.js');
const aggSrc = read('public/js/server-aggregate.js');
const themeSrc = read('public/js/viz-theme.js');

const sandbox = {
  console,
  // Pretend a SQL connection exists so the routing layer will consider it.
  aggregateCapability: { available: true, perUserConnection: false, identity: null, checked: true },
  lastAggregateInfo: null,
  calculatedColumns: [],
  document: { getElementById: () => null, addEventListener: () => {} },
  fetch: async () => { throw new Error('no network in this test'); },
  showToast: () => {},
  setTimeout: () => {},
  AGGREGATIONS: [
    { key: 'sum', label: 'Sum' }, { key: 'avg', label: 'Avg' },
    { key: 'min', label: 'Min' }, { key: 'max', label: 'Max' },
    { key: 'count', label: 'Count' },
  ],
};
vm.createContext(sandbox);
vm.runInContext([
  grab(pivotSrc, /const PIVOT_KEY_SEP = .*;/),
  grab(pivotSrc, /const EMPTY_ROWS = \[\];/),
  extractFn(pivotSrc, 'computeValue'),
  extractFn(pivotSrc, 'cellValueFor'),
  extractFn(pivotSrc, 'getUniqueCombos'),
  extractFn(themeSrc, 'escHtml'),
].join('\n\n'), sandbox, { filename: 'extracted-from-source.js' });
// The routing layer, loaded whole — including its DOMContentLoaded hook,
// which the document stub above absorbs.
vm.runInContext(aggSrc, sandbox, { filename: 'public/js/server-aggregate.js' });
// `aggregateCapability` is a `let` inside that file, so it lives in the
// context's lexical scope rather than as a sandbox property — set it from
// inside, after the file has declared it.
vm.runInContext(
  'aggregateCapability = { available: true, perUserConnection: false, identity: null, checked: true };',
  sandbox);

let failures = 0;
const check = (label, cond, detail) => {
  if (cond) console.log('  ok    ' + label);
  else { failures++; console.log('  FAIL  ' + label + (detail ? '\n        ' + detail : '')); }
};

// ── Fixture ──────────────────────────────────────────────────────────────
// Deliberately uneven group sizes and some NULLs, because that is exactly
// where an unweighted average and a naive count go wrong.
const REGIONS = ['APAC', 'EMEA', 'Americas'];
const STRATEGIES = ['Long/Short', 'Macro', 'Credit'];
const YEARS = [2023, 2024];
let seed = 42;
const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const rows = [];
REGIONS.forEach((region, ri) => STRATEGIES.forEach((strategy, si) => YEARS.forEach(year => {
  // Uneven on purpose: 1..9 rows per group.
  const n = 1 + ((ri * 3 + si + year) % 9);
  for (let i = 0; i < n; i++) {
    rows.push({
      region, strategy, year,
      nav: Math.round(rnd() * 1e6),
      // ~15% NULLs, so COUNT(col) and COUNT(*) genuinely differ.
      fee: rnd() < 0.15 ? null : Math.round(rnd() * 1000),
    });
  }
})));

// ── Stand-in for SQL Server ──────────────────────────────────────────────
// Implements exactly the aggregations services/aggregateQuery.js emits.
const GROUP_SEP = '|~|';
function simulateSqlAggregate(data, groupCols, measures) {
  const buckets = new Map();
  data.forEach(r => {
    const k = groupCols.map(c => String(r[c])).join(GROUP_SEP);
    if (!buckets.has(k)) buckets.set(k, { key: r, rows: [] });
    buckets.get(k).rows.push(r);
  });
  return [...buckets.values()].map(({ key, rows: group }) => {
    const out = {};
    groupCols.forEach(c => { out[c] = key[c]; });
    measures.forEach(m => {
      const vals = group.map(r => r[m.name])
        .filter(v => v !== null && v !== undefined && !isNaN(Number(v)))
        .map(Number);
      switch (m.agg) {
        case 'sum': out[m.alias] = vals.reduce((a, b) => a + b, 0); break;
        case 'min': out[m.alias] = vals.length ? Math.min.apply(null, vals) : null; break;
        case 'max': out[m.alias] = vals.length ? Math.max.apply(null, vals) : null; break;
        case 'count': out[m.alias] = group.length; break;   // COUNT(*)
        case 'countcol': out[m.alias] = vals.length; break; // COUNT(col)
        default: throw new Error('unsimulated aggregation ' + m.agg);
      }
    });
    return out;
  });
}

// ── The client engine, used identically on both sets of rows ─────────────
// This mirrors what the matrix does: a value at every level of the row
// hierarchy, plus the grand total.
function engineValues(data, rowKeys, valFields) {
  const out = {};
  const walk = (subset, depth, prefix) => {
    // Keyed by position, not by name: the rewrite deliberately changes a
    // field's agg (avg becomes ratio), so a name-based key would compare
    // the wrong pairs.
    valFields.forEach((vf, i) => {
      out[(prefix || 'GRAND') + '||#' + i] =
        sandbox.cellValueFor(vf, subset, subset.map(r => r[vf.name]));
    });
    if (depth >= rowKeys.length) return;
    const field = rowKeys[depth];
    [...new Set(subset.map(r => String(r[field])))].sort().forEach(member => {
      walk(subset.filter(r => String(r[field]) === member), depth + 1,
        (prefix ? prefix + ' / ' : '') + member);
    });
  };
  walk(data, 0, '');
  return out;
}

const approxEqual = (a, b) => {
  if (a === null && b === null) return true;
  if (typeof a !== 'number' || typeof b !== 'number') return a === b;
  if (!isFinite(a) || !isFinite(b)) return a === b;
  return Math.abs(a - b) < 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
};

function compareEngines(label, rowKeys, colKeys, valueFields) {
  const spec = { table: 'sql:dbo.X', rowKeys, colKeys, measures: valueFields };
  const verdict = sandbox.canAggregateServerSide(spec);
  if (!verdict.ok) { check(label + ' — pushable', false, 'refused: ' + verdict.why); return; }

  const req = sandbox.aggregateRequestFor(spec);
  const aggRows = simulateSqlAggregate(rows, rowKeys.concat(colKeys), req.measures);
  const fields = sandbox.applyRewrittenNames(aggRows, req.rewritten);

  const fromRaw = engineValues(rows, rowKeys.concat(colKeys), valueFields);
  const fromAgg = engineValues(aggRows, rowKeys.concat(colKeys), fields);

  const keys = Object.keys(fromRaw);
  const bad = keys.filter(k => !approxEqual(fromRaw[k], fromAgg[k]));
  check(label + ' — ' + keys.length + ' values match at every level', bad.length === 0,
    bad.slice(0, 3).map(k => k + ': raw=' + fromRaw[k] + ' agg=' + fromAgg[k]).join('\n        '));
}

console.log('\nServer-side aggregation — equivalence with the in-browser engine\n');

console.log('Roll-up-safe aggregations');
compareEngines('sum', ['region', 'strategy'], ['year'], [{ name: 'nav', agg: 'sum' }]);
compareEngines('min', ['region', 'strategy'], ['year'], [{ name: 'nav', agg: 'min' }]);
compareEngines('max', ['region', 'strategy'], ['year'], [{ name: 'nav', agg: 'max' }]);
compareEngines('count', ['region', 'strategy'], ['year'], [{ name: 'nav', agg: 'count' }]);

console.log('\nAverage — the case that breaks if pushed down as AVG');
compareEngines('avg over uneven groups', ['region', 'strategy'], ['year'], [{ name: 'nav', agg: 'avg' }]);
compareEngines('avg over a column with NULLs', ['region', 'strategy'], ['year'], [{ name: 'fee', agg: 'avg' }]);
compareEngines('several measures at once', ['region'], ['year'],
  [{ name: 'nav', agg: 'sum' }, { name: 'fee', agg: 'avg' }, { name: 'nav', agg: 'max' }]);
// Regression: two aggregations of the SAME column used to collide, because
// both wrote their result back onto the column's own name and the second
// silently overwrote the first. Sum of NAV then read Max of NAV's values.
compareEngines('two aggregations of one column stay independent', ['region'], ['year'],
  [{ name: 'nav', agg: 'sum' }, { name: 'nav', agg: 'max' }, { name: 'nav', agg: 'min' }, { name: 'nav', agg: 'avg' }]);

console.log('\nProof the naive version really is wrong');
{
  // Average the per-group averages, the way pushing AVG down would.
  const naive = simulateSqlAggregate(rows, ['region', 'strategy', 'year'],
    [{ name: 'nav', agg: 'sum', alias: 's' }, { name: 'nav', agg: 'countcol', alias: 'c' }])
    .map(r => Object.assign({}, r, { navAvg: r.c ? r.s / r.c : 0 }));
  const unweighted = naive.reduce((a, r) => a + r.navAvg, 0) / naive.length;
  const trueAvg = rows.reduce((a, r) => a + r.nav, 0) / rows.length;
  check('an average of group averages differs from the real average',
    !approxEqual(unweighted, trueAvg),
    'unweighted=' + unweighted + ' true=' + trueAvg);
  const weighted = naive.reduce((a, r) => a + r.s, 0) / naive.reduce((a, r) => a + r.c, 0);
  check('the sum/count ratio recovers the real average', approxEqual(weighted, trueAvg),
    'ratio=' + weighted + ' true=' + trueAvg);
}

console.log('\nWhat must NOT be pushed down');
const refuses = (label, spec, expectWhy) => {
  const base = { table: 'sql:dbo.X', rowKeys: ['region'], measures: [{ name: 'nav', agg: 'sum' }] };
  const v = sandbox.canAggregateServerSide(Object.assign({}, base, spec));
  check(label, !v.ok && (!expectWhy || v.why.includes(expectWhy)), JSON.stringify(v));
};
refuses('percent-of-total', { measures: [{ name: 'nav', agg: 'pct' }] }, 'percent');
refuses('custom measure', { measures: [{ name: 'm', agg: 'measure' }] }, 'measure');
refuses('sample-data table', { table: 'sample:Transactions' }, 'not a SQL table');
refuses('no grouping columns', { rowKeys: [], colKeys: [] }, 'grouping');
refuses('no value fields', { measures: [] }, 'value fields');
{
  sandbox.calculatedColumns = [{ name: 'margin' }];
  refuses('calculated column', { measures: [{ name: 'margin', agg: 'sum' }] }, 'calculated column');
  sandbox.calculatedColumns = [];
}
{
  let threw = false;
  try { sandbox.aggregateRequestFor({ measures: [{ name: 'nav', agg: 'stdev' }] }); } catch (e) { threw = true; }
  check('an aggregation with no SQL equivalent throws rather than guessing', threw);
}

console.log('\nBlanks are not zeros (computeValue, 2026-12-29)');
{
  const cv = (vals, agg) => vm.runInContext(`computeValue(${JSON.stringify(vals)}, ${JSON.stringify(agg)}, [])`, sandbox);
  const vals = [10, null, 20, '', 30];
  check('an average skips blanks: (10 + 20 + 30) / 3', cv(vals, 'avg') === 20, cv(vals, 'avg'));
  check('the minimum of positive numbers with a blank is not 0', cv(vals, 'min') === 10, cv(vals, 'min'));
  check('max skips blanks too', cv([-5, null, -2], 'max') === -2, cv([-5, null, -2], 'max'));
  check('sum is unchanged', cv(vals, 'sum') === 60, cv(vals, 'sum'));
  check('count is unchanged (every row with an entry, as before)', cv(vals, 'count') === 5, cv(vals, 'count'));
  check('a real zero still counts in an average', cv([0, 10, null], 'avg') === 5, cv([0, 10, null], 'avg'));
}

console.log('\nRequest shaping');
{
  const req = sandbox.aggregateRequestFor({ measures: [{ name: 'nav', agg: 'avg' }] });
  check('avg becomes SUM + COUNT, never AVG',
    req.measures.length === 2 && req.measures.every(m => m.agg !== 'avg'),
    JSON.stringify(req.measures));
  check('...and the COUNT is the non-null count, COUNT(col), to match computeValue',
    req.measures.some(m => m.agg === 'countcol') && !req.measures.some(m => m.agg === 'count'), JSON.stringify(req.measures));
  check('the rewritten field is a ratio labelled Avg',
    req.rewritten[0].agg === 'ratio' && req.rewritten[0].aggLabel === 'Avg');
  // Built inside the context: a Set from this realm would fail the
  // `instanceof Set` check in there, which would test nothing.
  const f = vm.runInContext(
    "serialiseFilters({ a: new Set(['x','y']), b: new Set() })", sandbox);
  check('empty filter selections are dropped', !('b' in f) && f.a.length === 2);
}

console.log('\n' + (failures === 0 ? 'All checks passed.' : failures + ' check(s) failed.') + '\n');
process.exit(failures === 0 ? 0 : 1);
