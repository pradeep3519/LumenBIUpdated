// ── Server-side aggregation ──────────────────────────────────────────────
// The volume spike measured the client-side path downloading 254 MB to
// compute a 276-cell grid, and crashing outright at 2M rows. When the
// database can do the GROUP BY instead, it should.
//
// This is deliberately a *routing* layer, not a replacement. The client-side
// engine stays exactly as it is and remains the fallback, because it handles
// things SQL here cannot: calculated columns, measures, the combined model,
// uploads and sample data. Silently changing which engine produced a number
// would be worse than being slower, so the rule for choosing is narrow and
// the UI says which one ran.

let aggregateCapability = { available: false, perUserConnection: false, identity: null, checked: false };
let lastAggregateInfo = null;

async function checkAggregateCapability() {
  try {
    const res = await fetch('/api/aggregate/capability');
    aggregateCapability = { ...(await res.json()), checked: true };
  } catch (e) {
    aggregateCapability = { available: false, perUserConnection: false, identity: null, checked: true };
  }
  renderAggregateIndicator();
  return aggregateCapability;
}

// Can this specific pivot be pushed to SQL Server without changing its
// meaning? Every "no" below is a case where the server would return a
// DIFFERENT answer, not merely a slower one.
function canAggregateServerSide(spec) {
  if (!aggregateCapability.available) return { ok: false, why: 'no SQL connection configured' };

  // Only real SQL tables. The combined model, uploads, sample data and saved
  // query results exist only in the browser.
  if (!spec.table || !String(spec.table).startsWith('sql:')) {
    return { ok: false, why: 'source is not a SQL table' };
  }
  // Calculated columns are computed per row in the browser by an expression
  // compiler with no SQL equivalent. Grouping by one server-side would group
  // by a column the database has never heard of.
  const calcNames = (typeof calculatedColumns !== 'undefined' ? calculatedColumns : []).map(c => c.name);
  const referenced = [...(spec.rowKeys || []), ...(spec.colKeys || []), ...(spec.measures || []).map(m => m.name)];
  if (referenced.some(f => calcNames.includes(f))) {
    return { ok: false, why: 'uses a calculated column' };
  }
  // Measures are post-aggregation formulas evaluated client-side.
  if ((spec.measures || []).some(m => m.agg === 'measure')) {
    return { ok: false, why: 'uses a custom measure' };
  }
  // "Latest" picks each cell's most recent month from its own rows; a single
  // GROUP BY cannot express that.
  if ((spec.measures || []).some(m => m.agg === 'latest')) {
    return { ok: false, why: 'uses a latest-value aggregation' };
  }
  // Percent-of-total needs the grand total as well as each cell; the single
  // GROUP BY we issue doesn't carry it.
  if ((spec.measures || []).some(m => m.agg === 'pct' || m.agg === 'pctcol')) {
    return { ok: false, why: 'uses a percent-of-total aggregation' };
  }
  if (!(spec.rowKeys || []).length && !(spec.colKeys || []).length) {
    return { ok: false, why: 'no grouping columns' };
  }
  if (!(spec.measures || []).length) {
    return { ok: false, why: 'no value fields yet' };
  }
  return { ok: true };
}

// Filters are held as Sets of selected values; SQL wants arrays. Only
// include a field that is actually narrowing something.
function serialiseFilters(filterState) {
  const out = {};
  Object.entries(filterState || {}).forEach(([field, values]) => {
    const list = values instanceof Set ? [...values] : (Array.isArray(values) ? values : []);
    if (list.length) out[field] = list;
  });
  return out;
}

/**
 * POST one aggregate request. Returns the parsed response, `{denied:true}`
 * when SQL Server refused the person's login, or null on any other failure
 * so the caller falls through to the in-browser engine — a failure here must
 * never mean "no data", only "computed the usual way".
 */
