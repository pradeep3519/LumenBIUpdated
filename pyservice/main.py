"""Aggregation sidecar for Pivot Reporter.

The browser cannot pivot a six-figure row count without locking up, and JS
float32 round-trips produce values like 0.15000000596046448. Both problems go
away by doing the work here.

DATA ACCESS: this sidecar does NOT connect to SQL Server directly. It asks
the main Express app for rows via a secret-gated internal endpoint
(routes/internal.js) — the same rows the browser gets from /api/data, just
without a browser in the loop. That means no ODBC driver, no second SQL
connection string to keep in sync, and every source the Express app already
supports (SQL, uploaded files, sample data) works here automatically.

Run alongside the Express app (`npm start`), not instead of it:
    pip install -r requirements.txt
    uvicorn main:app --port 8001

Reads the SAME .env file the Express app uses (one directory up) for
INTERNAL_SIDECAR_SECRET and PORT, so both sides agree on the shared secret
without any extra setup — see README for the one-line explanation.
"""

import os
import time
from pathlib import Path

import httpx
import numpy as np
import pandas as pd
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

load_dotenv(Path(__file__).resolve().parent.parent / ".env")

EXPRESS_PORT = os.environ.get("PORT", "3000")
EXPRESS_URL = os.environ.get("EXPRESS_URL", f"http://localhost:{EXPRESS_PORT}")
INTERNAL_SECRET = os.environ.get("INTERNAL_SIDECAR_SECRET")

app = FastAPI(title="Pivot Reporter compute")

ROW_LIMIT = 500_000          # refuse rather than exhaust memory
JOIN_ROW_LIMIT = 200_000     # matches MODEL_ROW_LIMIT in js/model.js

AGG_ALIASES = {"avg": "mean", "sum": "sum", "min": "min", "max": "max",
               "count": "count", "median": "median", "std": "std", "var": "var"}

# Table reads are cheap to cache briefly — a pivot and a chart on the same
# table in the same request burst should read it once, not twice.
_table_cache: dict[str, tuple[float, pd.DataFrame]] = {}
CACHE_TTL_SECONDS = 30


@app.get("/health")
def health():
    return {"ok": True, "expressUrl": EXPRESS_URL, "hasSecret": bool(INTERNAL_SECRET)}


def load_table(key: str) -> pd.DataFrame:
    """Reads a table by the key the front end uses, e.g. 'sql:dbo.Orders',
    via the Express app's internal endpoint rather than a direct SQL
    connection — see the module docstring for why."""
    cached = _table_cache.get(key)
    if cached and time.time() - cached[0] < CACHE_TTL_SECONDS:
        return cached[1]

    if not INTERNAL_SECRET:
        raise HTTPException(500, "INTERNAL_SIDECAR_SECRET is not set — see pyservice/README.md.")

    try:
        resp = httpx.get(
            f"{EXPRESS_URL}/internal/data",
            params={"table": key},
            headers={"X-Internal-Secret": INTERNAL_SECRET},
            timeout=30.0,
        )
    except httpx.RequestError as e:
        raise HTTPException(503, f"Could not reach the main app at {EXPRESS_URL}: {e}")

    if resp.status_code == 401:
        raise HTTPException(500, "Rejected by the main app — INTERNAL_SIDECAR_SECRET doesn't match. Both processes must read the same .env file.")
    if resp.status_code == 404:
        raise HTTPException(404, f'Unknown table "{key}".')
    if resp.status_code != 200:
        raise HTTPException(502, f"Main app returned HTTP {resp.status_code} for table \"{key}\".")

    rows = resp.json().get("data", [])
    df = pd.DataFrame(rows)
    _table_cache[key] = (time.time(), df)
    return df


class Clause(BaseModel):
    fromCol: str
    toCol: str


class Relationship(BaseModel):
    fromTable: str
    toTable: str
    type: str = "left"
    clauses: list[Clause]


class JoinReq(BaseModel):
    relationships: list[Relationship]
    estimate_only: bool = False


@app.post("/join")
def join(req: JoinReq):
    """Build the model. With estimate_only, report the cost without paying it."""
    if not req.relationships:
        raise HTTPException(400, "no relationships")

    first = req.relationships[0]
    df = load_table(first.fromTable)

    for rel in req.relationships:
        right = load_table(rel.toTable)
        left_on = [c.fromCol for c in rel.clauses]
        right_on = [c.toCol for c in rel.clauses]

        left_keys = df[left_on].astype(str).agg("\x01".join, axis=1)
        right_keys = right[right_on].astype(str).agg("\x01".join, axis=1)
        right_counts = right_keys.value_counts()
        estimated = int(left_keys.map(right_counts).fillna(1).sum())
        matched = float(left_keys.isin(set(right_keys)).mean() * 100)

        if req.estimate_only or estimated > JOIN_ROW_LIMIT:
            return {
                "ok": estimated <= JOIN_ROW_LIMIT,
                "estimatedRows": estimated,
                "matchPct": round(matched, 1),
                "on": left_on,
                "table": rel.toTable,
                "message": None if estimated <= JOIN_ROW_LIMIT else
                    f"joining {rel.fromTable} to {rel.toTable} on {', '.join(left_on)} "
                    f"would produce about {estimated:,} rows",
            }

        how = {"inner": "inner", "left": "left", "right": "right", "full": "outer"}[rel.type]
        df = df.merge(right, how=how, left_on=left_on, right_on=right_on,
                      suffixes=("", f".{rel.toTable}"))

    df = df.round(6)
    return {
        "ok": True,
        "rowCount": int(len(df)),
        "columns": [str(c) for c in df.columns],
        "numeric": [str(c) for c in df.select_dtypes(include="number").columns],
        "dimensions": [str(c) for c in df.select_dtypes(exclude="number").columns],
    }


class ValueSpec(BaseModel):
    name: str
    agg: str = "sum"


class PivotReq(BaseModel):
    table: str
    rows: list[str] = Field(default_factory=list)
    cols: list[str] = Field(default_factory=list)
    values: list[ValueSpec] = Field(default_factory=list)
    filters: dict[str, list[str]] = Field(default_factory=dict)
    round_to: int = 4
    limit: int | None = None
    offset: int = 0


@app.post("/pivot")
def pivot(req: PivotReq):
    df = load_table(req.table)

    for field, allowed in req.filters.items():
        if field in df.columns:
            df = df[df[field].astype(str).isin(allowed)]

    if len(df) > ROW_LIMIT:
        raise HTTPException(413, f"{len(df):,} rows exceeds the {ROW_LIMIT:,} row limit")
    if not req.values:
        raise HTTPException(400, "no value fields")

    aggmap: dict[str, list[str]] = {}
    for v in req.values:
        aggmap.setdefault(v.name, []).append(AGG_ALIASES.get(v.agg, "sum"))

    out = pd.pivot_table(df,
                         index=req.rows or None,
                         columns=req.cols or None,
                         values=list(aggmap),
                         aggfunc=aggmap,
                         dropna=False,
                         observed=True)
    out = out.round(req.round_to)

    total = int(len(out))
    if req.limit:
        out = out.iloc[req.offset:req.offset + req.limit]

    flat = out.reset_index().replace({np.nan: None})
    return {
        "columns": [" / ".join(str(p) for p in c) if isinstance(c, tuple) else str(c) for c in flat.columns],
        "rows": flat.values.tolist(),
        "totalRows": total,
        "offset": req.offset,
    }
