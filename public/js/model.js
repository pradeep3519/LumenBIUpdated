// ── Model: a Tableau-style relationship canvas ────────────────────────────
// Tables sit as draggable cards on a canvas, linked by connector lines. Click
// a connector to open the join editor: join type (inner / left / right / full)
// and one or more join clauses, so compound keys are supported.
//
// Joins run in the browser over already-fetched tables. That is fine at the row
// counts this tool handles; for very large tables a SQL view is still faster,
// and the SQL Query tab covers that.
let modelCards = [];      // { table, x, y }
let relationships = [];   // { id, fromTable, toTable, clauses:[{fromCol,toCol}], type }
let relSeq = 1;
let selectedRelId = null;
let linkFromCol = null;   // { table, col } — first column clicked while manually linking two tables
let modelZoom = 1;
let selectedTableForProps = null;  // table key, or null
let selectedColumnForProps = null; // { table, col }, or null
let selectedHierId = null;         // hierarchy id, or null (lowest priority in the panel)
// Model-workspace-scoped display metadata — deliberately separate from the
// shared metadataStore the Data/SQL/Report workspaces read from, so editing
// these here can never affect anything outside the Model workspace.
let modelTableMeta = {};   // table key -> { description, hidden }
let modelColumnMeta = {};  // "table.col" -> { format, sortBy, aggregation, hidden, description }
function getModelTableMeta(key) { return modelTableMeta[key] || (modelTableMeta[key] = { description: '', hidden: false }); }
function getModelColumnMeta(table, col) {
  const k = table + '.' + col;
  return modelColumnMeta[k] || (modelColumnMeta[k] = { format: 'general', sortBy: col, aggregation: 'default', hidden: false, description: '' });
}
let hoveredCardTable = null;
const tableCache = {};    // table key -> { rows, numeric, dimensions }
const MODEL_ZOOM_MIN = 0.4, MODEL_ZOOM_MAX = 1.5, MODEL_ZOOM_STEP = 0.1;

// Bridge and aggregate tables are generated in the browser and have no server
// side to re-fetch, so they survive a refresh; everything else must be re-read.
function clearTableCache() {
  Object.keys(tableCache).forEach(k => { if (!bridgeTables[k]) delete tableCache[k]; });
  invalidateModelCache();
  // The DAX bridge remembers which tables it already went and fetched for a
  // measure, so it does not re-request one that is genuinely empty on every
  // cell of a matrix. Dropping the rows has to drop that memory with it, or a
  // refresh would leave every measure over a re-fetchable table blank.
  if (typeof daxClearReported === 'function') daxClearReported();
  if (typeof invalidateDaxModel === 'function') invalidateDaxModel();
}

const JOIN_TYPES = [
  { id:'inner', name:'Inner',      desc:'Only rows that match in both tables.' },
  { id:'left',  name:'Left',       desc:'Every row from the left table; blanks where the right has no match.' },
  { id:'right', name:'Right',      desc:'Every row from the right table; blanks where the left has no match.' },
  { id:'full',  name:'Full outer', desc:'Every row from both tables, matched where possible.' },
];

// Venn diagram for each join type, drawn the way Tableau shows them.
function vennSvg(type, size) {
  const s = size || 26;
  const fill = 'var(--accent)';
  const dim = 'var(--border)';
  const shade = {
    inner: `<path d="M12 4a7 7 0 000 12 7 7 0 000-12z" fill="${fill}"/>`,
    left:  `<circle cx="8" cy="10" r="6" fill="${fill}"/>`,
    right: `<circle cx="16" cy="10" r="6" fill="${fill}"/>`,
    full:  `<circle cx="8" cy="10" r="6" fill="${fill}"/><circle cx="16" cy="10" r="6" fill="${fill}"/>`,
  }[type] || '';
  return `<svg viewBox="0 0 24 20" width="${s}" height="${s * 20 / 24}">
    ${shade}
    <circle cx="8" cy="10" r="6" fill="none" stroke="${dim}" stroke-width="1.2"/>
    <circle cx="16" cy="10" r="6" fill="none" stroke="${dim}" stroke-width="1.2"/>
  </svg>`;
}

async function fetchTableForModel(key) {
  if (tableCache[key] && !tableCache[key].rowsPending) return tableCache[key];
  // Bridge tables are generated in the browser, so there is nothing to fetch.
  if (bridgeTables[key]) return (tableCache[key] = bridgeTables[key]);
  const q = `?table=${encodeURIComponent(key)}`;

  // Fields are metadata — fast regardless of table size. Rows can be
  // thousands of records against a real database and were previously the
  // thing every card sat on "loading…" for, even though the card only
  // needs column NAMES to render. Show the card the moment fields arrive;
  // let the (often much slower) row fetch keep going underneath it.
  const fj = await fetchApi('/api/fields' + q);
  if (!tableCache[key]) {
    tableCache[key] = { rows: [], numeric: fj.numeric || [], dimensions: fj.dimensions || [], rowsPending: true };
    if (typeof renderModelCanvas === 'function' && document.getElementById('modelCanvas')) renderModelCanvas();
  }
  const dj = await fetchApi('/api/data' + q);
  tableCache[key] = { rows: dj.data || [], numeric: fj.numeric || [], dimensions: fj.dimensions || [], truncated: !!dj.truncated, totalRows: dj.totalRows, rowsPending: false };
  if (typeof renderModelCanvas === 'function' && document.getElementById('modelCanvas')) renderModelCanvas();
  return tableCache[key];
}

function modelColumns(key) {
  const t = tableCache[key];
  return t ? [...(t.numeric || []), ...(t.dimensions || [])] : [];
}

// ── Join analysis ─────────────────────────────────────────────────────────
// Reports how well the chosen columns actually overlap. A relationship that
// matches nothing is the commonest modelling mistake and the hardest to notice
// afterwards, because the result is simply empty rather than obviously wrong.
function analyseJoin(leftRows, rightRows, clauses) {
  const keyOf = (row, side) => clauses.map(c => String(row[side === 'l' ? c.fromCol : c.toCol])).join('\u0001');
  const leftKeys  = leftRows.map(r => keyOf(r, 'l'));
  const rightKeys = rightRows.map(r => keyOf(r, 'r'));
  const rightSet = new Set(rightKeys);
  const leftSet  = new Set(leftKeys);
  const matchedLeft  = leftKeys.filter(k => rightSet.has(k)).length;
  const matchedRight = rightKeys.filter(k => leftSet.has(k)).length;

  const count = arr => arr.reduce((m, k) => (m[k] = (m[k] || 0) + 1, m), {});
  const lc = count(leftKeys), rc = count(rightKeys);
  const leftDup  = Object.values(lc).some(c => c > 1);
  const rightDup = Object.values(rc).some(c => c > 1);
  const cardinality = leftDup && rightDup ? 'many-to-many'
    : rightDup ? 'one-to-many'
    : leftDup ? 'many-to-one'
    : 'one-to-one';
  const estimatedRows = leftKeys.reduce((a, k) => a + (rc[k] || 0), 0);

  return {
    leftRows: leftRows.length, rightRows: rightRows.length,
    matchedLeft, matchedRight,
    matchPct: leftRows.length ? (matchedLeft / leftRows.length * 100) : 0,
    rightPct: rightRows.length ? (matchedRight / rightRows.length * 100) : 0,
    distinctLeft: leftSet.size, distinctRight: rightSet.size,
    cardinality, estimatedRows,
  };
}

// Compound keys (several clauses ANDed) and all four join types.
// Right-hand columns are prefixed with their table name when they would
// otherwise collide, so you can always tell which table a field came from.
function joinRows(leftRows, rightRows, clauses, rightTableName, type) {
  const keyOf = (row, side) => clauses.map(c => String(row[side === 'l' ? c.fromCol : c.toCol])).join('\u0001');

  const index = {};
  rightRows.forEach(r => {
    const k = keyOf(r, 'r');
    (index[k] = index[k] || []).push(r);
  });

  const leftCols  = leftRows.length  ? Object.keys(leftRows[0])  : [];
  const rightCols = rightRows.length ? Object.keys(rightRows[0]) : [];
  const joinCols  = new Set(clauses.map(c => c.toCol));
  const clashing  = new Set(rightCols.filter(c => leftCols.includes(c) && !joinCols.has(c)));
  const rightName = c => (clashing.has(c) ? `${rightTableName}.${c}` : c);

  const blankRight = () => {
    const o = {};
    rightCols.forEach(c => { if (!joinCols.has(c)) o[rightName(c)] = null; });
    return o;
  };
  const mergeRight = rr => {
    const o = {};
    rightCols.forEach(c => { if (!joinCols.has(c)) o[rightName(c)] = rr[c]; });
    return o;
  };

  const out = [];
  const usedRightKeys = new Set();

  leftRows.forEach(lr => {
    const k = keyOf(lr, 'l');
    const matches = index[k];
    if (matches && matches.length) {
      usedRightKeys.add(k);
      matches.forEach(rr => out.push({ ...lr, ...mergeRight(rr) }));
    } else if (type === 'left' || type === 'full') {
      out.push({ ...lr, ...blankRight() });
    }
  });

  // Right and full outer also carry through right rows that never matched.
  // Their left-side columns are blank; the join key is filled from the right
  // row so that column still means something.
  if (type === 'right' || type === 'full') {
    Object.entries(index).forEach(([k, rows]) => {
      if (usedRightKeys.has(k)) return;
      rows.forEach(rr => {
        const merged = {};
        leftCols.forEach(c => { merged[c] = null; });
        Object.assign(merged, mergeRight(rr));
        clauses.forEach(c => { merged[c.fromCol] = rr[c.toCol]; });
        out.push(merged);
      });
    });
  }
  return out;
}

