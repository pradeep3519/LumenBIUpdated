/* Tests the aggregate SQL builder — no database needed, because the builder
   is deliberately synchronous and takes metadata as an argument.

   The important half is the injection attempts: identifiers land in statement
   text and are therefore the attack surface. Every one of these must be
   REJECTED, not escaped-and-executed. */

const { buildAggregateQuery } = require('../services/aggregateQuery');

// Stands in for a metadataStore record.
const TABLE = {
  tableKey: 'sql:dbo.FundPerformance',
  sourceType: 'sql',
  schemaName: 'dbo',
  objectName: 'FundPerformance',
  isEnabled: true,
  // sqlType matters now: a filter is only pushed down when SQL Server's own
  // text rendering of the column matches the string the browser filtered on.
  columns: {
    FundID:  { name: 'FundID',  sqlType: 'nvarchar' },
    FundName:{ name: 'FundName',sqlType: 'nvarchar' },
    Strategy:{ name: 'Strategy',sqlType: 'nvarchar' },
    Manager: { name: 'Manager', sqlType: 'nvarchar' },
    Date:    { name: 'Date',    sqlType: 'date' },
    Year:    { name: 'Year',    sqlType: 'int' },
    Quarter: { name: 'Quarter', sqlType: 'tinyint' },
    NAV:     { name: 'NAV',     sqlType: 'decimal' },
    AUM:     { name: 'AUM',     sqlType: 'decimal' },
    MonthlyReturnPct: { name: 'MonthlyReturnPct', sqlType: 'float' },
  },
};

const results = [];
function check(label, fn, expected) {
  let actual;
  try { actual = fn(); } catch (e) { actual = 'THREW: ' + e.message; }
  const pass = typeof expected === 'function' ? expected(actual) : actual === expected;
  results.push(pass);
  console.log(`${pass ? 'PASS' : '*** FAIL ***'}  ${label}`);
  if (!pass) console.log(`        got: ${JSON.stringify(actual)}`);
}
const threw = a => typeof a === 'string' && a.startsWith('THREW:');

console.log('── Correctness ──');

check('basic pivot produces GROUP BY with both key sets',
  () => buildAggregateQuery(TABLE, {
    rowKeys: ['Strategy'], colKeys: ['Year'],
    measures: [{ name: 'NAV', agg: 'sum' }],
  }).sql,
  s => s.includes('GROUP BY [Strategy], [Year]') && s.includes('SUM([NAV]) AS [NAV]'));

check('filters become parameters, never literals',
  () => buildAggregateQuery(TABLE, {
    rowKeys: ['Strategy'],
    measures: [{ name: 'NAV', agg: 'sum' }],
    filters: { Manager: ['A. Kaur', "O'Brien"] },
  }),
  r => r.sql.includes('[Manager] IN (@p0, @p1)')
    && !r.sql.includes("O'Brien")
    && r.params.length === 2
    && r.params[1].value === "O'Brien");

check('avg casts to float (integer division would truncate)',
  () => buildAggregateQuery(TABLE, { rowKeys: ['Strategy'], measures: [{ name: 'AUM', agg: 'avg' }] }).sql,
  s => s.includes('AVG(CAST([AUM] AS FLOAT))'));

check('count needs no column',
  () => buildAggregateQuery(TABLE, { rowKeys: ['Strategy'], measures: [{ agg: 'count' }] }).sql,
  s => s.includes('COUNT(*)'));

check('duplicate measure on same column gets distinct aliases',
  () => buildAggregateQuery(TABLE, {
    rowKeys: ['Strategy'],
    measures: [{ name: 'NAV', agg: 'sum' }, { name: 'NAV', agg: 'avg' }],
  }).measureCols,
  c => c.length === 2 && c[0] !== c[1] && c.includes('NAV__sum') && c.includes('NAV__avg'));

check('measure aliasing avoids colliding with a grouping column',
  () => buildAggregateQuery(TABLE, {
    rowKeys: ['NAV'], measures: [{ name: 'NAV', agg: 'sum' }],
  }).measureCols[0],
  a => a === 'NAV__sum');

check('TOP cap is applied and clamped',
  () => buildAggregateQuery(TABLE, {
    rowKeys: ['Strategy'], measures: [{ name: 'NAV', agg: 'sum' }], limit: 99_999_999,
  }).limit,
  l => l === 200000);

check('table reference is schema-qualified and bracketed',
  () => buildAggregateQuery(TABLE, { rowKeys: ['Strategy'], measures: [{ name: 'NAV', agg: 'sum' }] }).sql,
  s => s.includes('FROM [dbo].[FundPerformance]'));

console.log('\n── Injection attempts (all must be REJECTED) ──');

check('drop-table in a row key',
  () => buildAggregateQuery(TABLE, {
    rowKeys: ['Strategy]; DROP TABLE Users--'], measures: [{ name: 'NAV', agg: 'sum' }],
  }), threw);

