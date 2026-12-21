/* Tests canAggregateServerSide — the decision about WHICH engine runs.
   The refusals matter more than the acceptances: each one is a case where
   SQL would return a different answer, not just a slower one. Getting these
   wrong means silently wrong numbers, which is the worst failure available
   to a reporting tool. */

const fs = require('fs');
const src = fs.readFileSync(__dirname + '/../public/js/server-aggregate.js', 'utf8');

// Load the real module in a scope with the globals it expects.
let aggregateCapability, calculatedColumns, lastAggregateInfo;
const shim = `
  ${src.replace(/document\.addEventListener[\s\S]*$/, '')}
  globalThis.__canAggregate = canAggregateServerSide;
  globalThis.__setCap = c => { aggregateCapability = c; };
  globalThis.__setCalc = c => { calculatedColumns = c; };
  globalThis.__serialiseFilters = serialiseFilters;
`;
global.document = { getElementById: () => null, addEventListener: () => {} };
global.showToast = () => {};
eval(shim);

__setCap({ available: true, perUserConnection: true, identity: 'alice', checked: true });
__setCalc([{ name: 'NetPnL', expression: 'a-b' }]);

const results = [];
function check(label, actual, expected) {
  const pass = actual === expected;
  results.push(pass);
  console.log(`${pass ? 'PASS' : '*** FAIL ***'}  ${label}${pass ? '' : `  (got ${JSON.stringify(actual)})`}`);
}

console.log('── Should aggregate server-side ──');
check('plain SQL pivot',
  __canAggregate({ table: 'sql:dbo.FundPerformance', rowKeys: ['Strategy'], colKeys: ['Year'], measures: [{ name: 'NAV', agg: 'sum' }] }).ok,
  true);
check('rows only, no columns',
  __canAggregate({ table: 'sql:dbo.F', rowKeys: ['Strategy'], measures: [{ name: 'NAV', agg: 'avg' }] }).ok,
  true);

console.log('\n── Must fall back (SQL would answer differently) ──');
check('sample data is not in the database',
  __canAggregate({ table: 'sample:FundPerformance', rowKeys: ['Strategy'], measures: [{ name: 'NAV', agg: 'sum' }] }).ok,
  false);
check('uploaded file is not in the database',
  __canAggregate({ table: 'upload:mysheet', rowKeys: ['A'], measures: [{ name: 'B', agg: 'sum' }] }).ok,
  false);
check('combined model exists only in the browser',
  __canAggregate({ table: 'model', rowKeys: ['Strategy'], measures: [{ name: 'NAV', agg: 'sum' }] }).ok,
  false);
check('saved query result is client-side',
  __canAggregate({ table: 'query:q1', rowKeys: ['A'], measures: [{ name: 'B', agg: 'sum' }] }).ok,
  false);
check('grouping BY a calculated column',
  __canAggregate({ table: 'sql:dbo.F', rowKeys: ['NetPnL'], measures: [{ name: 'NAV', agg: 'sum' }] }).ok,
  false);
check('aggregating a calculated column',
  __canAggregate({ table: 'sql:dbo.F', rowKeys: ['Strategy'], measures: [{ name: 'NetPnL', agg: 'sum' }] }).ok,
  false);
check('custom measure (post-aggregation formula)',
  __canAggregate({ table: 'sql:dbo.F', rowKeys: ['Strategy'], measures: [{ name: 'AvgPrice', agg: 'measure' }] }).ok,
  false);
check('percent of total needs the grand total too',
  __canAggregate({ table: 'sql:dbo.F', rowKeys: ['Strategy'], measures: [{ name: 'NAV', agg: 'pct' }] }).ok,
  false);
check('percent of column likewise',
  __canAggregate({ table: 'sql:dbo.F', rowKeys: ['Strategy'], measures: [{ name: 'NAV', agg: 'pctcol' }] }).ok,
  false);
check('no grouping columns at all',
  __canAggregate({ table: 'sql:dbo.F', rowKeys: [], colKeys: [], measures: [{ name: 'NAV', agg: 'sum' }] }).ok,
  false);

console.log('\n── Capability gating ──');
__setCap({ available: false, checked: true });
check('nothing is pushed down when no SQL connection exists',
  __canAggregate({ table: 'sql:dbo.F', rowKeys: ['Strategy'], measures: [{ name: 'NAV', agg: 'sum' }] }).ok,
  false);
__setCap({ available: true, perUserConnection: true, identity: 'alice', checked: true });

console.log('\n── Filter serialisation ──');
check('Sets become arrays',
  JSON.stringify(__serialiseFilters({ Strategy: new Set(['Credit', 'Macro']) })),
  '{"Strategy":["Credit","Macro"]}');
check('empty selections are dropped, not sent as empty IN ()',
  JSON.stringify(__serialiseFilters({ Strategy: new Set(), Manager: new Set(['A']) })),
  '{"Manager":["A"]}');

console.log('\n── Refusal reasons are specific enough to show a user ──');
const why = __canAggregate({ table: 'sql:dbo.F', rowKeys: ['NetPnL'], measures: [{ name: 'NAV', agg: 'sum' }] }).why;
check('reason names the actual cause', why, 'uses a calculated column');

const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} checks passed${passed === results.length ? '' : '  *** FAILURES ABOVE ***'}`);
process.exit(passed === results.length ? 0 : 1);
