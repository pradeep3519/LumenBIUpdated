# Pivot Reporter

A self-hosted BI tool for a small team: drag-and-drop pivot tables, a
statistical calculation engine, calculated columns, charts, a paginated-style
custom report builder, and dashboards — behind a login, with CSV/Excel
uploads as a data source alongside SQL Server. Runs entirely on localhost or
your own server. No cloud, no subscription.

---

## Setting up on a new machine

### 1. Install Node.js

Get **Node 22 LTS** from <https://nodejs.org>. Take the LTS build.

Node 18 will mostly work, but versions below 18.19 crash with the current
`mssql` package (`dc.tracingChannel is not a function`). Node 22 avoids that
entirely.

Check it worked — open a new terminal:

```
node --version
```

### 2. Unzip and install

Put the folder somewhere sensible (e.g. `C:\Projects\pivot-reporter`), open a
terminal **inside that folder**, then:

```
npm install
```

On Windows, the quickest way to get a terminal in the right place: open the
folder in File Explorer, click the address bar, type `cmd`, press Enter.

### 3. Configure

Copy `.env.example` to `.env` and fill it in:

```
cp .env.example .env
```

At minimum, set `SESSION_SECRET` (the file tells you how to generate one).
If you're running against SQL Server, fill in `DB_USER`, `DB_PASSWORD`,
`DB_SERVER`, `DB_NAME`. `.env` is gitignored — never commit it.

### 4. Add your team

Nobody can log in until you add at least one user:

```
npm run adduser
```

It'll prompt for a username, password, and role (`member` or `admin` —
admins can additionally review and override discovered metadata in the
Data Sources panel; otherwise both roles work the same). Run it again for
each teammate.

### 5. Run it

**Sample data — no database needed. Start here.**

```
npm run start:sample
```

Then open <http://localhost:3000>, sign in with the user you just created.
You get 1,240 rows of hedge fund data across five tables, plus you can
upload your own CSV or Excel file as an additional table from the header.
Everything works: pivots, calculations, calculated columns, charts, exports.

**With SQL Server** — see `SQL-SERVER-SETUP.md`, then:

```
npm start
```

If something goes wrong, run `node diagnose.js` (setup problems) or
`node test-db.js` (database connection problems). Both print exactly what's
wrong rather than making you guess.

---

## What's in here

| File / folder | Purpose |
|---|---|
| `public/index.html` | Page shell + styles; loads the view logic from `public/js/` |
| `public/js/` | The front end, split by feature (pivot, calc, model, dashboard, report builder, uploads, workspace, metadata admin…) |
| `public/calc-engine.js` | Formula registry, maths, validation, execution |
| `public/login.html` | Sign-in page |
| `server.js` | Entry point — SQL Server backed |
| `server-sample-data.js` | Entry point — 1,240 rows built in, no database required |
| `config/` | Environment loading, DB connection pool |
| `middleware/auth.js` | Session login/logout, admin gate |
| `routes/` | `/api/*` endpoints — data, ad-hoc SQL, uploads, workspace, metadata |
| `services/schemaDiscovery.js` | Reads table/column/foreign-key info straight from SQL Server's own catalog |
| `services/metadataStore.js` + `services/metadata/` | What tables/columns exist and how each column is classified — backed by SQL Server if connected, a local file otherwise |
| `services/` (other) | User store, upload parsing, sample-data registry, cache |
| `public/js/icons.js` | The icon registry — every icon in the app, one place. No emoji in UI strings |
| `public/js/report-matrix.js` | The Matrix visual: expandable row hierarchy, nested column headers, subtotals |
| `public/js/server-aggregate.js` | Decides whether a visual's grouping can be pushed to SQL Server, and shapes the request |
| `services/aggregateQuery.js` | Turns that request into a `GROUP BY` statement — the whole injection surface, so read its header comment before touching it |
| `routes/aggregate.js` | `/api/aggregate`, run on the person's own SQL connection when they have one |
| `scripts/` | `npm run adduser`, plus the test suites (see "Running the checks" below) |
| `docs/` | Volume spike findings, implementation plan, design mapping, UI screenshots |
| `pyservice/` | Optional Python compute sidecar. Wired at the API level, not yet called by the front end |
| `data/` | `users.json`, `reports.json`, `metadata.json`, uploaded files — all gitignored, all local |
| `hedge-fund-database.sql` | Creates the same data in SQL Server. Run in SSMS |
| `SQL-SERVER-SETUP.md` | Install SQL Server, load the data, connect the app |
| `diagnose.js` | Checks setup when localhost:3000 won't load |
| `test-db.js` | Finds out why a database connection is failing |

---

## Running the checks

```
npm test                 # every Node-level suite, in the right order
npm run e2e              # browser checks (needs `npm run start:sample` running)
npm run spike            # measures where the client-side path breaks on volume
```

