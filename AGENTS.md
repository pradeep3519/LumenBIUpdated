# AGENTS.md — Implementation rules for Pivot Reporter

This file governs how UI/design work against the Lumen BI visual reference
gets implemented. It applies to every phase after Phase 0.

## Source of truth

- **Visual/UX source of truth:** the Lumen BI Lovable design
  (`insight-craft-801.lovable.app` / the linked editor project). Reference
  only — never copy its source, only its visual/interaction patterns.
- **Functional source of truth:** this repository's existing behavior.
  When the two conflict, functionality wins; the visual design adapts to
  fit what the app actually does, not the other way around.

## Mandatory rules

1. Existing backend functionality is preserved.
2. Existing database connectivity is preserved.
3. Existing SQL execution is preserved.
4. Existing authentication is preserved.
5. Existing report data is preserved.
6. Existing export functionality is preserved.
7. Existing refresh functionality is preserved.
8. Existing working business logic is preserved.
9. UI changes are implemented incrementally — one workspace, one
   reviewable step at a time.
10. Never rewrite the whole application for a UI change.
11. Reuse existing components where practical (see "Shared component
    inventory" below before adding anything new).
12. Create reusable components rather than duplicated page-specific code.
13. The Lovable application is the visual reference.
14. The existing application is the functional reference.
15. Do not invent new UX patterns unless required — if Lumen BI doesn't
    show a pattern for something, match the existing app's current pattern
    rather than inventing a third one.
16. Do not change the product identity (name, core purpose: an internal
    BI/reporting tool, not a consumer product).
17. Do not introduce unrelated features. A UI pass is not a chance to also
    add a feature nobody asked for in that phase.
18. Test every major change with Playwright (or the equivalent available
    browser-automation tool in the working environment — see "Tooling
    reality" below) before considering a phase done.
19. Run the existing test/build/typecheck commands after each phase:
    `node --check` on every changed `.js` file at minimum; there is no
    bundler/typecheck step in this codebase, so "build" means confirming
    the server boots and the page loads without console errors.
20. Never modify multiple major workspaces (Report / Model / Data /
    Transform / SQL / Dashboard / Layout) in one implementation step.

## Tooling reality (keep this section current)

- There is no framework, bundler, or typecheck step in this repo — plain
  `<script>` tags sharing global scope, one `index.html`. "Run the build"
  means: syntax-check every changed file, then boot the server and load
  the page.
- Browser automation depends on the environment actually running this
  work. In an environment with a real Playwright MCP tool and a reachable
  `APP_BASE_URL`, use it directly per Phase 0B's instructions. In an
  environment without one (no deployed instance, no test credentials),
  say so explicitly rather than fabricating screenshots or claiming a
  visual check happened when it didn't.
- **A real browser check is now possible and has been run once**
  (2026-08-21, Matrix visual). The recipe: `npm run start:sample` gives a
  working app with no SQL Server, and `scripts/e2e-matrix.js` drives it
  with Playwright — log in, pick a sample table, build the visual through
  the app's own functions, click it, screenshot it, and fail on any
  uncaught console error. Copy that script's shape for future phases
  instead of repeating "no visual verification available".
- **Sample mode is now a faithful stand-in for the real deployment.**
  `server-sample-data.js` mounts the same workspace, membership and
  workspace-scoped report routes `server.js` does. (The legacy
  `routes/workspace.js` report routes were removed on 2026-12-21: one of them
  let any signed-in user read any report. It now only runs a startup
  migration.) That is what makes `npm run test:governance`
  runnable at all — before this it needed a live SQL Server.
  `routes/aggregate.js` is deliberately still SQL-only: server-side GROUP BY
  needs a database by definition.
- **Test order matters in one place:** `test-governance-ui.js` reads the
  workspaces and reports that `test-governance.js` creates. `npm run
  test:governance` runs them in the right order; running the UI one alone
  against fresh data will fail on publish state.
- Two test layers, both worth keeping:
  `scripts/test-matrix-visual.js` runs the *shipped* renderer in Node
  against a DOM stub and checks the numbers against naive filters;
  `scripts/e2e-matrix.js` checks layout and interaction in Chromium.
  Neither reimplements the aggregation — both extract or load the real
  source, the same principle `scripts/volume-spike.js` uses.
- `npm test` runs every Node-level suite; `npm run e2e` runs the browser
  ones against a `npm run start:sample` server.
- **devDependencies exist only to run the checks.** `jsdom` and `playwright`
  drive the UI and browser tests. The five browser libraries (`chart.js`,
  `xlsx`, `jspdf`, `jspdf-autotable`, `html2canvas`) are self-hosted in
  `public/vendor/` (index.html loads them from there, no CDN); the
  devDependency versions must match those files, because some e2e scripts
  serve the `node_modules` copies. To upgrade one, change both together and
  run `npm run e2e:exports`, which produces every export and checks the
  files. **jsPDF 4.2.1 and jspdf-autotable 5.0.9 since 2026-12-29** (from
  2.5.1 / 3.8.2, which had known security issues); autotable still attaches
  `doc.autoTable` by itself when loaded after jsPDF. **SheetJS stays at
  0.18.5**: the fixed release (0.20.3) is published only on cdn.sheetjs.com,
  not npm, and that host was not reachable from the environment doing the
  upgrade. Its two issues are triggered by reading a crafted file; the app
  only writes files with SheetJS (uploads are read on the server by
  ExcelJS), so the exposure is low. To upgrade on a machine that can reach
  it: `npm i -D --save-exact https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`,
  copy `node_modules/xlsx/dist/xlsx.full.min.js` over
  `public/vendor/xlsx.full.min.js`, run `npm run e2e:exports`.
- **`overrides.unzipper` in package.json pins 0.12.5** under exceljs 4.4.0, which still asks for 0.10 (Zip Slip). Drop it once exceljs ships a release that depends on a fixed unzipper. `npm audit --omit=dev` was clean on 2026-12-29; keep it that way.
- **`scripts/test-governance-ui.js` reads the page's script list from
  `index.html` itself** (it used to keep its own copy, which went 22 files
  stale).
- **Running the suites needs setup nothing does for you** (users `sysadmin`,
  `alice`, `bob`, `carol` with password `pw`, `e2etest`/`e2etest123`, a
  running `npm run start:sample`). The exact commands are in
  `docs/AUDIT.md` section 7. The e2e scripts accept `PIVOT_URL` or
  `PIVOT_BASE`, and `CHROMIUM_PATH` or `PW_CHROME`.
- **Every SQL route picks its connection through
  `services/connectionFor.js`.** Never call `getPool()` from a route that
  runs a query for a user: it is the shared service account and ignores the
  person's own SQL permissions. `scripts/test-sql-routes.js` checks this.
- **"Use my SQL login" (user menu, `/api/sql-connect`, 2026-12-29).** An
  app-account session can attach its own SQL login so queries run under it.
  Only when `env.db.database` is set and the session did not sign in with a
  SQL login (that one can neither swap nor disconnect: 409). Failed attempts
  go through `loginThrottle`; the login is opened under a probe id and only
  replaces the current pool once it works. `req.session.sqlAttached` records
  it, and once set `connectionFor` refuses to run (409, `sql-detached`) if
  the pool has gone, rather than using the shared account. Identity for the
  row cache is the pool's SQL login (`userPools.loginFor`), not the app
  username. Tests: `test-sql-connect.js` (server, stubbed pools),
  `e2e-sql-login.js` (page, server answers stood in, since sample mode has
  no SQL Server).
- **Uploads belong to a workspace.** Any route that reads rows for a table
  key must check `tableAccess.canReadTable(key, user)`
  (`services/tableAccess.js`) and answer "Unknown table" when it fails.
  That includes anything handing keys to the Python sidecar, which reads
  with the app's own access. `scripts/test-upload-scope.js` covers it.
  The unfinished Power BI connector (`routes/powerbi.js`, not mounted) must
  follow the same rule if it is ever wired in; note its `workspaceId` field
  is the Power BI workspace, not the Lumen one.
- **`data/workspaces.json` is not in git** (live state). Fresh installs and
  sample mode create a "General" workspace at start-up.
- **"Create report" only checks what a new report clears**
  (`NEW_REPORT_CLEARS` in `team-features.js`). If `newReport()` starts
  clearing something else, add the key there too, or unsaved work is
  discarded without a prompt. `scripts/e2e-new-report-guard.js` covers it.
- **Model shows tables by name, never by key.** Use `mdlName(key)` in
  `model.js` for anything displayed; keys stay the stored identity. The name
  is the one DAX uses (`daxTableNames()`). Column type icons on model cards come from Report's
  `rptFieldKind` / `rptKindIconHtml`; a card must stay 150px tall (`CH`),
  which the relationship lines are drawn against.
- **Right-hand properties panels (`.mdl-editor`) become drawers below
  1280px** through `watchPropertiesDrawer(hostId, onClose)` in `shell.js`.
  Mark "nothing worth showing" with an element of class `mdl-editor-idle`
  inside the panel; anything else slides the drawer in. Model and Data use it.
- **The Report ribbon is tabbed (Home / Insert / View), as in Power BI.**
  A ribbon group with a `tab` property switches `lmMountRibbon` to the tabbed
  layout; the other workspaces keep the flat one. The open tab and the
  collapsed state live in `localStorage.lmRibbonTabs` per host, Ctrl+F1 or the
  chevron collapses it. Pass a builder as the third argument
  (`lmRemountRibbons` does) so tab clicks rebuild the groups with current
  states. In tests, never let a ribbon re-mount while you have stubbed a
  global: groups capture function references at build time.
- **A report page is a fixed sheet (2026-12-22).** `page.size` (new pages
  1280x720) is drawn white and centred on grey; `rptPageSize(page)` is the
  sheet as drawn (grows to show any visual past the edge), `rptPageBounds`
  what drag, resize and drops are kept inside, `setReportPageSize(w, h)` and
  View > Page size change it. Pages saved before this have no `size`: they
  get a sheet of at least 1280x720 that grows to fit, never saved, so no
  visual moves. Zoom fits the sheet (`lmContentExtent` in `canvas-zoom.js`),
  inside a 24px gutter. In tests, drop on `#reportCanvas` and divide screen
  offsets by `lmCanvasZoom`.
- **The Report Format tab is `report-format-pane.js` (2026-12-23)**, Power
  BI layout: Visual | General sub-tabs, a search box that covers both, and
  collapsible cards. A section whose first control is a `*.show` toggle gets
  that switch in its header. Visual offers every section of
  `formatSectionsAll(type)` (the Pivot Builder keeps its Basic/All level);
  General holds title, font (`#rptVisualFont`) and size and position. The
  controls are `buildFmtControl` from viz-pane.js, so add a setting there,
  not here. The type gallery is shown on Build only, or when nothing is
  selected.
- **The snapshot carries the whole model (2026-12-29).** `measures`,
  `modelHierarchies`, `modelParameters` and `modelRoles` are saved with the
  report and restored by `applyModelExtrasSnapshot` (team-features.js)
  before any visual renders; before this only tables and relationships
  were, and measures vanished on reopen. A report saved earlier has none of
  the keys and leaves the in-memory model alone. Anything new that belongs
  to the model goes in both places. A visual whose measure is missing says
  so (`.rpt-missing-measure`) instead of printing 0. Table and column
  properties (`modelTableMeta`, `modelColumnMeta`) are saved the same way.
- **Hierarchies are edited in Model's properties panel** (`selectedHierId`,
  `renderHierarchyPropertiesPanel` in model.js): name, table, ordered
  levels. The panel shows a hierarchy only when no relationship, table or
  column is selected; any code that clears those selections must clear
  `selectedHierId` too. In Report, `rptTableHierarchies(tableKey)` lists
  them under their table in Fields; a hierarchy drag sends `field` (its top
  level, for anything that takes one field) plus `hierarchy` (every level).
  Drop handlers expand it with `rptPayloadFields(payload)`; a new drop
  target should too.
- **The Report tools are an icon strip plus a sliding pane (2026-12-29,
  Pradeep's choice; replaced S1's tabbed rail).** `#rptToolStrip` on the
  right edge has Build, Format, Analytics, Interact, Filters (with the
  active-filter badge `#railFilterCount`) and Fields. A tool opens
  `#pbiRail` at that tool; clicking the open tool, the close button or Esc
  shuts it. Unpinned it floats over the canvas (absolute, stops above the
  page bar, canvas does not refit); pinned (`lmSetRailPinned`) it docks and
  the canvas refits. Fields is its own full-height pane (`#pbiFields`)
  between the tools pane and the strip, opened and closed on its own from
  the Fields tool (`lmSetFieldsOpen`, `lmFieldsIsOpen`); pin docks both.
  `lmSetFieldsFolded` and `lmSetRailFieldsHeight` are kept as shims. API,
  all in `lumen-shell.js`: `lmOpenTool(tool)`,
  `lmSetRailTab(paneViz|paneFilters)`, `lmSetRailCollapsed(bool)` (true =
  shut), `lmRevealPane(id)`, `lmRailIsOpen()`, `lmSyncToolStrip()`. State in
  `localStorage.lmRail` (`open`, `pinned`, `tab`, `tool`, `fieldsOpen`). Browser tests that click visuals near the right edge
  should pin the pane first. Anything that changes which filters are active
  must still end up calling `renderFiltersPane()` or `fltRefreshData()`.
  The gallery is compact (`RPT_COMMON_VISUALS`) with an "All visuals"
  toggle; filter cards say what they keep ("is Credit") and have clear,
  remove and a Basic / Advanced / Top N switch. Field types have icons
  (`rptFieldKind` in report-canvas-panels.js: number, text, date from the
  values, measure; `data-kind` on `.fr-icon`), wells hold pills
  (`.pbi-well-item.wi-<kind>`), and Analytics / Interact are switch rows
  (`rptSwitchRow`: a real checkbox, visually hidden, drives the switch).
- **Visuals have no frame by default (2026-12-29)**, as in Power BI.
  Format > General > Effects switches a background, border and shadow per
  visual (`v.effects`, defaults in `RPT_EFFECT_DEFAULTS`; `rptEffects(v)`,
  `setVisualEffect(v, key, on)`, `rptApplyEffects(el, v)` in
  report-canvas-ui.js, classes `fx-border` / `fx-shadow` / `fx-nobg`). A
  visual saved before this has no `effects` and gets the defaults. Editing
  shows a faint outline on hover and the accent outline on selection;
  reading shows only the effects. The edit grid is dots at the 20px snap
  points, not lines. PDF export still drops shadows, as before.
- **Overview | Develop (2026-12-22).** Everyone lands on Overview after
  signing in (`lmIsFreshSignIn` in `overview.js`; a reload restores the last
  view, and a navigation that happens before the 350ms start-up landing
  wins). Overview is the reader's area: catalogue, refresh times, recently
  active, Ask a question, and a read-only full-screen viewer
  (`lmEnterViewer` / `lmExitViewer`, body classes `lm-overview-mode`,
  `lm-viewer-mode`). Develop is offered only when `lmCanDevelop()` (author
  or admin somewhere, or system admin); `lmGoto` keeps everyone else in
  Overview once roles have loaded. Report open/refresh times live in
  `services/reportActivity.js` (`data/report-activity.json`, not in git),
  posted by `ovRecordActivity`. `boot()` records its last error in
  `lmLastLoadError`, so a failed refresh is reported and recorded as failed.
- **Fonts:** `public/js/fonts.js` is the one list of choosable faces, used by
  Appearance > Fonts (per person, `localStorage.lmFonts`) and the report
  theme font (`reportTheme.font`, saved with the report, per-visual
  `v.font`). Only add a face that `public/css/fonts.css` serves.
- **Field pickers use `openFieldPicker(anchor, opts)`** (report-canvas-ui.js),
  and any popup should place itself with `positionPopup()`.
- **Dashboard is folded into Report (2026-12-29, Pradeep's choice).** It is
  out of the sidebar and the command search; `lmGoto('dashboard')` opens
  Report. A report saved with `dashTiles` comes back with them as a Report
  page called "Dashboard" (`rptPageFromDashboard` in report-canvas.js, run at
  the end of `applyWorkspaceSnapshot`): same type, title, fields, table,
  settings, position and size, with a border and shadow, and the tiles are
  cleared so it happens once. dashboard.js stays loaded for that conversion
  (`ensureDashTilePosition`) and for `tileSourceRows` /
  `computeTileChartData`, which every renderer uses. `e2e-dashboard.js`
  checks the conversion gives the same numbers.
- **Map visual (report-map.js).** Boundaries are `public/data/world-countries.json`,
  built by `npm run build:map` (scripts/build-world-map.js) from
  devDependencies world-atlas and i18n-iso-countries; rebuild only when
  those are upgraded. Shades blend in oklab (oklch swung the light end to
  pink). It renders inside `renderVisualFromRows`, so filters, pushdown and
  export apply as to any chart. Sample Holdings has a `Country` column for it.
- **Inflated totals are flagged (2026-12-29).** `resolveModelRows` measures
  each join step: a left join from the fact table that ends with more rows
  than it started had a repeating key on the far side, so sums and counts
  are too high. It returns `fanout` ({from, to, before, after}); Report
  shows "Totals may be inflated" in the visual's header with the tables
  and row counts (`rptMarkFanout`, cleared on every render). Model's join
  panel already explains many-to-many and offers a bridge table.
- **Roles stay reports-only (2026-12-29, Pradeep's choice).** Workspaces
  decide which reports someone can open; which rows they can read is their
  own SQL login's business. Model's Roles are not enforced, on purpose.
- **Visual header actions, chart clicks and building help (2026-12-22)**
  live in `report-visual-actions.js` (toolbar, Focus, Show data, Sort,
  cross-filter, drill) and `report-build-assist.js` (drag feedback, drop on
  empty canvas, starter ideas, suggested types, empty visuals). A chart is
  clickable when its config carries `_interact` (bkcharts `bkClickable`);
  cross-filter and drill both go through `vaInteractionPairs()`, read by
  `applyReportScopedFilters` and `mergedFiltersFor`, so the browser and SQL
  engines agree. Sort, drill and cross-filter in view mode never touch the
  report. `computeTileChartData` also returns `labelKeys`.
- **Browser tests switch tables with `selectTableAndWait(page, key)`**
  (`scripts/e2e-table.js`). Waiting for `rawData.length > 0` after a switch
  passes on the previous table's rows and builds visuals from the wrong
  columns. In the app, `boot()` drops a load that a newer one has overtaken
  (`bootSeq`); keep that check after every await if boot() grows.
- **Page heads (title, subtitle, chips) refresh after the renders listed in
  `LM_HEAD_TRIGGERS` (`ribbons.js`)**, text only; ribbons re-mount on the
  3-second timer. A new render function that changes what a head describes
  goes in that list. Subtitles use `lmTablePrefix(key)` so a missing table
  never prints a lone dash.
- **`PROJECT_STATUS.md` is the running status** and `docs/AUDIT.md` the
  audit behind it. Update the status file when a session ends.

## Server-side aggregation — the rules it will not break

The single rule: **pushing work to the database must never change the number
on screen.** Everything below follows from that, and every refusal is a case
where the server would have returned a *different* answer, not a slower one.

- Only real `sql:` tables. Uploads, sample data, saved query results and the
  combined model exist only in the browser.
- Never with a calculated column or a custom measure in play — both are
  browser-side expressions SQL Server has never heard of.
- Never for `% of total` / `% of column`: a single GROUP BY doesn't carry
  the grand total those need.
- The GROUP BY is exactly the visual's row + column fields, so every cell
  maps to exactly one returned row, and `sum`/`min`/`max`/`count` still roll
  up correctly into subtotals.
- **An average is never pushed down as `AVG`.** It becomes `SUM` and
  `COUNT`, and the ratio is formed in the browser at whatever level it is
  needed. Averaging pre-averaged groups is unweighted and wrong, and a
  matrix subtotal hits that immediately.
- The denominator is `COUNT(col)`, the non-null count, because both
  engines skip blanks in an average (2026-12-29, Pradeep's choice; before
  that it was `COUNT(*)` to match an in-browser engine that treated NULL as
  zero). `computeValue` also skips blanks in min and max, as SQL's MIN and
  MAX do; sum and count are unchanged. If one side ever changes, the other
  must too: `test-aggregate-equivalence.js` fails on a one-sided change.
- Filters are only pushed down for character and whole-number columns, where
  SQL Server's own text rendering matches the string the browser filtered
  on. Dates, floats and money fall back rather than silently matching
  nothing.
- A refusal or an error always falls back to the in-browser engine. It never
  means "no data" — except a 403, which is surfaced, because quietly falling
  back to the shared service account would show someone rows their own SQL
  login was refused.

## Shared component inventory (check before adding new UI)

- **Icons: `icon('name')` from `public/js/icons.js`.** One registry, drawn on
  the same 24-grid as the rail icons — stroke only, `currentColor`, 2px, round
  caps. An icon therefore takes the colour and size of whatever it sits in.
  `iconEl('name')` returns a DOM node for code that builds elements rather
  than HTML strings, and `brandMark()` is the product mark (the one filled
  shape, and the only one that should not be recoloured).
  **No emoji in UI strings.** They carry their own colour, render differently
  on every OS, ignore the tokens, and can't be aligned with the text beside
  them. Add a new icon to the registry rather than reaching for one.
- Toasts: `showToast(msg, tone)` where tone is `ok` / `warn` / `error` /
  `info`. The tone picks the icon and the colour; the message stays plain
  text. Never pass a hex colour and never prefix the message with a glyph.
- Buttons: `.btn`, `.btn-primary`, `.btn-ghost`, `.btn-sm`, `.btn-warning`
- Cards/panels: `.mdl-card2` (Model), `.dash-tile` (Dashboard), `.modal`/
  `.modal-bg` (dialogs)
- Chips/pills: `.rfilter-chip`, `.zone-pill`, `.drill-crumb`
- Tables: `.data-grid-table`, `.q-preview`, `num-cell` for right-aligned
  numeric cells

### Design tokens — CORRECTED, verified against the project's own
### `DESIGN_SPEC.md` and `src/styles.css` (see `docs/design-mapping.md`
### "Token correction" section for the full table and reasoning)

**The current CSS custom properties in this repo (`--accent` as teal,
999px pill radius, generic "Inter") do NOT match the verified source and
need a correction pass before further UI phases build on top of them.**
Target values, as `oklch()` (adopt directly, don't convert to hex):

- `--primary` (cobalt, selection/active/focus): `oklch(0.66 0.145 254)`
- `--accent` (amber, **measures/calculations/DAX only, not general use**):
  `oklch(0.78 0.13 72)`
- `--surface-sunken` / `--sidebar` / `--surface` / `--surface-raised`:
  `oklch(0.145 ..)` / `oklch(0.185 ..)` / `oklch(0.205 ..)` / `oklch(0.238 ..)`
  — four distinct steps; the sidebar is its own darker step, not a reuse
  of `--surface`.
- `--success` / `--warning` / `--destructive` / `--info`:
  `oklch(0.72 0.14 155)` / `oklch(0.79 0.14 82)` / `oklch(0.63 0.19 25)` /
  `oklch(0.7 0.11 235)`
- `--chart-1..6` (series only, never chrome): cobalt 254, teal 190, amber
  72, violet 305, green 150, red 20 (all `oklch(~0.68–0.78 ~0.13–0.15 <hue>)`)
- Radius: `--radius-sm: 2px`, `--radius-md: 3px`, base radius controls a
  2–3px range only. **No pill shapes** — existing `--radius-pill:999px`
  usage on filter chips is out of spec and should be corrected to the
  documented range.
- Fonts: `--font-display: "Space Grotesk"` (headings/KPI numerals),
  `--font-sans: "Inter Tight", "DM Sans"` (UI body — not generic "Inter"),
  `--font-mono: "JetBrains Mono"` (SQL/DAX/field names/IDs/numerics — wider
  scope than just the SQL editor).

New UI work should compose these before introducing new classes or
one-off inline styles. If a new pattern genuinely doesn't fit the existing
token set, extend the token set — don't hardcode a new color/radius
locally.

**Fonts are self-hosted (2026-12-21).** `public/css/fonts.css` declares
Space Grotesk, Inter Tight and JetBrains Mono from variable woff2 files in
`public/css/fonts/` (Fontsource 5.3.1, OFL 1.1, latin subset, about 105 KB
for all three). They live under `css/` so the sign-in page can load them
before anyone has a session. Both `index.html` and `login.html` link
`fonts.css` before `tokens.css`. Do not add a Google Fonts link: a
self-hosted tool on a locked-down network would block it.

## Per-workspace status (update as phases complete)

| Workspace | Status vs. Lumen BI reference |
|---|---|
| Design tokens (colors/radius/fonts) | **Corrected** — cobalt primary, amber scoped to measures/calc only, 2-4px radii (no pills), Space Grotesk/Inter Tight/JetBrains Mono. See `docs/design-mapping.md`. |
| Application shell | **Rebuilt this phase** — nav regrouped to DATA/MODEL/BUILD/PRESENT exactly as specified, header decluttered into WorkspaceHeader + StatusIndicator + single primary action + UserMenu, responsive drawers below 1280px. See Phase 1 shell report. |
| Report | **Rebuilt, plus Matrix added (2026-08-21).** Multi-page, multi-visual freeform canvas replacing the single-table pivot paradigm. Matrix now renders for real: expandable row hierarchy, nested column headers, row subtotals, Total column, grand total, stepped/tabular layout — reusing `cellValueFor` so it can never disagree with the Pivot Builder. Every gallery type renders (checked by `e2e-visual-types.js`, 2026-12-29; Gauge is a 180° arc with a default range of twice a single value, Funnel keeps its labels in their own columns). **Map (2026-12-29, Pradeep chose countries of the world):** a filled map, `report-map.js`, from `public/data/world-countries.json` (Natural Earth 1:110m via world-atlas, ISO names and codes via i18n-iso-countries, pre-projected by `npm run build:map`, served by the app, nothing fetched outside); matches ISO-2, ISO-3 or any English name; lists locations that match no country under the map; click cross-filters. `e2e-map.js`. Range and date slicers are real. Column subtotals (2026-12-29): with two or more column fields, a "<member> Total" group after each outer member at every level, Power BI's layout; on for new matrices, off for saved ones (`v.matrix.colSubtotals`), toolbar switch. `e2e-matrix.js` checks every header sits over its own columns. |
| Model | **Rebuilt this phase** — Model Explorer (Tables/Measures/Hierarchies/Parameters/Roles, search, expand/collapse; hierarchies editable in the properties panel and saved with the report since 2026-12-29), table/column properties panels, active/inactive relationships, New Relationship modal, real Validate check (0%-match, many-to-many, disconnected tables, ambiguous paths), professional measure editor (home table, description, display folder, format). See Phase 3 report for honest gaps (hierarchies are wired into Report Fields since 2026-12-29; Parameters/Roles are real CRUD but not enforced or wired into Report; no true SQL primary-key discovery — kept the existing join-key proxy since real PK discovery is untestable here). |
| Data | **Verified this session, one real gap filled.** 3-column layout (grouped Data Sources with real connection status / searchable+sortable Preview / Column Information panel). Explicit state machine (loading/success/no-rows/connection-failed/metadata-failed) so states can't contradict each other. Added a real per-column value filter (distinct from row search), which the spec calls out separately but was missing. See Phase 4 report for detail. |
| Transform | **Built this phase** — the applied-steps pipeline that Phase 0 flagged as the largest gap now exists: 4-panel layout (Queries+Applied Steps / Preview / Properties / generated M), 14 genuinely implemented transforms, step reorder/delete with full replay-from-source, and results loadable into the table picker. Pre-existing statistical Calculations tools preserved intact under the Analysis and Fields tabs. Steps are edited in place in the properties panel and replay from the source; a setting that names a column is a dropdown of the columns the steps before it produce, column lists are checklists, and a column an earlier step removed is marked "not found" (2026-12-29, `e2e-transform.js`). Honest gaps: M pane is generated-and-read-only (no M parser); Merge Queries is one step rather than Power Query's merge plus "Expanded Table" (it has a "Columns to bring across" checklist, `expandCols`, and the generated M is the two-step form; a merge saved without it brings every column); the aggregations of a Group by step are still edited as JSON. |
| SQL | Done this phase — status badge, numeric-column emphasis, Explain Plan, Save as View all added and tested |
| Scale / aggregation | **Wired up (2026-08-21).** The Report render path now asks SQL Server to GROUP BY instead of downloading the fact table, whenever doing so cannot change the answer. Falls back to the in-browser engine otherwise, and the header says which engine produced what is on screen. See `docs/volume-spike-findings.md` for why, and the rules below for when it declines. |
| Sign-in page | **Rebuilt (2026-08-21).** Was still on the pre-correction palette — its own hex blue, 12px radii, gradient button, generic Inter — so it looked like a different product from the app it opens. Now uses the same token block verbatim, two-panel layout (what the product is / the form), password reveal, and a properly styled SQL-credentials disclosure. Four CSS classes it referenced (`.sql-toggle`, `.inline`, `.hint`, `.warn`) had never been defined, so that block and the failed-SQL-login warning were rendering as unstyled body text. |
| Icons | **Systematised (2026-08-21).** `public/js/icons.js` is the single registry; emoji are gone from UI strings. Toasts carry a tone (`ok`/`warn`/`error`/`info`) that picks the icon and the colour instead of a glyph plus a hardcoded hex border, and they now stack instead of piling up on one another in the corner. |
| Dashboard | **Folded into Report (2026-12-29, Pradeep's choice).** Not in the sidebar; saved dashboards open as a Report page called "Dashboard" with the same visuals and numbers (`rptPageFromDashboard`). `e2e-dashboard.js`. |
| Layout (Report Builder) | Not in the Lumen BI reference. **Brought in line (2026-12-29):** sections on one surface, outlined search, plain export buttons; its field tree (`renderFieldsTree`, shared with the Pivot Builder) shows table names, not keys, and Report's type icons. Kept, by Pradeep's choice (2026-12-29). |

See `docs/design-mapping.md` for the detailed per-workspace mapping this
table summarizes.
