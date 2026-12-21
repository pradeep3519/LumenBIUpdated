/* SQL discovery must not offer Lumen BI's own metadata tables as datasets. */
const assert = require('node:assert/strict');
const { discoverSqlObjects } = require('../services/schemaDiscovery');

const names = [
  'AppTableMetadata', 'AppColumnMetadata', 'AppRelationshipMetadata', 'FundPerformance',
];
const pool = {
  request: () => ({
    query: async () => ({ recordset: names.map((objectName, i) => ({
      schemaName: 'dbo', objectName, columnName: 'Id', sqlType: 'int',
      ordinal: 1, objectType: 'table',
    })) }),
  }),
};

(async () => {
  const objects = await discoverSqlObjects(pool);
  assert.deepEqual(objects.map(o => o.objectName), ['FundPerformance']);
  console.log('SQL discovery excludes internal metadata tables and keeps user tables.');
})().catch(e => { console.error(e); process.exitCode = 1; });