async function postAggregate(body) {
  try {
    const res = await fetch('/api/aggregate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const json = await res.json();
    if (!res.ok) {
      // A permission error is meaningful — it means the person's own SQL
      // login was refused. Surface it rather than quietly falling back to
      // the shared account's data, which would show them rows they are not
      // entitled to see.
      if (res.status === 403) {
        showToast(json.error, 'error');
        lastAggregateInfo = { used: false, why: 'permission denied', denied: true };
        renderAggregateIndicator();
        return { denied: true, rows: [] };
      }
      throw new Error(json.error || 'Aggregation failed.');
    }
    lastAggregateInfo = {
      used: true,
      rowCount: json.rowCount,
      elapsedMs: json.elapsedMs,
      truncated: json.truncated,
      ranAs: json.ranAs,
    };
    renderAggregateIndicator();
    if (json.truncated) {
      showToast(`Showing the first ${json.limit.toLocaleString()} groups — narrow the grouping or add a filter`, 'warn');
    }
    return json;
  } catch (e) {
    // Anything else (network, timeout, an unsupported shape we didn't
    // predict) falls back rather than failing the render.
    console.warn('Server aggregation unavailable, using the in-browser engine:', e.message);
    lastAggregateInfo = { used: false, why: e.message };
    renderAggregateIndicator();
    return null;
  }
}

// Says which engine produced what is on screen. Without this, "why is this
// slow" and "why did this number change" are unanswerable.
function renderAggregateIndicator() {
  const el = document.getElementById('aggregateMode');
  if (!el) return;
  if (!aggregateCapability.available) { el.style.display = 'none'; return; }
  el.style.display = '';
  const i = lastAggregateInfo;
  if (i && i.used) {
    el.innerHTML = '<span class="status-dot ok"></span>Aggregated in SQL';
    el.title = `${i.rowCount.toLocaleString()} groups in ${i.elapsedMs} ms`
      + (i.ranAs ? `, as ${i.ranAs}` : ', on the shared service account')
      + '.\nThe database did the grouping — the fact rows never left the server.';
  } else if (i && i.denied) {
    el.innerHTML = '<span class="status-dot pending"></span>Access denied';
    el.title = 'Your SQL login does not have permission to read this data.';
  } else if (i && i.truncated) {
    el.innerHTML = '<span class="status-dot pending"></span>Too many groups';
    el.title = `SQL returned the ${i.limit.toLocaleString()}-group safety cap. Refine the visual or filters; partial totals are not shown.`;
  } else {
    el.innerHTML = '<span class="status-dot pending"></span>In-browser';
    el.title = (i && i.why ? `Computed in the browser because it ${i.why}.` : 'Computed in the browser.')
      + '\nFine for smaller tables; large ones will be slow.';
  }
}



// ── Turning a visual into an aggregate request ───────────────────────────
// Two things happen here that matter for correctness:
//
// 1. The GROUP BY is exactly the visual's rows + cols, so every cell the
//    client engine later computes maps to exactly one returned row. sum,
//    min, max and count then roll up correctly into subtotals as well
//    (sum of sums, min of mins, max of maxes, sum of counts).
// 2. An average is NOT pushed down as AVG. It becomes SUM and COUNT of the
//    same column, and the client forms the ratio at whatever level it needs.
//    Averaging pre-averaged groups is the unweighted-mean bug, and a matrix
//    subtotal would hit it immediately.

const RATIO_NUM_SUFFIX = '__ratio_n';
const RATIO_DEN_SUFFIX = '__ratio_d';

// Aggregations that survive being rolled up from group results, and what the
// client should use on the returned column to do that rolling up.
const ROLLUP_SAFE = { sum: 'sum', min: 'min', max: 'max', count: 'sum' };

function aggregateRequestFor(spec) {
  const measures = [];
  const rewritten = [];
  (spec.measures || []).forEach(m => {
    const agg = String(m.agg || 'sum').toLowerCase();
    const label = (typeof AGGREGATIONS !== 'undefined'
      && (AGGREGATIONS.find(a => a.key === agg) || {}).label) || agg;

    if (agg === 'avg') {
      const nAlias = m.name + RATIO_NUM_SUFFIX;
      const dAlias = m.name + RATIO_DEN_SUFFIX;
      measures.push({ name: m.name, agg: 'sum', alias: nAlias });
      // COUNT(*), deliberately, not COUNT(col).
      //
      // The in-browser engine's average treats a NULL as zero (Number(null)
      // is 0, so it survives its isNaN filter and lands in the denominator).
      // SQL's own AVG and COUNT(col) skip NULLs instead. Those two answers
      // differ on any column with gaps, and the whole point of this feature
      // is that pushing work to the database must not change the number on
      // screen. COUNT(*) reproduces the in-browser denominator exactly.
      //
      // Worth revisiting: skipping NULLs is the statistically defensible
      // behaviour, and the in-browser engine arguably has this wrong. The
      // fix belongs in computeValue, and both engines should move together.
      measures.push({ name: m.name, agg: 'count', alias: dAlias });
      rewritten.push({ name: m.name, label: m.name, agg: 'ratio', numerator: nAlias, denominator: dAlias, aggLabel: label });
      return;
    }
    if (agg === 'count') {
      const alias = (m.name || 'RowCount') + '__count';
      measures.push({ name: m.name, agg: 'count', alias });
      rewritten.push({ name: alias, label: m.name || 'RowCount', agg: 'sum', aggLabel: label });
      return;
    }
    if (ROLLUP_SAFE[agg]) {
      const alias = m.name + '__' + agg;
      measures.push({ name: m.name, agg, alias });
      // The field READS the alias and DISPLAYS the original name. Copying the
      // alias back onto the original name instead would look tidier and be
      // wrong: two fields on the same column (Sum of NAV and Max of NAV) would
      // both write to r.NAV and the second would silently overwrite the first.
      rewritten.push({ name: alias, label: m.name, agg: ROLLUP_SAFE[agg], aggLabel: label });
      return;
    }
    throw new Error(`aggregation "${agg}" cannot be pushed down`);
  });
  return { measures, rewritten };
}

// Rows come back named by alias. The value fields already point at those
// aliases via `name`, and carry the human name in `label` — so nothing about
// the returned data is renamed, and two aggregations of the same column stay
// independent. Renderers show `label` and read `name`.
function applyRewrittenNames(rows, rewritten) {
  return rewritten.map(f => {
    const out = { name: f.name, label: f.label || f.name, agg: f.agg, aggLabel: f.aggLabel };
    if (f.agg === 'ratio') { out.numerator = f.numerator; out.denominator = f.denominator; }
    return out;
  });
}

// ── Per-visual cache, so a render doesn't re-query on every repaint ──────
// Keyed by the request itself: change a field, a filter or the table and the
// key changes, so a stale result can never be shown against a new question.
const serverAggCache = new Map();   // key -> { fields, rows }
const serverAggInFlight = new Map();// key -> Promise

function aggregateCacheKey(req) {
  return JSON.stringify([req.table, req.rowKeys, req.colKeys, req.measures, req.filters]);
}

// Called when the underlying data could have moved under us — a table
// switch, a refresh, a re-login. Spec changes don't need this: they change
// the cache key, so a stale result can never be shown against a new question.
function invalidateServerAggregate() {
  serverAggCache.clear();
}

// Keep the cache from growing without bound in a long session. Oldest first,
// which for a Map is insertion order.
const SERVER_AGG_CACHE_MAX = 60;
function trimServerAggCache() {
  while (serverAggCache.size > SERVER_AGG_CACHE_MAX) {
    serverAggCache.delete(serverAggCache.keys().next().value);
  }
}

/**
 * Synchronous entry point for a renderer.
 *
 * Returns one of:
 *   { status: 'skip' }                     — use the in-browser engine
 *   { status: 'pending' }                  — a query is running; show a spinner
 *   { status: 'ready', rows, fields }      — aggregated rows + rewritten value fields
 *
 * `onReady` is called when a pending query lands, so the caller can re-render.
 */
function serverAggregateSync(spec, onReady) {
  const verdict = canAggregateServerSide(spec);
  if (!verdict.ok) {
    lastAggregateInfo = { used: false, why: verdict.why };
    renderAggregateIndicator();
    return { status: 'skip' };
  }

  let built;
  try { built = aggregateRequestFor(spec); }
  catch (e) {
    lastAggregateInfo = { used: false, why: e.message };
    renderAggregateIndicator();
    return { status: 'skip' };
  }

  const req = {
    table: spec.table,
    rowKeys: spec.rowKeys || [],
    colKeys: spec.colKeys || [],
    measures: built.measures,
    filters: serialiseFilters(spec.filters),
    limit: spec.limit,
  };
  const key = aggregateCacheKey(req);

  if (serverAggCache.has(key)) {
    const hit = serverAggCache.get(key);
    if (hit.truncated) return { status: 'truncated', limit: hit.limit };
    return hit.skip ? { status: 'skip' } : { status: 'ready', rows: hit.rows, fields: hit.fields };
  }
  if (serverAggInFlight.has(key)) return { status: 'pending' };

  const p = (async () => {
    const json = await postAggregate(req);
    if (!json || json.denied) {
      // Cache the refusal so a denied query isn't re-issued on every repaint.
      serverAggCache.set(key, { truncated: true, limit: json.limit || req.limit || 50000 });
      return;
    }
    if (json.truncated) {
      // Never render a capped GROUP BY as if it were complete: this would
      // make subtotals and totals silently wrong for high-cardinality data.
      lastAggregateInfo = { used: false, truncated: true, limit: json.limit || req.limit || 50000 };
      renderAggregateIndicator();
      serverAggCache.set(key, { skip: true });
      return;
    }
    const rows = json.rows || [];
    const fields = applyRewrittenNames(rows, built.rewritten);
    serverAggCache.set(key, { rows, fields });
    trimServerAggCache();
  })().catch(e => {
    console.warn('Server aggregation unavailable, using the in-browser engine:', e.message);
    lastAggregateInfo = { used: false, why: e.message };
    renderAggregateIndicator();
    serverAggCache.set(key, { skip: true });
  }).finally(() => {
    serverAggInFlight.delete(key);
    if (typeof onReady === 'function') onReady();
  });

  serverAggInFlight.set(key, p);
  return { status: 'pending' };
}

document.addEventListener('DOMContentLoaded', () => {
  // Deferred so it doesn't compete with the first data load.
  setTimeout(checkAggregateCapability, 1200);
});
