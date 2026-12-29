# Project status

- Data preview now identifies truncated samples and limits its statistics and
  filters to the loaded rows. The flag follows cached table rows as well.

Last updated: 2026-12-21. Read this first in a new session, then continue
from "Next action".

## Branch and Git state

- Work goes straight to `main` at the owner's request (2026-12-21).
- Commit 1: stability and security pass (F1 to F10, F14).
- Commit 2: proxy/HTTPS settings (F13), self-hosted fonts (F19), Create
  report prompt fix (F18).
- Commit 3: stop tracking `data/workspaces.json` (F11). **Back the file up
  before pulling it**; the commit message has the steps.
- Commit 4: uploads belong to a workspace (F12), compute side door closed
  (F21).
- Then: F20 withdrawn (Power BI connector not wired in), Report canvas
  sizing (U1), shell ribbon overflow and drawer shadow (U2, U3), Model
  workspace (U4 to U6, U10), shared properties-drawer helper, Data
  workspace (U7, U12, U13), overlapping data loads (F23), mis-encoded
  characters (F24), page heads (U8, U9, U11, U14 to U16).

## Phase progress

| Phase | State |
|---|---|
| 1. Repository audit | Done. See `docs/AUDIT.md` |
| 2. Stabilisation | All critical and high findings fixed. Open: low-severity hygiene and the unfinished Power BI connector (F22) |
| 3. UI/UX | In progress. UI audit in `docs/AUDIT.md` section 6a. Done: fonts (F19), Report canvas sizing (U1), ribbon overflow and drawer shadows (U2, U3), Model layout and naming (U4 to U6, U10), Data (U7, U12, U13), page heads (U8, U9, U11, U14 to U16). Report Studio audited (`docs/AUDIT.md` section 6b); selection no longer re-renders the page (S2); bookmarks work and are saved (S4); card values fit their cards (S3); the Map placeholder speaks plainly (S5); the rail is one 300px column, giving the Studio canvas 79% of a 1440px screen instead of 54% (S1). Report Studio audit items are all closed |
| 4. Architecture | Assessed, recommendation in `docs/AUDIT.md` section 6. No migration started |
| 5. Performance | Existing measurements reviewed. Not re-measured (needs a SQL Server) |
| 6. Security and cloud readiness | F1 to F5, F12, F13, F21 done |

## Completed on this branch