check('unknown column in a row key',
  () => buildAggregateQuery(TABLE, { rowKeys: ['NotAColumn'], measures: [{ name: 'NAV', agg: 'sum' }] }), threw);

check('unknown column in a measure',
  () => buildAggregateQuery(TABLE, { rowKeys: ['Strategy'], measures: [{ name: 'Secret', agg: 'sum' }] }), threw);

check('unknown column in a filter key',
  () => buildAggregateQuery(TABLE, {
    rowKeys: ['Strategy'], measures: [{ name: 'NAV', agg: 'sum' }],
    filters: { 'Manager]; DELETE FROM Funds--': ['x'] },
  }), threw);

check('injected aggregation function',
  () => buildAggregateQuery(TABLE, {
    rowKeys: ['Strategy'], measures: [{ name: 'NAV', agg: 'SUM([NAV]); DROP TABLE X--' }],
  }), threw);

check('subquery smuggled through a column name',
  () => buildAggregateQuery(TABLE, {
    rowKeys: ['(SELECT TOP 1 password FROM users)'], measures: [{ name: 'NAV', agg: 'sum' }],
  }), threw);

check('non-SQL table refused (aggregation only applies to SQL sources)',
  () => buildAggregateQuery({ ...TABLE, sourceType: 'upload' }, {
    rowKeys: ['Strategy'], measures: [{ name: 'NAV', agg: 'sum' }],
  }), threw);

check('empty request refused rather than producing SELECT FROM',
  () => buildAggregateQuery(TABLE, { rowKeys: [], colKeys: [], measures: [] }), threw);

console.log('\n── A dangerous value is safe BECAUSE it is a parameter ──');
check('injection in a filter VALUE is parameterised, not rejected',
  () => buildAggregateQuery(TABLE, {
    rowKeys: ['Strategy'], measures: [{ name: 'NAV', agg: 'sum' }],
    filters: { Manager: ["'; DROP TABLE Funds--"] },
  }),
  r => r.sql.includes('@p0') && !r.sql.includes('DROP') && r.params[0].value === "'; DROP TABLE Funds--");


console.log('\n── Filter push-down is gated on column type ──');

check('a whole-number column is cast to text so it matches the browser exactly',
  () => buildAggregateQuery(TABLE, {
    rowKeys: ['Strategy'], measures: [{ name: 'NAV', agg: 'sum' }],
    filters: { Year: ['2024'] },
  }).sql,
  s => s.includes('CAST([Year] AS NVARCHAR(64)) IN (@p0)'));

check('a date filter is refused rather than silently matching nothing',
  () => buildAggregateQuery(TABLE, {
    rowKeys: ['Strategy'], measures: [{ name: 'NAV', agg: 'sum' }],
    filters: { Date: ['2024-01-31T00:00:00.000Z'] },
  }),
  threw);

check('a float filter is refused too (precision would not round-trip)',
  () => buildAggregateQuery(TABLE, {
    rowKeys: ['Strategy'], measures: [{ name: 'NAV', agg: 'sum' }],
    filters: { MonthlyReturnPct: ['1.25'] },
  }),
  threw);

check('the refusal names the column and says what happens next',
  () => buildAggregateQuery(TABLE, {
    rowKeys: ['Strategy'], measures: [{ name: 'NAV', agg: 'sum' }],
    filters: { Date: ['x'] },
  }),
  a => threw(a) && a.includes('Date') && a.includes('browser'));

console.log('\n── Average decomposition (SUM + COUNT, not AVG) ──');

check('caller-supplied aliases are honoured and distinct',
  () => buildAggregateQuery(TABLE, {
    rowKeys: ['Strategy'],
    measures: [
      { name: 'AUM', agg: 'sum',      alias: 'AUM__ratio_n' },
      { name: 'AUM', agg: 'countcol', alias: 'AUM__ratio_d' },
    ],
  }),
  r => r.sql.includes('SUM([AUM]) AS [AUM__ratio_n]')
    && r.sql.includes('COUNT([AUM]) AS [AUM__ratio_d]')
    && r.measureCols.join(',') === 'AUM__ratio_n,AUM__ratio_d');

check('an alias that collides with a grouping column is rejected',
  () => buildAggregateQuery(TABLE, {
    rowKeys: ['Strategy'], measures: [{ name: 'AUM', agg: 'sum', alias: 'Strategy' }],
  }),
  threw);

check('a bracket in an alias is rejected, not escaped',
  () => buildAggregateQuery(TABLE, {
    rowKeys: ['Strategy'], measures: [{ name: 'AUM', agg: 'sum', alias: 'x]--' }],
  }),
  threw);

const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} checks passed${passed === results.length ? '' : '  *** FAILURES ABOVE ***'}`);
process.exit(passed === results.length ? 0 : 1);
