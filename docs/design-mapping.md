# Lumen BI Design Mapping

**Source of this mapping:** the Lovable design was inspected earlier in this
project's history via the editor's magic-link preview, which showed the
Report, Model, Data, Transform, and SQL workspaces directly (its own
in-app description: *"Built Lumen BI, a dark analyst-grade studio with five
linked windows"*). A later session additionally read the project's own
`DESIGN_SPEC.md` and `src/styles.css` directly via the code view — these
are the project's documented design tokens, not screenshots I estimated
colors from, and they **correct several things the earlier screenshot-based
inspection got wrong.** See "Token correction" below before implementing
anything further; it affects every workspace, not just one.

A first pass at a *visual direction* (dark palette, left icon rail, Power
BI-style Model canvas) was already implemented against Pivot Reporter
earlier in this project, using the screenshot-estimated teal palette. That
pass should be treated as directionally right but **chromatically wrong** —
see below.

---

## ⚠ Token correction (read this before any further phase)

The earlier screenshot-based inspection concluded the primary accent was
teal/mint. Reading `DESIGN_SPEC.md` and `src/styles.css` directly shows
that's incorrect:

- **Primary is cobalt** (blue), `oklch(0.66 0.145 254)` — not teal. Used for
  selected rows/tiles, active filters, the sidebar's active-item bar, focus
  rings.
- **Teal exists**, but only as `--chart-2` (`oklch(0.75 0.13 190)`) — one of
  six chart-series colors, not the app's primary accent.
- **Amber (`--accent`, `oklch(0.78 0.13 72)`) is reserved specifically for
  calculations, measures, and pending/DAX-related states** — "used
  sparingly" per the spec's own comment. It is not a general secondary
  accent.
- **Radius is much smaller than assumed**: `--radius-sm: 2px`,
  `--radius-md: 3px`, base `--radius` controls a 2–3px range. The spec is
  explicit: *"No pill shapes, no large rounded cards."* The current
  implementation uses 999px pill chips and 12px card radius — both wrong
  per this source.
- **Typography is three specific families, not "Inter" generically**:
  `--font-display: "Space Grotesk"` (headings, KPI numerals, 18–20px),
  `--font-sans: "Inter Tight", "DM Sans"` (UI body/controls, 11–13px),
  `--font-mono: "JetBrains Mono"` (SQL, DAX, field/object names, IDs,
  numerics — a wider net than "just the SQL editor").
- **The sidebar is a distinct, darker surface** (`oklch(0.185 ...)`) than
  the main content surface (`oklch(0.205 ...)`), with its own token set
  (`--sidebar`, `--sidebar-accent`, etc.) — not the same `--surface` value
  reused, which is what the current implementation does.
- **Full color/chart token table** (OKLCH, as declared in `src/styles.css`):

  | Token | Value | Role |
  |---|---|---|
  | `--surface-sunken` | `oklch(0.145 0.008 255)` | deepest recess |
  | `--sidebar` | `oklch(0.185 0.009 255)` | nav rail — its own step, not reused |
  | `--surface` | `oklch(0.205 0.009 255)` | main content background |
  | `--surface-raised` | `oklch(0.238 0.01 255)` | cards/panels |
  | `--foreground` | `oklch(0.955 0.004 250)` | primary text |
  | `--muted-foreground` | `oklch(0.7 0.011 253)` | secondary text |
  | `--subtle-foreground` | `oklch(0.57 0.011 253)` | tertiary/hint text |
  | `--primary` | `oklch(0.66 0.145 254)` | cobalt — selection, active, focus |
  | `--accent` | `oklch(0.78 0.13 72)` | amber — measures/calc/DAX only |
  | `--success` | `oklch(0.72 0.14 155)` | green |
  | `--warning` | `oklch(0.79 0.14 82)` | amber-orange |
  | `--destructive` | `oklch(0.63 0.19 25)` | red |
  | `--info` | `oklch(0.7 0.11 235)` | blue, distinct from primary |
  | `--border` / `--border-strong` | `oklch(0.278 .. / 0.36 ..)` | two border weights |
  | `--chart-1..6` | cobalt 254, teal 190, amber 72, violet 305, green 150, red 20 | chart series only |

  All at CSS-native `oklch()` — worth adopting directly rather than
  converting to hex, since the app already targets modern browsers and
  direct adoption avoids gamut-conversion drift.

- **Exact panel widths are specified**, not eyeballed: sidebar 188px
  expanded / 48px collapsed; Report — fields/filters rail 164px, contextual
  properties 252px; Model — explorer 212px, properties+DAX editor 272px;
  Data — source tree 228px.
- **Documented responsive behavior at named breakpoints** (1920 / 1440 /
  1280 / <1024), including an explicit rule: *"Never a naive vertical stack
  of the whole app; the canvas stays usable"* at the smallest size.
- **Documented empty/loading/error state patterns** app-wide: empty states
  get exactly one primary action + task copy, no illustrations; loading
  states are skeleton blocks matching final layout with a labelled
  progress string, never a blank region; error states name what happened,
  the cause, and a recovery action.

None of this was implemented in the earlier pass, because the earlier pass
only had screenshots to work from. Recommend a dedicated **token-correction
phase** (palette, radius, fonts, sidebar surface) before continuing to
Report — every subsequent phase currently would inherit the wrong palette
otherwise, which means redoing it later across more surface area than
fixing it once now.

---



## Application Shell

**Current:** `.app-shell` — fixed-width left icon rail (Report / Model /
Data / SQL / Transform / Dashboard / Layout), slim top header (title +
monospace table badge + action buttons: Refresh, Upload, Reports search,
user/logout). No client-side router — one `index.html`, views toggled via
`data-view` attributes and `display:none`.

**Target:** Lumen BI's shell: left icon rail with grouped sections (Data /
Build / Present, small uppercase group labels above each cluster), slim top
bar with breadcrumb-style file badge ("RETAIL ANALYTICS.PBX"), page
subtitle ("Page 1 of 3 — Executive overview"), Refresh/Save/Publish action
cluster on the right.

