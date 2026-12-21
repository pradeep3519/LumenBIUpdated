/* ===========================================================================
   scripts/test-sql-routes.js

   Two things about the routes that run SQL, pinned down without a live SQL
   Server:

   1. Which login a query runs as. A person who signed in with their own SQL
      login must have /api/data, /api/query and /api/query/explain run on
      THEIR connection, so SQL Server's permissions apply. Until 2026-12-21
      these three used the shared service account no matter who asked, and
      only /api/aggregate got it right.

   2. The SQL Lab read-only guard (services/sqlGuard.js): what it refuses and,
      just as important, what it no longer refuses by mistake.

   Run:  node scripts/test-sql-routes.js
   =========================================================================== */

const express = require('express');

let failures = 0, total = 0;
function check(label, ok, detail) {
  total++;
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : '*** FAIL ***'}  ${label}${!ok && detail !== undefined ? '  (got ' + JSON.stringify(detail) + ')' : ''}`);
}

// ── Fake SQL Server: each pool records the queries it was given ────────────
function fakePool(name, { deny } = {}) {
  const pool = {
    name, ran: [],
    request() {
      return {
        input() {},
        async query(text) {
          pool.ran.push(text);
          if (deny) throw new Error(`The SELECT permission was denied on the object 'Secret', database 'db'.`);
          return { recordset: [{ Region: 'East', Amount: 10 }], recordsets: [[{ StmtText: 'plan' }]] };
        },
      };
    },
  };
  return pool;
}
const shared = fakePool('shared');
const alicePool = fakePool('alice');
const bobPool = fakePool('bob', { deny: true });
const sessionPools = { 'sid-alice': alicePool, 'sid-bob': bobPool };

function stub(modPath, exportsObj) {
  const resolved = require.resolve(modPath);
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports: exportsObj };
}
stub('../config/db', { getPool: async () => shared, resetPool() {}, sql: {} });
stub('../services/userPools', {
  hasPool: sid => !!sessionPools[sid],
  getPoolForSession: sid => sessionPools[sid] || null,
});
const sqlTable = {
  tableKey: 'sql:dbo.Secret', sourceType: 'sql', isEnabled: true, schemaName: 'dbo', objectName: 'Secret',
};
const realMeta = require('../services/metadataStore');
stub('../services/metadataStore', {
  ...realMeta,
  getTable: async key => (key === 'sql:dbo.Secret' ? sqlTable : null),
  listPublicTables: async () => [{ key: 'sql:dbo.Secret', source: 'sql' }],
  tableToPublicShape: () => ({ numeric: ['Amount'], dimensions: ['Region'] }),
  buildSelectQuery: (t, limit) => `SELECT TOP (${limit}) * FROM [dbo].[Secret]`,
});

const apiRoutes = require('../routes/api');
const { checkReadOnly } = require('../services/sqlGuard');

function appFor(sid, username) {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    req.sessionID = sid;
    req.session = { user: { username, source: sid ? 'sql' : 'local' } };
    next();
  });
  app.use(apiRoutes);
  return app;
}

async function withServer(app, fn) {
  const server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  try { return await fn(`http://127.0.0.1:${server.address().port}`); }
  finally { server.close(); }
}

const post = (base, path, body) => fetch(base + path, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
}).then(async r => ({ status: r.status, body: await r.json() }));
const get = (base, path) => fetch(base + path).then(async r => ({ status: r.status, body: await r.json() }));