`npm test` needs `npm install` without `--omit=dev`: `jsdom` and `playwright`
drive the UI and browser tests. They are development-only and nothing in them
reaches the browser at runtime.

Individually:

| Command | What it proves |
|---|---|
| `npm run test:aggregate` | The generated SQL is injection-proof, and pushing the `GROUP BY` to the database returns the same numbers the in-browser engine would have — at every subtotal level, not just leaf cells |
| `npm run test:matrix` | The shipped Matrix renderer's numbers match naive filters over the same rows |
| `npm run test:permissions` | Per-table permission probing and cache invalidation |
| `npm run test:governance` | Workspaces, roles, draft/publish and cross-workspace isolation, enforced server-side, plus the same rules in the UI |
| `npm run e2e:matrix` | The Matrix renders, expands, collapses and stays inside its frame in real Chromium |
| `npm run e2e:aggregate` | The whole server-aggregation branch in a real browser, with `/api/aggregate` answered locally |

The browser checks serve the CDN libraries from `node_modules` when they are
installed, so they also run with no internet access.

---

## Metadata & schema discovery

There's no hardcoded list of tables anymore. On startup (and whenever an
admin clicks **Re-sync from SQL Server** in the Data Sources panel), the app
reads SQL Server's own catalog — every table and view you have SELECT access
to shows up automatically, with columns classified as numeric or dimension
from their actual SQL data type. Foreign keys are read the same way, as a
starting point for relationships in the Model view.

**Two things worth knowing:**

- **A number isn't always a measure.** A `Year` or `InceptionYear` column is
  numeric data, so it gets auto-classified as summable — which is wrong (you
  group by year, you don't add years together). SQL Server's column types
  don't know your intent any better than a data type does. Fix it once in
  the **Data Sources** panel (header, admin accounts only): switch that
  column from Numeric to Dimension, and it stays fixed until you change it
  back.
- **Views count as their own table.** If you had a `vw_HoldingsEnriched`
  view alongside a raw `Holdings` table, both now show up separately in the
  picker (previously only the view was hardcoded in). If you don't want the
  raw table offered, hide it with the toggle in the Data Sources panel
  rather than deleting it from SQL Server.

Uploaded CSV/Excel files and the built-in sample tables go through the same
metadata store as SQL tables — one registry, one set of override rules,
regardless of where a table's rows actually live. Where the metadata itself
lives depends on what's available: in two small tables the app creates for
itself in your SQL Server database (`dbo.AppTableMetadata`,
`dbo.AppColumnMetadata`, `dbo.AppRelationshipMetadata`) if you're connected,
or `data/metadata.json` if you're not (sample mode, or SQL Server briefly
unreachable — nothing is lost, it just won't reflect new SQL tables until
the connection is back and you re-sync).

---

## Team features

- **Login** — every route requires a session. Add teammates with `npm run adduser`.
  Roles are `member` or `admin`; admins can additionally edit metadata (see above).
- **Data Sources** (admin only) — review every discovered table and column, override
  a misclassified column's type, hide a table from the picker, or re-sync after adding
  something new in SQL Server.
- **Upload a data source** — the Upload button in the header accepts `.csv`, `.xlsx`, `.xls`.
  Uploaded files show up in the table picker right alongside the SQL tables and persist
  across restarts (stored in `data/uploads/`).
- **Calculated columns** — in the Calculations view, define a new field from an expression
  over existing fields, e.g. `MarketValue - CostValue`. Recomputes live; field names in
  expressions can't contain spaces.
- **Link tables yourself** — in the Model tab, adding a second table auto-links it on any
  shared column name. To link two columns that don't share a name (or override the guess),
  click a column on one table, then click the column on another table you want to join it
  to — that creates the relationship (or adds a clause to an existing one, for composite
  keys) regardless of naming.
- **Reports** — the header's Reports button saves everything (active table, pivot layout,
  saved calculations, calculated columns, the model, dashboard tiles, report builder) as a
  *named* snapshot the whole team can browse and load — not a single slot that gets quietly
  overwritten. The most recently saved report loads automatically on boot, so reloading the
  page picks up where the team left off. Saved reports live in `data/reports.json`. Dashboard
  tiles remember which table they were built from, so a tile built on `Holdings` still shows
  `Holdings` data even after you switch the picker to a different table, or reload a report.

---


## The three views

### Pivot Builder

Drag fields into Rows, Columns and Values. Click a value pill to change its
aggregation: Sum, Average, Min, Max, Count, % of Total, % of Column. Click
column headers to sort.

Two levels of filtering:

- **Report filters** (top bar) apply to everything on the page
- **Visual filters** (inside each table) apply to that table only, on top of the
  report filter

Toggle between **Table / Chart / Both**, with bar, line or pie.

### Calculations

17 formulas across Statistical, Mathematical and Time Series categories,
including Linear Regression, Slope, R², Correlation, Covariance, Standard
Deviation, Running Total, Growth Rate and Moving Average.