**Action:** **KEEP** (already matches). The rail grouping, badge pattern,
and action-cluster layout were already built to this reference. Remaining
gap: Lumen BI's "Publish" concept has no equivalent here (there's nothing to
publish to) — intentionally not replicated, noted as a deliberate
non-parity rather than a gap to close.

---

## Report

**Current:** Pivot Builder workspace — left field list, center drag-drop
Rows/Columns/Values wells + rendered table/chart, right visualization
gallery + format pane. Report-level filter chip bar above the canvas.
Accumulating drill-down (clicking a row adds a column rather than replacing
one). "+ Measure" affordance next to the Values well.

**Target:** Lumen BI's Report view — KPI cards row, filter chip bar
("Year: 2026", "Region: All", "Channel: Retail"), chart panels in a grid,
"New measure" as a first-class toolbar button, dotted-grid canvas
background.

**Action:** **MODIFY.** Filter chips and the Values-well measure affordance
already match. Not yet built: a true KPI-card summary row as its own visual
type at the top of a report (today, KPI is one chart-type choice among
several inside a tile, not a dedicated always-visible header strip); the
dotted-grid canvas background texture (currently used in Model, not
Report).

---

## Model

**Current:** Full relationship canvas — draggable table cards, SVG
connector lines with cardinality badges ("1"/"*"), join-type badges,
hover-to-highlight (dims unrelated tables/connectors), zoom controls,
fit-to-view, auto-arrange, manual click-to-link between any two columns,
cardinality-guarded auto-join (refuses joins that would explode row count),
right-side join-editor panel (match %, cardinality diagnostics, bridge-table
suggestion). No results-preview table below the canvas (removed by design).

**Target:** Lumen BI's Model view — star-schema canvas, drawn relationship
curves, a relationship table, a DAX-style measure editor, "Autodetect"
toolbar action.

**Action:** **KEEP**, with one open gap. Canvas/connector/cardinality
visuals already match closely (this was a deliberate prior redesign pass
against this exact reference). Not yet built: a literal relationship
*table* view (a flat list of all relationships as rows, as an alternative
to the canvas) — currently relationships are only editable by clicking
their canvas connector, no list view exists.

---

## Data

**Current:** Table list sidebar + row-grid preview with per-column
"quality bar" (green fill showing % non-null), type icon per column
(`#`/`A`), monospace column headers.

**Target:** Lumen BI's Data view — same pattern: table list, row-level
grid, column quality bars.

**Action:** **KEEP.** This workspace was built specifically to close a gap
identified against this reference (it didn't exist in Pivot Reporter
before). Matches closely.

---

## Transform

**Current:** No literal "Transform" workspace. Its job is split across two
existing workspaces: **Calculations** (calculated columns — per-row
formulas including `YEAR()`/`MONTH()`/etc. — and measures — post-aggregation
formulas) and, partially, **Data** (column quality/type visibility).

**Target:** Lumen BI's Transform view — Power-Query-style: a queries list,
a ribbon of transform actions (Choose/Remove columns, Keep top/Remove
duplicates rows, Data type, Split column), a data preview with per-column
histograms, an applied-steps panel, an M-script advanced editor.

**Action:** **REPLACE is out of scope; treat as NEW.** This is a
structurally different feature — a step-by-step, undoable transformation
pipeline recorded as a script — not a reskin of an existing workspace.
Building it means: a new applied-steps data model (ordered list of
transform operations per table), a ribbon UI, and an execution engine that
replays steps over the source rows. This is the single largest gap in the
whole mapping and needs its own scoped phase, not a UI-only pass.

---

## SQL

**Current:** Schema explorer (expandable table tree) + line-numbered editor
+ results grid + run history list. Read-only guard (blocks write
keywords). Export CSV, "Load to model" affordance is partial (results
aren't yet promotable to a first-class table the way a saved query is).

**Target:** Lumen BI's SQL view — identical pattern: schema explorer, run
history with timestamps/durations, results grid with a "Succeeded" status
badge and numeric-column color emphasis.

**Action:** **MODIFY.** Structure already matches closely. Gaps: the
"Succeeded" status badge and colored-numeric-column emphasis in the results
grid aren't implemented; "Explain plan" and "Save as view" toolbar actions
from the reference don't exist here.

---

## Shared Components

**Current:** CSS-class-based shared styling (`.btn`, `.btn-primary`,
`.btn-ghost`, `.modal`/`.modal-bg`, `.zone-pill`, chip patterns, card
radius/shadow tokens) defined once in `index.html`'s `<style>` block and
reused by class name across all workspaces — not componentized (no
framework), but consistent by convention. Dark "Midnight"-style palette
(`--bg`, `--surface`, `--accent` teal, `--success`, `--danger`) already
adopted app-wide from the reference.

**Target:** Lumen BI's consistent design system — same button/chip/card/
badge language reused identically across all five of its workspaces.

**Action:** **KEEP**, ongoing discipline required. The token system and
shared classes already exist and are already reused everywhere — the risk
going forward isn't "build a design system," it's "don't let a
workspace-specific pass (like Transform, once built) invent its own
one-off button/chip styles instead of reusing what's here." That
discipline is encoded as a mandatory rule in `CLAUDE.md`, not left to
memory.