(async () => {
  console.log('── Which login runs the query ──');
  const before = () => ({ shared: shared.ran.length, alice: alicePool.ran.length });

  await withServer(appFor('sid-alice', 'alice'), async base => {
    let b = before();
    let r = await post(base, '/api/query', { sql: 'SELECT * FROM dbo.Secret' });
    check('SQL Lab runs on the signed-in SQL login', r.status === 200 && alicePool.ran.length === b.alice + 1 && shared.ran.length === b.shared, r);
    check('SQL Lab says whose login it ran as', r.body.ranAs === 'alice', r.body.ranAs);

    b = before();
    r = await post(base, '/api/query/explain', { sql: 'SELECT * FROM dbo.Secret' });
    check('Explain plan runs on the signed-in SQL login', r.status === 200 && alicePool.ran.length === b.alice + 1 && shared.ran.length === b.shared, r);

    b = before();
    r = await get(base, '/api/data?table=sql:dbo.Secret');
    check('Data preview reads through the signed-in SQL login', r.status === 200 && alicePool.ran.length === b.alice + 1 && shared.ran.length === b.shared, r);
  });

  await withServer(appFor('sid-bob', 'bob'), async base => {
    const b = before();
    let r = await get(base, '/api/data?table=sql:dbo.Secret');
    check('a login refused SELECT gets 403 from Data preview', r.status === 403, r.status);
    check('...and the shared account was NOT used to read it anyway', shared.ran.length === b.shared);
    check('...and the cache did not hand back alice\'s rows', bobPool.ran.length === 1, bobPool.ran.length);
    r = await post(base, '/api/query', { sql: 'SELECT * FROM dbo.Secret' });
    check('a login refused SELECT gets 403 from SQL Lab', r.status === 403, r.status);
  });

  await withServer(appFor(undefined, 'localuser'), async base => {
    const b = before();
    const r = await post(base, '/api/query', { sql: 'SELECT 1 AS x' });
    check('a local account with no SQL login uses the shared account', r.status === 200 && shared.ran.length === b.shared + 1, r);
    check('...and does not claim to have run as anyone', r.body.ranAs === null, r.body.ranAs);
  });

  console.log('\n── SQL Lab read-only guard ──');
  const allowed = [
    'SELECT * FROM dbo.Trades',
    "SELECT * FROM dbo.Audit WHERE Action = 'DELETE'",
    "SELECT * FROM dbo.Audit WHERE Note = N'moved into archive; then dropped'",
    '-- monthly totals\nSELECT Month, SUM(Amount) FROM dbo.Trades GROUP BY Month',
    '/* header */ WITH t AS (SELECT 1 AS a) SELECT * FROM t',
    'SELECT [Update], [Insert] FROM dbo.Weird',
    'SELECT 1;',
  ];
  allowed.forEach(q => { const r = checkReadOnly(q); check(`allowed: ${q.replace(/\n/g, ' ')}`, r === null, r); });

  const refused = [
    ['SELECT * INTO dbo.Copy FROM dbo.Trades', /INTO/],
    ['SELECT * FROM OPENROWSET(BULK \'c:\\x.txt\', SINGLE_CLOB) AS x', /OPENROWSET|BULK/],
    ["SELECT * FROM OPENQUERY(LinkedSrv, 'SELECT 1')", /OPENQUERY/],
    ["SELECT 1 WAITFOR DELAY '01:00:00'", /WAITFOR/],
    ['SELECT 1; DELETE FROM dbo.Trades', /one statement/],
    ['WITH x AS (SELECT 1 a) DELETE FROM dbo.Trades', /DELETE/],
    ['DELETE FROM dbo.Trades', /Only SELECT/],
    ["EXEC sp_who", /Only SELECT/],
    ['SELECT * FROM sys.objects CROSS APPLY xp_cmdshell', /XP_/],
    ['/* SELECT */ DROP TABLE dbo.Trades', /Only SELECT/],
    ["SELECT 1 /* nested /* comment */ still */ ; DROP TABLE x", /one statement|DROP/],
    ['', /empty/],
  ];
  refused.forEach(([q, why]) => {
    const r = checkReadOnly(q);
    check(`refused: ${q || '(empty)'}`, r !== null && why.test(r), r);
  });

  console.log(`\n${total - failures}/${total} checks passed${failures ? '  *** FAILURES ABOVE ***' : ''}`);
  process.exit(failures ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
