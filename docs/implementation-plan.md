# Pivot Reporter — Implementation Plan (post-v2)

Written after reviewing `pivot-reporter-v2.zip` and the Insight Canvas
reference codebase. This is a planning document, not a record of work done.

---

## 0. What v2 already changed (your work, verified)

Four files differ from the previous build, and the theme is coherent:
**Dashboard and Report now share one visual system.**

| File | Change |
|---|---|
| `dashboard.js` | 716 → 1505 lines. Tiles now use Report's `x/y/w/h` coordinate model instead of a grid-span model. |
| `report-canvas.js` | Renderable types extended with `stackedColumn`, `stackedBar`, `pctColumn`, `stackedArea`, `radar`, `polarArea`. |
| `report-canvas-panels.js` | 340 → 649 lines. Report's Build panel now reads Dashboard's `ALL_TYPES` registry — one registry, not two. |
| `transform.js` | Reverted to the pre-`STEP_EDIT_FIELDS` version (that edit was mid-flight and incomplete; no loss). |

This closed a real Phase 2 gap: six previously-unrendered visual types now
render. Good change — it removed a whole class of "pickable but does
nothing" rather than adding more surface.

---

## 1. Remaining Phase 1–5 gaps

### Phase 2 — Report
- ~~Six~~ **Five** visual types still pickable but not rendered: `treemap`,
  `waterfall`, `funnel`, `gauge`, `map`. Currently show an honest
  "not available yet" body.
  - ✅ **`matrix` — DONE (2026-08-21).** `public/js/report-matrix.js`.
    Expandable row hierarchy, nested column header levels, row subtotals
    (toggleable), a Total column group, a grand total row, and
    stepped/tabular layout. Uses the existing `cellValueFor`, so ordinary
    aggregations, `% of total`, `% of column` and custom measures all work
    at every level of the hierarchy. Verified by
    `scripts/test-matrix-visual.js` (25 checks against naive filters) and
    `scripts/e2e-matrix.js` (Chromium: render, expand, collapse, sticky
    header, containment, console errors) — screenshot in
    `docs/matrix-visual.png`.
    Stated limit: no subtotal columns for outer column levels — with two
    column fields you get the leaf columns plus one overall Total, not a
    subtotal per outer member.
  - `gauge`, `funnel`, `waterfall` are buildable on Chart.js with moderate
    effort. `treemap` and `map` need plugins/geo data — genuinely larger.
- **Date and Range slicer modes** fall back to list/dropdown rather than a
  date picker / range slider.
- FORMAT / ANALYTICS / INTERACTIONS tab contents were never exhaustively
  tested (state layer verified; per-control UI paths not).

### Phase 3 — Model
- **Hierarchies, Parameters, Roles have working CRUD but no downstream
  effect**: hierarchies aren't offered in Report field wells, parameters
  aren't substituted into expressions, roles aren't enforced against a
  logged-in user.
  - **Roles is no longer a nice-to-have** — see §2, it's now core to the
    governance work.
- **No true SQL primary-key discovery** — we infer "key" from join usage.
  Real PK discovery means querying SQL Server's key constraints; deferred
  originally because it was untestable without a live DB. **That constraint
  is now gone** (HedgeFundDemo is available), so this is newly doable.

### Phase 5 — Transform
- ~~Step configs can't be edited in place~~ **DONE (2026-12-21).** The
  selected step's Properties panel now edits its configuration in place;
  changes replay the pipeline from source. String lists use comma-separated
  values, structured aggregation lists use JSON, and invalid numeric/JSON
  edits are rejected without changing the step. Verified with
  `node --check public/js/transform.js`. Browser checks were attempted but
  the environment denied localhost access; see the session result.
- **Merge Queries has no separate "Expanded Table" step** — it flattens
  immediately, so you can't choose which columns to bring in.
- **M pane is generated and read-only.** Recommend keeping it that way: M is
  a full functional language, and a partial parser that silently
  mis-handles real M would be worse than an honest read-only view. Suggest
  adding a Copy button instead so output can go to real Power Query.

### Cross-cutting
- ~~**No Playwright / visual verification** in my environment.~~
  **Resolved as of 2026-08-21.** `npm run start:sample` + Playwright +
  `scripts/e2e-matrix.js` is a working browser harness: it logs in, builds
  a visual, clicks it, screenshots it and fails on uncaught console errors.
  Every remaining phase should use it rather than shipping unverified.
  Still true: nothing has been *visually diffed* against the Lumen BI
  reference — the harness proves the app works, not that it matches the
  design pixel for pixel.

---

## 2. The actual project: governance and multi-tenancy

Your answers reframe this. The Home/Explore/Admin screens aren't the goal —
**access control is**, and those screens are its interface. Stated plainly:

> Multiple teams. Members build, publish and share their own reports. Admins
> manage workspaces and grant access. Users must not be able to break each
> other's reports.

That is a permissions backbone, and it touches persistence, not just UI.

### Current state vs. what's needed

| Concern | Today | Needed |
|---|---|---|
| Report storage | Flat `data/reports.json`, one global list | Scoped to a workspace |
| Ownership | `savedBy` string, `isPrivate` boolean | Owner + per-workspace role |
| Roles | `admin` / member, global | Per-workspace: Admin / Contributor / Viewer |
| Workspaces | None | First-class entity |
| Publish | None (save = live immediately) | Draft vs. published version |
| Sharing | Private or everyone | Explicit grants |

### Proposed model

