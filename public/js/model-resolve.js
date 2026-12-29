// ── Model resolution: relationships instead of a combined table ────────────
//
// Until now, relating tables in the Model tab MATERIALISED a join: the whole
// thing was flattened into one wide row set that appeared in the table picker
// as "Customers + Sales + Products", and a visual had to be built on that
// pseudo-table to use fields from more than one place.
//
// That is not how a semantic model is supposed to work, and it costs real
// things: the joined copy is rebuilt whenever any relationship changes, it
// holds a second copy of every fact row in memory, and the Fields pane shows a
// flattened bag of columns instead of the tables people actually think in.
//
// So the tables stay separate, and the join happens per visual, on demand,
// across only the tables that visual actually references. "Sales by product
// name" is a Sales measure and a Products dimension; this file works out that
// the two are related, joins exactly those two, and hands back the rows.
// Nothing else is joined, and nothing is materialised up front.
//
// It is deliberately transparent to the rendering engine: it returns plain
// rows in the same shape a single table returns, so computeTileChartData, the
// matrix, filters, slicers and the Dashboard all keep working without knowing
// a join happened.

// Separator for composite join keys. A plain concatenation would make
// ["ab","c"] and ["a","bc"] the same key.
const MODEL_KEY_SEP = '';

// ── The relationship graph ─────────────────────────────────────────────────
function modelGraph() {
  const g = {};
  const rels = (typeof relationships !== 'undefined' ? relationships : []) || [];
  rels.filter(r => r.active !== false).forEach(r => {
    (g[r.fromTable] = g[r.fromTable] || []).push({ to: r.toTable, rel: r, forward: true });
    (g[r.toTable] = g[r.toTable] || []).push({ to: r.fromTable, rel: r, forward: false });
  });
  return g;
}

function modelSignatureForResolve() {
  const rels = (typeof relationships !== 'undefined' ? relationships : []) || [];
  return JSON.stringify(rels
    .filter(r => r.active !== false)
    .map(r => [r.fromTable, r.toTable, r.type, r.clauses]));
}

// Shortest path between two tables, as a list of edges. Shortest matters: a
// longer route through more tables is more join steps, more chances to change
// the grain, and never more correct.
function modelPath(from, to, graph) {
  if (from === to) return [];
  const seen = new Set([from]);
  const queue = [[from, []]];
  while (queue.length) {
    const [node, edges] = queue.shift();
    for (const edge of (graph[node] || [])) {
      if (seen.has(edge.to)) continue;
      const next = edges.concat([{ from: node, ...edge }]);
      if (edge.to === to) return next;
      seen.add(edge.to);
      queue.push([edge.to, next]);
    }
  }
  return null;
}

// Are these tables reachable from one another at all? This is what decides
// whether a field from a second table may be added to a visual.
function tablesAreRelated(tables) {
  const list = [...new Set(tables.filter(Boolean))];
  if (list.length <= 1) return true;
  const graph = modelGraph();
  return list.slice(1).every(t => modelPath(list[0], t, graph) !== null);
}

// The join plan: which table to start from, and which edges to walk.
//
// The base is the LARGEST of the requested tables, because that is the fact
// table in all but pathological models, and starting anywhere else risks
// changing the grain — join a 6-row Products to a 500-row Sales and the answer
// has to be 500 rows, not 6.
function modelPlan(tables) {
  const list = [...new Set(tables.filter(Boolean))];
  if (list.length <= 1) return { ok: true, base: list[0] || null, edges: [], tables: list };

  const graph = modelGraph();
  const rowsOf = t => {
    const cached = (typeof tableCache !== 'undefined' && tableCache[t]) ? tableCache[t].rows.length : 0;
    if (cached) return cached;
    const meta = (typeof availableTables !== 'undefined' ? availableTables : [])
      .find(x => x.key === t);
    return (meta && meta.rowCount) || 0;
  };
  const base = list.slice().sort((a, b) => rowsOf(b) - rowsOf(a))[0];

  const edges = [];
  const reached = new Set([base]);
  for (const t of list) {
    if (reached.has(t)) continue;
    const path = modelPath(base, t, graph);
    if (!path) return { ok: false, missing: t, base, edges: [], tables: list };
    path.forEach(e => {
      // Two paths can share a prefix; that prefix must not be joined twice.
      if (reached.has(e.to)) return;
      edges.push(e);
      reached.add(e.to);
    });
  }
  return { ok: true, base, edges, tables: [...reached] };
}

