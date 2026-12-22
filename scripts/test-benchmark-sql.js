/* ===========================================================================
   scripts/test-benchmark-sql.js — the SQL Server benchmark, without a SQL
   Server: a stubbed pool records every query and answers with fake rows.
   Checks the safety rails (nothing created or dropped without --yes, drop
   touches only LumenBench objects), that the pushdown queries come from the
   app's own builder (AVG as SUM/COUNT), the download cap, and the results
   file.
   =========================================================================== */

const assert = require('assert');
const bench = require('./benchmark-sql');

let passed = 0, total = 0;
async function test(name, fn) {
  total++;
  try { await fn(); passed++; console.log('  ok    ' + name); }
  catch (e) { console.log('  FAIL  ' + name + '\n        ' + e.message); }
}

// A pool that records queries. Streamed requests emit `rowsFor(sql)` rows.
function stubPool(opts) {
  const o = opts || {};
  const log = [];
  const pool = {
    log,
    request() {
      const inputs = {};
      const handlers = {};
      const req = {
        stream: false,
        input(name, value) { inputs[name] = value; return req; },
        on(ev, fn) { handlers[ev] = fn; return req; },
        async query(sql) {
          log.push({ sql, inputs: { ...inputs }, stream: req.stream });
          if (req.stream) {
            const m = /TOP \((\d+)\)/.exec(sql);
            const n = m ? Number(m[1]) : 0;
            setImmediate(() => {
              for (let i = 0; i < Math.min(n, 3); i++) handlers.row && handlers.row({ a: i, b: 'x' });
              handlers.done && handlers.done();
            });
            return undefined;
          }
          if (/sys\.views/.test(sql)) return { recordset: (o.views || []).map(name => ({ name })) };
          if (/INFORMATION_SCHEMA/.test(sql)) return { recordset: o.columns || [] };
          if (/COUNT_BIG/.test(sql)) return { recordset: [{ n: o.total || 0 }] };
          return { recordset: [{ g: 1 }, { g: 2 }] };
        },
      };
      return req;
    },
  };
  return pool;
}

const deps = (pool, extra) => Object.assign({
  log: () => {},
  write: (f, c) => { deps.written = { f, c }; },
  env: { env: { db: { server: 'srv', database: 'db' } } },
  db: { checkConfig: () => [], getPool: async () => pool },
}, extra || {});

