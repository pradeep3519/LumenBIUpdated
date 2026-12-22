# Lumen BI repository audit

Audit date: 2026-12-21. Base commit: `137e5ac` ("Bound raw SQL table loads for
previews"). Branch with fixes: `feature/lumen-stability-overhaul`.

This file is the audit the master development instruction asks for. It
records what the code actually does, what was broken, what has been fixed on
this branch, and what is still open. `PROJECT_STATUS.md` at the repo root is
the short running status; this is the reasoning behind it.

## 1. How the audit was done

- Read `CLAUDE.md`, `AGENTS.md`, `README.md`, `docs/` and the project docs.
- Read the server: `server.js`, `server-sample-data.js`, `config/`,
  `middleware/`, `routes/`, `services/`.
- Ran every existing test suite before changing anything, to get a baseline.
- Reproduced each security issue over HTTP against a running sample server
  before fixing it, then added a test that fails without the fix.
- Re-ran everything after the fixes.

`LumenBI_Project_Brief_for_Codex.md`, which the instruction says to read
first, is not in the repository or the uploads. The audit used the repo docs
and the instruction itself as the product direction instead.

## 2. What the application is today

| Layer | What it is |
|---|---|
| Server | Node 22, Express 4, about 3,000 lines across `routes/` and `services/` |
| Frontend | One `public/index.html` plus 50 plain `<script>` files sharing global scope, about 25,000 lines. No bundler, no framework, no TypeScript |
| Auth | Session cookie (`express-session`, file-backed store in `data/sessions/`). Sign-in tries the credential as a SQL Server login first, then a local account from `data/users.json` |
| Data | SQL Server through `mssql` (shared pool plus one pool per signed-in SQL login), CSV/Excel uploads, built-in sample data |
| Metadata and reports | JSON files under `data/` (workspaces, memberships, reports, metadata), or SQL Server tables for metadata |
| Calculation | In-browser pivot engine, a DAX subset engine (`dax-*.js`), server-side GROUP BY for SQL tables (`/api/aggregate`) |
| Optional | Python sidecar in `pyservice/` for joins and pivots |
| Tests | 10 Node suites (`npm test`), 6 Playwright suites (`npm run e2e`) |

Workspaces covered by the UI: Home, Data, Model, Transform, SQL Lab, Report
(multi-page canvas), Dashboard, Report Builder (layout), Explore, admin
screens. That already maps closely to the product structure in the
instruction (Home / Data / Model / Transform / SQL Lab / Report Studio /
Published Reports / Administration).

## 3. Baseline test results (before any change)

| Suite | Result | Cause |
|---|---|---|
| `npm test` | **Failed** at `test:governance` | Test needed a running server it does not start; once running, it asserted exactly 3 workspaces but the committed `data/workspaces.json` holds 4 |
| `test-governance-ui.js` | **4 failures**, 22 JS errors each | Hand-kept list of page scripts was 22 files out of date, so those files were fetched without a session and parsed the login page as JavaScript |
| `npm run e2e` | **5 of 6 suites failed** | Mix of harness drift (inconsistent env vars, browser path, a table label the test hard-coded) and one real defect (see F6) |

None of these were caught because the suites need a running sample server
and a test user that nothing creates. Section 7 has the exact setup.

## 4. Findings

Severity: **Critical** means data exposure or permission bypass. **High**
means wrong behaviour users will hit. **Medium** means a weakness or a trap
for the next developer. **Low** is hygiene.

| # | Severity | Finding | Status |
|---|---|---|---|
| F1 | Critical | Any signed-in user could read any report by id through `GET /api/workspaces/:id`, bypassing workspace membership and draft rules | **Fixed** |
| F2 | Critical | Data preview and SQL Lab always ran as the shared service account, even for people signed in with their own SQL login, so SQL Server permissions did not apply there | **Fixed** |
| F3 | High | SQL Lab read-only guard let `SELECT ... INTO`, `OPENROWSET`, `OPENQUERY`, `WAITFOR` and multi-statement batches hidden after a comment through, and wrongly blocked harmless queries | **Fixed** |
| F4 | High | No limit on failed sign-ins: unlimited password guessing | **Fixed** |
| F5 | High | Unknown `/api/` paths returned `index.html` with status 200; thrown errors and bad JSON bodies returned Express's HTML error page with a stack trace | **Fixed** |
| F6 | High | Sample mode never answered `/api/aggregate/capability`; the frontend got HTML on every Report render | **Fixed** |
| F7 | Medium | Deleting a workspace left its reports behind in `reports.json` | **Fixed** |
| F8 | Medium | `workspaces.json` written in place; a crash mid-write would empty every membership | **Fixed** |
| F9 | Medium | Test harness broken in several places (section 3) | **Fixed** |
| F10 | Medium | `data/sessions/` not git-ignored: session files could be committed | **Fixed** |
| F11 | Medium | `data/workspaces.json` (live workspace and membership state) is tracked in git, and the tests rewrite it | **Fixed** (untracked; backup steps in the commit message) |
| F12 | Medium | Uploads are global: every user sees every upload and any user can delete any upload | **Fixed** (uploads belong to a workspace) |
| F13 | Medium | Session cookie has no `secure` flag and the app has no `trust proxy` setting, so it is not ready to sit behind an HTTPS reverse proxy | **Fixed** (settings added, off by default) |
| F14 | Low | `public/js/Test governance ui.js`: an old copy of a test, served to browsers | **Fixed** (removed) |
| F15 | Low | `Claude outputs/` holds a generated PDF committed to the repo | Open, left in place |
| F16 | Low | e2e runs overwrite the tracked screenshots in `docs/` | Open |
| F17 | Low | `cors()` with default options on a same-origin app. Not exploitable as configured (no credentials allowed), but unnecessary | Open |
| F18 | High | "Create report" asked to discard unsaved changes after a mere table switch, depending on timing; the cause of an intermittent e2e failure | **Fixed** |
| F19 | Low | The three UI fonts were named in the tokens but never loaded | **Fixed** (self-hosted) |
| F20 | n/a | Raised as "Power BI tables are global". Wrong: the Power BI connector (`routes/powerbi.js`, `services/powerbi.js`) is not wired in. The router is not mounted, `env.powerbi` and `metadataStore.registerPowerBiTable` do not exist, and requiring the service throws. Nothing to scope | **Withdrawn**. Recorded as unfinished code (F22) |
| F22 | Low | Unfinished Power BI connector sits in the repo and crashes if required | Open. When finished, it must store the owning Lumen workspace (its `workspaceId` field is the Power BI workspace) and route reads through `tableAccess` |
| F21 | High | `/api/compute/join` and `/pivot` let any signed-in user have the Python sidecar read any table with the app's own access | **Fixed** (keys checked before the request leaves) |
| F23 | High | Overlapping data loads: a slower, older `boot()` could land last, leaving the table picker on one table and the rows from another. Visuals built then mixed the two. This was the intermittent `e2e-matrix` failure | **Fixed** (each load takes a sequence number; an overtaken load drops its result) |
| F24 | Low | Two Windows-1252 bytes in UTF-8 files: users saw "\ufffd" in the truncation warning toast, and in the sample server's start-up log | **Fixed**, and `scripts/test-encoding.js` now checks every tracked text file |

### F1. Report read bypass through the legacy route

`routes/workspace.js` predates workspaces. It served
`GET/POST/PUT/DELETE /api/workspaces[/:id]` for reports, reading
`data/reports.json` directly. When the governed `routes/workspaces.js` and
`routes/reports.js` arrived, they were mounted first and shadowed four of the
five handlers. `GET /api/workspaces/:id` was never shadowed. It returned the
full report body to anyone signed in, checking only an old `isPrivate` flag.

Reproduced: alice saved a draft in Finance. carol, a member of no workspace,
got 403 from `/api/reports/:id` and **200 with the report data** from
`/api/workspaces/:id`.

Fix: the legacy router serves no routes now. Its one useful job, migrating
an old single-slot `data/workspace.json`, runs once at startup in
`server.js` before workspace setup, so the migrated report is adopted into
the default workspace like any other legacy report. The frontend never
called these routes. Regression checks are in `scripts/test-governance.js`.

### F2. SQL routes ignored the person's own SQL login

Sign-in treats the SQL Server login as the account, and keeps a pool per
session so "your database permissions apply from the first query". Only
`/api/aggregate` used it. `/api/data` (Data preview, Transform, Model),
`/api/query` and `/api/query/explain` (SQL Lab) called `getPool()`, the
shared service account, for everyone. A login refused SELECT on a table could
read it through Data preview or SQL Lab.

Fix: `services/connectionFor.js` is the single place that picks the
connection, and all four routes use it. The raw-row cache is keyed by that
identity, so one person's rows are never served to another. A SQL permission
error now returns 403 instead of 500. `scripts/test-sql-routes.js` checks
each route with stubbed pools.

People signed in with a **local** account still use the shared account. That
is the existing design for `AUTH_MODE=both`, not changed here.

### F3. SQL Lab guard

Moved to `services/sqlGuard.js`. It strips comments, strings and quoted
identifiers before scanning, requires a single SELECT/WITH statement, and
refuses keywords that write, execute, reach other servers or files, or stall
the server. Fewer false refusals as well: `WHERE Action = 'DELETE'` and a
query starting with a comment now run. 19 cases in
`scripts/test-sql-routes.js`.

This is a guard against accidents. The real boundary is the SQL login the
query runs as, which F2 now gets right. The service account in `.env` should
have read-only rights.

### F4. Sign-in throttling

`services/loginThrottle.js`: 8 failures per (address, username) or 40 per
address within 15 minutes returns 429 with `Retry-After`. Success clears the
account counter. An unreachable SQL Server is not counted as a wrong guess.
In memory, so per process; several instances behind a load balancer would
need a shared store. Behind a reverse proxy, `trust proxy` must be set or
every user shares the proxy's address (see F13).

### F5 and F6. Error responses

`middleware/errors.js` adds a JSON 404 for unknown `/api/` paths and a final
error handler: JSON for API calls, no stack traces, a clear message for
invalid JSON. Turning the silent 200 into a real 404 exposed F6, which the
sample server now answers with `{ available: false }`.

### F13. Reverse proxy and HTTPS settings

Two settings in `.env`, both off unless set, so nothing changes for a plain
`http://` deployment:

- `TRUST_PROXY=1` when one proxy (IIS, nginx, Azure) sits in front. Makes
  `req.ip` the real client, which the sign-in throttle needs, and lets the
  app see that the request came in over HTTPS. `true` is read as one hop,
  not "trust everyone", because trusting every hop lets a client fake its
  address and get past the throttle.
- `COOKIE_SECURE=true` (or `auto`) so the session cookie only travels over
  HTTPS. Startup warns if it is set without `TRUST_PROXY`, because behind a
  proxy the cookie would then never be set and nobody could stay signed in.

`scripts/test-proxy-settings.js` runs each combination in its own process.

### F18. Create report and unsaved changes

`newReport()` asked "discard unsaved changes?" whenever anything in the
saved snapshot differed, including the active table, which a new report
keeps. The baseline is recorded when start-up finishes, so a table switch
made before that point counted as saved and one made after counted as
unsaved. Playwright dismisses an unexpected confirm, so `e2e-lumen.js`
failed whenever the timing went the second way. The check now compares only
what a new report clears (`NEW_REPORT_CLEARS`); the page-leave warning still
compares everything. `scripts/e2e-new-report-guard.js` fails on the old
code and passes on the new.

### F12 and F21. Uploads belong to a workspace

The owner chose workspace scope (2026-12-21). An upload now records the
workspace it was uploaded into, and `services/tableAccess.js` decides
access from that:

- Members of the workspace (any role) see it in the table list and can
  read its rows. Contributors and admins can upload into it and delete
  from it. System admins can do everything.
- Anyone else gets "Unknown table" from `/api/data` and `/api/fields`, and
  404 on delete, exactly as for a table that does not exist. The default
  table offered to them is never someone else's upload.
- Deleting a workspace deletes its uploads, as it already deleted its
  reports.
- Viewers are not offered the Upload menu item (same `ws-readonly` rule
  that hides Save and Publish).
- The table list still shows uploads from every workspace the person
  belongs to, labelled with the workspace, rather than only the current
  one. Narrowing it to the current workspace is a UI choice that can be
  made later; access is already enforced.

Start-up migration: uploads that predate this are placed where they are
used. If saved reports in exactly one workspace refer to the upload, it
goes there; otherwise it goes to "General" (or the oldest workspace). Each
move is logged.

While doing this, `/api/compute/join` and `/api/compute/pivot` turned out
to be a side door (F21): they pass table keys to the Python sidecar, which
reads rows back with the service secret. They now check every key first,
and refuse SQL tables for people signed in with their own SQL login, since
the sidecar would read those on the shared account. The frontend does not
call these routes today.

`scripts/test-upload-scope.js` (30 checks, including the migration in an
isolated process) and `scripts/e2e-upload-scope.js` (9 browser checks).

### F11. `workspaces.json` no longer tracked

Untracked in its own commit, whose message carries the backup-and-restore
steps. The sample server now creates the default "General" workspace at
start-up like `server.js` does; it had been getting one from the
committed file.

### F7 and F8. Workspace store

Deleting a workspace now deletes its reports under the report store's file
lock and reports how many went. `services/workspaces.js` writes through a
temp file and rename, the same way `routes/reports.js` already did.

## 5. Areas checked and found sound

- Session regeneration on sign-in (prevents session fixation), `httpOnly`
  and `sameSite=lax` cookies, session destroyed and SQL pool closed on
  sign-out.
- A SQL session whose pool was lost in a restart fails closed and asks for
  sign-in again, rather than silently falling back to the shared account.
- Server-side aggregation builds parameterised SQL against an allow-list of
  known columns. 24 injection and correctness checks pass.
- Report permission model (viewer / contributor / admin, draft vs published,
  last-admin protection) holds at the HTTP level: 35 checks.
- Frontend: the `innerHTML` call sites spot-checked escape data with
  `escHtml` / `escAttr` / `bkEsc`. This was a sample, not a full XSS review.
- Upload size limit (25 MB) and extension filter are in place.

## 6. Open items and recommended next steps

In priority order:

1. **F22, Power BI connector.** Either finish it (needs Azure credentials,
   env settings, metadata registration, workspace scoping) or remove it.
2. **Upload picker scope.** Optionally show only the current workspace's
   uploads in the table picker.
3. **UI/UX phase.** Fonts are now loaded (F19). `CLAUDE.md` records the
   remaining gaps per workspace.
4. **Performance.** `docs/volume-spike-findings.md` has real measurements up
   to 2M rows: in-browser pivoting is fine to 100k, painful at 500k to 1M,
   and crashes at 2M. Server-side aggregation is the answer already in
   place for SQL tables. Not re-measured on this branch; 10M-row testing
   needs a SQL Server instance.

### On the target technology stack

The instruction lists a long-term stack (React/TypeScript/Vite, ASP.NET
Core, DuckDB, Polars, PostgreSQL, Azure). Based on the code, a rewrite now
would not pay for itself:

- The working product is 25,000 lines of frontend with deliberate behaviour
  (DAX filter context, lineage, governance) and 760+ test checks pinning it
  down. A rewrite throws away that verification.
- The real scale limit is moving rows to the browser, and the fix for it
  (push aggregation to the database) is already built for SQL Server.
  DuckDB would be the natural engine for uploads and Parquet files, which
  today live in memory, and can be added behind the existing
  `/api/aggregate` contract without changing the frontend.
- The frontend's actual pain is global-scope scripts. Introducing a bundler
  (Vite) with ES modules, one workspace at a time, gets code splitting and
  type checking without a framework rewrite.

That is a recommendation, not a decision taken here.

## 6a. UI audit (2026-12-21)

Every workspace was screenshotted in Chromium at 1440 and 1024 px wide
(sample mode, a real signed-in session, no console errors in either). What
was wrong, in the order it is being worked through, one workspace per step
as `CLAUDE.md` requires:

| # | Where | Finding | Status |
|---|---|---|---|
| U1 | Report | Canvas stayed 265px wide at 1024px beside empty grey; collapsing the sidebar left a gap too. Only a window resize re-measured it | **Fixed** (`canvas-zoom.js`, ResizeObserver) |
| U2 | Shell (all ribbons) | A ribbon wider than its workspace cut the last command in half with no sign of more, and a plain mouse wheel could not reach it | **Fixed** (edge fades, wheel scrolls) |
| U3 | Shell (drawers) | Closed drawers below 1280px cast a shadow down the screen edge | **Fixed** |
| U4 | Model | At 1024px the canvas stops at about 540px, followed by an empty white panel. At 1440px the same empty panel sits right of the canvas with no placeholder | **Fixed** (placeholder at desktop width; below 1280px the panel is a drawer that slides in on selection) |
| U5 | Model | "New relationship" and "Validate" appear twice: in the ribbon and again as large buttons on the canvas, in a different style | **Fixed** (inline styles were beating the hide rule; the ribbon's New relationship now opens the real dialog instead of a hint) |
| U6 | Model | The explorer lists tables by raw key (`sample:FundPerformance`) while Data, SQL and Report show labels | **Fixed** (explorer, cards, dialog, properties, join editor and Validate messages use the DAX table name; key kept as a tooltip) |
| U10 | Model | Emoji in the UI (key on join columns, shield on roles), against the `CLAUDE.md` rule | **Fixed** (registry icons; `key` added) |
| U11 | Model, Data | The page subtitle lags by up to 3 seconds: "0 tables" after adding tables, "0 rows · profiled on 0-row sample" with 180 rows on screen, and "— —" before a table label is known | **Fixed** (heads refresh after the renders that change them, text only; ribbons stay on the timer) |
| U14 | Data | The subtitle described the app's active table, not the table being previewed: previewing Holdings said "Fund Performance — 180 rows" | **Fixed** |
| U15 | Model | The subtitle counted every catalogued table ("5 tables") while the status bar counted the canvas ("2 tables") | **Fixed** (counts the canvas) |
| U17 | Data | Overlapping table selections (opening Data, then clicking a table before the default loaded): the late older response won, so the list highlighted one table while the grid previewed another | **Fixed** (sequence number, as `boot()`) |
| U18 | Shell | About half a second after sign-in the shell restores the last-visited view, which re-runs that view's load even if the user already opened it. Same table, so nothing wrong is shown, but Data reloads once and briefly says "loading" | **Fixed** (the start-up landing no longer overrides an earlier navigation; measuring showed the real cost was the Data view downloading the table start-up had just loaded, every time. It now reuses the loaded rows, leaving out browser-computed columns; `e2e-data-reuse.js`) |
| U16 | SQL, status bar | Sample mode claimed a server: "localhost / — — Import". `/api/tables` and `/api/me` reported `DB_SERVER`'s default with no database configured | **Fixed** at the API |
| U7 | Data | The selected source in the left list looks disabled (greyed text) rather than selected | **Fixed** (it reused Model's "already on canvas" `.used` style; now `.selected` with `aria-current`) |
| U12 | Data | At 1024px the Column Information panel kept a 270px column of instructions beside a cut-off grid | **Fixed** (same drawer as Model, now a shared helper, `watchPropertiesDrawer` in `shell.js`; slides in when a column is picked) |
| U13 | Data | After a table loaded, the Column Information panel still said "Select a table" until a column was clicked | **Fixed** (it was only drawn in the loading state) |
| U8 | Transform | The breadcrumb and page title say "Query editor" while the sidebar says "Transform" | **Fixed** |
| U9 | Report | The page subtitle briefly reads "— model" before the table name loads | **Fixed** (see U11) |

## 6b. Report Studio audit (2026-12-21)

Checked against the master instruction's Report Studio list, in Chromium at
1440px, by driving the app's own functions and the real controls.

**Present and working:** a Studio mode reached from Home > Create > Report
that hides the app navigation and shows Exit Studio; multi-page report with
a page bar; Fields pane (tables, fields, measures, search, ticks for the
selected visual); Visualizations pane; per-visual and page and report
filters; a format pane; Preview (hides the authoring panes, canvas takes the
full 1440px); Save (dialog) and Publish (top bar). Every visual type in the
picker renders real output with real data, except Map, which is greyed out
on purpose (it needs geographic boundary data the model does not have).
Every Report ribbon command does something real. Export to Excel and PDF
both produce files (26 KB .xlsx, 196 KB .pdf for a four-visual page).

| # | Finding | Status |
|---|---|---|
| S1 | Even in Studio the three panes took 657px, so the canvas was 54% of a 1440px screen and visuals at 100% zoom were cut off behind the panes | **Fixed** (owner chose one 300px column: Visualizations and Filters as tabs, Fields always visible below a divider, active-filter count on the Filters tab; Studio canvas is now 79%; `e2e-report-rail-layout.js`) |
| S2 | Selecting a visual rebuilt the whole canvas: one click re-rendered, re-aggregated and re-animated every visual on the page | **Fixed** (selection updates the frames in place; `e2e-report-selection.js`) |
| S3 | A card's value overflowed the card (91,09,67,51,673 ran into the right edge) instead of fitting | **Fixed** (the value shrinks to fit, down to 14px, then switches to a compact form such as 91.1B; the exact figure stays in the tooltip; `e2e-report-card-fit.js`) |
| S4 | Bookmarks were kept only in a page variable (lost on reload, never saved with the report), could not be removed, and never actually captured filters: they copied filter state through JSON, which turns each Set of values into {}, so applying a bookmark made with a filter threw | **Fixed** (saved with the report, removable from the menu, filters stored as arrays; `e2e-report-bookmarks.js`) |
| S5 | The Map placeholder showed developer wording ("renderer not built yet in this phase") | **Fixed** (says maps need geographic boundary data and to pick another type; `e2e-report-card-fit.js`) |

## 6c. Measuring against your SQL Server

`npm run benchmark` (scripts/benchmark-sql.js) times the two ways the app
reads SQL data, on the machine that runs it, using the same `.env`:

```
npm run benchmark -- --create --yes     # dbo.LumenBench, 10M rows (~1.3 GB), and 100k/1M/10M views
npm run benchmark                       # writes benchmark-results.md
npm run benchmark -- --drop --yes       # removes dbo.LumenBench and its views only
npm run benchmark -- --table dbo.YourTable --group Region --measure Sales   # read-only
```

- **Download**: what the in-browser engine needs. The app caps a download
  at `MAX_RAW_ROWS` (50,000 by default), so on a large table the browser
  engine sees only the first 50,000 rows and the SQL pushdown is what keeps
  numbers right. The benchmark reports both the capped download and what an
  uncapped one would cost (up to `--download-max`, default 1M).
- **Pushdown**: the server-side GROUP BY, built by the app's own
  `services/aggregateQuery.js`, for three typical visuals.

Not yet run against a real SQL Server: there is none in the development
environment. `scripts/test-benchmark-sql.js` checks the script against a
stubbed connection (safety rails, query shapes, caps, output).

## 7. How to run the full test suite

```
npm ci
echo SESSION_SECRET=any-local-value > .env
node -e "const u=require('./services/users');(async()=>{await u.addUser('sysadmin','pw','admin');for(const n of ['alice','bob','carol'])await u.addUser(n,'pw');await u.addUser('e2etest','e2etest123','admin')})()"
npm run start:sample &          # port 3000

npm test                        # Node suites
PIVOT_URL=http://localhost:3000 npm run e2e   # browser suites
```

If Playwright's own Chromium is not installed, point `CHROMIUM_PATH` (or
`PW_CHROME`) at a Chromium binary. The e2e runs rewrite the screenshots under
`docs/`; discard those changes unless the UI change was intended.

Result on this branch: `npm test` passes all 10 suites plus the 2 new ones;
`npm run e2e` passes all 6 browser suites.
