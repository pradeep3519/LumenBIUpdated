# Moving from sample data to a real SQL Server database

You don't need any of this to use the app — it already runs with 1,240 rows of
hedge fund data built in. Do this when you want to point it at a real database.

---

## Step 1 — Install SQL Server

Download **SQL Server 2022 Developer Edition**. It's free and full-featured
(it's the paid Enterprise engine, licensed for development and testing only —
not for production use).

<https://www.microsoft.com/en-us/sql-server/sql-server-downloads>

Run the installer and choose **Basic**. Accept the defaults. When it finishes,
note the **instance name** it shows you — usually `MSSQLSERVER` (the default
instance) or `SQLEXPRESS`.

## Step 2 — Install SSMS

SQL Server Management Studio is a separate download. This is the tool you'll
actually use to look at your data.

<https://learn.microsoft.com/en-us/ssms/download-sql-server-management-studio-ssms>

## Step 3 — Create the database

1. Open SSMS and connect. The server name is usually `localhost` or
   `localhost\SQLEXPRESS` — match whatever instance name you noted above.
   Leave authentication on **Windows Authentication**.
2. **File > Open > File**, pick `hedge-fund-database.sql`
3. Press **F5** (or click Execute)

It takes a few seconds. At the end you'll see a row-count summary — that's your
confirmation it worked. You now have a `HedgeFundDemo` database with the same
five tables and identical data to what's built into the app.

## Step 4 — Enable SQL login (only if Windows auth doesn't work from Node)

Node connects over TCP, which needs a SQL login rather than Windows auth in most
setups. In SSMS:

1. Right-click the server name at the top of Object Explorer > **Properties** >
   **Security** > select **SQL Server and Windows Authentication mode** > OK
2. Expand **Security > Logins**, right-click > **New Login**
   - Login name: `pivotapp`
   - Choose **SQL Server authentication**, set a password
   - Untick "Enforce password policy" to keep it simple for local dev
   - Under **User Mapping**, tick `HedgeFundDemo` and give it `db_datareader`
3. Restart the SQL Server service (SQL Server Configuration Manager >
   SQL Server Services > right-click > Restart)

Also in **SQL Server Configuration Manager**: under *SQL Server Network
Configuration > Protocols*, make sure **TCP/IP** is **Enabled**. It's often off
by default and is the most common reason a connection silently fails.

## Step 5 — Connect the app

### Check your Node version first

```
node --version
```

The `mssql` package version you need depends on this:

| Your Node version | Install this |
|---|---|
| 18.19 or newer, or Node 20 / 22 | `npm install mssql` (latest, currently v12) |
| Older than 18.19 (e.g. 18.16) | `npm install mssql@11` |

Why it matters: mssql v12 calls `diagnostics_channel.tracingChannel()`, a Node
API that only arrived in 18.19. On an older Node it fails the moment it loads
with `TypeError: dc.tracingChannel is not a function` — and because that happens
during `require()`, the whole server dies before it ever listens on port 3000.
The symptom looks like "localhost isn't working" rather than a database problem.

The npm metadata says mssql v12 supports `node >=18`, which is misleading — it
needs 18.19+ specifically.

**The better fix is upgrading Node.** Node 18's support window ended in 2025, so
it no longer gets security patches. Install Node 22 LTS from
<https://nodejs.org>, restart your terminal, then delete `node_modules` and run
`npm install` again. Pin to mssql@11 only if something else in your environment
forces you to stay on old Node.

### Then install

```
npm install mssql
```

Then in `server.js`, replace the generated-data section with a real query. The
rest of the file — the API routes, the table registry shape — stays the same:

```js
const sql = require('mssql');

const dbConfig = {
  user: 'pivotapp',
  password: 'YOUR_PASSWORD_HERE',
  server: 'localhost',            // or 'localhost\\SQLEXPRESS'
  database: 'HedgeFundDemo',
  options: { trustServerCertificate: true, encrypt: false }
};

// Which SQL object backs each table in the picker, and which of its columns
// are measures. Declaring measures explicitly matters: auto-detecting would
// treat Year as something you can sum, which is meaningless.
const TABLE_SOURCES = {
  FundPerformance: { query: 'SELECT * FROM dbo.FundPerformance',
    numeric: ['NAV','AUM','MonthlyReturnPct','BenchmarkReturnPct','ExcessReturnPct','ManagementFeeAccrued'] },
  Holdings: { query: 'SELECT * FROM dbo.vw_HoldingsEnriched',
    numeric: ['Quantity','CostBasis','MarketPrice','CostValue','MarketValue','UnrealizedPnL','UnrealizedPnLPct'] },
  Transactions: { query: 'SELECT * FROM dbo.Transactions',
    numeric: ['Quantity','Price','GrossAmount','Commission','NetAmount'] },
  Investors: { query: 'SELECT * FROM dbo.Investors',
    numeric: ['CommittedCapital','ContributedCapital','UnfundedCommitment','CurrentValue','NetGain','NetGainPct'] },
};

// One connection pool for the process, not one per request.
let poolPromise = null;
const getPool = () => (poolPromise = poolPromise || sql.connect(dbConfig));

// Cache results briefly so clicking Refresh doesn't re-hit the database every
// time. Raise or lower this depending on how fresh the data needs to be.
const cache = {};
const CACHE_MS = 60 * 1000;

async function loadTable(key) {
  const now = Date.now();
  if (cache[key] && now - cache[key].at < CACHE_MS) return cache[key].rows;
  const pool = await getPool();
  const result = await pool.request().query(TABLE_SOURCES[key].query);
  // Dates arrive as JS Date objects; the app wants YYYY-MM-DD strings so they
  // sort and group predictably.
  const rows = result.recordset.map(r => {
    const out = {};
    for (const k in r) out[k] = r[k] instanceof Date ? r[k].toISOString().slice(0, 10) : r[k];
    return out;
  });
  cache[key] = { rows, at: now };
  return rows;
}

app.get('/api/tables', (req, res) => {
  res.json({
    tables: Object.keys(TABLE_SOURCES).map(key => ({
      key, label: key, description: TABLE_SOURCES[key].query, rowCount: cache[key] ? cache[key].rows.length : 0
    })),
    defaultTable: 'FundPerformance'
  });
});

app.get('/api/data', async (req, res) => {
  const key = TABLE_SOURCES[req.query.table] ? req.query.table : 'FundPerformance';
  try { res.json({ table: key, data: await loadTable(key), refreshed: new Date().toISOString() }); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/fields', async (req, res) => {
  const key = TABLE_SOURCES[req.query.table] ? req.query.table : 'FundPerformance';
  try {
    const rows = await loadTable(key);
    const numeric = TABLE_SOURCES[key].numeric;
    const cols = rows.length ? Object.keys(rows[0]) : [];
    res.json({ table: key, numeric, dimensions: cols.filter(c => !numeric.includes(c)) });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
```

Nothing in `index.html` or `calc-engine.js` changes. The front end only cares
about the shape of the API response, not where the rows came from.

---

## Adding your client's real tables

Point `TABLE_SOURCES` at their objects and list the measures:

```js
SalesLedger: {
  query: 'SELECT * FROM dbo.vw_SalesReporting WHERE FiscalYear >= 2024',
  numeric: ['NetAmount','TaxAmount','Quantity','DiscountPct']
}
```

Two things worth doing on the SQL side rather than in the app:

- **Join in a view, not in the browser.** The app reads one flat result set at a
  time. Put joins in a view (like `vw_HoldingsEnriched` in the script) so SQL
  Server does that work once.
- **Filter in the query for large tables.** Everything after the query runs in
  the browser, so a `WHERE` clause that trims millions of rows to thousands is
  the difference between instant and unusable.

## If it won't connect

| Symptom | Usual cause |
|---|---|
| `Failed to connect ... ECONNREFUSED` | TCP/IP disabled in SQL Server Configuration Manager |
| `Login failed for user` | Mixed-mode auth not enabled, or the service wasn't restarted after enabling it |
| `self signed certificate` | Missing `trustServerCertificate: true` |
| Named instance won't resolve | Use `server: 'localhost\\SQLEXPRESS'` (double backslash in JS) and make sure SQL Server Browser is running |
| `dc.tracingChannel is not a function` | Node older than 18.19 with mssql v12 — upgrade Node, or `npm install mssql@11` |
| Server won't start at all after adding mssql | Same as above. A `require()` failure kills the process before it listens, so port 3000 goes dead |