(async () => {
  console.log('\nSafety\n');
  await test('--create without --yes changes nothing and says what it would do', async () => {
    const pool = stubPool(); const out = [];
    const r = await bench.main(['--create'], deps(pool, { log: s => out.push(s) }));
    assert.strictEqual(r.refused, true);
    assert.strictEqual(pool.log.length, 0);
    assert.ok(/Run again with --yes/.test(out.join('\n')));
  });
  await test('--drop without --yes changes nothing', async () => {
    const pool = stubPool();
    const r = await bench.main(['--drop'], deps(pool));
    assert.strictEqual(r.refused, true);
    assert.strictEqual(pool.log.length, 0);
  });
  await test('--drop drops only dbo.LumenBench and its views', async () => {
    const pool = stubPool();
    await bench.main(['--drop', '--yes'], deps(pool));
    assert.ok(pool.log.length >= 2);
    pool.log.forEach(({ sql }) => {
      const objs = [...sql.matchAll(/DROP (?:VIEW|TABLE) (\S+);/g)].map(m => m[1]);
      objs.forEach(obj => assert.ok(/^dbo\.LumenBench(_100k|_1m|_10m)?$/.test(obj), 'would drop ' + obj));
    });
  });
  await test('--create refuses to overwrite an existing dbo.LumenBench', () => {
    assert.ok(/THROW 50000, 'dbo\.LumenBench already exists/.test(bench.createSql(1000000)[0]));
  });
  await test('--create inserts in batches of at most 1M rows and adds a view per size that fits', () => {
    const steps = bench.createSql(2500000);
    const inserts = steps.filter(s => /INSERT dbo\.LumenBench/.test(s));
    assert.strictEqual(inserts.length, 3);
    assert.ok(inserts.every(s => Number(/TOP \((\d+)\)/.exec(s)[1]) <= 1000000));
    const views = steps.filter(s => /CREATE VIEW/.test(s)).map(s => /CREATE VIEW (\S+)/.exec(s)[1]);
    assert.deepStrictEqual(views, ['dbo.LumenBench_100k', 'dbo.LumenBench_1m']);
  });
  await test('--table cannot be combined with --create or --drop', () => {
    assert.throws(() => bench.parseArgs(['--table', 'dbo.X', '--drop']), /read-only/);
  });
  await test('a --table value that is not a plain name is refused', () => {
    assert.throws(() => bench.parseArgs(['--table', 'dbo.X; DROP TABLE y']), /must look like/);
  });
  await test('--dry-run connects to nothing', async () => {
    let connected = false;
    const r = await bench.main(['--create', '--dry-run', '--rows', '100000'], deps(stubPool(), { db: { checkConfig: () => [], getPool: async () => { connected = true; } } }));
    assert.ok(r.dryRun && !connected && r.steps.length > 2);
  });

  console.log('\nPushdown queries\n');
  await test('the three visuals are built by the app\u2019s own query builder', () => {
    const meta = bench.tableMeta('dbo', 'LumenBench_1m', { Strategy: { type: 'varchar' }, Year: { type: 'int' }, AUM: { type: 'decimal' } });
    const { buildAggregateQuery } = require('../services/aggregateQuery');
    const sqls = bench.visualSpecs('Strategy', 'AUM', 'Year').map(v => buildAggregateQuery(meta, v.spec).sql);
    assert.strictEqual(sqls.length, 3);
    assert.ok(sqls.every(s => /FROM \[dbo\]\.\[LumenBench_1m\]/.test(s) && /GROUP BY \[Strategy\]/.test(s)));
  });
  await test('an average is pushed down as SUM and COUNT, never AVG', () => {
    const meta = bench.tableMeta('dbo', 'T', { Strategy: { type: 'varchar' }, AUM: { type: 'decimal' } });
    const { buildAggregateQuery } = require('../services/aggregateQuery');
    const avg = bench.visualSpecs('Strategy', 'AUM').find(v => /AVG/.test(v.name));
    const sql = buildAggregateQuery(meta, avg.spec).sql;
    assert.ok(/SUM\(\[AUM\]\)/.test(sql) && /COUNT\(\*\)/.test(sql) && !/AVG\(/.test(sql), sql);
  });

  console.log('\nA run against the benchmark views\n');
  await test('downloads are capped at MAX_RAW_ROWS, larger ones skipped above --download-max', async () => {
    process.env.MAX_RAW_ROWS = '50000';
    const pool = stubPool({ views: ['LumenBench_100k', 'LumenBench_1m', 'LumenBench_10m'] });
    const r = await bench.main(['--download-max', '1000000'], deps(pool));
    const streamed = pool.log.filter(x => x.stream).map(x => Number(/TOP \((\d+)\)/.exec(x.sql)[1]));
    assert.deepStrictEqual(streamed, [50000, 100000, 50000, 1000000, 50000]);
    const tenM = r.results.find(x => x.label === '10M');
    assert.ok(tenM.downloads.some(d => d.skipped), 'the 10M uncapped download should be skipped');
  });
  await test('each visual runs four times (first, then a median of three)', async () => {
    const pool = stubPool({ views: ['LumenBench_100k'] });
    const r = await bench.main([], deps(pool));
    const aggs = pool.log.filter(x => !x.stream && /GROUP BY/.test(x.sql));
    assert.strictEqual(aggs.length, 3 * 4);
    assert.strictEqual(r.results[0].pushdown.length, 3);
  });
  await test('the results file names the server and has both tables', async () => {
    const pool = stubPool({ views: ['LumenBench_100k'] });
    const d = deps(pool);
    let written = null;
    d.write = (f, c) => { written = { f, c }; };
    await bench.main([], d);
    assert.ok(/benchmark-results\.md$/.test(written.f));
    assert.ok(/srv \/ db/.test(written.c) && /## Download/.test(written.c) && /## Pushdown/.test(written.c));
  });
  await test('no benchmark views: says how to create them, runs nothing', async () => {
    const pool = stubPool({ views: [] }); const out = [];
    const r = await bench.main([], deps(pool, { log: s => out.push(s) }));
    assert.strictEqual(r.error, 'no-bench');
    assert.ok(/--create --yes/.test(out.join('\n')));
  });
  await test('missing DB_NAME is reported before connecting', async () => {
    let connected = false;
    const r = await bench.main([], deps(stubPool(), { env: { env: { db: { server: 's', database: '' } } }, db: { checkConfig: () => [], getPool: async () => { connected = true; } } }));
    assert.ok(r.error === 'config' && !connected);
  });

  console.log('\nA run against your own table\n');
  await test('--table reads columns, downloads at each size that fits, then pushes down on the whole table', async () => {
    const pool = stubPool({ total: 250000, columns: [
      { COLUMN_NAME: 'Region', DATA_TYPE: 'varchar' }, { COLUMN_NAME: 'Sales', DATA_TYPE: 'decimal' }, { COLUMN_NAME: 'OrderID', DATA_TYPE: 'int' }] });
    const r = await bench.main(['--table', 'dbo.Orders'], deps(pool));
    assert.deepStrictEqual(r.results.map(x => x.label), ['100k', 'whole table']);
    const aggs = pool.log.filter(x => /GROUP BY/.test(x.sql));
    assert.ok(aggs.length && aggs.every(x => /FROM \[dbo\]\.\[Orders\]/.test(x.sql) && /\[Region\]/.test(x.sql) && /\[Sales\]/.test(x.sql)));
    assert.ok(!pool.log.some(x => /CREATE|DROP|INSERT|UPDATE|DELETE/i.test(x.sql)), 'a --table run must be read-only');
  });

  console.log(`\n${passed}/${total} checks passed`);
  process.exit(passed === total ? 0 : 1);
})();
