/* Tests filterTablesForUser. The behaviour that matters most is what happens
   when we CAN'T verify permissions — reporting an unchecked list as filtered
   would be a false assurance, which is more dangerous than no assurance. */

const tp = require('../services/tablePermissions');
const cache = require('../services/cache');

const CATALOG = [
  { key: 'sql:dbo.FundPerformance', source: 'sql', schemaName: 'dbo', objectName: 'FundPerformance' },
  { key: 'sql:dbo.Holdings',        source: 'sql', schemaName: 'dbo', objectName: 'Holdings' },
  { key: 'sql:dbo.Salaries',        source: 'sql', schemaName: 'dbo', objectName: 'Salaries' },
  { key: 'sql:hr.Employees',        source: 'sql', schemaName: 'hr',  objectName: 'Employees' },
  { key: 'upload:my-sheet',         source: 'upload' },
  { key: 'sample:Funds',            source: 'sample' },
];

// Fake pool returning whatever the "database" says this login may read.
function poolReturning(rows) {
  return { request: () => ({ query: async () => ({ recordset: rows }) }) };
}
function poolThatFails(msg) {
  return { request: () => ({ query: async () => { throw new Error(msg); } }) };
}

const results = [];
function check(label, actual, expected) {
  const pass = JSON.stringify(actual) === JSON.stringify(expected);
  results.push(pass);
  console.log(`${pass ? 'PASS' : '*** FAIL ***'}  ${label}`);
  if (!pass) console.log(`        got: ${JSON.stringify(actual)}`);
}

(async () => {
  console.log('── Filtering to what the login can read ──');
  cache.invalidateIdentity('alice');
  let r = await tp.filterTablesForUser(CATALOG, poolReturning([
    { schemaName: 'dbo', objectName: 'FundPerformance' },
    { schemaName: 'dbo', objectName: 'Holdings' },
  ]), 'alice');
  check('only permitted SQL tables kept, non-SQL always kept',
    r.tables.map(t => t.key),
    ['sql:dbo.FundPerformance', 'sql:dbo.Holdings', 'upload:my-sheet', 'sample:Funds']);
  check('reports it filtered', r.filtered, true);
  check('counts what it hid', r.hiddenCount, 2);

  console.log('\n── Case sensitivity ──');
  cache.invalidateIdentity('bob');
  r = await tp.filterTablesForUser(CATALOG, poolReturning([
    { schemaName: 'DBO', objectName: 'FUNDPERFORMANCE' },
  ]), 'bob');
  check('matching is case-insensitive, as SQL Server object names are',
    r.tables.map(t => t.key),
    ['sql:dbo.FundPerformance', 'upload:my-sheet', 'sample:Funds']);

  console.log('\n── Honesty when it cannot check ──');
  r = await tp.filterTablesForUser(CATALOG, null, 'carol');
  check('no personal connection: list unchanged', r.tables.length, CATALOG.length);
  check('  ...and says it did NOT filter', r.filtered, false);
  check('  ...with a reason', r.reason, 'no personal database connection');

  cache.invalidateIdentity('dave');
  r = await tp.filterTablesForUser(CATALOG, poolThatFails('probe blew up'), 'dave');
  check('probe failure: does not hide everything', r.tables.length, CATALOG.length);
  check('  ...and does NOT claim to have filtered', r.filtered, false);
  check('  ...and names the failure', r.reason.includes('probe blew up'), true);

  console.log('\n── Zero-permission login ──');
  cache.invalidateIdentity('erin');
  r = await tp.filterTablesForUser(CATALOG, poolReturning([]), 'erin');
  check('all SQL tables hidden, app-owned data still available',
    r.tables.map(t => t.key), ['upload:my-sheet', 'sample:Funds']);
  check('still reports it genuinely filtered', r.filtered, true);

  console.log('\n── Per-identity caching ──');
  let calls = 0;
  const counting = { request: () => ({ query: async () => { calls++; return { recordset: [{ schemaName: 'dbo', objectName: 'Holdings' }] }; } }) };
  cache.invalidateIdentity('frank');
  await tp.filterTablesForUser(CATALOG, counting, 'frank');
  await tp.filterTablesForUser(CATALOG, counting, 'frank');
  check('second call for the same person is cached', calls, 1);

  // The critical one: one person's permissions must never answer for another.
  await tp.filterTablesForUser(CATALOG, counting, 'grace');
  check('a DIFFERENT person triggers a fresh probe', calls, 2);

  console.log('\n── Cache invalidation on logout ──');
  cache.invalidateIdentity('frank');
  await tp.filterTablesForUser(CATALOG, counting, 'frank');
  check('after invalidation, probes again', calls, 3);

  const passed = results.filter(Boolean).length;
  console.log(`\n${passed}/${results.length} checks passed${passed === results.length ? '' : '  *** FAILURES ABOVE ***'}`);
  process.exit(passed === results.length ? 0 : 1);
})();