// A many-to-many join multiplies rows and inflates every total. The standard
// fix is a bridge (dimension) table holding one row per distinct key, with both
// fact tables joining to it many-to-one instead of to each other. That is what
// this generates: the key values become their own table, and the two joins are
// rewired through it.
function buildBridgeTable(leftRows, leftCol, rightRows, rightCol, name) {
  const values = new Set();
  leftRows.forEach(r => { const v = r[leftCol]; if (v !== null && v !== undefined && v !== '') values.add(String(v)); });
  rightRows.forEach(r => { const v = r[rightCol]; if (v !== null && v !== undefined && v !== '') values.add(String(v)); });
  const sorted = [...values].sort();
  return {
    name,
    keyCol: leftCol,
    rows: sorted.map(v => ({ [leftCol]: v })),
    numeric: [],
    dimensions: [leftCol],
  };
}

// Collapses a table to one row per key: measures summed, dimensions kept only
// where they are constant within the key (otherwise the value would be an
// arbitrary pick and worse than nothing).
function aggregateToKey(table, keyCol, label) {
  const groups = {};
  table.rows.forEach(r => {
    const k = String(r[keyCol]);
    (groups[k] = groups[k] || []).push(r);
  });
  const cols = table.rows.length ? Object.keys(table.rows[0]) : [];
  const dims = cols.filter(c => c !== keyCol && !table.numeric.includes(c));
  const keptDims = dims.filter(d =>
    Object.values(groups).every(rows => new Set(rows.map(r => String(r[d]))).size === 1));

  const rows = Object.entries(groups).map(([k, rs]) => {
    const out = { [keyCol]: k };
    table.numeric.forEach(m => { out[m] = rs.reduce((a, r) => a + (Number(r[m]) || 0), 0); });
    keptDims.forEach(d => { out[d] = rs[0][d]; });
    return out;
  });
  return { name: label, rows, numeric: [...table.numeric], dimensions: [keyCol, ...keptDims], droppedDims: dims.filter(d => !keptDims.includes(d)) };
}

function createBridgeFor(rel) {
  const L = tableCache[rel.fromTable], R = tableCache[rel.toTable];
  if (!L || !R) { showToast('Tables still loading'); return; }
  const clause = rel.clauses[0];
  const bridgeName = clause.fromCol + ' (bridge)';
  if (tableCache[bridgeName]) { showToast('That bridge already exists'); return; }

  const bridge = buildBridgeTable(L.rows, clause.fromCol, R.rows, clause.toCol, bridgeName);
  tableCache[bridgeName] = { rows: bridge.rows, numeric: bridge.numeric, dimensions: bridge.dimensions };
  bridgeTables[bridgeName] = bridge;

  // A bridge alone is not enough here. Power BI keeps each table at its own
  // grain and aggregates separately; this tool flattens everything into one
  // result, so joining a second fact table would still fan the rows out and
  // double the first table's totals. Collapsing that table to one row per key
  // first is what actually keeps the numbers right.
  const aggName = rel.toTable + ' (per ' + clause.toCol + ')';
  const agg = aggregateToKey(R, clause.toCol, aggName);
  tableCache[aggName] = { rows: agg.rows, numeric: agg.numeric, dimensions: agg.dimensions };
  bridgeTables[aggName] = agg;

  const a = modelCards.find(c => c.table === rel.fromTable);
  const b = modelCards.find(c => c.table === rel.toTable);
  const midX = a && b ? Math.round((a.x + b.x) / 2) : 300;
  const midY = a && b ? Math.round((a.y + b.y) / 2) : 300;

  modelCards.push({ table: bridgeName, x: midX, y: midY + 200, isBridge: true });
  // The aggregated table replaces the original on the canvas — keeping both
  // would invite re-joining the un-aggregated one and reintroducing the fan-out.
  modelCards = modelCards.filter(c => c.table !== rel.toTable);
  modelCards.push({ table: aggName, x: b ? b.x : midX + 250, y: b ? b.y : midY, isBridge: true });

  relationships = relationships.filter(r => r.id !== rel.id && r.toTable !== rel.toTable && r.fromTable !== rel.toTable);
  relationships.push({
    id: 'rel' + (relSeq++), fromTable: rel.fromTable, toTable: bridgeName,
    clauses: [{ fromCol: clause.fromCol, toCol: bridge.keyCol }], type: 'left', active: true,
  });
  relationships.push({
    id: 'rel' + (relSeq++), fromTable: bridgeName, toTable: aggName,
    clauses: [{ fromCol: bridge.keyCol, toCol: clause.toCol }], type: 'left', active: true,
  });

  selectedRelId = null;
  renderModelCanvas();
  renderJoinEditor();
  populateTableSelect();
  invalidateAndRefresh();
  const dropped = agg.droppedDims.length
    ? ` ${rel.toTable}'s ${agg.droppedDims.join(', ')} had to be dropped — those vary within a ${clause.toCol}, so no single value is correct at this grain.`
    : '';
  showToast(`Bridge created: ${bridge.rows.length} unique keys, ${rel.toTable} rolled up to one row each.${dropped}`, dropped ? '#f59e0b' : undefined);
}

let bridgeTables = {};

// Applies every relationship in order, starting from the first card.
async function buildModelResultUncached() {
  const activeRels = relationships.filter(r => r.active !== false);
  if (!activeRels.length) return null;
  const base = await fetchTableForModel(activeRels[0].fromTable);
  let rows = base.rows.slice();
  const numeric = new Set(base.numeric);
  const dims = new Set(base.dimensions);
  fieldSource = {};
  Object.keys(base.rows[0] || {}).forEach(c => { fieldSource[c] = activeRels[0].fromTable; });

  for (const rel of activeRels) {
    const right = await fetchTableForModel(rel.toTable);
    const before = rows.length ? Object.keys(rows[0]) : [];
    rows = joinRows(rows, right.rows, rel.clauses, rel.toTable, rel.type);
    const after = rows.length ? Object.keys(rows[0]) : [];
    after.filter(c => !before.includes(c)).forEach(c => {
      const original = c.includes('.') ? c.split('.').slice(1).join('.') : c;
      if (right.numeric.includes(original)) numeric.add(c); else dims.add(c);
      fieldSource[c] = rel.toTable;
    });
  }
  return { rows, numeric: [...numeric], dimensions: [...dims].filter(d => !numeric.has(d)) };
}

// Rebuilding the model replays every join from scratch, and two separate call
// sites want the result on each change. Cache it against the relationship shape
// so a single edit costs one rebuild, not two.
let modelResultCache = { sig: null, result: null };
let modelRebuildTimer = null;

function modelSignature() {
  return JSON.stringify(relationships.map(r => [r.fromTable, r.toTable, r.type, r.clauses, r.active !== false]));
}

async function buildModelResult() {
  const sig = modelSignature();
  if (modelResultCache.sig === sig) return modelResultCache.result;
  const result = await buildModelResultUncached();
  modelResultCache = { sig, result };
  return result;
}

function invalidateModelCache() {
  modelResultCache = { sig: null, result: null };
  // Visuals now join across tables on demand, and those joins are cached
  // against the relationship shape — so editing a relationship has to drop
  // them too, or a visual keeps answering from the old model.
  if (typeof invalidateModelJoins === 'function') invalidateModelJoins();
  if (typeof computeAllVisibleVisuals === 'function') {
    const pivot = document.getElementById('pivotViewWrap');
    if (pivot && pivot.style.display !== 'none') computeAllVisibleVisuals();
  }
  if (typeof renderDashboard === 'function') {
    const dash = document.getElementById('dashboardViewWrap');
    if (dash && dash.style.display !== 'none') renderDashboard();
  }
}

// Dropping several tables in quick succession should cost one rebuild, not one
// per drop.
function invalidateAndRefresh() {
  invalidateModelCache();
  refreshIfCombined();
}

// A combined source is derived from the relationships, so it has to be rebuilt
// whenever they change — otherwise the fields pane shows a stale model.
function refreshIfCombined() {
  if (currentTable !== 'all' && currentTable !== 'model') return;
  clearTimeout(modelRebuildTimer);
  modelRebuildTimer = setTimeout(boot, 250);
}

function relationshipLabel() {
  if (!modelCards.length) return 'Model';
  return modelCards.map(c => c.table).join(' + ');
}

// ── Canvas ────────────────────────────────────────────────────────────────
async function addModelCard(table) {
  if (modelCards.some(c => c.table === table)) { showToast('That table is already on the canvas'); return; }
  const n = modelCards.length;
  modelCards.push({ table, x: 40 + (n % 3) * 250, y: 40 + Math.floor(n / 3) * 190 });
  // Columns must be loaded before a join can be proposed, otherwise there is
  // nothing to match on and the new table lands unlinked.
  try { await fetchTableForModel(table); } catch (e) { renderModelCanvas(); return; }
  if (modelCards.length > 1) {
    const prev = modelCards[modelCards.length - 2].table;
    try { await fetchTableForModel(prev); } catch (e) {}
    autoRelate(prev, table);
  }
  renderModelCanvas();
  renderJoinEditor();
  renderModelTableList();
}

function removeModelCard(table) {
  modelCards = modelCards.filter(c => c.table !== table);
  if (bridgeTables[table]) { delete bridgeTables[table]; delete tableCache[table]; }
  relationships = relationships.filter(r => r.fromTable !== table && r.toTable !== table);
  if (!relationships.some(r => r.id === selectedRelId)) selectedRelId = null;
  renderModelCanvas();
  populateTableSelect();
  invalidateAndRefresh();
}

// A join on a low-cardinality shared column (a country, a status) multiplies the
// row count instead of enriching it. Score the candidates and refuse to create a
// relationship that would explode, rather than freezing the browser later.
const MODEL_ROW_LIMIT = 200000;

