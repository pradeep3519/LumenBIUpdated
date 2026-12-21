# Volume spike — findings

Run: `node --expose-gc scripts/volume-spike.js`

Measures the **actual shipped pivot code** (extracted from
`public/js/pivot-builder.js`, not a reimplementation) against
hedge-fund-shaped rows: 13 columns — 5 text, 2 date-ish, 6 numeric —
modelled on `FundPerformance`.

---

## Measured results

| rows | JSON wire | server stringify | browser parse | heap retained | pivot (6×46) | verdict |
|---:|---:|---:|---:|---:|---:|---|
| 10,000 | 2.5 MB | 33 ms | 18 ms | 2.5 MB | 76 ms | fine |
| 100,000 | 25.4 MB | 372 ms | 235 ms | 25.3 MB | 152 ms | fine |
| 500,000 | 127.0 MB | 1,707 ms | 1,060 ms | 126.5 MB | 739 ms | painful |
| 1,000,000 | 254.1 MB | 3,245 ms | 2,557 ms | 253.0 MB | 1,202 ms | painful |
| 2,000,000 | — | — | **CRASH** | — | — | **fatal** |

At 2,000,000 rows the process died inside `JSON.parse`:

```
FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory
  v8::internal::JsonParser<unsigned char>::ParseJson(...)
```

It never reached the pivot. It could not finish *reading the response*.

---

## Reading these numbers honestly

They are a **best case**, and the real thing will be worse:

- Node on a warm server-class machine, **no network at all** — the 254 MB at
  1M rows was never actually transferred. Over a corporate VPN that alone is
  tens of seconds.
- A browser tab has a smaller practical memory budget than this Node process
  did, and is also holding the DOM, Chart.js instances and the rest of the app.
- The pivot timings are single-threaded main-thread work. During those
  1.2 seconds the tab is frozen — no scrolling, no clicking, no cancelling.
- The crash boundary is between 1M and 2M rows **here**. In a browser with
  other tabs open it will be lower.

## What that means for the production data

Hedge fund data from 1980 onward, ~400 funds:

| grain | rough row count | status |
|---|---:|---|
| Monthly NAV | ~220,000 | works, ~0.4 s of client work |
| Daily NAV | ~4,600,000 | **impossible** — crashes before rendering |
| Transactions / Holdings | far larger again | **impossible** |

So: the current architecture survives monthly-grain aggregates and **cannot
load daily-grain or transactional production data at all**. Not "is slow" —
does not load.

---

## The contrast that makes the fix obvious

The pivot that took 1.2 s of frozen main thread on 1,000,000 rows produces a
**6 × 46 grid**. That is 276 cells, roughly 4 measures each.

- Today: ship **254 MB** to the browser to compute 276 cells.
- With `GROUP BY` pushed to SQL Server: ship **~276 rows**, well under
  100 KB, and SQL Server does the aggregation on indexed columns — which is
  precisely what a database is for.

That is roughly a **three-orders-of-magnitude** reduction in what crosses the
network, and it removes the client-side memory ceiling entirely, because the
browser never holds the fact table.

---

## Recommendation

**Push aggregation to the database before building more on top.** Concretely,
in priority order:

1. **Server-side `GROUP BY` for the pivot path.** The pivot already knows its
   row keys, column keys and measures — enough to generate SQL. Biggest win
   by a wide margin, and it makes the per-user credential work more valuable
   rather than less, since the aggregation then also runs under the user's
   own login and their table permissions apply to it.
2. **Row caps with honest messaging** on Data preview and Transform, which
   legitimately need raw rows. "Showing first 50,000 of 4.6M" is fine;
   silently hanging is not.
3. **Wire up `pyservice/`** for transform/model work that genuinely cannot be
   expressed as SQL. It already exists and is unused.

### Sequencing consequence

This changes the order I would previously have argued for. **Per-user SQL
credentials and server-side aggregation should be built together**, not in
sequence — both change how a query is issued and by whom. Doing credentials
first means writing the connection/pooling layer once for whole-table fetches
and then rewriting it for aggregate queries.

Suggested next unit of work: a query layer that takes `(user, table, rowKeys,
colKeys, measures, filters)` and returns aggregated rows, executed on that
user's own connection. That single piece delivers the credential isolation
and the volume fix at the same time.

---

## Outcome (2026-08-21)

Recommendation 1 is built. The Report workspace no longer downloads a fact
table to compute a grid: when the source is a real SQL table and nothing
about the visual needs raw rows, the GROUP BY runs on SQL Server and the
browser receives the groups.

For the 6 × 46 example above that is roughly **276 rows instead of
1,000,000** — the fact rows never leave the server, so the client-side memory
ceiling stops being the limit on how much history a report can cover.

It is deliberately narrow. Anything that would return a different answer
falls back to the in-browser engine, and the header says which one ran. The
full list of refusals is in CLAUDE.md under "Server-side aggregation — the
rules it will not break".

One finding worth recording separately, because it is a real difference
between the two engines rather than a design choice: **the in-browser
average treats NULL as zero.** `Number(null)` is 0, which survives
`computeValue`'s isNaN filter and lands in the denominator, so a column with
gaps averages lower in this app than it would in SQL. The pushed-down
version reproduces that on purpose (`COUNT(*)`, not `COUNT(col)`) so the two
engines agree. Skipping NULLs is the defensible behaviour; changing it means
changing `computeValue` and moving both engines together, and it will change
numbers people have seen.

Still open from this document: honest row caps on Data preview and
Transform, which legitimately need raw rows, and wiring up `pyservice/`.