- Export libraries: jsPDF 2.5.1 to 4.2.1 and jspdf-autotable 3.8.2 to 5.0.9 (known security issues, including a critical one in jsPDF and XSS in its bundled DOMPurify), files in `public/vendor/` and package.json together. Every export re-tested by a new `e2e-exports.js`, the first suite that produces the files: Report PDF and Excel, Explore PDF and Excel, Layout PDF (autotable) and Excel, a visual's CSV. SheetJS could not be upgraded here: its fixed release is only on cdn.sheetjs.com, which this environment cannot reach; the app only writes files with it, so exposure is low, and the steps are in CLAUDE.md. `npm audit` still lists server packages (body-parser, multer, proxy-addr, tedious, ws, exceljs via unzipper and others); not part of this step (2026-12-29).
- Transform Merge Queries (2026-12-29): choose which of the other table's columns come across, in the dialog (all ticked by default, the matching column picked for you, the other table's column a dropdown rather than a text box) and in the step's properties (`expandCols`). Unmatched rows on a left merge get the chosen columns empty, so every row has the same columns. Generated M is `Table.ExpandTableColumn(Table.NestedJoin(...))`. Merges saved earlier have no `expandCols` and still bring everything. Join kind is a dropdown in the properties panel too. Checked in `e2e-transform.js` against a plain lookup.
- Use my SQL login (2026-12-29): user-menu items to attach, reconnect or stop using your own SQL login on an app-account session, calling the existing `/api/sql-connect`, which nothing had called. The route was tightened first: app-account sessions only (a SQL-login session could otherwise disconnect onto the shared service account), refused with no database, throttled like sign-in, the new login tried before the old one is dropped (a typo used to drop it), and a 503 rather than "wrong password" when the server is unreachable. Once attached, a pool that later closes makes queries refuse (409) instead of quietly using the shared account. The row-cache identity is now the SQL login. `test-sql-connect.js` (27 checks), `e2e-sql-login.js`. Not run against a real SQL Server: sample mode has none.
- Server dependencies (2026-12-29): `npm audit --omit=dev` now reports 0. Upgraded within their ranges: multer 2.5.0 (upload DoS and size-limit bypass), proxy-addr 2.0.8 (IP spoofing, critical; matters with TRUST_PROXY), tedious 20.6.0 (SQL driver infinite loop), papaparse 5.7.2 (CSV DoS), semver, ws, body-parser; express 4.22.3 so its qs is fixed. unzipper is overridden to 0.12.5 under exceljs 4.4.0 (Zip Slip): uploads read through `xlsx.load` (JSZip) and nothing extracts to disk, so it was not reachable, but the fix costs nothing; both exceljs read paths checked. Left: xlsx (no npm fix, see above) and jsdom's parse5, both dev-only.
- Averages skip blanks, in both engines (Pradeep's choice). Blanks used to enter as zeros (`Number(null)` is 0), dragging averages down and making the minimum of positive numbers 0, where SQL's MIN and MAX skip NULLs, so the in-browser engine and the pushdown already disagreed on min and max. `computeValue` now skips blanks for average, min and max; the pushdown divides by `COUNT(col)`. Sum and count are unchanged. Numbers on columns with gaps will change, on purpose. The equivalence test fails if only one engine changes (checked) (2026-12-29).
- Inflated totals are flagged in Report. A visual built across a many-to-many relationship duplicated rows and showed inflated sums with no warning (Model warned only when someone clicked Validate or opened the relationship). The resolver now measures each join: if it ends with more rows than it started, the visual says "Totals may be inflated", with the tables and row counts and what to do. Checked against a sound one-to-many join (no warning) and a fixed key (warning clears) in `e2e-model-relationships.js` (2026-12-29).
- Transform steps: editing in place already existed (the status said otherwise). What was weak is fixed: settings that name a column are dropdowns of the columns the steps before it produce, instead of free text where a typo broke the step; Remove columns and Group by are checklists; a column an earlier step removed is marked "not found" on a later step; the query panel names the source table instead of its key. New `e2e-transform.js`, Transform's first browser suite (2026-12-29).
- Map visual, countries of the world (Pradeep's choice): a filled map shaded by value from Natural Earth boundaries (public domain) with ISO 3166 names and codes, built into a 125 KB file the app serves itself. Matches "USA", "US", "United States" and so on; locations that match no country are listed under the map; clicking a country cross-filters the page. Sample Holdings gained a `Country` column (issuer country; "Global" for commodities); no existing figure changes. New `e2e-map.js`; two tests that asserted Map was disabled were updated (2026-12-29).
- Dashboard folded into Report (Pradeep's choice): out of the sidebar and the command search, `lmGoto('dashboard')` opens Report, and a saved dashboard opens as a Report page called "Dashboard" with the same visuals and numbers (`rptPageFromDashboard`). Layout stays. Roles stay reports-only, also his choice. The command search used an emoji as an icon; it uses the icon registry now (new `file` icon) (2026-12-29).
- Checked every screen in the dark theme and at 1024px after the de-boxing pass. Dark: no regressions. 1024px: Overview's stats wrap two to a row and kept single-row dividers, and Ask a question moved its divider at 1100px while the page goes to one column at 1180px; both fixed (2026-12-29).
- Overview without boxes: the stats are one ruled strip (still buttons that filter the list), recently active reports are rows instead of a tinted card, and Ask a question sits beside the catalogue behind a hairline with suggestions as rows and an outlined input. Report cards stay cards, softened. With this every screen has had the pass (2026-12-29).
- Layout without boxes: sections on one surface divided by hairlines, outlined search, Excel and PDF as plain buttons (they were green and amber). Its field tree, `renderFieldsTree` in viz-pane.js and shared with the Pivot Builder, printed the table key ("sample:FundPerformance") as the heading; it now shows the name (`mdlName`), with chevrons and Report's type icons instead of triangles, the sum sign and "A". New `chevron-right` icon. Every screen has now had the de-boxing pass (2026-12-29).
- Dashboard: two bugs fixed and the boxes removed. Charts were drawn at the engine's fixed 340px in 300px tiles, so the bottom of every chart (axis labels included) was cut off; they now fit the tile, using Report's `reportChartFitHeight`. Add visual put the third tile at x=1030, off-screen on a 1440px screen; new tiles now go in the first free spot inside the visible canvas (`rptFirstFreeSpotIn`, split out of Report's `firstFreeSpot`), two across. Look: dots, card tiles with a plain header, wells as sections, icon gallery, outlined fields, Report's table styling, Export PDF no longer amber. New `e2e-dashboard.js` (2026-12-29).
- SQL without boxes: results on the page instead of a grey well, run history as rows instead of bordered cards, search and table-name fields outlined. With this every authoring screen has had the de-boxing pass (Report, Home, Explore, Data, Model, Transform, SQL); Dashboard and Layout have not (2026-12-29).
- Transform without boxes: preview grid on the page with horizontal rules, queries and applied steps as rows (steps joined by a line through numbered dots), outlined fields, icons instead of the triangle and cross glyphs, and step controls that float on hover so labels are no longer cut short. The Source step showed the table key ("sample:FundPerformance"); it now shows the name (`mdlName`). New `chevron-up` icon (2026-12-29).
- Model without boxes: dots instead of graph-paper lines on the canvas, table cards with a hairline, soft shadow and plain header (no tinted strip), Report's field-type icons on each column (`rptFieldKind`) in place of "#" and "A", an icon close button shown on hover, and the explorer list and search as in Data. Cards keep the 150px height relationship lines assume (`CH` in model.js) (2026-12-29).
- Data without boxes: the table list is rows with a tint for the open table instead of grey filled boxes, the preview grid sits on the page with horizontal rules only (no grey well, no second border, no rule round every cell), and the searches are outlined with a search icon. Scoped to #dataViewWrap, so Model is unchanged (2026-12-29).
- Explore without panels: one surface in three columns divided by hairlines, the KPIs as one ruled strip (the fourth used to wrap onto its own row), sentence-case headings, suggestions as rows. Years, months and ids are no longer offered as measures (Year was listed under Measure to be averaged); years and months move to Dimension. Same rule as Home and Overview, `lmAskFieldCandidates` (2026-12-29).
- Home without panels: one open page, sentence-case section headings, list rows instead of bordered boxes, the refresh schedule no longer a box inside a box, Ask data suggestions as rows. The suggestions no longer use a year or an id as the measure ("Top contributors to Year by FundID"): Home and Overview now share `lmAskFieldCandidates` (home.js), and the input's example is one of the table's own questions. Filter value lists in Report lost their second border (2026-12-29).
- Report visuals without a frame: no border or shadow by default, a faint outline on hover while editing, accent outline when selected; Format > General > Effects turns on background, border and shadow per visual; the edit grid is dots instead of lines (2026-12-29).
- Report panes de-boxed: outlined inputs instead of grey slabs, wells as labelled drop targets holding field pills (measures in the measure colour, a grip, type icon, aggregation chip, menu icon), "Add a field" on empty wells, gallery icons without grey squares, suggestions as a compact grid with the chart's icon, type icons in Fields (number, text, date, measure) with chevrons, and Analytics / Interact rebuilt as cards of switch rows (2026-12-29).
- Fields is its own full-height pane beside the tools pane, opened and closed from the Fields tool on its own (it shared the tools pane under a divider and was hard to use, Pradeep's feedback). Pin docks both. On narrow screens both are drawers, and the strip stays clickable above their backdrop. A visual's drop hint now shows on dragenter too (2026-12-29).
- Report tools redesigned (Pradeep's choice): an icon strip on the right edge (Build, Format, Analytics, Interact, Filters with a count, Fields) opens a pane that slides over the canvas, with pin to dock it, close and Esc. Fields can be folded away. Compact gallery with "All visuals". Filter cards redesigned: what each keeps in words, an active edge, clear and remove on the card, a Basic / Advanced / Top N switch, scope icons and counts (2026-12-29). Tests: `e2e-report-rail.js`, `e2e-report-rail-layout.js`, `e2e-canvas-autofit.js` updated.
- Report: hierarchies from Model are listed under their table in Fields. Ticking one, or dropping it on a well, a visual or the empty page, adds every level top first without doubling ones already there; the Filters pane takes the top level; Drill down walks the levels (2026-12-29). Test: `e2e-report-hierarchy.js`.
- Model: hierarchies open in the properties panel to set name, table and levels (add, reorder, remove); switching table keeps only levels that exist there. Table and column properties (description, hidden, format, sort by, summarization) were not saved either; they are now (2026-12-29). Test: `e2e-model-hierarchy.js`.
- **Data-loss fix:** DAX measures, hierarchies, parameters and roles were never saved with a report, so they were gone after reopening it, and a visual built on a measure showed 0. They are saved and restored now; reports saved before keep whatever the session has. A visual whose measure is missing names it instead of showing 0 (2026-12-29). Test: `e2e-model-persist.js` (fails on the old code).
- **Session store:** two requests on one session in the same millisecond wrote the same temporary file, and one failed with ENOENT. Every write now gets its own temporary name. Test: `test-session-store.js` (60 concurrent writes; fails on the old code).
- Still open: `e2e:uploads` failed in two full `npm run e2e` runs and has not failed in eleven others (alone, in sequence, or full). Cause not found.
- Matrix column subtotals: a "<member> Total" column group after each outer column member, at every level, with a Column subtotals switch. On for new matrices; saved matrices keep their layout until it is switched on (2026-12-29). Numbers checked against naive filters in `test-matrix-visual.js`; header alignment checked in `e2e-matrix.js`.
- Every Report gallery type checked in the browser (30 of 31 draw; Map says it needs boundary data). Funnel labels moved to their own columns with signed change figures (it printed a down arrow for increases); Gauge is a 180° arc whose needle no longer crosses the number, and a single value is measured against twice itself as in Power BI instead of always reading 100% (2026-12-29). Test: `e2e-visual-types.js`. 
- Report Format tab in Power BI layout: Visual / General, search, collapsible cards with header switches, every section the chart supports (it showed four before), size and position. Type gallery on Build only (2026-12-23). Test: `e2e-report-format.js`.
- Report page is a white 16:9 sheet (1280 x 720) centred on grey, with View > Page size (16:9, 4:3, Letter, long page, custom). Visuals stay on the page; older reports keep their layout (2026-12-22). Test: `e2e-report-page.js`.
- Report canvas fits its width when side panels open or close (Auto zoom, 2026-12-22).
- Report ribbon in Power BI style: Home / Insert / View tabs, large labelled buttons, collapse with Ctrl+F1, remembered per person (2026-12-22). Test: `e2e-ribbon-tabs.js`.
- Closed report read bypass through legacy `GET /api/workspaces/:id` (F1).
- Data preview and SQL Lab run on the person's own SQL login (F2).
- New SQL Lab read-only guard with tests (F3).
- Sign-in throttling (F4).
- JSON 404 for unknown API paths, JSON error handler without stack traces (F5).
- Sample mode answers `/api/aggregate/capability` (F6).
- Deleting a workspace deletes its reports (F7).
- Atomic writes for `workspaces.json` (F8).
- Test harness repaired: governance tests, governance UI script list, e2e env
  vars, matrix race, rail label, DAX lineage (F9).
- `data/sessions/` ignored (F10). Stray test copy in `public/js` removed (F14).
- `TRUST_PROXY` and `COOKIE_SECURE` settings, off by default (F13).
- Fonts self-hosted under `public/css/fonts/` (F19).
- Create report no longer prompts after a mere table switch (F18). This was
  the intermittent e2e failure.
- `data/workspaces.json` untracked (F11).
- Uploads scoped to workspaces, with a start-up migration for old ones (F12).
- Compute routes check table access before calling the sidecar (F21).
- Report cards fit their value to the card, falling back to a compact form
  with the exact figure in the tooltip (S3). Map placeholder reworded (S5).
- `e2e-report-selection.js` no longer counts renders still settling after
  the build; it failed intermittently in the full run.
- Report rail rebuilt as one 300px column (S1): Visualizations and Filters
  tabs, Fields always visible below a draggable divider, a count of active
  filters on the Filters tab. Dragging a field over a tab opens it.
- Owner feedback 2026-12-22 (screenshots: picker spilling out of the rail,
  icon-only mode buttons):
  - One searchable field picker for the Filters pane and the wells; the
    Build / Format / Analytics / Interact buttons are labelled.
  - Appearance > Fonts: interface, heading and number fonts per person,
    ten self-hosted faces including four monospace ones.
  - Report theme font, saved with the report, per-visual override.
  - Overview area: everyone lands there after signing in. Report catalogue
    across workspaces, data refresh time and status per report, recently
    active, Ask a question against a chosen dataset, and a read-only
    full-screen viewer. Develop only for people who can author.
  - Fixed on the way: Refresh said "Data refreshed" even when the load
    failed.
  - Interactivity (owner's picks): visual header toolbar (Focus, Show data,
    Sort, Export); click a chart to cross-filter the page, drill down one
    level at a time; drag feedback, drop on empty canvas, starter
    suggestions, suggested chart types, empty visuals that say what they
    need. The "Cross filter other visuals" setting existed but did nothing
    until now, and dropping a field on empty canvas did nothing despite the
    page saying to. Report table rows cross-filter too (they used to set
    the Dashboard's filter instead).
  - U18 fixed: Data no longer downloads the table start-up just loaded.
  - `npm run benchmark` for the owner's SQL Server (download vs pushdown at
    100k / 1M / 10M rows), tested here against a stubbed connection only.

## Files changed

Commit 1: see `git show --stat` on the stability commit.

Commit 2: `config/env.js`, `middleware/auth.js`, `server.js`,
`server-sample-data.js`, `.env.example`, `public/css/fonts.css`,
`public/css/fonts/*`, `public/index.html`, `public/login.html`,
`public/js/team-features.js`, `scripts/test-proxy-settings.js`,
`scripts/e2e-new-report-guard.js`, `package.json`, docs.

## Test results (2026-12-21, after the UI steps)

| Command | Result |
|---|---|
| `npm test` | Pass. 16 suites (governance 45 checks including report activity; benchmark script 16 checks against a stub) |
| `npm run e2e` against `npm run start:sample` | Pass. 25 suites, two runs in a row (2026-12-22) |
| `node --check` on every changed `.js` file | Pass |

Not run: anything needing a live SQL Server (per-user connection logic is
tested with stubbed pools), any cloud deployment, 10M-row performance tests.

Setup for the test run is in `docs/AUDIT.md` section 7.

## Known issues still open

- F22: the Power BI connector in `routes/powerbi.js` / `services/powerbi.js`
  is unfinished and not wired in. (F20, "Power BI tables are global", was
  withdrawn: there are no Power BI tables in the running app.)
- Deployment details unknown (plain HTTP or behind a proxy). If behind an
  HTTPS proxy, set `TRUST_PROXY=1` and `COOKIE_SECURE=true` in `.env`.
- F15, F16, F17: hygiene items listed in `docs/AUDIT.md`.
- `LumenBI_Project_Brief_for_Codex.md` is not in the repository.

## Decisions

- Removed the legacy report routes instead of patching them: nothing in the
  frontend calls them and four of five were already unreachable.
- Kept local accounts on the shared SQL service account (`AUTH_MODE=both`
  design). Only SQL-login sessions moved to their own connection.
- Login throttle is in memory. A shared store is only worth it once there is
  more than one server instance.
- Untracked `data/workspaces.json` in its own commit with backup steps, at
  the owner's request (F11).
- Uploads are scoped to workspaces (owner's choice over owner-only). The
  picker lists uploads from all of a person's workspaces, labelled.
- No framework or backend migration. Reasoning in `docs/AUDIT.md` section 6.
- Report rail (S1): the owner picked one tabbed column. Fields was kept out
  of the tabs and always visible, also the owner's choice, because fields
  are dragged into the wells, the Filters pane and the canvas.

## Next action

1. Owner: run `npm run benchmark` against the SQL Server (see
   `docs/AUDIT.md` section 6c) and share `benchmark-results.md`. That decides
   whether `MAX_RAW_ROWS` and the pushdown rules need changing.
2. Owner review of the Overview and the interactivity work.
3. F22 (Power BI connector) waits on the owner.
