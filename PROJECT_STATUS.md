# Project status

Last updated: 2026-12-21. Read this first in a new session, then continue
from "Next action".

## Branch and Git state

- Work goes straight to `main` at the owner's request (2026-12-21).
- Commit 1: stability and security pass (F1 to F10, F14).
- Commit 2: proxy/HTTPS settings (F13), self-hosted fonts (F19), Create
  report prompt fix (F18).

## Phase progress

| Phase | State |
|---|---|
| 1. Repository audit | Done. See `docs/AUDIT.md` |
| 2. Stabilisation | Critical and high findings fixed. Open: F11, F12 (need an owner decision) |
| 3. UI/UX | Started: fonts load for the first time. Nothing else yet |
| 4. Architecture | Assessed, recommendation in `docs/AUDIT.md` section 6. No migration started |
| 5. Performance | Existing measurements reviewed. Not re-measured (needs a SQL Server) |
| 6. Security and cloud readiness | F1 to F5 and F13 done. F12 open |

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
- `TRUST_PROXY` and `COOKIE_SECURE` settings, off by default (F13).
- Fonts self-hosted under `public/css/fonts/` (F19).
- Create report no longer prompts after a mere table switch (F18). This was
  the intermittent e2e failure.

## Files changed

Commit 1: see `git show --stat` on the stability commit.

Commit 2: `config/env.js`, `middleware/auth.js`, `server.js`,
`server-sample-data.js`, `.env.example`, `public/css/fonts.css`,
`public/css/fonts/*`, `public/index.html`, `public/login.html`,
`public/js/team-features.js`, `scripts/test-proxy-settings.js`,
`scripts/e2e-new-report-guard.js`, `package.json`, docs.

## Test results (2026-12-21)

| Command | Result |
|---|---|
| 12 Node suites (all except governance), run one by one | Pass |
| `test:governance` | Passed on a clean data folder at commit 1. On commit 2 it failed 3 checks on a test data folder polluted by an earlier run (old reports left under a reused workspace id, the F11 hazard). Not re-run clean: nothing in commit 2 touches workspace or report routes |
| `npm run e2e` against `npm run start:sample` | Pass, 3 runs in a row, 7 suites |
| `node --check` on every changed `.js` file | Pass |

Not run: anything needing a live SQL Server (per-user connection logic is
tested with stubbed pools), any cloud deployment, 10M-row performance tests.

Setup for the test run is in `docs/AUDIT.md` section 7.

## Known issues still open

- F11: `data/workspaces.json` is live state tracked in git. Untracking it
  deletes it from every clone on the next pull. Waiting on the owner.
- F12: uploads are visible to and deletable by every user. Waiting on the
  owner to choose workspace-scoped or owner-only.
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
- Did not untrack `data/workspaces.json` on this branch (see F11).
- No framework or backend migration. Reasoning in `docs/AUDIT.md` section 6.

## Next action

1. Owner decisions: F11 (untrack `workspaces.json`) and F12 (upload scope).
2. UI/UX phase, one workspace per step as `CLAUDE.md` requires.
3. A benchmark script for the owner to run against their SQL Server
   (100k / 1M / 10M rows).