// ── Joining ────────────────────────────────────────────────────────────────
// A left join from the fact side. Left, not inner: a sale whose product row is
// missing is a data-quality problem worth seeing as a blank, not a row that
// silently vanishes out of the total.
// `prefs` says which table each field the CALLER cares about should come
// from. It matters only on a name clash — Customers.Name and Products.Name —
// and it decides which of the two keeps the bare name. Without it the right
// side was always the one qualified, so "sales by product name" would join
// correctly and then look for a column called `Name` that now held the
// customer's. Getting this right here is what lets every renderer keep
// referring to fields by their plain names, with no remapping anywhere else.
function joinOnce(leftRows, rightRows, clauses, rightTable, ownership, prefs) {
  const leftKey = r => clauses.map(c => String(r[c.leftCol])).join(MODEL_KEY_SEP);
  const rightKey = r => clauses.map(c => String(r[c.rightCol])).join(MODEL_KEY_SEP);

  const index = new Map();
  rightRows.forEach(r => {
    const k = rightKey(r);
    if (!index.has(k)) index.set(k, []);
    index.get(k).push(r);
  });

  const leftCols = leftRows.length ? Object.keys(leftRows[0]) : [];
  const rightCols = rightRows.length ? Object.keys(rightRows[0]) : [];
  const joinCols = new Set(clauses.map(c => c.rightCol));

  // Only a genuine name clash gets qualified, and the incoming side is the one
  // that moves — the base table's columns keep the names the visual already
  // refers to them by.
  const rename = {};        // right column -> name in the joined rows
  const leftRename = {};     // left column  -> name in the joined rows
  rightCols.forEach(c => {
    if (joinCols.has(c)) return;
    if (!leftCols.includes(c)) { rename[c] = c; ownership[c] = { table: rightTable, field: c }; return; }

    // A clash. Whoever the caller asked for keeps the plain name.
    if (prefs && prefs[c] === rightTable) {
      const owner = ownership[c] ? ownership[c].table : null;
      leftRename[c] = (owner ? shortTableName(owner) : 'Base') + '.' + c;
      if (ownership[c]) ownership[leftRename[c]] = ownership[c];
      rename[c] = c;
      ownership[c] = { table: rightTable, field: c };
    } else {
      const target = shortTableName(rightTable) + '.' + c;
      rename[c] = target;
      ownership[target] = { table: rightTable, field: c };
    }
  });

  const leftMoves = Object.keys(leftRename);
  const blank = {};
  Object.values(rename).forEach(c => { blank[c] = null; });

  // Applied to every left row as it is copied, so a left-side rename costs
  // nothing beyond the copy the join was making anyway.
  const copyLeft = lr => {
    const o = Object.assign({}, lr);
    leftMoves.forEach(c => { o[leftRename[c]] = lr[c]; delete o[c]; });
    return o;
  };

  const out = [];
  leftRows.forEach(lr => {
    const matches = index.get(leftKey(lr));
    const base = copyLeft(lr);
    if (matches && matches.length) {
      matches.forEach(rr => {
        const merged = Object.assign({}, base);
        Object.keys(rename).forEach(c => { merged[rename[c]] = rr[c]; });
        out.push(merged);
      });
    } else {
      out.push(Object.assign(base, blank));
    }
  });
  return out;
}

function shortTableName(key) {
  const meta = (typeof availableTables !== 'undefined' ? availableTables : []).find(t => t.key === key);
  if (meta && meta.label) return meta.label;
  return String(key).replace(/^[a-z]+:/, '').replace(/^dbo\./, '');
}

// A relationship stores fromCol/toCol against fromTable/toTable. Walking an
// edge backwards swaps those, and getting it the wrong way round joins on the
// wrong pair of columns and quietly returns nothing.
function clausesForEdge(edge) {
  return (edge.rel.clauses || []).map(c => edge.forward
    ? { leftCol: c.fromCol, rightCol: c.toCol }
    : { leftCol: c.toCol, rightCol: c.fromCol });
}

// ── Resolution ─────────────────────────────────────────────────────────────
// Same sync-with-callback shape as serverAggregateSync, so a renderer can call
// it without becoming async.
const modelJoinCache = new Map();      // signature -> { rows, ownership }
const modelJoinInFlight = new Set();
const MODEL_JOIN_CACHE_MAX = 12;

function modelJoinKey(plan, prefs) {
  // The preferences change which side of a clash keeps its name, so two
  // visuals with different preferences are not the same join.
  const prefSig = prefs
    ? Object.keys(prefs).sort().map(k => k + '=' + prefs[k]).join(';')
    : '';
  return modelSignatureForResolve() + '|' + plan.base + '|'
    + plan.tables.slice().sort().join(',') + '|' + prefSig;
}

function invalidateModelJoins() {
  modelJoinCache.clear();
}

/**
 * Rows for a set of related tables.
 *   { status: 'single', rows }         — one table, nothing to join
 *   { status: 'ready', rows, ownership }
 *   { status: 'pending' }              — fetching; onReady fires when it lands
 *   { status: 'unrelated', missing }   — no relationship path exists
 */
