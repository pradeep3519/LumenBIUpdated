# Compute sidecar (optional)

Runs joins and pivots in pandas instead of the browser, for datasets too
large for client-side JS to handle smoothly. The app works fully without
this — it just means very large joins/pivots run in the browser instead,
same as before.

## Setup

```
cd pyservice
python -m venv .venv
.venv/bin/pip install -r requirements.txt        # macOS/Linux
.venv\Scripts\pip install -r requirements.txt     # Windows
```

Set `INTERNAL_SIDECAR_SECRET` in the **main app's** `.env` file (one
directory up) — any random string works:

```
node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"
```

This file reads that same `.env` automatically, so there's nothing to
configure twice.

## Run

Alongside the main app, not instead of it — two processes:

```
# terminal 1
npm start                                          # or npm run start:sample

# terminal 2
cd pyservice && .venv/bin/uvicorn main:app --port 8001
```

Check it's working: `curl http://localhost:3000/api/compute/health` (through
the main app, while logged in) or `curl http://localhost:8001/health`
directly.

## How it fits together

```
Browser → Express (session auth) → pyservice (pandas)
                ↑                        │
                └── /internal/data ──────┘
                    (secret-gated, not session auth)
```

The sidecar never talks to SQL Server directly — it asks the main app for
rows via `/internal/data`, the same data the browser gets from `/api/data`.
That means no ODBC driver to install, no second connection string, and
uploaded files/sample data work here automatically too, since the sidecar
doesn't need to know or care where a table's rows actually came from.

If the sidecar isn't running, every `/api/compute/*` call fails fast with a
clear message rather than hanging — nothing else in the app depends on it.