function autoRelate(fromTable, toTable) {
  const L = tableCache[fromTable], R = tableCache[toTable];
  if (!L || !R) return;
  const shared = modelColumns(fromTable).filter(c => modelColumns(toTable).includes(c));
  if (!shared.length) return;

  const scored = shared
    .map(col => ({ col, info: analyseJoin(L.rows, R.rows, [{ fromCol: col, toCol: col }]) }))
    .sort((a, b) =>
      (/id$/i.test(b.col) - /id$/i.test(a.col)) ||
      (a.info.estimatedRows - b.info.estimatedRows));

  const best = scored.find(s => s.info.cardinality !== 'many-to-many' &&
                                s.info.estimatedRows <= MODEL_ROW_LIMIT) || null;

  if (!best) {
    const worst = scored[0];
    showToast(`Joining on "${worst.col}" would expand to about ${worst.info.estimatedRows.toLocaleString()} rows — click a column on each card to pick the key yourself`, 'error');
    return;   // the card stays on the canvas, unlinked
  }

  const rel = {
    id: 'rel' + (relSeq++),
    fromTable, toTable,
    clauses: [{ fromCol: best.col, toCol: best.col }],
    type: 'left', active: true,
  };
  relationships.push(rel);
  selectedRelId = rel.id;
  selectedTableForProps = null; selectedColumnForProps = null;
  populateTableSelect();
  invalidateAndRefresh();
}

// Manual join creation: click a column on one table, then a column on
// another, to link them — regardless of whether the names match or
// auto-relate already ran. If a relationship between those two tables
// already exists, this adds a clause to it (composite key) rather than
// creating a duplicate connector.
function handleColumnClick(table, col) {
  if (!linkFromCol) {
    linkFromCol = { table, col };
    renderModelCanvas();
    renderLinkHint();
    return;
  }
  if (linkFromCol.table === table) {
    // Clicking a different column on the SAME table just moves the starting point.
    linkFromCol = linkFromCol.col === col ? null : { table, col };
    renderModelCanvas();
    renderLinkHint();
    return;
  }

  let rel = relationships.find(r =>
    (r.fromTable === linkFromCol.table && r.toTable === table) ||
    (r.fromTable === table && r.toTable === linkFromCol.table));

  if (rel) {
    const clause = rel.fromTable === linkFromCol.table
      ? { fromCol: linkFromCol.col, toCol: col }
      : { fromCol: col, toCol: linkFromCol.col };
    const dupe = rel.clauses.some(c => c.fromCol === clause.fromCol && c.toCol === clause.toCol);
    if (!dupe) rel.clauses.push(clause);
  } else {
    rel = {
      id: 'rel' + (relSeq++),
      fromTable: linkFromCol.table, toTable: table,
      clauses: [{ fromCol: linkFromCol.col, toCol: col }],
      type: 'left', active: true,
    };
    relationships.push(rel);
  }
  selectedRelId = rel.id;
  selectedTableForProps = null; selectedColumnForProps = null;
  linkFromCol = null;
  renderModelCanvas();
  renderJoinEditor();
  renderLinkHint();
  populateTableSelect();
  invalidateAndRefresh();
  showToast('Linked — adjust the join type or add more columns in the panel on the right', 'ok');
}

function cancelLinking() {
  linkFromCol = null;
  renderModelCanvas();
  renderLinkHint();
}

function renderLinkHint() {
  const el = document.getElementById('mdlLinkHint');
  if (!el) return;
  if (!linkFromCol) { el.style.display = 'none'; return; }
  el.style.display = 'flex';
  el.innerHTML = `<span>${icon('link')} Linking from <strong>${escHtml(linkFromCol.table)}.${escHtml(linkFromCol.col)}</strong> — click a column on another table to complete the link.</span>`;
  const btn = document.createElement('button');
  btn.className = 'btn btn-ghost btn-sm';
  btn.textContent = 'Cancel';
  btn.addEventListener('click', cancelLinking);
  el.appendChild(btn);
}

function relCenter(rel) {
  const a = modelCards.find(c => c.table === rel.fromTable);
  const b = modelCards.find(c => c.table === rel.toTable);
  if (!a || !b) return null;
  const CW = 200, CH = 150;
  return {
    x1: a.x + CW, y1: a.y + CH / 2,
    x2: b.x,      y2: b.y + CH / 2,
    mx: (a.x + CW + b.x) / 2,
    my: (a.y + b.y) / 2 + CH / 2,
  };
}

function renderModelCanvas() {
  const canvas = document.getElementById('modelCanvas');
  if (!canvas) return;
  renderLinkHint();
  canvas.innerHTML = '';
  canvas.style.transform = `scale(${modelZoom})`;
  applyModelZoomUI();

  if (!modelCards.length) {
    canvas.innerHTML = `<div class="mdl-canvas-empty">
      <div class="big-icon">${icon('table')}</div>
      <h3>Drag a table here</h3>
      <p>Pick tables from the list on the left. Add a second one and they'll be linked automatically on any column they share \u2014 click the connector to change the join.</p>
    </div>`;
    renderJoinEditor();
    renderModelStatusBar();
    return;
  }

  // A card being hovered highlights its own relationships and dims
  // everything else — the same "trace this table's connections" affordance
  // Power BI's model view gives you.
  const relatesToHovered = rel => hoveredCardTable &&
    (rel.fromTable === hoveredCardTable || rel.toTable === hoveredCardTable);

  // Connectors are drawn on an SVG layer beneath the cards so the lines pass
  // behind them rather than over the top.
  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('class', 'mdl-noodles');
  svg.setAttribute('width', '100%');
  svg.setAttribute('height', '100%');
  relationships.forEach(rel => {
    const p = relCenter(rel);
    if (!p) return;
    const path = document.createElementNS(svgNS, 'path');
    const dx = Math.max(30, Math.abs(p.x2 - p.x1) / 2);
    path.setAttribute('d', `M ${p.x1} ${p.y1} C ${p.x1 + dx} ${p.y1}, ${p.x2 - dx} ${p.y2}, ${p.x2} ${p.y2}`);
    let cls = 'mdl-noodle' + (rel.id === selectedRelId ? ' selected' : '') + (rel.active === false ? ' inactive' : '');
    if (hoveredCardTable) cls += relatesToHovered(rel) ? ' related' : ' dimmed';
    path.setAttribute('class', cls);
    path.dataset.relid = rel.id;
    svg.appendChild(path);
  });
  canvas.appendChild(svg);

  // Cardinality badges ("1" / "*") near each end, the same shorthand
  // Power BI and Tableau both use so you can read a relationship's shape
  // without opening it. Computed from whatever's already cached — no fetch.
  relationships.forEach(rel => {
    const p = relCenter(rel);
    if (!p) return;
    const L = tableCache[rel.fromTable], R = tableCache[rel.toTable];
    if (!L || !R) return;
    const a = analyseJoin(L.rows, R.rows, rel.clauses);
    const fromMany = a.cardinality === 'many-to-many' || a.cardinality === 'many-to-one';
    const toMany = a.cardinality === 'many-to-many' || a.cardinality === 'one-to-many';
    const dimmed = hoveredCardTable && !relatesToHovered(rel);
    [
      { x: p.x1 + 16, y: p.y1, label: fromMany ? '*' : '1' },
      { x: p.x2 - 16, y: p.y2, label: toMany ? '*' : '1' },
    ].forEach(end => {
      const b = document.createElement('div');
      b.className = 'mdl-card-badge' + (dimmed ? ' dimmed' : '');
      b.dataset.relid = rel.id;
      b.style.left = (end.x - 10) + 'px';
      b.style.top = (end.y - 10) + 'px';
      b.textContent = end.label;
      canvas.appendChild(b);
    });
  });

  // Join-type badge sits on the connector, as it does in Tableau
  relationships.forEach(rel => {
    const p = relCenter(rel);
    if (!p) return;
    const badge = document.createElement('div');
    let cls = 'mdl-join-badge' + (rel.id === selectedRelId ? ' selected' : '') + (rel.active === false ? ' inactive' : '');
    if (hoveredCardTable && !relatesToHovered(rel)) cls += ' dimmed';
    badge.className = cls;
    badge.dataset.relid = rel.id;
    badge.style.left = (p.mx - 18) + 'px';
    badge.style.top = (p.my - 14) + 'px';
    badge.innerHTML = vennSvg(rel.type, 24);
    badge.title = JOIN_TYPES.find(j => j.id === rel.type).name + ' join \u2014 click to edit';
    badge.addEventListener('click', e => {
      e.stopPropagation();
      selectedRelId = rel.id;
      selectedTableForProps = null; selectedColumnForProps = null;
      renderModelCanvas();
      renderJoinEditor();
    });
    canvas.appendChild(badge);
  });

  modelCards.forEach(card => canvas.appendChild(buildModelCard(card)));

  // Grow the canvas so dragging a card to the edge does not clip it
  const maxX = Math.max(...modelCards.map(c => c.x)) + 260;
  const maxY = Math.max(...modelCards.map(c => c.y)) + 210;
  canvas.style.minWidth = maxX + 'px';
  canvas.style.minHeight = maxY + 'px';

  renderModelStatusBar();
}

