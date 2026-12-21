/* ===========================================================================
   scripts/test-sample-tables.js

   A `sample:` table must not survive into a run that isn't sample mode.

   Sample tables split across two lifetimes and nobody noticed. Their ROWS
   live in memory in services/sampleData.js and vanish when the process does.
   Their METADATA goes into data/metadata.json, which does not. So a single
   `npm run start:sample` left five sample tables in the catalogue for good,
   and every later `npm start` against SQL Server listed eleven tables against
   a database holding six. None of the five could be opened — routes/api.js
   finds no rows and returns null — they simply crowded the picker, the Fields
   pane and the DAX model, and shadowed the real tables well enough to make an
   unqualified [Strategy] ambiguous across eleven of them.

   Run:  node scripts/test-sample-tables.js
   =========================================================================== */

const path = require('path');
const fs = require('fs');
const os = require('os');

// A scratch metadata file, so a developer's real one is never touched.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-meta-'));
process.env.METADATA_FILE = path.join(tmp, 'metadata.json');

const store = require(path.join(__dirname, '..', 'services', 'metadataStore.js'));
const sampleData = require(path.join(__dirname, '..', 'services', 'sampleData.js'));

let fails = 0;
const check = (label, cond, detail) => {
  if (cond) console.log('  ok    ' + label);
  else { fails++; console.log('  FAIL  ' + label + (detail !== undefined ? '\n        ' + detail : '')); }
};

const cols = names => names.map((name, i) => ({ name, inferredKind: 'dimension', ordinal: i }));

(async () => {
  console.log('\nSample tables outliving sample mode\n');

  await store.initFileBackendOnly();

  // Sample mode: server-sample-data.js registers the rows AND the metadata.
  sampleData.registerTable('FundPerformance', [{ Strategy: 'Credit', NAV: 1 }]);
  await store.registerSampleTable({
    key: 'FundPerformance', label: 'Fund Performance (monthly NAV)',
    columns: cols(['Strategy', 'NAV']),
  });

  let keys = (await store.listTables()).map(t => t.tableKey);
  check('a sample table is listed while its rows are registered',
    keys.includes('sample:FundPerformance'), keys.join(', '));

  // A different run of the app: the JSON file still has the metadata, but
  // nothing has registered any rows. This is `npm start` after
  // `npm run start:sample`, and it is the whole bug.
  delete require.cache[require.resolve(path.join(__dirname, '..', 'services', 'sampleData.js'))];
  delete require.cache[require.resolve(path.join(__dirname, '..', 'services', 'metadataStore.js'))];
  const store2 = require(path.join(__dirname, '..', 'services', 'metadataStore.js'));
  await store2.initFileBackendOnly();

  keys = (await store2.listTables()).map(t => t.tableKey);
  check('and NOT listed in a run where nothing registered its rows',
    !keys.includes('sample:FundPerformance'), keys.join(', ') || '(none)');

  // The metadata is hidden, not destroyed: going back to sample mode has to
  // bring the same table back with its column overrides intact, so an admin's
  // "treat this as a dimension" survives a trip through SQL mode.
  const sampleData2 = require(path.join(__dirname, '..', 'services', 'sampleData.js'));
  sampleData2.registerTable('FundPerformance', [{ Strategy: 'Credit', NAV: 1 }]);
  keys = (await store2.listTables()).map(t => t.tableKey);
  check('and listed again as soon as sample mode registers the rows',
    keys.includes('sample:FundPerformance'), keys.join(', ') || '(none)');

  // The escape hatch, for anything that manages the catalogue rather than
  // reads it — the admin screen has to be able to show a row it can delete.
  const all = (await store2.listTables({ includeUnbacked: true })).map(t => t.tableKey);
  check('includeUnbacked still returns everything on the file',
    all.includes('sample:FundPerformance'));

  // A SQL table is never filtered, whatever sampleData holds.
  await store2.initFileBackendOnly();
  const backend = require(path.join(__dirname, '..', 'services', 'metadata', 'fileBackend.js'));
  await backend.upsertTable({ tableKey: 'sql:dbo.Funds', sourceType: 'sql',
    schemaName: 'dbo', objectName: 'Funds', displayLabel: 'Funds' });
  await backend.upsertColumns('sql:dbo.Funds', cols(['FundID', 'Strategy']));
  keys = (await store2.listTables()).map(t => t.tableKey);
  check('a SQL table is listed regardless', keys.includes('sql:dbo.Funds'), keys.join(', '));

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('\n' + (fails ? fails + ' FAILURES' : 'all checks passed') + '\n');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