function resolveModelRows(tables, onReady, prefs) {
  const plan = modelPlan(tables);
  if (!plan.base) return { status: 'single', rows: [] };
  if (plan.tables.length <= 1) {
    const src = tileSourceRowsSingle({ tableKey: plan.base });
    return src.ready ? { status: 'single', rows: src.rows } : { status: 'pending' };
  }
  if (!plan.ok) return { status: 'unrelated', missing: plan.missing };

  const key = modelJoinKey(plan, prefs);
  if (modelJoinCache.has(key)) {
    const hit = modelJoinCache.get(key);
    return { status: 'ready', rows: hit.rows, ownership: hit.ownership, fanout: hit.fanout };
  }
  if (modelJoinInFlight.has(key)) return { status: 'pending' };

  // Every table on the plan has to be in memory before the join can run.
  const needed = [plan.base].concat(plan.edges.map(e => e.to));
  const missing = needed.filter(t => {
    const c = typeof tableCache !== 'undefined' ? tableCache[t] : null;
    return !c || c.rowsPending;
  });

  if (missing.length) {
    modelJoinInFlight.add(key);
    Promise.all(missing.map(t => fetchTableForModel(t)))
      .then(() => { if (typeof onReady === 'function') onReady(); })
      .catch(e => console.warn('[model] could not load a related table: ' + e.message))
      .finally(() => modelJoinInFlight.delete(key));
    return { status: 'pending' };
  }

  const ownership = {};
  const baseRows = tableCache[plan.base].rows;
  Object.keys(baseRows[0] || {}).forEach(c => { ownership[c] = { table: plan.base, field: c }; });

  // A left join from the fact table keeps its row count unless a key on the
  // far side matches more than once. When it doesn't, rows were duplicated
  // and every sum and count built on them is inflated: a many-to-many
  // relationship, or a "dimension" with a repeated key. Record each step that
  // did it, so the visual can say so instead of showing a wrong total.
  const fanout = [];
  let rows = baseRows;
  plan.edges.forEach(edge => {
    const before = rows.length;
    rows = joinOnce(rows, tableCache[edge.to].rows, clausesForEdge(edge), edge.to, ownership, prefs);
    if (rows.length > before) fanout.push({ from: edge.from, to: edge.to, before, after: rows.length });
  });

  modelJoinCache.set(key, { rows, ownership, fanout });
  while (modelJoinCache.size > MODEL_JOIN_CACHE_MAX) {
    modelJoinCache.delete(modelJoinCache.keys().next().value);
  }
  return { status: 'ready', rows, ownership, fanout };
}

// ── Working out which tables a visual needs ────────────────────────────────
// A field reference is a bare name, and always has been. Changing that shape
// would reach into the pivot engine, the matrix, filters, slicers, saved
// reports and the aggregation pushdown, so the owning table is resolved
// instead: from what the Fields pane recorded when the field was added, and
// failing that by looking the name up in the table catalogue.
function visualFieldNames(v) {
  const out = [];
  (v.rows || []).forEach(f => out.push(f));
  (v.cols || []).forEach(f => out.push(f));
  (v.values || []).forEach(x => { if (x.agg !== 'measure') out.push(x.name); });
  if (v.type === 'slicer' && v.slicerConfig && v.slicerConfig.field) out.push(v.slicerConfig.field);
  return [...new Set(out)];
}

function tableOwningField(field, v) {
  if (v && v.fieldTables && v.fieldTables[field]) return v.fieldTables[field];

  const catalogue = (typeof availableTables !== 'undefined' ? availableTables : []) || [];
  const has = t => [...(t.numeric || []), ...(t.dimensions || [])].includes(field);

  // The visual's own table wins when it has the field — that is the table the
  // person was working in when they added it.
  const own = catalogue.find(t => t.key === (v && v.tableKey));
  if (own && has(own)) return own.key;

  const candidates = catalogue.filter(has);
  if (candidates.length === 1) return candidates[0].key;
  // Several tables carry a column of that name and nothing recorded which was
  // meant. Guessing would be worse than staying on the visual's own table.
  return (v && v.tableKey) || (candidates[0] && candidates[0].key) || null;
}

function visualTables(v) {
  if (!v) return [];
  const own = v.tableKey ? [v.tableKey] : [];
  const fromFields = visualFieldNames(v).map(f => tableOwningField(f, v)).filter(Boolean);
  return [...new Set(own.concat(fromFields))];
}

function visualIsMultiTable(v) {
  return visualTables(v).length > 1;
}

// Which table each field the visual references should be read from — the
// input to the clash rule in joinOnce.
function visualFieldPrefs(v) {
  const out = {};
  visualFieldNames(v).forEach(f => {
    const t = tableOwningField(f, v);
    if (t) out[f] = t;
  });
  // Filter and slicer fields are read from the joined rows too, so they have
  // to keep their names as well.
  Object.keys((v && v.filters) || {}).forEach(f => { if (!out[f]) { const t = tableOwningField(f, v); if (t) out[f] = t; } });
  return out;
}

// Recording the table at the moment a field is added is the only fully
// reliable signal — two tables can carry the same column name, and by the time
// the visual is rendered there is nothing left to say which was meant.
function noteFieldTable(v, field, table) {
  if (!v || !field || !table) return;
  if (!v.fieldTables) v.fieldTables = {};
  v.fieldTables[field] = table;
}