function buildModelCard(card) {
  const el = document.createElement('div');
  let cls = 'mdl-card2' + (card.isBridge ? ' bridge' : '') + (selectedTableForProps === card.table ? ' props-selected' : '');
  if (hoveredCardTable) cls += hoveredCardTable === card.table ? ' hovered' : ' dimmed';
  el.className = cls;
  el.style.left = card.x + 'px';
  el.style.top = card.y + 'px';
  el.dataset.table = card.table;
  el.addEventListener('mouseenter', () => applyModelHover(card.table));
  el.addEventListener('mouseleave', () => applyModelHover(null));

  const head = document.createElement('div');
  head.className = 'mdl-card2-head';
  const name = document.createElement('span');
  name.className = 'mdl-card2-name';
  name.textContent = mdlName(card.table);
  name.title = `${card.table} \u2014 click for table properties`;
  name.addEventListener('mousedown', e => e.stopPropagation());
  name.addEventListener('click', e => {
    e.stopPropagation();
    selectedTableForProps = card.table; selectedColumnForProps = null; selectedRelId = null;
    renderModelCanvas();
    renderJoinEditor();
  });
  if (card.isBridge) name.title += ' \u2014 generated bridge table (one row per distinct key)';
  const meta = tableCache[card.table];
  const rows = document.createElement('span');
  rows.className = 'mdl-card2-rows';
  rows.textContent = meta && !meta.rowsPending ? meta.rows.length.toLocaleString() : '…';
  const del = document.createElement('span');
  del.className = 'mdl-card2-del';
  del.innerHTML = icon('x', { size: 13 });
  del.title = 'Remove from model';
  del.addEventListener('mousedown', e => e.stopPropagation());
  del.addEventListener('click', e => { e.stopPropagation(); removeModelCard(card.table); });
  head.appendChild(name); head.appendChild(rows); head.appendChild(del);

  const body = document.createElement('div');
  body.className = 'mdl-card2-body';
  const joinCols = new Set();
  relationships.forEach(r => {
    if (r.fromTable === card.table) r.clauses.forEach(c => joinCols.add(c.fromCol));
    if (r.toTable === card.table) r.clauses.forEach(c => joinCols.add(c.toCol));
  });
  const cols = modelColumns(card.table);
  if (!cols.length) {
    const d = document.createElement('div');
    d.textContent = 'loading…';
    body.appendChild(d);
  }
  cols.forEach(c => {
    const d = document.createElement('div');
    const isNum = meta && meta.numeric.includes(c);
    const isLinking = linkFromCol && linkFromCol.table === card.table && linkFromCol.col === c;
    const isColSelected = selectedColumnForProps && selectedColumnForProps.table === card.table && selectedColumnForProps.col === c;
    d.className = (isLinking ? 'linking-from ' : '') + (isColSelected ? 'col-props-selected ' : '') + (joinCols.has(c) ? 'keycol' : (isNum ? 'numcol' : ''));
    // The key marker is the registry icon, not an emoji (see CLAUDE.md).
    // Type icons are Report's (rptFieldKind), so a field looks the same in
    // Fields and here. Asked only once the rows are in: a kind worked out
    // from no rows would be cached as text for good.
    const kind = joinCols.has(c) ? 'key'
      : (meta && !meta.rowsPending && typeof rptFieldKind === 'function') ? rptFieldKind(c, card.table, isNum, false)
      : (isNum ? 'number' : 'text');
    d.dataset.kind = kind;
    const ic = kind === 'key' ? icon('key', { size: 12 })
      : (typeof rptKindIconHtml === 'function' ? rptKindIconHtml(kind) : icon(isNum ? 'sigma' : 'type', { size: 12 }));
    d.innerHTML = `<span class="mdl-col-ic">${ic}</span><span class="mdl-col-nm">${escHtml(c)}</span>`;
    d.title = 'Click to link this column to a column on another table \u2014 right-click for column properties';
    d.addEventListener('click', e => { e.stopPropagation(); handleColumnClick(card.table, c); });
    d.addEventListener('contextmenu', e => {
      e.preventDefault(); e.stopPropagation();
      selectedColumnForProps = { table: card.table, col: c }; selectedTableForProps = null; selectedRelId = null;
      renderModelCanvas();
      renderJoinEditor();
    });
    body.appendChild(d);
  });

  el.appendChild(head);
  el.appendChild(body);

  // Drag the card by its header to reposition it on the canvas.
  head.addEventListener('mousedown', e => {
    e.preventDefault();
    const startX = e.clientX, startY = e.clientY;
    const originX = card.x, originY = card.y;
    el.classList.add('dragging');
    const move = ev => {
      card.x = Math.max(0, originX + (ev.clientX - startX));
      card.y = Math.max(0, originY + (ev.clientY - startY));
      el.style.left = card.x + 'px';
      el.style.top = card.y + 'px';
      // Redraw only the connectors while dragging, so the line follows the card
      // without rebuilding every card on each mouse move.
      updateNoodles();
    };
    const up = () => {
      el.classList.remove('dragging');
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      renderModelCanvas();
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  });

  return el;
}

function updateNoodles() {
  const canvas = document.getElementById('modelCanvas');
  if (!canvas) return;
  const svg = canvas.querySelector('.mdl-noodles');
  const joinBadges = canvas.querySelectorAll('.mdl-join-badge');
  const cardBadges = canvas.querySelectorAll('.mdl-card-badge');
  if (!svg) return;
  const paths = svg.querySelectorAll('.mdl-noodle');
  relationships.forEach((rel, i) => {
    const p = relCenter(rel);
    if (!p || !paths[i]) return;
    const dx = Math.max(30, Math.abs(p.x2 - p.x1) / 2);
    paths[i].setAttribute('d', `M ${p.x1} ${p.y1} C ${p.x1 + dx} ${p.y1}, ${p.x2 - dx} ${p.y2}, ${p.x2} ${p.y2}`);
    if (joinBadges[i]) {
      joinBadges[i].style.left = (p.mx - 18) + 'px';
      joinBadges[i].style.top = (p.my - 14) + 'px';
    }
    const from = cardBadges[i * 2], to = cardBadges[i * 2 + 1];
    if (from) { from.style.left = (p.x1 + 16 - 10) + 'px'; from.style.top = (p.y1 - 10) + 'px'; }
    if (to)   { to.style.left   = (p.x2 - 16 - 10) + 'px'; to.style.top   = (p.y2 - 10) + 'px'; }
  });
}

// Lightweight hover feedback — toggles classes on already-rendered elements
// instead of rebuilding the canvas, so hovering a card doesn't flicker the
// element the mouse is sitting on.
function applyModelHover(table) {
  hoveredCardTable = table;
  const canvas = document.getElementById('modelCanvas');
  if (!canvas) return;
  canvas.querySelectorAll('.mdl-card2').forEach(el => {
    el.classList.toggle('hovered', !!table && el.dataset.table === table);
    el.classList.toggle('dimmed', !!table && el.dataset.table !== table);
  });
  canvas.querySelectorAll('[data-relid]').forEach(el => {
    const rel = relationships.find(r => r.id === el.dataset.relid);
    if (!rel) return;
    const related = !!table && (rel.fromTable === table || rel.toTable === table);
    const notRelated = !!table && !related;
    if (el.classList.contains('mdl-noodle')) {
      el.classList.toggle('related', related);
      el.classList.toggle('dimmed', notRelated);
    } else {
      el.classList.toggle('dimmed', notRelated);
    }
  });
}

// ── New Relationship / Validate ──────────────────────────────────────────
// New Relationship: the existing "click a column, then click another" is
// precise-but-undiscoverable — this gives the same result through two
// dropdowns instead of needing to land a click exactly on a column.
function startNewRelationshipFlow() {
  if (modelCards.length < 2) { showToast('Add at least two tables to the canvas first'); return; }
  const tables = modelCards.map(c => c.table);
  const modal = document.createElement('div');
  modal.className = 'modal-bg';
  modal.style.display = 'flex';
  modal.innerHTML = `<div class="modal" style="width:360px;">
    <h3 style="margin-bottom:12px;">New relationship</h3>
    <div class="rpt-props-label">From table / column</div>
    <div style="display:flex;gap:6px;margin-bottom:10px;">
      <select class="chart-type-select" id="nrFromTable" style="flex:1;">${tables.map(t => `<option value="${escAttr(t)}">${escHtml(mdlName(t))}</option>`).join('')}</select>
      <select class="chart-type-select" id="nrFromCol" style="flex:1;"></select>
    </div>
    <div class="rpt-props-label">To table / column</div>
    <div style="display:flex;gap:6px;margin-bottom:16px;">
      <select class="chart-type-select" id="nrToTable" style="flex:1;">${tables.map(t => `<option value="${escAttr(t)}" ${t === tables[1] ? 'selected' : ''}>${escHtml(mdlName(t))}</option>`).join('')}</select>
      <select class="chart-type-select" id="nrToCol" style="flex:1;"></select>
    </div>
    <div style="display:flex;gap:8px;justify-content:flex-end;">
      <button class="btn btn-ghost btn-sm" id="nrCancel">Cancel</button>
      <button class="btn btn-primary btn-sm" id="nrCreate">Create</button>
    </div>
  </div>`;
  document.body.appendChild(modal);
  const fromTableSel = modal.querySelector('#nrFromTable'), fromColSel = modal.querySelector('#nrFromCol');
  const toTableSel = modal.querySelector('#nrToTable'), toColSel = modal.querySelector('#nrToCol');
  const refreshCols = (tableSel, colSel) => {
    const cols = modelColumns(tableSel.value);
    colSel.innerHTML = cols.map(c => `<option value="${escAttr(c)}">${escHtml(c)}</option>`).join('');
  };
  refreshCols(fromTableSel, fromColSel); refreshCols(toTableSel, toColSel);
  fromTableSel.addEventListener('change', () => refreshCols(fromTableSel, fromColSel));
  toTableSel.addEventListener('change', () => refreshCols(toTableSel, toColSel));
  const close = () => modal.remove();
  modal.querySelector('#nrCancel').addEventListener('click', close);
  modal.addEventListener('click', e => { if (e.target === modal) close(); });
  modal.querySelector('#nrCreate').addEventListener('click', () => {
    if (!fromColSel.value || !toColSel.value) { showToast('Pick a column on each side'); return; }
    relationships.push({
      id: 'rel' + (relSeq++), fromTable: fromTableSel.value, toTable: toTableSel.value,
      clauses: [{ fromCol: fromColSel.value, toCol: toColSel.value }], type: 'left', active: true,
    });
    selectedRelId = relationships[relationships.length - 1].id;
    selectedTableForProps = null; selectedColumnForProps = null;
    close();
    renderModelCanvas(); renderJoinEditor(); populateTableSelect(); invalidateAndRefresh();
  });
}

// Validate: real checks against the current model, not a decorative
// button. Reuses analyseJoin (already computes match% and cardinality)
// rather than a second estimation path.
async function validateModel() {
  if (!modelCards.length) { showToast('Add tables to the model first'); return; }
  const issues = [];
  const connected = new Set();
  for (const rel of relationships) {
    if (rel.active === false) continue;
    connected.add(rel.fromTable); connected.add(rel.toTable);
    try {
      const L = await fetchTableForModel(rel.fromTable), R = await fetchTableForModel(rel.toTable);
      const a = analyseJoin(L.rows, R.rows, rel.clauses);
      if (a.matchPct === 0) {
        issues.push({ level: 'error', text: `${mdlName(rel.fromTable)} \u2194 ${mdlName(rel.toTable)}: nothing matches on ${rel.clauses.map(c => c.fromCol).join(', ')}.` });
      } else if (a.cardinality === 'many-to-many') {
        issues.push({ level: 'warn', text: `${mdlName(rel.fromTable)} \u2194 ${mdlName(rel.toTable)}: many-to-many \u2014 consider a bridge table.` });
      }
    } catch (e) {
      issues.push({ level: 'error', text: `${mdlName(rel.fromTable)} \u2194 ${mdlName(rel.toTable)}: could not check \u2014 ${e.message}` });
    }
  }
  modelCards.forEach(c => {
    if (!c.isBridge && !connected.has(c.table) && modelCards.length > 1) {
      issues.push({ level: 'warn', text: `${mdlName(c.table)} isn't connected to anything else on the canvas.` });
    }
  });
  // Ambiguous path: two tables reachable from each other via more than one
  // route of active relationships — Power BI flags exactly this shape.
  const adj = {};
  relationships.filter(r => r.active !== false).forEach(r => {
    (adj[r.fromTable] ||= []).push(r.toTable);
    (adj[r.toTable] ||= []).push(r.fromTable);
  });
  Object.keys(adj).forEach(start => {
    Object.keys(adj).forEach(end => {
      if (start >= end) return;
      let pathCount = 0;
      const seen = new Set([start]);
      const stack = [[start]];
      while (stack.length) {
        const path = stack.pop();
        const last = path[path.length - 1];
        if (last === end && path.length > 1) { pathCount++; continue; }
        (adj[last] || []).forEach(n => { if (!path.includes(n)) stack.push([...path, n]); });
      }
      if (pathCount > 1) issues.push({ level: 'warn', text: `More than one path connects ${mdlName(start)} and ${mdlName(end)} \u2014 aggregations through them may be ambiguous.` });
    });
  });

  selectedRelId = null; selectedTableForProps = null; selectedColumnForProps = null; selectedHierId = null;
  renderModelCanvas();
  renderValidationResults(issues);
}

function renderValidationResults(issues) {
  const host = document.getElementById('joinEditor');
  if (!host) return;
  if (!issues.length) { host.innerHTML = '<div class="mdl-editor-empty">No issues found. Every active relationship matches, and nothing looks ambiguous or disconnected.</div>'; return; }
  const errors = issues.filter(i => i.level === 'error').length;
  const warns = issues.filter(i => i.level === 'warn').length;
  let html = `<div class="rpt-props-label">Validation</div>
    <div class="model-hint" style="margin:0 0 10px;">${errors} issue${errors === 1 ? '' : 's'}, ${warns} warning${warns === 1 ? '' : 's'}.</div>`;
  issues.forEach(i => {
    html += `<div class="join-warn" style="${i.level === 'error' ? 'border-color:var(--danger);background:color-mix(in oklab,var(--danger) 8%,transparent);' : ''}margin-bottom:8px;">${escHtml(i.text)}</div>`;
  });
  host.innerHTML = html;
}


function renderTablePropertiesPanel(host) {
  const key = selectedTableForProps;
  const card = modelCards.find(c => c.table === key);
  if (!card) { selectedTableForProps = null; host.innerHTML = ''; return; }
  const meta = getModelTableMeta(key);
  const cache = tableCache[key];
  const storageMode = card.isBridge ? 'Generated (bridge table)'
    : key.startsWith('sql:') ? 'SQL Server (live query)'
    : key.startsWith('upload:') ? 'Uploaded file'
    : 'Sample data';

  host.innerHTML = `
    <div class="rpt-props-label">Table</div>
    <div style="font-size:13px;font-weight:600;margin-bottom:2px;">${escHtml(mdlName(key))}</div>
    <div style="font-size:11px;color:var(--muted);margin-bottom:12px;font-family:var(--font-mono);">${escHtml(key)}</div>

    <div class="rpt-props-section">
      <div class="rpt-props-label">Description</div>
      <textarea class="field-search" id="mdlTableDesc" rows="3" style="width:100%;resize:vertical;" placeholder="What this table is, for anyone else opening this model…">${escHtml(meta.description)}</textarea>
    </div>
    <div class="rpt-props-section">
      <div class="rpt-props-label">Storage mode</div>
      <div class="model-hint" style="margin:0;">${escHtml(storageMode)}${cache && !cache.rowsPending ? ` \u00b7 ${cache.rows.length.toLocaleString()} rows` : ''}</div>
    </div>
    <div class="rpt-props-section">
      <label style="display:flex;align-items:center;gap:7px;font-size:12px;cursor:pointer;">
        <input type="checkbox" id="mdlTableHidden" ${meta.hidden ? 'checked' : ''}/> Hidden
      </label>
      <div class="model-hint" style="margin:4px 0 0;">Marks the table as hidden in this model's own notes. (Report field lists aren't filtered by this yet — that integration is a Report-workspace change, out of scope this phase.)</div>
    </div>`;

  document.getElementById('mdlTableDesc').addEventListener('input', e => { meta.description = e.target.value; });
  document.getElementById('mdlTableHidden').addEventListener('change', e => { meta.hidden = e.target.checked; renderModelCanvas(); });
}

function renderColumnPropertiesPanel(host) {
  const sel = selectedColumnForProps;
  const cache = tableCache[sel.table];
  if (!cache) { selectedColumnForProps = null; host.innerHTML = ''; return; }
  const isNumeric = cache.numeric.includes(sel.col);
  const meta = getModelColumnMeta(sel.table, sel.col);
  const usedInJoin = relationships.some(r =>
    (r.fromTable === sel.table && r.clauses.some(c => c.fromCol === sel.col)) ||
    (r.toTable === sel.table && r.clauses.some(c => c.toCol === sel.col)));
  const allCols = modelColumns(sel.table);

  host.innerHTML = `
    <div class="rpt-props-label">Column</div>
    <div style="font-size:13px;font-weight:600;margin-bottom:2px;font-family:var(--font-mono);">${escHtml(sel.col)}</div>
    <div class="model-hint" style="margin:0 0 12px;">${escHtml(mdlName(sel.table))}${usedInJoin ? ' \u00b7 ' + icon('key', { size: 11 }) + ' used as a relationship key' : ''}</div>

    <div class="rpt-props-section">
      <div class="rpt-props-label">Data type</div>
      <div class="model-hint" style="margin:0;">${isNumeric ? 'Numeric' : 'Text / Dimension'}</div>
    </div>
    <div class="rpt-props-section">
      <div class="rpt-props-label">Format</div>
      <select class="chart-type-select" id="mdlColFormat" style="width:100%;">
        ${['general', 'number', 'currency', 'percent', 'date'].map(f => `<option value="${f}" ${meta.format === f ? 'selected' : ''}>${f}</option>`).join('')}
      </select>
    </div>
    <div class="rpt-props-section">
      <div class="rpt-props-label">Sort by column</div>
      <select class="chart-type-select" id="mdlColSortBy" style="width:100%;">
        ${allCols.map(c => `<option value="${escAttr(c)}" ${meta.sortBy === c ? 'selected' : ''}>${escHtml(c)}</option>`).join('')}
      </select>
    </div>
    ${isNumeric ? `<div class="rpt-props-section">
      <div class="rpt-props-label">Default summarization</div>
      <select class="chart-type-select" id="mdlColAgg" style="width:100%;">
        ${['default', 'sum', 'avg', 'min', 'max', 'count'].map(a => `<option value="${a}" ${meta.aggregation === a ? 'selected' : ''}>${a}</option>`).join('')}
      </select>
    </div>` : ''}
    <div class="rpt-props-section">
      <label style="display:flex;align-items:center;gap:7px;font-size:12px;cursor:pointer;">
        <input type="checkbox" id="mdlColHidden" ${meta.hidden ? 'checked' : ''}/> Hidden
      </label>
    </div>
    <div class="rpt-props-section">
      <div class="rpt-props-label">Description</div>
      <textarea class="field-search" id="mdlColDesc" rows="3" style="width:100%;resize:vertical;">${escHtml(meta.description)}</textarea>
    </div>`;

  document.getElementById('mdlColFormat').addEventListener('change', e => { meta.format = e.target.value; });
  document.getElementById('mdlColSortBy').addEventListener('change', e => { meta.sortBy = e.target.value; });
  const aggSel = document.getElementById('mdlColAgg');
  if (aggSel) aggSel.addEventListener('change', e => { meta.aggregation = e.target.value; });
  document.getElementById('mdlColHidden').addEventListener('change', e => { meta.hidden = e.target.checked; renderModelCanvas(); });
  document.getElementById('mdlColDesc').addEventListener('input', e => { meta.description = e.target.value; });
}


function renderJoinEditor() {
  const host = document.getElementById('joinEditor');
  if (!host) return;
  const rel = relationships.find(r => r.id === selectedRelId);
  if (!rel) {
    if (selectedColumnForProps) { renderColumnPropertiesPanel(host); return; }
    if (selectedTableForProps) { renderTablePropertiesPanel(host); return; }
    if (selectedHierId && modelHierarchies.some(h => h.id === selectedHierId)) { renderHierarchyPropertiesPanel(host); return; }
    // mdl-editor-idle marks "nothing to show". Below 1280px that is what
    // lets the panel get out of the canvas's way (watchPropertiesDrawer).
    host.innerHTML = modelCards.length
      ? '<div class="mdl-editor-empty mdl-editor-idle">Select a table, column, or connector to see its properties.</div>'
      : '<div class="mdl-editor-empty mdl-editor-idle">Add tables from the Model Explorer, then select a table, column, or connector to see its properties.</div>';
    return;
  }

  host.innerHTML = '';

  const head = document.createElement('div');
  head.className = 'join-head';
  head.innerHTML = `<span class="rel-tbl">${escHtml(mdlName(rel.fromTable))}</span>
    <span class="rel-arrow">\u2194</span>
    <span class="rel-tbl">${escHtml(mdlName(rel.toTable))}</span>`;
  const activeToggle = document.createElement('button');
  activeToggle.className = 'btn btn-ghost btn-sm';
  const isActive = rel.active !== false;
  activeToggle.textContent = isActive ? 'Active' : 'Inactive';
  activeToggle.title = isActive
    ? 'This relationship is used when the model is combined. Click to deactivate it without deleting it.'
    : 'This relationship exists but is not used when the model is combined. Click to reactivate it.';
  activeToggle.style.color = isActive ? 'var(--success)' : 'var(--muted)';
  activeToggle.addEventListener('click', () => {
    rel.active = !isActive;
    invalidateModelCache();
    renderModelCanvas(); renderJoinEditor(); refreshIfCombined();
  });
  head.appendChild(activeToggle);
  const rm = document.createElement('button');
  rm.className = 'btn btn-ghost btn-sm';
  rm.textContent = 'Remove join';
  rm.style.marginLeft = 'auto';
  rm.addEventListener('click', () => {
    relationships = relationships.filter(r => r.id !== rel.id);
    selectedRelId = null;
    renderModelCanvas(); renderJoinEditor(); populateTableSelect(); invalidateAndRefresh();
  });
  head.appendChild(rm);
  host.appendChild(head);

  // Join type — Venn icons, as Tableau presents them
  const typeRow = document.createElement('div');
  typeRow.className = 'join-types';
  JOIN_TYPES.forEach(j => {
    const b = document.createElement('div');
    b.className = 'join-type' + (rel.type === j.id ? ' active' : '');
    b.dataset.join = j.id;
    b.title = j.desc;
    b.innerHTML = vennSvg(j.id, 30) + `<span>${j.name}</span>`;
    b.addEventListener('click', () => {
      rel.type = j.id;
      invalidateModelCache();
      renderModelCanvas(); renderJoinEditor(); refreshJoinDiagnostics(); refreshIfCombined();
    });
    typeRow.appendChild(b);
  });
  host.appendChild(typeRow);

  // Join clauses — several are ANDed together, which is how compound keys work
  const clauseWrap = document.createElement('div');
  clauseWrap.className = 'join-clauses';
  const hdr = document.createElement('div');
  hdr.className = 'join-clause-hdr';
  hdr.innerHTML = `<span>${escHtml(mdlName(rel.fromTable))}</span><span></span><span>${escHtml(mdlName(rel.toTable))}</span><span></span>`;
  clauseWrap.appendChild(hdr);

  rel.clauses.forEach((cl, i) => {
    const row = document.createElement('div');
    row.className = 'join-clause';

    const left = document.createElement('select');
    modelColumns(rel.fromTable).forEach(c => {
      const o = document.createElement('option'); o.value = c; o.textContent = c;
      if (cl.fromCol === c) o.selected = true;
      left.appendChild(o);
    });
    left.addEventListener('change', () => { cl.fromCol = left.value; invalidateModelCache(); refreshJoinDiagnostics(); renderModelCanvas(); refreshIfCombined(); });

    const eq = document.createElement('span');
    eq.className = 'join-eq';
    eq.textContent = '=';

    const right = document.createElement('select');
    modelColumns(rel.toTable).forEach(c => {
      const o = document.createElement('option'); o.value = c; o.textContent = c;
      if (cl.toCol === c) o.selected = true;
      right.appendChild(o);
    });
    right.addEventListener('change', () => { cl.toCol = right.value; invalidateModelCache(); refreshJoinDiagnostics(); renderModelCanvas(); refreshIfCombined(); });

    const del = document.createElement('span');
    del.className = 'join-clause-del';
    del.textContent = '\u00d7';
    if (rel.clauses.length === 1) {
      del.style.visibility = 'hidden';   // a join needs at least one clause
    } else {
      del.addEventListener('click', () => {
        rel.clauses.splice(i, 1);
        renderJoinEditor(); refreshJoinDiagnostics(); renderModelCanvas();
      });
    }

    row.appendChild(left); row.appendChild(eq); row.appendChild(right); row.appendChild(del);
    clauseWrap.appendChild(row);
  });

  const addCl = document.createElement('button');
  addCl.className = 'btn btn-ghost btn-sm';
  addCl.id = 'addClauseBtn';
  addCl.textContent = '+ Add join clause';
  addCl.style.marginTop = '6px';
  addCl.addEventListener('click', () => {
    const a = modelColumns(rel.fromTable), b = modelColumns(rel.toTable);
    rel.clauses.push({ fromCol: a[0], toCol: b[0] });
    renderJoinEditor(); refreshJoinDiagnostics(); renderModelCanvas();
  });
  clauseWrap.appendChild(addCl);
  host.appendChild(clauseWrap);

  const diag = document.createElement('div');
  diag.id = 'joinDiagnostics';
  diag.className = 'join-diag';
  host.appendChild(diag);

  refreshJoinDiagnostics();
}

// Diagnostics plus a live preview of the combined result.
async function refreshJoinDiagnostics() {
  const diag = document.getElementById('joinDiagnostics');
  const rel = relationships.find(r => r.id === selectedRelId);
  if (diag && rel) {
    try {
      const [L, R] = await Promise.all([fetchTableForModel(rel.fromTable), fetchTableForModel(rel.toTable)]);
      const a = analyseJoin(L.rows, R.rows, rel.clauses);
      const pct = a.matchPct.toFixed(0);
      let cls = 'rel-badge', advice;
      if (a.matchPct === 0) {
        cls = 'rel-badge bad';
        advice = 'Nothing matches on these columns. Check you have picked the right key \u2014 differences in case or trailing spaces will also prevent a match.';
      } else if (a.matchPct < 60) {
        cls = 'rel-badge warn';
        advice = `Only ${pct}% of ${mdlName(rel.fromTable)} rows find a match. A left join keeps the rest with blanks; an inner join drops them.`;
      } else {
        advice = `${pct}% of ${mdlName(rel.fromTable)} rows match. This looks like a sound key.`;
      }
      let warn = '';
      if (a.cardinality === 'many-to-many') {
        warn = `<div class="join-warn">
          <strong>Many-to-many.</strong> The key repeats on both sides, so this join multiplies rows
          (about ${a.estimatedRows.toLocaleString()} from ${a.leftRows.toLocaleString()}) and every total will be inflated.
          <div style="margin-top:7px;">The usual fix is a bridge table: one row per distinct key, with both tables
          joining to it many-to-one instead of to each other.</div>
          <button class="btn btn-warning btn-sm" id="makeBridgeBtn" style="margin-top:8px;">Create bridge table</button>
        </div>`;
      }
      diag.innerHTML = `<div class="join-badges">
          <span class="${cls}">${pct}% matched</span>
          <span class="rel-badge">${a.cardinality}</span>
          <span class="rel-badge">${a.distinctLeft} \u2194 ${a.distinctRight} keys</span>
        </div><div class="model-hint">${escHtml(advice)}</div>${warn}`;
      const bridgeBtn = document.getElementById('makeBridgeBtn');
      if (bridgeBtn) bridgeBtn.addEventListener('click', () => createBridgeFor(rel));
    } catch (e) {
      diag.innerHTML = `<div class="q-error">${escHtml(e.message)}</div>`;
    }
  }
  renderModelStatusBar();
}

// Bottom status bar — where "N tables, M relationships, available as X"
// lives now instead of a bulky results preview eating canvas space.
function renderModelStatusBar() {
  const bar = document.getElementById('mdlStatusBar');
  if (!bar) return;
  if (!modelCards.length) { bar.innerHTML = ''; return; }
  const tableWord = modelCards.length === 1 ? 'table' : 'tables';
  const relWord = relationships.length === 1 ? 'relationship' : 'relationships';
  bar.innerHTML = `<span><strong>${modelCards.length}</strong> ${tableWord}</span>
    <span><strong>${relationships.length}</strong> ${relWord}</span>
    ${relationships.length
      ? '<span>Visuals can use fields from any related tables — no combined table needed</span>'
      : '<span>Relate two tables and a visual can use fields from both</span>'}`;
}

// ── Model Explorer ─────────────────────────────────────────────────────
// Tables + the four organizational concepts a real semantic model has
// alongside them. Hierarchies/Parameters/Roles are genuinely new here —
// each gets a real, working data model and CRUD (create/rename/delete),
// consistent with "create the UI structure, don't fake functionality."
// What each does NOT do: Hierarchies aren't wired into the Report
// workspace's field wells (out of scope this phase — Report is untouched);
// Parameters aren't substituted into calc/measure expressions (that would
// mean touching the shared expression engine, explicitly out of scope:
// "do not implement a new DAX engine"); Roles store a filter definition
// but nothing enforces it against a logged-in user yet. All three are
// honest gaps, not silent ones — noted here and in the phase report.
let modelHierarchies = []; // { id, name, table, columns: [...] }
let modelParameters = [];  // { id, name, value, description }
let modelRoles = [];       // { id, name, table, field, values: [...] }
let modelHierSeq = 1, modelParamSeq = 1, modelRoleSeq = 1;
let explorerCollapsed = { tables: false, measures: true, hierarchies: true, parameters: true, roles: true };
let explorerSearch = '';

function renderModelTableList() { renderModelExplorer(); }

function renderModelExplorer() {
  const host = document.getElementById('mdlExplorerSections');
  if (!host) return;
  const q = explorerSearch.toLowerCase();
  host.innerHTML = '';
  host.appendChild(explorerSection('tables', 'Tables', availableTables.length, buildTablesSection(q)));
  host.appendChild(explorerSection('measures', 'Measures', (typeof measures !== 'undefined' ? measures.length : 0), buildMeasuresSection(q), () => openMeasureModal()));
  host.appendChild(explorerSection('hierarchies', 'Hierarchies', modelHierarchies.length, buildHierarchiesSection(q), () => addModelHierarchy()));
  host.appendChild(explorerSection('parameters', 'Parameters', modelParameters.length, buildParametersSection(q), () => addModelParameter()));
  host.appendChild(explorerSection('roles', 'Roles', modelRoles.length, buildRolesSection(q), () => addModelRole()));
}

function explorerSection(key, label, count, bodyEl, onAdd) {
  const section = document.createElement('div');
  section.className = 'mdl-explorer-section' + (explorerCollapsed[key] && !explorerSearch ? ' collapsed' : '');
  const head = document.createElement('div');
  head.className = 'mdl-explorer-head';
  head.innerHTML = `<svg class="chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><polyline points="6 9 12 15 18 9"/></svg>
    <span>${escHtml(label)}</span><span class="mdl-explorer-count">${count}</span>`;
  head.addEventListener('click', () => { explorerCollapsed[key] = !explorerCollapsed[key]; renderModelExplorer(); });
  if (onAdd) {
    const add = document.createElement('span');
    add.className = 'mdl-explorer-add-btn';
    add.textContent = '+';
    add.title = 'New ' + label.replace(/s$/, '').toLowerCase();
    add.addEventListener('click', e => { e.stopPropagation(); onAdd(); });
    head.appendChild(add);
  }
  section.appendChild(head);
  section.appendChild(bodyEl);
  return section;
}

// What a table is called on screen. Keys (sample:FundPerformance) are the
// stored identity and never change; people see the same name DAX uses, so a
// table reads the same on the canvas as it does in a formula. daxTableNames()
// also settles two tables wanting the same label.
function mdlName(key) {
  if (typeof daxTableNames === 'function') {
    const n = daxTableNames().byKey[key];
    if (n) return n;
  }
  const t = (typeof availableTables !== 'undefined' ? availableTables : []).find(x => x.key === key);
  return (t && t.label) || String(key || '');
}

function buildTablesSection(q) {
  const body = document.createElement('div');
  body.className = 'mdl-explorer-body';
  body.id = 'modelTableList';
  const filtered = availableTables.filter(t => t.key.toLowerCase().includes(q) || mdlName(t.key).toLowerCase().includes(q));
  if (!filtered.length) { body.innerHTML = `<div class="mdl-explorer-empty">${availableTables.length ? 'No match.' : 'No tables available.'}</div>`; return body; }
  filtered.forEach(t => {
    const item = document.createElement('div');
    item.className = 'mdl-tbl-item' + (modelCards.some(c => c.table === t.key) ? ' used' : '');
    item.draggable = true;
    item.title = t.key;
    item.innerHTML = `<span class="mdl-tbl-name">${escHtml(mdlName(t.key))}</span><span class="mdl-tbl-rows">${t.rowCount}</span>`;
    item.addEventListener('click', () => addModelCard(t.key));
    item.addEventListener('dragstart', e => { e.dataTransfer.setData('text/plain', 'modeltable:' + t.key); });
    body.appendChild(item);
  });
  return body;
}

function buildMeasuresSection(q) {
  const body = document.createElement('div');
  body.className = 'mdl-explorer-body';
  const list = (typeof measures !== 'undefined' ? measures : []).filter(m => m.name.toLowerCase().includes(q));
  if (!list.length) { body.innerHTML = `<div class="mdl-explorer-empty">${measures.length ? 'No match.' : 'No measures yet — defined in the Pivot Builder\u2019s Values well, or the + above.'}</div>`; return body; }
  list.forEach(m => {
    const item = document.createElement('div');
    item.className = 'mdl-explorer-item measure';
    item.title = m.expression;
    item.innerHTML = `<span class="item-icon">\u2211</span><span>${escHtml(m.name)}</span>
      <span style="color:var(--muted);font-size:10px;margin-left:auto;font-family:var(--font-mono);">${escHtml(m.homeTable || '')}</span>`;
    item.addEventListener('click', () => openMeasureModal(m.id));
    body.appendChild(item);
  });
  return body;
}

// ── Hierarchies ───────────────────────────────────────────────────────────
// A hierarchy is an ordered list of a table's columns (Strategy > Fund, say).
// It is edited in the properties panel; Report lists it under its table, and
// dropping it in a well adds every level, which is what drill-down walks.
function addModelHierarchy() {
  if (!modelCards.length) { showToast('Add a table to the canvas first', 'info'); return; }
  const table = (selectedTableForProps && modelCards.some(c => c.table === selectedTableForProps))
    ? selectedTableForProps : modelCards[0].table;
  // Start from text columns: a hierarchy of numbers is rarely what is meant.
  const t = tableCache[table];
  const cols = ((t && t.dimensions) || modelColumns(table)).slice(0, 2);
  const id = 'hier' + (modelHierSeq++);
  modelHierarchies.push({ id, name: 'New hierarchy', table, columns: cols });
  explorerCollapsed.hierarchies = false;
  selectModelHierarchy(id);
}
function selectModelHierarchy(id) {
  selectedRelId = null; selectedTableForProps = null; selectedColumnForProps = null;
  selectedHierId = id;
  renderModelExplorer(); renderModelCanvas(); renderJoinEditor();
}
function renameModelHierarchy(id, name) {
  const h = modelHierarchies.find(x => x.id === id);
  if (h && String(name || '').trim()) h.name = String(name).trim();
  renderModelExplorer();
}
function deleteModelHierarchy(id) {
  modelHierarchies = modelHierarchies.filter(h => h.id !== id);
  if (selectedHierId === id) selectedHierId = null;
  renderModelExplorer(); renderJoinEditor();
}
function moveHierarchyLevel(h, i, d) {
  const j = i + d;
  if (j < 0 || j >= h.columns.length) return;
  [h.columns[i], h.columns[j]] = [h.columns[j], h.columns[i]];
  renderModelExplorer(); renderJoinEditor();
}

function renderHierarchyPropertiesPanel(host) {
  const h = modelHierarchies.find(x => x.id === selectedHierId);
  if (!h) { selectedHierId = null; host.innerHTML = ''; return; }
  const tables = modelCards.map(c => c.table);
  if (!tables.includes(h.table)) tables.unshift(h.table);
  const all = modelColumns(h.table);
  const free = all.filter(c => !h.columns.includes(c));
  const missing = h.columns.filter(c => all.length && !all.includes(c));
  const levels = h.columns.map((c, i) => `
      <div class="mdl-hier-level${missing.includes(c) ? ' missing' : ''}" data-level="${i}">
        <span class="mdl-hier-num">${i + 1}</span>
        <span class="mdl-hier-col">${escHtml(c)}</span>
        <button type="button" class="icon-btn" data-hier-act="up" title="Move up" aria-label="Move ${escAttr(c)} up" ${i === 0 ? 'disabled' : ''}>${icon('chevron-down', { size: 13, className: 'ic-flip' })}</button>
        <button type="button" class="icon-btn" data-hier-act="down" title="Move down" aria-label="Move ${escAttr(c)} down" ${i === h.columns.length - 1 ? 'disabled' : ''}>${icon('chevron-down', { size: 13 })}</button>
        <button type="button" class="icon-btn" data-hier-act="remove" title="Remove level" aria-label="Remove ${escAttr(c)}">${icon('x', { size: 13 })}</button>
      </div>`).join('');

  host.innerHTML = `
    <div class="rpt-props-label">Hierarchy</div>
    <div class="rpt-props-section">
      <div class="rpt-props-label">Name</div>
      <input type="text" class="field-search" id="mdlHierName" style="width:100%;" value="${escAttr(h.name)}"/>
    </div>
    <div class="rpt-props-section">
      <div class="rpt-props-label">Table</div>
      <select class="chart-type-select" id="mdlHierTable" style="width:100%;">
        ${tables.map(t => `<option value="${escAttr(t)}" ${t === h.table ? 'selected' : ''}>${escHtml(mdlName(t))}</option>`).join('')}
      </select>
    </div>
    <div class="rpt-props-section">
      <div class="rpt-props-label">Levels, top to bottom</div>
      <div class="mdl-hier-levels">${levels || '<div class="model-hint" style="margin:0;">No levels yet. Add the top level first.</div>'}</div>
      ${missing.length ? `<div class="join-warn" style="margin-top:6px;">${missing.map(escHtml).join(', ')} ${missing.length === 1 ? 'is' : 'are'} not in ${escHtml(mdlName(h.table))} any more. Remove ${missing.length === 1 ? 'it' : 'them'} or pick another table.</div>` : ''}
      ${free.length ? `<select class="chart-type-select" id="mdlHierAdd" style="width:100%;margin-top:6px;">
        <option value="">Add a level\u2026</option>
        ${free.map(c => `<option value="${escAttr(c)}">${escHtml(c)}</option>`).join('')}
      </select>` : ''}
      <div class="model-hint" style="margin:6px 0 0;">In Report, the hierarchy is listed under its table. Dropping it in a well adds every level, and drill-down goes from the top level to the next.</div>
    </div>
    <div class="rpt-props-section">
      <button type="button" class="btn btn-ghost btn-sm" id="mdlHierDelete">Delete hierarchy</button>
    </div>`;

  const name = document.getElementById('mdlHierName');
  name.addEventListener('change', () => renameModelHierarchy(h.id, name.value));
  document.getElementById('mdlHierTable').addEventListener('change', e => {
    h.table = e.target.value;
    // Keep the levels that exist in the new table; the rest would be broken.
    const cols = modelColumns(h.table);
    if (cols.length) h.columns = h.columns.filter(c => cols.includes(c));
    renderModelExplorer(); renderJoinEditor();
  });
  const add = document.getElementById('mdlHierAdd');
  if (add) add.addEventListener('change', () => {
    if (!add.value) return;
    h.columns.push(add.value);
    renderModelExplorer(); renderJoinEditor();
  });
  host.querySelectorAll('[data-hier-act]').forEach(b => b.addEventListener('click', () => {
    const i = Number(b.closest('[data-level]').dataset.level);
    const act = b.dataset.hierAct;
    if (act === 'up') moveHierarchyLevel(h, i, -1);
    else if (act === 'down') moveHierarchyLevel(h, i, 1);
    else { h.columns.splice(i, 1); renderModelExplorer(); renderJoinEditor(); }
  }));
  document.getElementById('mdlHierDelete').addEventListener('click', () => {
    if (confirm(`Delete the hierarchy "${h.name}"? Visuals that use its levels keep them.`)) deleteModelHierarchy(h.id);
  });
}

function buildHierarchiesSection(q) {
  const body = document.createElement('div');
  body.className = 'mdl-explorer-body';
  const list = modelHierarchies.filter(h => h.name.toLowerCase().includes(q));
  if (!list.length) { body.innerHTML = `<div class="mdl-explorer-empty">${modelHierarchies.length ? 'No match.' : 'No hierarchies yet.'}</div>`; return body; }
  list.forEach(h => {
    const item = document.createElement('div');
    item.className = 'mdl-explorer-item' + (h.id === selectedHierId ? ' active' : '');
    item.dataset.hierId = h.id;
    item.title = mdlName(h.table) + ': ' + (h.columns.join(' > ') || 'no levels');
    item.innerHTML = `<span class="item-icon">${icon('hierarchy', { size: 13 })}</span><span>${escHtml(h.name)}</span>`
      + `<span class="mdl-hier-count">${h.columns.length}</span>`
      + `<button type="button" class="item-del" title="Delete hierarchy" aria-label="Delete ${escAttr(h.name)}">${icon('x', { size: 12 })}</button>`;
    item.addEventListener('click', e => { if (!e.target.closest('.item-del')) selectModelHierarchy(h.id); });
    item.querySelector('.item-del').addEventListener('click', e => { e.stopPropagation(); deleteModelHierarchy(h.id); });
    body.appendChild(item);
  });
  return body;
}

function addModelParameter() {
  modelParameters.push({ id: 'param' + (modelParamSeq++), name: 'NewParameter', value: '', description: '' });
  explorerCollapsed.parameters = false;
  renderModelExplorer();
}
function deleteModelParameter(id) { modelParameters = modelParameters.filter(p => p.id !== id); renderModelExplorer(); }

function buildParametersSection(q) {
  const body = document.createElement('div');
  body.className = 'mdl-explorer-body';
  const list = modelParameters.filter(p => p.name.toLowerCase().includes(q));
  if (!list.length) { body.innerHTML = `<div class="mdl-explorer-empty">${modelParameters.length ? 'No match.' : 'No parameters yet.'}</div>`; return body; }
  list.forEach(p => {
    const item = document.createElement('div');
    item.className = 'mdl-explorer-item';
    item.innerHTML = `<span class="item-icon">P</span><span>${escHtml(p.name)}</span>
      <input type="text" value="${escAttr(p.value)}" placeholder="value" style="width:56px;background:var(--surface2);border:1px solid var(--border);border-radius:4px;color:var(--text);font-size:11px;padding:2px 4px;margin-left:auto;"/>
      <span class="item-del">\u00d7</span>`;
    item.querySelector('input').addEventListener('click', e => e.stopPropagation());
    item.querySelector('input').addEventListener('change', e => { p.value = e.target.value; });
    item.querySelector('.item-del').addEventListener('click', e => { e.stopPropagation(); deleteModelParameter(p.id); });
    body.appendChild(item);
  });
  return body;
}

function addModelRole() {
  if (!modelCards.length) { showToast('Add a table to the canvas first'); return; }
  modelRoles.push({ id: 'role' + (modelRoleSeq++), name: 'New Role', table: modelCards[0].table, field: null, values: [] });
  explorerCollapsed.roles = false;
  renderModelExplorer();
}
function deleteModelRole(id) { modelRoles = modelRoles.filter(r => r.id !== id); renderModelExplorer(); }

function buildRolesSection(q) {
  const body = document.createElement('div');
  body.className = 'mdl-explorer-body';
  const list = modelRoles.filter(r => r.name.toLowerCase().includes(q));
  if (!list.length) { body.innerHTML = `<div class="mdl-explorer-empty">${modelRoles.length ? 'No match.' : 'No roles yet. A role stores a per-table filter definition \u2014 it isn\u2019t enforced against a logged-in user yet.'}</div>`; return body; }
  list.forEach(r => {
    const item = document.createElement('div');
    item.className = 'mdl-explorer-item';
    item.title = `${r.table}${r.field ? ' \u00b7 ' + r.field : ''}`;
    item.innerHTML = `<span class="item-icon">${icon('shield', { size: 12 })}</span><span>${escHtml(r.name)}</span><span class="item-del">\u00d7</span>`;
    item.querySelector('.item-del').addEventListener('click', e => { e.stopPropagation(); deleteModelRole(r.id); });
    body.appendChild(item);
  });
  return body;
}

async function renderModel() {
  renderModelExplorer();
  // Pre-load whatever is already on the canvas so column lists are populated.
  await Promise.all(modelCards.map(c => fetchTableForModel(c.table).catch(() => null)));
  renderModelCanvas();
  renderJoinEditor();
}

// ── Zoom / layout tools ──────────────────────────────────────────────────
function applyModelZoomUI() {
  const level = document.getElementById('mdlZoomLevel');
  if (level) level.textContent = Math.round(modelZoom * 100) + '%';
}

function setModelZoom(z) {
  modelZoom = Math.min(MODEL_ZOOM_MAX, Math.max(MODEL_ZOOM_MIN, z));
  const canvas = document.getElementById('modelCanvas');
  if (canvas) canvas.style.transform = `scale(${modelZoom})`;
  applyModelZoomUI();
}

// Scales down just enough that every card fits in the visible canvas area,
// then scrolls to the top-left — the same "fit diagram" affordance Power
// BI's model view has in its zoom control.
function fitModelToView() {
  const wrap = document.getElementById('mdlCanvasWrap');
  if (!wrap || !modelCards.length) return;
  const CW = 200, CH = 150;
  const maxX = Math.max(...modelCards.map(c => c.x)) + CW + 30;
  const maxY = Math.max(...modelCards.map(c => c.y)) + CH + 30;
  const scaleX = wrap.clientWidth / maxX;
  const scaleY = wrap.clientHeight / maxY;
  setModelZoom(Math.min(1, scaleX, scaleY));
  wrap.scrollTo({ top: 0, left: 0, behavior: 'smooth' });
}

// Arranges every card into a tidy grid in the order they were added —
// the fastest way back to "readable" after a lot of manual dragging.
function autoArrangeModel() {
  const perRow = Math.max(1, Math.ceil(Math.sqrt(modelCards.length)));
  modelCards.forEach((card, i) => {
    card.x = 40 + (i % perRow) * 250;
    card.y = 40 + Math.floor(i / perRow) * 190;
  });
  renderModelCanvas();
}

// Clears whatever the properties panel is showing.
function clearModelSelection() {
  selectedRelId = null; selectedTableForProps = null; selectedColumnForProps = null; selectedHierId = null;
  renderModelCanvas(); renderJoinEditor();
}

function initModelToolbar() {
  // Below 1280px the properties panel is a drawer (shell.js). Before that it
  // was a fixed 300px column at every width, blank until a table was added,
  // and at 1024px it left the canvas 540px.
  if (typeof watchPropertiesDrawer === 'function') watchPropertiesDrawer('joinEditor', clearModelSelection);
  const zoomIn = document.getElementById('mdlZoomIn');
  const zoomOut = document.getElementById('mdlZoomOut');
  const fitView = document.getElementById('mdlFitView');
  const autoArrange = document.getElementById('mdlAutoArrange');
  const canvasWrap = document.getElementById('mdlCanvasWrap');
  const search = document.getElementById('mdlExplorerSearch');
  const newRel = document.getElementById('mdlNewRelationship');
  const validate = document.getElementById('mdlValidateBtn');
  if (zoomIn) zoomIn.addEventListener('click', () => setModelZoom(modelZoom + MODEL_ZOOM_STEP));
  if (zoomOut) zoomOut.addEventListener('click', () => setModelZoom(modelZoom - MODEL_ZOOM_STEP));
  if (fitView) fitView.addEventListener('click', fitModelToView);
  if (autoArrange) autoArrange.addEventListener('click', autoArrangeModel);
  if (search) search.addEventListener('input', e => { explorerSearch = e.target.value; renderModelExplorer(); });
  if (newRel) newRel.addEventListener('click', startNewRelationshipFlow);
  if (validate) validate.addEventListener('click', validateModel);

  // Click empty canvas to deselect; Escape/Delete for keyboard-driven editing,
  // the same shortcuts a diagramming tool would give you.
  if (canvasWrap) {
    canvasWrap.addEventListener('click', e => {
      if (e.target === canvasWrap || e.target.id === 'modelCanvas') {
        if (linkFromCol) { cancelLinking(); return; }
        if (selectedRelId || selectedTableForProps || selectedColumnForProps) clearModelSelection();
      }
    });
  }
  document.addEventListener('keydown', e => {
    const modelVisible = document.getElementById('modelViewWrap') &&
      document.getElementById('modelViewWrap').style.display !== 'none';
    if (!modelVisible) return;
    const tag = (document.activeElement && document.activeElement.tagName) || '';
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
    if (e.key === 'Escape') {
      if (linkFromCol) cancelLinking();
      else if (selectedRelId || selectedTableForProps || selectedColumnForProps || selectedHierId) {
        selectedRelId = null; selectedTableForProps = null; selectedColumnForProps = null; selectedHierId = null;
        renderModelCanvas(); renderJoinEditor();
      }
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && selectedRelId) {
      e.preventDefault();
      relationships = relationships.filter(r => r.id !== selectedRelId);
      selectedRelId = null;
      renderModelCanvas(); renderJoinEditor(); populateTableSelect(); invalidateAndRefresh();
    }
  });
}

document.addEventListener('DOMContentLoaded', initModelToolbar);

