# Project status

Last updated: 2026-12-21. Read this first in a new session, then continue
from "Next action".

## Branch and Git state

- Pushed directly to `main` on 2026-12-21 at the owner's request, as one
  commit on top of `137e5ac`. No feature branch was kept.

## Phase progress

| Phase | State |
|---|---|
| 1. Repository audit | Done. See `docs/AUDIT.md` |
| 2. Stabilisation | Critical and high findings fixed (F1 to F10, F14). Open: F11, F12, F13 |
| 3. UI/UX | Not started on this branch |
| 4. Architecture | Assessed, recommendation in `docs/AUDIT.md` section 6. No migration started |
| 5. Performance | Existing measurements reviewed (`docs/volume-spike-findings.md`). Not re-measured |
| 6. Security and cloud readiness | Partly done through F1 to F5. F12 and F13 open |

## Completed on this branch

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

## Files changed

New: `services/connectionFor.js`, `services/sqlGuard.js`,
`services/loginThrottle.js`, `middleware/errors.js`,
`scripts/test-sql-routes.js`, `scripts/test-login-throttle.js`,
`docs/AUDIT.md`, `PROJECT_STATUS.md`.

Changed: `server.js`, `server-sample-data.js`, `middleware/auth.js`,
`routes/api.js`, `routes/aggregate.js`, `routes/reports.js`,
`routes/workspace.js`, `routes/workspaces.js`, `services/workspaces.js`,
`public/js/report-canvas-panels.js` (adds `data-key` to field tree nodes),
`package.json`, `.gitignore`, `scripts/test-governance*.js`,
`scripts/e2e-*.js`.

Removed: `public/js/Test governance ui.js`.

## Test results (2026-12-21, this branch)

| Command | Result |
|---|---|
| `npm test` | Pass. 12 suites |
| `npm run e2e` against `npm run start:sample` | Pass. 6 suites |
| `node --check` on every changed `.js` file | Pass |

Not run: anything needing a live SQL Server (the per-user connection logic is
tested with stubbed pools instead), any Azure or cloud deployment, 10M-row
performance tests.

Setup for the test run is in `docs/AUDIT.md` section 7.

One intermittent failure seen once in four full e2e runs: `e2e-lumen.js`,
"Create report opens a focused Report Studio" (the view stayed on Home).
Passed on every rerun, alone and in the full suite. Code in that path
(`home.js`, `lumen-shell.js`, `newReport`) was not changed in this commit.

## Known issues still open

- F11: `data/workspaces.json` is live state tracked in git. Untracking it
  deletes it from every clone on the next pull, so it needs a release note.
- F12: uploads are visible to and deletable by every user.
- F13: no `trust proxy` / secure-cookie settings for HTTPS deployments. The
  login throttle also depends on `trust proxy` behind a reverse proxy.
- F15, F16, F17: hygiene items listed in `docs/AUDIT.md`.
- `LumenBI_Project_Brief_for_Codex.md` is not in the repository.

## Decisions

- Removed the legacy report routes instead of patching them: nothing in the
  frontend calls them and four of five were already unreachable.
- Kept local accounts on the shared SQL service account (`AUTH_MODE=both`
  design). Only SQL-login sessions moved to their own connection.
- Login throttle is in memory. A shared store is only worth it once there is
  more than one server instance.
- Did not untrack `data/workspaces.json` on this branch (see F11).
- No framework or backend migration. Reasoning in `docs/AUDIT.md` section 6.

## Next action

1. Find the cause of the intermittent "Create report" e2e failure above.
2. F13: add `TRUST_PROXY` and `COOKIE_SECURE` settings.
3. F12: scope uploads to an owner or workspace.
4. Start the UI/UX phase with the font-loading decision recorded in
   `CLAUDE.md`.