```
Workspace   { id, name, description, createdBy }
Membership  { workspaceId, username, role }      role: admin|contributor|viewer
Report      { id, workspaceId, name, ownerId, data,
              publishedData, publishedAt, publishedBy }
```

- **Viewer** — opens published reports; cannot save.
- **Contributor** — creates/edits own reports; publishes to the workspace.
- **Workspace Admin** — manages membership, can edit any report in it.
- **System Admin** — creates workspaces, manages users globally.

**Publish is the mechanism that protects existing users.** Editing touches a
draft; published output only changes when someone deliberately publishes.
That directly answers "if they change the reports the other existing users
will be affected."

This needs enforcement **server-side** in `routes/workspace.js` — a
frontend-only permission check is decoration, since anyone can call the API
directly.

---

## 3. ⚠ The risk that outranks every feature here

> "production data is huge and has hedge fund data from 1980's"

**The current architecture sends whole tables to the browser.**
`/api/data?table=X` returns every row; the pivot, transform, and model
engines all run client-side on that array. On HedgeFundDemo that's fine. On
twenty-plus years of production hedge fund data it will not load at all.

Existing partial mitigations: the pivot engine is indexed (fast once data is
in memory), and `pyservice/` was built precisely for server-side joins and
aggregation — **but the frontend never calls it.** It's wired end-to-end at
the API level and unused.

Options, roughly in order of payoff:
1. ✅ **Server-side aggregation — DONE 2026-08-21.** The Report render path
   asks SQL Server to GROUP BY and renders the few hundred rows that come
   back, whenever doing so cannot change the answer; otherwise it falls
   through to the in-browser engine unchanged, and the header says which one
   ran. `services/aggregateQuery.js` (SQL), `routes/aggregate.js` (endpoint),
   `public/js/server-aggregate.js` (routing + request shaping),
   `public/js/report-canvas-ui.js` (call site). The rules it will not break
   are listed in CLAUDE.md; verified by
   `scripts/test-aggregate-equivalence.js`, which runs the shipped client
   engine over raw rows and over simulated SQL group results and asserts
   every cell and every subtotal matches.
2. **Wire up the existing Python sidecar** for transform/model work that
   can't be pushed to SQL.
3. **Row limits + explicit sampling** in Data preview and Transform, so
   large tables degrade honestly rather than hanging the tab.

My recommendation: **do a volume spike before building governance UI.** Load
a production-sized table into HedgeFundDemo (or point at a real one), and
find out where it actually breaks. Building features on an architecture
that can't hold production data is the most expensive possible order.

---

## 4. Ask Data

You said: send queries, get responses; possibly train an LLM.

Training a model isn't necessary or advisable here. Three realistic shapes:

| Approach | How | Trade-off |
|---|---|---|
| **A. Template Q&A** | Parse a constrained grammar ("total X by Y in Z") against the semantic model | No external dependency, fully private, free. Limited phrasing. |
| **B. LLM → SQL** | Send schema + question to an LLM API, run returned SQL | Flexible. Needs API key/budget. Can generate wrong-but-plausible SQL. |
| **C. LLM → structured spec** ✅ | LLM returns a *query spec* (table/fields/aggregation/filters), we validate and execute it through our existing engine | Flexible, and the model never sees data — only schema. Invalid specs are rejected before execution. |

**Recommend C.** For hedge fund data the compliance point is decisive: with
C, only table and column *names* leave the network — never row values. It
also reuses the pivot engine we already have rather than adding a second
execution path.

Open question for you: is sending even *schema* (table/column names) to an
external API acceptable under your firm's policy? If not, we're in option A
territory, and I'd rather know that before building.

---

## 5. Proposed sequencing

**Stage 0 — Volume spike** (small, do first)
Measure where the current architecture breaks on production-scale data.
Output: a go/no-go on whether Stage 3 must come before Stage 2.

**Stage 1 — Close Phase 1–5 gaps** (moderate)
~~Matrix visual~~ ✅ done 2026-08-21. Remaining: editable transform steps;
Merge → Expand split; real SQL primary-key discovery; date/range slicers.
Each independently testable.

**Stage 2 — Governance backbone** (large, highest business value)
Workspaces, memberships, per-workspace roles, draft/publish, server-side
enforcement. Backend first, then Admin and Home UI on top.

**Stage 3 — Scale work** (large; may be forced earlier by Stage 0)
~~Server-side aggregation~~ ✅ done 2026-08-21 for the Report workspace.
Remaining: the same treatment for Dashboard tiles and the Data preview;
honest row limits with explicit sampling where raw rows are genuinely
needed (Data preview, Transform); sidecar wiring for work that cannot be
expressed as SQL.

**Stage 4 — Explore / Ask Data** (moderate)
Only once the semantic model and permissions are stable, since Ask Data must
respect both.

Deliberately **not** planned: Insight Canvas's lineage graph and audit log.
Both are substantial, and neither was in your stated needs.

---

## 6. Open questions

1. **Volume spike first — agreed?** I think building governance on an
   architecture that can't hold production data is the wrong order, but you
   know the timeline pressure.
2. **Can schema names go to an external LLM API?** Decides Ask Data's shape.
3. **Do workspaces need to restrict *data* access, or only reports?** i.e.
   can a Finance-workspace viewer query any table via SQL Studio? This is a
   significantly bigger security boundary if yes.
4. **Should existing saved reports migrate into a default workspace?**
   (My assumption: yes, one "General" workspace, everyone a contributor.)
5. **Which of the six unrendered visuals actually matter?** Matrix is the
   valuable one; map/treemap are the expensive ones. Happy to do Matrix and
   drop the rest rather than half-build all six.