Pick a formula, drag columns into its parameter slots, choose an aggregation per
slot, hit Calculate.

Regression and correlation also need a **Break By** dimension. That's not
arbitrary: you can't fit a line through a single number, so Break By (e.g.
Month) is what turns one aggregate into the series of points a regression needs.

Charts appear automatically and match the formula — scatter with a fitted line
for regression, plain scatter for correlation, line charts for time series, and
nothing for single-number formulas that don't need one.

### Report Builder

For scorecard-style layouts where you control the rows, rather than having them
generated from a dimension.

- **Value columns** — drag numeric fields (pick an aggregation) or saved
  calculations
- **Rows** — either drop a dimension to expand it into one row per value
  (collapsible), or type row labels yourself
- **Per-row overrides** — the ⚙ button on a typed row lets that row use a
  different calculation for any column, so each row behaves like its own small
  table inside one combined grid

Row labels are matched against your dimensions. Type "North" and that row scopes
to North's data; type "Total" (or anything that isn't a dimension value) and it
spans everything.

Excel and PDF export from every view.

---

## Adding a formula

One block in `calc-engine.js`. Nothing else changes — the picker, parameter UI,
validation and execution all read from the registry:

```js
registerFormula({
  id: 'my-formula',
  name: 'My Formula',
  description: 'What it does, in one line.',
  category: 'Statistical',
  hasScalarValue: true,        // set if it returns one reusable number
  requiresGroupBy: false,      // set if it needs multiple data points
  params: [
    { name: 'column', label: 'Column', type: 'column',
      allowedDataTypes: ['numeric'],
      allowedAggregations: ['sum','avg','min','max'],
      required: true }
  ],
  outputType: 'scalar',
  compute(inputs, data) {
    const vals = data.map(r => r[inputs.column.column]);
    return { value: /* your maths */, label: 'My Formula result' };
  }
});
```

`Covariance` in that file is a working example added exactly this way.

---

## Pointing it at your client's data

Nothing to edit in code — create the table or view in SQL Server, then either
restart the app or click **Re-sync from SQL Server** in the Data Sources
panel (admin accounts). It'll appear in the table picker automatically, with
columns classified as numeric/dimension from their SQL type; fix anything
misclassified from that same panel.

Two things still worth doing in SQL rather than in the app:

- **Join in a view.** The app reads one flat result set at a time. Put joins in a
  view (see `vw_HoldingsEnriched` in the .sql file) so SQL Server does that work
  once instead of the browser doing it repeatedly. The view shows up as its own
  entry in the picker, separate from the raw tables it joins — hide the raw
  tables from the picker if you don't want both offered.
- **Filter with a view for large tables.** Everything after the query runs in
  the browser, so a view with a `WHERE` clause that trims millions of rows to
  thousands is the difference between instant and unusable. (Discovery reads
  whatever `SELECT *` against the object returns — there's no per-table
  custom-query option anymore, so any filtering needs to live in the view itself.)

---

## Known limits

- **One table at a time.** No join engine in the app — use SQL views for joins.
  (The Model view can read foreign keys SQL Server already knows about as a
  starting point, but doesn't yet execute cross-table queries itself.)
- **Processing is client-side unless the grouping can be pushed to SQL.**
  Report visuals over a real `sql:` table ask SQL Server to `GROUP BY` and
  render the few hundred rows that come back — the header says which engine
  ran. Everything else (uploads, sample data, saved query results, the
  combined model, calculated columns, custom measures, percent-of-total)
  still runs in the browser, which is fine into the tens of thousands of rows
  and not beyond. See `docs/volume-spike-findings.md` for the measurements
  and `CLAUDE.md` for exactly when the push-down declines.
- **Numeric vs. dimension is a starting guess.** Auto-detected from SQL data
  type (or, for uploads/sample data, from the values themselves) — a numeric
  column that's conceptually a category (a year, an ID) needs a manual
  override in the Data Sources panel.
- **Switching tables clears your work.** Deliberate: filters and calculations
  reference column names that may not exist in the new table.
- **Exports are table-only.** Charts aren't included in the Excel or PDF output.

---

## Troubleshooting

| Symptom | Cause |
|---|---|
| `localhost:3000` won't load | Run `node diagnose.js` |
| `Cannot find module 'express'` | `npm install` hasn't run, or you're in the wrong folder |
| `dc.tracingChannel is not a function` | Node older than 18.19 — upgrade Node, or `npm install mssql@11` |
| `Failed to connect ... in 15000ms` | Run `node test-db.js`. Usually TCP/IP disabled or SQL Server Browser stopped |
| Red error bar across the top | A JavaScript error — the text tells you what and where |
| "Could not load data" panel | The server returned an error; the actual reason is shown on screen and in the terminal |
| Page loads but looks stale | Close the tab completely and open a new one |

A useful signal: **if SSMS connects but Node times out, TCP/IP is disabled.**
SSMS uses shared memory locally and bypasses TCP entirely; Node can't.
