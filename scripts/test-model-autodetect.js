const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const calls = [];
const context = {
  document: { addEventListener() {}, getElementById() { return null; } },
  setInterval() {},
  modelCards: [{ table: 'sql:dbo.Holdings' }, { table: 'sql:dbo.Funds' }],
  relationships: [],
  relSeq: 1,
  fetchApi: async () => ({ relationships: [
    { name: 'FK_Holdings_Funds', from: { table: 'sql:dbo.Holdings', column: 'FundCode' }, to: { table: 'sql:dbo.Funds', column: 'FundID' } },
    { name: 'FK_Holdings_Funds', from: { table: 'sql:dbo.Holdings', column: 'FundRegion' }, to: { table: 'sql:dbo.Funds', column: 'Region' } },
  ] }),
  autoRelate: () => { throw new Error('name matching should skip a discovered pair'); },
  renderModelCanvas() { calls.push('canvas'); },
  renderJoinEditor() { calls.push('editor'); },
  populateTableSelect() { calls.push('picker'); },
  invalidateAndRefresh() { calls.push('refresh'); },
  showToast() {},
};

(async () => {
  const source = fs.readFileSync(require.resolve('../public/js/ribbons.js'), 'utf8');
  vm.runInNewContext(source + '\nglobalThis.runAutodetect = lmAutodetectRelationships;', context);
  await context.runAutodetect();

  assert.equal(context.relationships.length, 1);
  assert.equal(context.relationships[0].fromTable, 'sql:dbo.Holdings');
  assert.equal(context.relationships[0].toTable, 'sql:dbo.Funds');
  assert.deepEqual(JSON.parse(JSON.stringify(context.relationships[0].clauses)), [
    { fromCol: 'FundCode', toCol: 'FundID' },
    { fromCol: 'FundRegion', toCol: 'Region' },
  ]);
  assert.deepEqual(calls, ['canvas', 'editor', 'picker', 'refresh']);
  console.log('Model autodetect imports discovered SQL keys and refreshes the canvas.');
})().catch(e => { console.error(e); process.exitCode = 1; });
