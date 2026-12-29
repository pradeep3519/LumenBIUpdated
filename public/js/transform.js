// ── Transform workspace ──────────────────────────────────────────────────
// A real applied-steps pipeline: a query is a source table plus an ordered
// list of steps, replayed over the source rows every time anything changes.
// This is the one workspace that had no equivalent before (the Transform
// tab previously held the statistical Calculations tools, which are
// preserved here under the Analysis tab in the Properties panel).
//
// Every operation below actually transforms rows — none are placeholder
// buttons. Where something genuinely isn't supported it is not offered at
// all, rather than offered and faked.
//
// Deliberate design choice: steps are stored as CONFIG, not as materialised
// rows. Replaying from the source each time is slightly more work than
// caching each step's output, but it means editing or deleting a step in
// the middle of the list can never leave later steps operating on stale
// intermediate data — the single most common way a pipeline like this goes
// quietly wrong.

let transformQueries = [];        // { id, name, sourceTable, steps: [] }
let transformCurrentQueryId = null;
let transformSelectedStepIndex = null; // null = show final result
let transformQuerySeq = 1, transformStepSeq = 1;
let transformSourceCache = {};    // table key -> { rows, numeric, dimensions }
let transformPreviewError = '';
const TRANSFORM_PREVIEW_LIMIT = 200;

function currentTransformQuery() {
  return transformQueries.find(q => q.id === transformCurrentQueryId) || null;
}

// ── Step definitions ─────────────────────────────────────────────────────
// Each step declares how to label itself and how to apply itself. Adding a
// transform means adding one entry here — the toolbar, the steps list, the
// properties panel and the generated M all read from this one table rather
// than each maintaining their own copy of what a step is.
const TRANSFORM_STEPS = {
  // ── Reduce rows ───────────────────────────────────────────────────────
  // Both of these are in the reference's REDUCE ROWS group and had no step
  // type behind them. They are pure row-set operations, so they replay from
  // source like every other step and generate the matching M.
  keepTop: {
    label: 'Kept First Rows',
    describe: c => `Kept First Rows — top ${Number(c.n).toLocaleString()}`,
    apply: (rows, c) => rows.slice(0, Math.max(0, Number(c.n) || 0)),
    m: c => `Table.FirstN(#"Prev", ${Number(c.n) || 0})`,
  },
  removeDuplicates: {
    label: 'Removed Duplicates',
    // Duplicate means "every column matches", unless specific columns were
    // named — the same rule Power Query uses. First occurrence wins, so the
    // result keeps the original row order.
    describe: c => (c.cols && c.cols.length)
      ? `Removed Duplicates — on ${c.cols.join(', ')}`
      : 'Removed Duplicates — all columns',
    apply: (rows, c) => {
      const cols = (c.cols && c.cols.length) ? c.cols : (rows.length ? Object.keys(rows[0]) : []);
      const seen = new Set();
      return rows.filter(r => {
        const key = cols.map(k => String(r[k])).join('\u0001');
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    },
    m: c => (c.cols && c.cols.length)
      ? `Table.Distinct(#"Prev", {${c.cols.map(x => '"' + x + '"').join(', ')}})`
      : 'Table.Distinct(#"Prev")',
  },
  changeType: {
    label: 'Changed Type',
    describe: c => `Changed Type — ${c.col} to ${c.type}`,
    apply: (rows, c) => rows.map(r => {
      const out = { ...r };
      const v = r[c.col];
      if (v === null || v === undefined || v === '') { out[c.col] = null; return out; }
      if (c.type === 'number') { const n = Number(v); out[c.col] = Number.isNaN(n) ? null : n; }
      else if (c.type === 'text') out[c.col] = String(v);
      else if (c.type === 'date') { const d = new Date(v); out[c.col] = isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10); }
      return out;
    }),
    m: c => `Table.TransformColumnTypes(#"Prev", {{"${c.col}", ${c.type}}})`,
  },
  filter: {
    label: 'Filtered Rows',
    describe: c => `Filtered Rows — ${c.col} ${c.op} ${c.value}`,
    apply: (rows, c) => rows.filter(r => {
      const v = r[c.col];
      const target = c.value;
      switch (c.op) {
        case 'equals': return String(v ?? '') === String(target);
        case 'not equals': return String(v ?? '') !== String(target);
        case 'contains': return String(v ?? '').toLowerCase().includes(String(target).toLowerCase());
        case 'greater than': return Number(v) > Number(target);
        case 'less than': return Number(v) < Number(target);
        case 'is not null': return v !== null && v !== undefined && v !== '';
        case 'is null': return v === null || v === undefined || v === '';
        default: return true;
      }
    }),
    m: c => `Table.SelectRows(#"Prev", each [${c.col}] ${c.op} "${c.value}")`,
  },
  sort: {
    label: 'Sorted Rows',
    describe: c => `Sorted Rows — ${c.col} ${c.dir}`,
    apply: (rows, c) => rows.slice().sort((a, b) => {
      const av = a[c.col], bv = b[c.col];
      if (av === bv) return 0;
      if (av === null || av === undefined) return 1;
      if (bv === null || bv === undefined) return -1;
      return (av > bv ? 1 : -1) * (c.dir === 'asc' ? 1 : -1);
    }),
    m: c => `Table.Sort(#"Prev", {{"${c.col}", Order.${c.dir === 'asc' ? 'Ascending' : 'Descending'}}})`,
  },
  removeColumns: {
    label: 'Removed Columns',
    describe: c => `Removed Columns — ${c.cols.join(', ')}`,
    apply: (rows, c) => rows.map(r => {
      const out = { ...r };
      c.cols.forEach(col => delete out[col]);
      return out;
    }),
    m: c => `Table.RemoveColumns(#"Prev", {${c.cols.map(x => `"${x}"`).join(', ')}})`,
  },
  replaceValues: {
    label: 'Replaced Value',
    describe: c => `Replaced Value — "${c.find}" with "${c.replace}" in ${c.col}`,
    apply: (rows, c) => rows.map(r => {
      const out = { ...r };
      if (String(r[c.col] ?? '') === String(c.find)) out[c.col] = c.replace;
      return out;
    }),
    m: c => `Table.ReplaceValue(#"Prev", "${c.find}", "${c.replace}", Replacer.ReplaceText, {"${c.col}"})`,
  },
  splitColumn: {
    label: 'Split Column',
    describe: c => `Split Column — ${c.col} by "${c.delimiter}"`,
    apply: (rows, c) => rows.map(r => {
      const out = { ...r };
      const parts = String(r[c.col] ?? '').split(c.delimiter);
      out[`${c.col}.1`] = parts[0] ?? null;
      out[`${c.col}.2`] = parts.slice(1).join(c.delimiter) || null;
      delete out[c.col];
      return out;
    }),
    m: c => `Table.SplitColumn(#"Prev", "${c.col}", Splitter.SplitTextByDelimiter("${c.delimiter}"))`,
  },
  mergeColumns: {
    label: 'Merged Columns',
    describe: c => `Merged Columns — ${c.cols.join(' + ')} into ${c.newName}`,
    apply: (rows, c) => rows.map(r => {
      const out = { ...r };
      out[c.newName] = c.cols.map(col => String(r[col] ?? '')).join(c.separator);
      c.cols.forEach(col => delete out[col]);
      return out;
    }),
    m: c => `Table.CombineColumns(#"Prev", {${c.cols.map(x => `"${x}"`).join(', ')}}, Combiner.CombineTextByDelimiter("${c.separator}"), "${c.newName}")`,
  },
  fill: {
    label: 'Filled Down',
    describe: c => `Filled ${c.direction} — ${c.col}`,
    apply: (rows, c) => {
      const out = rows.map(r => ({ ...r }));
      const isEmpty = v => v === null || v === undefined || v === '';
      if (c.direction === 'down') {
        let last = null;
        for (let i = 0; i < out.length; i++) {
          if (isEmpty(out[i][c.col])) out[i][c.col] = last; else last = out[i][c.col];
        }
      } else {
        let next = null;
        for (let i = out.length - 1; i >= 0; i--) {
          if (isEmpty(out[i][c.col])) out[i][c.col] = next; else next = out[i][c.col];
        }
      }
      return out;
    },
    m: c => `Table.Fill${c.direction === 'down' ? 'Down' : 'Up'}(#"Prev", {"${c.col}"})`,
  },
  groupBy: {
    label: 'Grouped Rows',
    describe: c => `Grouped Rows — by ${c.groupCols.join(', ')}`,
    apply: (rows, c) => {
      const buckets = new Map();
      rows.forEach(r => {
        const key = c.groupCols.map(g => String(r[g] ?? '')).join('\u0001');
        if (!buckets.has(key)) buckets.set(key, []);
        buckets.get(key).push(r);
      });
      return [...buckets.entries()].map(([key, group]) => {
        const out = {};
        c.groupCols.forEach((g, i) => { out[g] = key.split('\u0001')[i]; });
        c.aggs.forEach(a => {
          const vals = group.map(r => r[a.col]);
          const nums = vals.map(Number).filter(n => !Number.isNaN(n));
          if (a.agg === 'count') out[a.newName] = group.length;
          else if (a.agg === 'sum') out[a.newName] = nums.reduce((x, y) => x + y, 0);
          else if (a.agg === 'avg') out[a.newName] = nums.length ? nums.reduce((x, y) => x + y, 0) / nums.length : null;
          else if (a.agg === 'min') { let m = Infinity; for (const n of nums) if (n < m) m = n; out[a.newName] = nums.length ? m : null; }
          else if (a.agg === 'max') { let m = -Infinity; for (const n of nums) if (n > m) m = n; out[a.newName] = nums.length ? m : null; }
        });
        return out;
      });
    },
    m: c => `Table.Group(#"Prev", {${c.groupCols.map(x => `"${x}"`).join(', ')}}, {${c.aggs.map(a => `{"${a.newName}", each ${a.agg}}`).join(', ')}})`,
  },
  addColumn: {
    label: 'Added Column',
    describe: c => `Added Column — ${c.name}`,
    // Reuses the calculated-column expression compiler rather than a second
    // expression language, so YEAR()/ROUND()/arithmetic all behave here
    // exactly as they already do elsewhere in the app.
    apply: (rows, c) => {
      if (typeof compileCalculatedColumn !== 'function') return rows;
      const baseFields = rows.length ? Object.keys(rows[0]) : [];
      const compute = compileCalculatedColumn(c.expression, baseFields);
      return rows.map(r => ({ ...r, [c.name]: compute(r) }));
    },
    m: c => `Table.AddColumn(#"Prev", "${c.name}", each ${c.expression})`,
  },
  unpivot: {
    label: 'Unpivoted Columns',
    describe: c => `Unpivoted Columns — ${c.cols.join(', ')}`,
    apply: (rows, c) => {
      const keep = rows.length ? Object.keys(rows[0]).filter(k => !c.cols.includes(k)) : [];
      const out = [];
      rows.forEach(r => {
        c.cols.forEach(col => {
          const rec = {};
          keep.forEach(k => { rec[k] = r[k]; });
          rec[c.attrName || 'Attribute'] = col;
          rec[c.valueName || 'Value'] = r[col];
          out.push(rec);
        });
      });
      return out;
    },
    m: c => `Table.UnpivotOtherColumns(#"Prev", {${c.cols.map(x => `"${x}"`).join(', ')}}, "${c.attrName || 'Attribute'}", "${c.valueName || 'Value'}")`,
  },
  pivotColumn: {
    label: 'Pivoted Column',
    describe: c => `Pivoted Column — ${c.col} using ${c.valueCol}`,
    apply: (rows, c) => {
      const keep = rows.length ? Object.keys(rows[0]).filter(k => k !== c.col && k !== c.valueCol) : [];
      const buckets = new Map();
      rows.forEach(r => {
        const key = keep.map(k => String(r[k] ?? '')).join('\u0001');
        if (!buckets.has(key)) buckets.set(key, { keep: r, vals: {} });
        const b = buckets.get(key);
        const pivotKey = String(r[c.col] ?? '');
        (b.vals[pivotKey] ||= []).push(Number(r[c.valueCol]));
      });
      // Every pivoted value becomes a column on EVERY row, null where that
      // row had no value. Without this the rows are sparse, and anything
      // deriving columns from the first row would silently hide values
      // that only appear further down.
      const allKeys = [...new Set(rows.map(r => String(r[c.col] ?? '')))];
      return [...buckets.values()].map(b => {
        const out = {};
        keep.forEach(k => { out[k] = b.keep[k]; });
        allKeys.forEach(k => {
          const nums = b.vals[k];
          if (!nums) { out[k] = null; return; }
          const clean = nums.filter(n => !Number.isNaN(n));
          out[k] = c.agg === 'count' ? nums.length
            : c.agg === 'avg' ? (clean.length ? clean.reduce((x, y) => x + y, 0) / clean.length : null)
            : clean.reduce((x, y) => x + y, 0);
        });
        return out;
      });
    },
    m: c => `Table.Pivot(#"Prev", List.Distinct(#"Prev"[${c.col}]), "${c.col}", "${c.valueCol}", List.${c.agg})`,
  },
  appendQueries: {
    label: 'Appended Query',
    describe: c => `Appended Query — ${c.tableKey}`,
    // Union: columns present in one side but not the other come through as
    // null rather than being dropped, which is what Power Query does and
    // what avoids silently losing data on a near-match schema.
    apply: (rows, c, ctx) => {
      const other = (ctx.sources[c.tableKey] || {}).rows || [];
      const allCols = new Set();
      [...rows, ...other].forEach(r => Object.keys(r).forEach(k => allCols.add(k)));
      const normalise = r => { const o = {}; allCols.forEach(k => { o[k] = k in r ? r[k] : null; }); return o; };
      return [...rows.map(normalise), ...other.map(normalise)];
    },
    m: c => `Table.Combine({#"Prev", #"${c.tableKey}"})`,
  },
  mergeQueries: {
    label: 'Merged Queries',
    describe: c => `Merged Queries — ${typeof mdlName === 'function' ? mdlName(c.tableKey) : c.tableKey} on ${c.leftCol} = ${c.rightCol}`
      + (Array.isArray(c.expandCols) ? `, ${c.expandCols.length} column${c.expandCols.length === 1 ? '' : 's'} brought across` : ''),
    // Power Query does this as a merge plus a separate "Expanded Table"
    // step. Here it is one step whose expandCols says which of the other
    // table's columns come across (none set = all of them, which is what
    // every step saved before the setting existed did). The generated M is
    // the two-step form, so it reads the way Power Query writes it.
    apply: (rows, c, ctx) => {
      const other = (ctx.sources[c.tableKey] || {}).rows || [];
      const otherCols = other.length ? Object.keys(other[0]) : [];
      const bring = Array.isArray(c.expandCols) ? otherCols.filter(k => c.expandCols.includes(k)) : otherCols;
      const index = new Map();
      other.forEach(r => {
        const k = String(r[c.rightCol] ?? '');
        if (!index.has(k)) index.set(k, []);
        index.get(k).push(r);
      });
      const prefix = String(c.tableKey).split(':').pop();
      const nameFor = (k, r) => (k === c.rightCol || k in r ? `${prefix}.${k}` : k);
      const out = [];
      rows.forEach(r => {
        const matches = index.get(String(r[c.leftCol] ?? '')) || [];
        if (!matches.length) {
          if (c.joinType === 'inner') return;
          // An unmatched row still gets the brought-across columns, empty,
          // so every row has the same columns (Power Query does the same).
          const merged = { ...r };
          if (Array.isArray(c.expandCols)) bring.forEach(k => { merged[nameFor(k, r)] = null; });
          out.push(merged);
          return;
        }
        matches.forEach(m => {
          const merged = { ...r };
          bring.forEach(k => { merged[nameFor(k, r)] = m[k]; });
          out.push(merged);
        });
      });
      return out;
    },
    m: c => {
      const join = `Table.NestedJoin(#"Prev", {"${c.leftCol}"}, #"${c.tableKey}", {"${c.rightCol}"}, "${c.tableKey}", JoinKind.${c.joinType === 'inner' ? 'Inner' : 'LeftOuter'})`;
      if (!Array.isArray(c.expandCols)) return join;
      const list = c.expandCols.map(k => `"${k}"`).join(', ');
      return `Table.ExpandTableColumn(${join}, "${c.tableKey}", {${list}})`;
    },
  },
};

// ── Pipeline execution ───────────────────────────────────────────────────
async function ensureTransformSource(key) {
  if (transformSourceCache[key]) return transformSourceCache[key];
  const [d, f] = await Promise.all([
    fetchApi('/api/data?table=' + encodeURIComponent(key)),
    fetchApi('/api/fields?table=' + encodeURIComponent(key)),
  ]);
  transformSourceCache[key] = { rows: d.data || [], numeric: f.numeric || [], dimensions: f.dimensions || [] };
  return transformSourceCache[key];
}

// Steps that reference another table need that table resolved before the
// (synchronous) replay can run.
async function ensureStepDependencies(query) {
  const needed = query.steps.filter(s => s.config && s.config.tableKey).map(s => s.config.tableKey);
  for (const key of [...new Set(needed)]) await ensureTransformSource(key);
}

// Replays steps 0..upTo over the source rows. Sync by design so the
// preview, the steps list and the M panel all read one consistent result.
function runTransformPipeline(query, upTo) {
  const source = transformSourceCache[query.sourceTable];
  if (!source) return { rows: [], error: 'Source not loaded.' };
  const ctx = { sources: transformSourceCache };
  let rows = source.rows.map(r => ({ ...r }));
  const limit = upTo === null || upTo === undefined ? query.steps.length : upTo + 1;
  for (let i = 0; i < limit && i < query.steps.length; i++) {
    const step = query.steps[i];
    const def = TRANSFORM_STEPS[step.type];
    if (!def) continue;
    try {
      rows = def.apply(rows, step.config, ctx);
      step.error = null;
    } catch (e) {
      // One bad step shouldn't blank the whole preview — stop there, keep
      // what the earlier steps produced, and say which step failed.
      step.error = e.message;
      return { rows, error: `Step ${i + 1} (${def.label}) failed: ${e.message}` };
    }
  }
  return { rows, error: '' };
}

async function refreshTransform() {
  const q = currentTransformQuery();
  if (!q) { renderTransformAll(); return; }
  try {
    await ensureTransformSource(q.sourceTable);
    await ensureStepDependencies(q);
    transformPreviewError = '';
  } catch (e) {
    transformPreviewError = e.message;
  }
  renderTransformAll();
}

function renderTransformAll() {
  renderTransformQueries();
  renderAppliedSteps();
  renderTransformPreview();
  renderTransformProperties();
  renderTransformMCode();
}

// ── Queries panel (left) ─────────────────────────────────────────────────
function addTransformQuery(tableKey) {
  const key = tableKey || (availableTables[0] && availableTables[0].key);
  if (!key) { showToast('No tables available'); return; }
  const meta = availableTables.find(t => t.key === key);
  const q = {
    id: 'tq' + (transformQuerySeq++),
    name: (meta ? meta.label : key).replace(/[^A-Za-z0-9]/g, '') || 'Query',
    sourceTable: key,
    steps: [],
  };
  transformQueries.push(q);
  transformCurrentQueryId = q.id;
  transformSelectedStepIndex = null;
  refreshTransform();
}

function selectTransformQuery(id) {
  transformCurrentQueryId = id;
  transformSelectedStepIndex = null;
  refreshTransform();
}

function deleteTransformQuery(id) {
  transformQueries = transformQueries.filter(q => q.id !== id);
  if (transformCurrentQueryId === id) transformCurrentQueryId = transformQueries.length ? transformQueries[0].id : null;
  refreshTransform();
}

function renderTransformQueries() {
  const host = document.getElementById('tfQueryList');
  if (!host) return;
  host.innerHTML = '';
  if (!transformQueries.length) {
    host.innerHTML = '<div class="mdl-explorer-empty">No queries yet. Add one from a source table below.</div>';
    return;
  }
  transformQueries.forEach(q => {
    const item = document.createElement('div');
    item.className = 'mdl-tbl-item' + (q.id === transformCurrentQueryId ? ' selected' : '');
    item.innerHTML = `<span class="mdl-tbl-name">${escHtml(q.name)}</span><span class="mdl-tbl-rows">${q.steps.length} step${q.steps.length === 1 ? '' : 's'}</span>`;
    item.addEventListener('click', () => selectTransformQuery(q.id));
    const del = document.createElement('span');
    del.className = 'tf-query-del';
    del.title = 'Delete query';
    del.innerHTML = icon('x', { size: 12 });
    del.addEventListener('click', e => { e.stopPropagation(); deleteTransformQuery(q.id); });
    item.appendChild(del);
    host.appendChild(item);
  });
}

// ── Applied steps ────────────────────────────────────────────────────────
function addTransformStep(type, config) {
  const q = currentTransformQuery();
  if (!q) { showToast('Create a query first'); return; }
  q.steps.push({ id: 'ts' + (transformStepSeq++), type, config, error: null });
  transformSelectedStepIndex = q.steps.length - 1;
  refreshTransform();
}

function deleteTransformStep(i) {
  const q = currentTransformQuery();
  if (!q) return;
  q.steps.splice(i, 1);
  if (transformSelectedStepIndex !== null && transformSelectedStepIndex >= q.steps.length) {
    transformSelectedStepIndex = q.steps.length ? q.steps.length - 1 : null;
  }
  refreshTransform();
}

function moveTransformStep(i, delta) {
  const q = currentTransformQuery();
  if (!q) return;
  const j = i + delta;
  if (j < 0 || j >= q.steps.length) return;
  [q.steps[i], q.steps[j]] = [q.steps[j], q.steps[i]];
  transformSelectedStepIndex = j;
  refreshTransform();
}

function renderAppliedSteps() {
  const host = document.getElementById('tfStepsList');
  if (!host) return;
  const q = currentTransformQuery();
  host.innerHTML = '';
  if (!q) { host.innerHTML = '<div class="mdl-explorer-empty">Select a query.</div>'; return; }

  // "Source" is always the implicit first step — real (it's where the rows
  // come from), just not user-removable.
  const src = document.createElement('div');
  src.className = 'tf-step' + (transformSelectedStepIndex === null && !q.steps.length ? ' selected' : '');
  // The table's name, never its key (CLAUDE.md: Model shows tables by name).
  const srcName = typeof mdlName === 'function' ? mdlName(q.sourceTable) : q.sourceTable;
  src.innerHTML = `<span class="tf-step-icon">${icon('table', { size: 12 })}</span><span class="tf-step-label">Source \u2014 ${escHtml(srcName)}</span>`;
  src.addEventListener('click', () => { transformSelectedStepIndex = -1; renderTransformAll(); });
  host.appendChild(src);

  q.steps.forEach((step, i) => {
    const def = TRANSFORM_STEPS[step.type];
    const el = document.createElement('div');
    el.className = 'tf-step' + (transformSelectedStepIndex === i ? ' selected' : '') + (step.error ? ' has-error' : '');
    el.innerHTML = `<span class="tf-step-icon">${i + 1}</span>
      <span class="tf-step-label" title="${escAttr(def ? def.describe(step.config) : step.type)}">${escHtml(def ? def.describe(step.config) : step.type)}</span>`;
    const ctrls = document.createElement('span');
    ctrls.className = 'tf-step-ctrls';
    ctrls.innerHTML = `<span title="Move up">${icon('chevron-up', { size: 12 })}</span><span title="Move down">${icon('chevron-down', { size: 12 })}</span><span title="Delete step">${icon('x', { size: 12 })}</span>`;
    const [up, down, del] = ctrls.children;
    up.addEventListener('click', e => { e.stopPropagation(); moveTransformStep(i, -1); });
    down.addEventListener('click', e => { e.stopPropagation(); moveTransformStep(i, 1); });
    del.addEventListener('click', e => { e.stopPropagation(); deleteTransformStep(i); });
    el.appendChild(ctrls);
    el.addEventListener('click', () => { transformSelectedStepIndex = i; renderTransformAll(); });
    host.appendChild(el);
  });
}

// ── Preview (center) ─────────────────────────────────────────────────────
function transformPreviewRows() {
  const q = currentTransformQuery();
  if (!q) return { rows: [], error: '' };
  if (transformSelectedStepIndex === -1) {
    const src = transformSourceCache[q.sourceTable];
    return { rows: src ? src.rows : [], error: '' };
  }
  return runTransformPipeline(q, transformSelectedStepIndex);
}

function renderTransformPreview() {
  const host = document.getElementById('tfPreview');
  const status = document.getElementById('tfPreviewStatus');
  if (!host) return;
  const q = currentTransformQuery();
  if (!q) {
    host.innerHTML = '<div class="no-saved" style="padding:30px;text-align:center;">Add a query to start transforming data.</div>';
    if (status) status.textContent = '';
    return;
  }
  if (transformPreviewError) {
    host.innerHTML = `<div class="no-saved" style="padding:30px;text-align:center;color:var(--danger);">
      <div style="font-weight:600;margin-bottom:6px;">Could not load source data.</div>
      <div style="font-size:12px;color:var(--muted);">${escHtml(transformPreviewError)}</div></div>`;
    if (status) status.textContent = '';
    return;
  }

  const { rows, error } = transformPreviewRows();
  // Union of keys across all rows, not just rows[0] — a step that produces
  // ragged rows would otherwise drop columns from the display without any
  // indication that data was missing.
  const colSet = new Set();
  rows.forEach(r => Object.keys(r).forEach(k => colSet.add(k)));
  const cols = [...colSet];
  if (status) {
    status.textContent = error ? '' : `${rows.length.toLocaleString()} row${rows.length === 1 ? '' : 's'} \u00b7 ${cols.length} column${cols.length === 1 ? '' : 's'}`;
  }
  if (error) {
    host.innerHTML = `<div class="join-warn" style="margin:12px;border-color:var(--danger);">${escHtml(error)}</div>`;
    return;
  }
  if (!rows.length) {
    host.innerHTML = '<div class="no-saved" style="padding:30px;text-align:center;">No rows at this step.</div>';
    return;
  }

  const shown = rows.slice(0, TRANSFORM_PREVIEW_LIMIT);
  let html = `<div style="font-size:11px;color:var(--muted);margin-bottom:8px;">Showing ${shown.length.toLocaleString()} of ${rows.length.toLocaleString()}</div>`;
  html += '<div style="overflow:auto;border:1px solid var(--border);border-radius:var(--radius-card);"><table class="data-grid-table"><thead><tr>';
  cols.forEach(c => {
    const isNum = shown.some(r => typeof r[c] === 'number');
    html += `<th><div class="dg-col-head"><span class="dg-col-type">${isNum ? '#' : 'A'}</span>${escHtml(c)}</div>`
      + transformColumnProfile(shown, c, isNum) + '</th>';
  });
  html += '</tr></thead><tbody>';
  shown.forEach(r => {
    html += '<tr>' + cols.map(c => {
      const v = r[c];
      const isNum = typeof v === 'number';
      return `<td class="${isNum ? 'num-cell' : ''}">${v === null || v === undefined || v === '' ? '<span class="dg-null">\u2014</span>' : escHtml(String(v))}</td>`;
    }).join('') + '</tr>';
  });
  html += '</tbody></table></div>';
  host.innerHTML = html;
}


// ── Column profile strip ─────────────────────────────────────────────────
// The small distribution bars under each preview column header. Numeric
// columns get a ten-bucket histogram of their values; text columns get the
// frequency of their ten most common values. Both are computed from the
// SAME preview rows shown below, so the picture and the grid can never
// describe different data, and the tooltip says which it is.
function transformColumnProfile(rows, col, isNum) {
  const present = rows.map(r => r[col]).filter(v => v !== null && v !== undefined && v !== '');
  const nullPct = rows.length ? Math.round(((rows.length - present.length) / rows.length) * 100) : 0;
  let buckets = [], title = '';

  if (isNum) {
    const nums = present.map(Number).filter(n => !isNaN(n));
    if (nums.length) {
      const lo = Math.min(...nums), hi = Math.max(...nums);
      const span = hi - lo || 1;
      buckets = new Array(10).fill(0);
      nums.forEach(n => { buckets[Math.min(9, Math.floor(((n - lo) / span) * 10))]++; });
      title = `${col}: ${nums.length} values from ${lo} to ${hi}, ${nullPct}% empty`;
    }
  } else {
    const counts = new Map();
    present.forEach(v => counts.set(String(v), (counts.get(String(v)) || 0) + 1));
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10);
    buckets = top.map(t => t[1]);
    title = `${col}: ${counts.size} distinct, most common "${top.length ? top[0][0] : ''}", ${nullPct}% empty`;
  }

  if (!buckets.length) return '<div class="tf-profile" title="no values in the preview"></div>';
  const max = Math.max(...buckets) || 1;
  return `<div class="tf-profile" title="${escAttr(title)}">`
    + buckets.map(b => `<i style="height:${Math.max(8, Math.round((b / max) * 100))}%"></i>`).join('')
    + '</div>';
}

// ── Properties (right) ───────────────────────────────────────────────────
function renderTransformProperties() {
  const host = document.getElementById('tfStepProps');
  if (!host) return;
  const q = currentTransformQuery();
  if (!q) { host.innerHTML = '<div class="mdl-editor-empty">No query selected.</div>'; return; }

  if (transformSelectedStepIndex === null || transformSelectedStepIndex === -1) {
    const src = transformSourceCache[q.sourceTable];
    host.innerHTML = `<div class="rpt-props-label">Query</div>
      <input class="field-search" id="tfQueryName" value="${escAttr(q.name)}" style="width:100%;margin-bottom:12px;"/>
      <div class="rpt-props-section"><div class="rpt-props-label">Source table</div>
        <div class="model-hint" style="margin:0;">${escHtml(typeof mdlName === 'function' ? mdlName(q.sourceTable) : q.sourceTable)}</div></div>
      <div class="rpt-props-section"><div class="rpt-props-label">Source rows</div>
        <div class="model-hint" style="margin:0;">${src ? src.rows.length.toLocaleString() : '\u2014'}</div></div>
      <div class="rpt-props-section"><div class="rpt-props-label">Steps</div>
        <div class="model-hint" style="margin:0;">${q.steps.length}</div></div>`;
    const nameEl = document.getElementById('tfQueryName');
    if (nameEl) nameEl.addEventListener('input', e => { q.name = e.target.value; renderTransformQueries(); renderTransformMCode(); });
    return;
  }

  const step = q.steps[transformSelectedStepIndex];
  if (!step) { host.innerHTML = '<div class="mdl-editor-empty">Select a step.</div>'; return; }
  const def = TRANSFORM_STEPS[step.type];
  let html = `<div class="rpt-props-label">Step ${transformSelectedStepIndex + 1}</div>
    <div style="font-size:13px;font-weight:600;margin-bottom:10px;">${escHtml(def.label)}</div>`;
  if (step.error) html += `<div class="join-warn" style="border-color:var(--danger);margin-bottom:10px;">${escHtml(step.error)}</div>`;
  html += '<div class="rpt-props-label">Configuration</div>';
  // The columns this step can see are what the steps before it produce, so
  // a setting that names a column is a list of those, not a text box where
  // a typo makes the step fail. A name that is no longer there (an earlier
  // step renamed or removed it) stays selected and is marked, so the
  // problem is visible rather than quietly replaced.
  const beforeRows = runTransformPipeline(q, transformSelectedStepIndex - 1).rows;
  const visibleCols = beforeRows.length ? Object.keys(beforeRows[0]) : [];
  const otherTableCols = key => {
    const src = key && transformSourceCache[key];
    return src && src.rows && src.rows.length ? Object.keys(src.rows[0]) : [];
  };
  const TF_ONE_COL = { col: () => visibleCols, valueCol: () => visibleCols, leftCol: () => visibleCols,
    rightCol: () => otherTableCols(step.config.tableKey) };
  const TF_MANY_COLS = { cols: true, groupCols: true };
  const colOptions = (list, cur) => {
    const opts = list.map(c => `<option value="${escAttr(c)}"${c === cur ? ' selected' : ''}>${escHtml(c)}</option>`);
    if (cur && !list.includes(cur)) opts.unshift(`<option value="${escAttr(cur)}" selected>${escHtml(cur)} (not found)</option>`);
    return opts.join('');
  };
  Object.entries(step.config).forEach(([k, v]) => {
    if (k === 'expandCols') return; // drawn below, from the other table
    const id = `tfStepConfig_${k}`;
    const label = ({ leftCol: "This query's column", rightCol: "Other table's column", joinType: 'Join kind' })[k]
      || k.replace(/([A-Z])/g, ' $1').replace(/^./, c => c.toUpperCase());
    if (TF_ONE_COL[k] && !Array.isArray(v) && TF_ONE_COL[k]().length) {
      const list = TF_ONE_COL[k]();
      const missing = v && !list.includes(v);
      html += `<div class="rpt-props-section"><label class="rpt-props-label" for="${escAttr(id)}">${escHtml(label)}</label>
        <select class="field-search tf-config-input${missing ? ' tf-missing' : ''}" id="${escAttr(id)}" data-key="${escAttr(k)}" style="width:100%;">${colOptions(list, v)}</select>
        ${missing ? `<div class="model-hint tf-missing-note" style="margin:4px 0 0;">“${escHtml(v)}” is not a column at this step. Pick one that is.</div>` : ''}</div>`;
      return;
    }
    if (k === 'tableKey' && typeof availableTables !== 'undefined' && availableTables.length) {
      const opts = availableTables.map(t => `<option value="${escAttr(t.key)}"${t.key === v ? ' selected' : ''}>${escHtml(typeof mdlName === 'function' ? mdlName(t.key) : t.label)}</option>`).join('');
      html += `<div class="rpt-props-section"><label class="rpt-props-label" for="${escAttr(id)}">Table</label>
        <select class="field-search tf-config-input" id="${escAttr(id)}" data-key="${escAttr(k)}" style="width:100%;">${opts}</select></div>`;
      return;
    }
    if (TF_MANY_COLS[k] && Array.isArray(v) && !v.some(x => x && typeof x === 'object') && visibleCols.length) {
      const all = [...visibleCols, ...v.filter(c => !visibleCols.includes(c))];
      html += `<div class="rpt-props-section"><div class="rpt-props-label">${escHtml(label)}</div>
        <div class="tf-col-checks" data-key="${escAttr(k)}" role="group" aria-label="${escAttr(label)}">${all.map(c => {
          const gone = !visibleCols.includes(c);
          return `<label class="tf-col-check${gone ? ' tf-missing' : ''}"><input type="checkbox" value="${escAttr(c)}"${v.includes(c) ? ' checked' : ''}/><span>${escHtml(c)}${gone ? ' (not found)' : ''}</span></label>`;
        }).join('')}</div></div>`;
      return;
    }
    if (Array.isArray(v)) {
      const structured = v.some(item => item && typeof item === 'object');
      html += `<div class="rpt-props-section"><label class="rpt-props-label" for="${escAttr(id)}">${escHtml(label)}</label>
        <textarea class="field-search tf-config-input" id="${escAttr(id)}" data-key="${escAttr(k)}" data-structured="${structured}" rows="3" style="width:100%;resize:vertical;">${escHtml(structured ? JSON.stringify(v, null, 2) : v.join(', '))}</textarea>
        <div class="model-hint" style="margin:4px 0 0;">${structured ? 'Edit as JSON.' : 'Separate items with commas.'}</div></div>`;
    } else {
      const options = ({
        type: ['number', 'text', 'date'], op: ['equals', 'not equals', 'contains', 'greater than', 'less than', 'is null', 'is not null'],
        dir: ['asc', 'desc'], direction: ['down', 'up'], agg: ['sum', 'avg', 'min', 'max', 'count'], joinType: ['left', 'inner']
      })[k];
      const input = options
        ? `<select class="field-search tf-config-input" id="${escAttr(id)}" data-key="${escAttr(k)}" style="width:100%;">${options.map(o => `<option value="${o}"${String(v) === o ? ' selected' : ''}>${o}</option>`).join('')}</select>`
        : `<input class="field-search tf-config-input" id="${escAttr(id)}" data-key="${escAttr(k)}" value="${escAttr(v ?? '')}" style="width:100%;"${typeof v === 'number' ? ' inputmode="decimal"' : ''}/>`;
      html += `<div class="rpt-props-section"><label class="rpt-props-label" for="${escAttr(id)}">${escHtml(label)}</label>${input}</div>`;
    }
  });
  if (step.type === 'mergeQueries') html += tfExpandChecklist(otherTableCols(step.config.tableKey), step.config.expandCols);
  html += `<div style="font-size:11px;color:var(--muted);margin-top:10px;">Changes apply when you leave a field and replay this step and all following steps from the source.</div>`;
  host.innerHTML = html;
  // Ticked columns keep their earlier order; newly ticked ones follow, in
  // the order the table has them.
  host.querySelectorAll('.tf-col-checks').forEach(box => {
    box.addEventListener('change', () => {
      const key = box.dataset.key;
      const ticked = [...box.querySelectorAll('input:checked')].map(i => i.value);
      const prev = step.config[key] || (key === 'expandCols' ? ticked : []);
      step.config[key] = [...prev.filter(c => ticked.includes(c)), ...ticked.filter(c => !prev.includes(c))];
      step.error = null;
      refreshTransform();
    });
  });
  host.querySelectorAll('.tf-config-input').forEach(input => {
    input.addEventListener('change', () => {
      const key = input.dataset.key;
      const oldValue = step.config[key];
      if (Array.isArray(oldValue)) {
        if (input.dataset.structured === 'true') {
          try {
            const parsed = JSON.parse(input.value);
            if (!Array.isArray(parsed) || parsed.some(item => !item || typeof item !== 'object' || Array.isArray(item))) throw new Error('Expected an array of objects.');
            step.config[key] = parsed;
          } catch (err) { input.value = JSON.stringify(oldValue, null, 2); showToast(err.message || 'Invalid JSON', 'warn'); return; }
        } else step.config[key] = input.value.split(',').map(x => x.trim()).filter(Boolean);
      }
      else if (typeof oldValue === 'number') {
        const parsed = Number(input.value);
        if (!Number.isFinite(parsed)) { input.value = String(oldValue); showToast('Enter a valid number', 'warn'); return; }
        step.config[key] = parsed;
      } else step.config[key] = input.value;
      step.error = null;
      refreshTransform();
    });
  });
}

// ── Expression / M code (bottom) ─────────────────────────────────────────
// Generated FROM the actual steps, so it always reflects real state. It is
// a readable representation, not an editable M engine — there is no M
// parser here and pretending otherwise by making it writable would be
// worse than labelling it honestly.
function renderTransformMCode() {
  const host = document.getElementById('tfMCode');
  if (!host) return;
  const q = currentTransformQuery();
  if (!q) { host.textContent = ''; return; }
  const lines = [`let`, `    Source = Table("${q.sourceTable}"),`];
  q.steps.forEach((step, i) => {
    const def = TRANSFORM_STEPS[step.type];
    if (!def) return;
    const prev = i === 0 ? 'Source' : `Step${i}`;
    const expr = def.m(step.config).replace('#"Prev"', `#"${prev}"`);
    lines.push(`    Step${i + 1} = ${expr}${i === q.steps.length - 1 ? '' : ','}`);
  });
  lines.push(`in`, `    ${q.steps.length ? 'Step' + q.steps.length : 'Source'}`);
  host.textContent = lines.join('\n');
}

// ── Load result back into the app ────────────────────────────────────────
// Reuses the same client-side saved-query registry the SQL workspace
// already uses, so a transformed result becomes a real selectable table
// everywhere rather than being a preview-only dead end.
function loadTransformResult() {
  const q = currentTransformQuery();
  if (!q) return;
  const { rows, error } = runTransformPipeline(q, null);
  if (error) { showToast('Fix the failing step first', 'error'); return; }
  if (!rows.length) { showToast('This query produces no rows'); return; }
  const name = q.name;
  if (savedQueries.some(x => x.name.toLowerCase() === name.toLowerCase())) {
    showToast(`A table named "${name}" already exists — rename this query first`, 'error');
    return;
  }
  const colSet = new Set();
  rows.forEach(r => Object.keys(r).forEach(k => colSet.add(k)));
  const cols = [...colSet];
  const numeric = cols.filter(c => rows.some(r => typeof r[c] === 'number'));
  savedQueries.push({
    id: 'q' + (savedQuerySeq++),
    name,
    sql: `-- Built in Transform from ${q.sourceTable} (${q.steps.length} steps)`,
    rows,
    numeric,
    dimensions: cols.filter(c => !numeric.includes(c)),
  });
  populateTableSelect();
  if (typeof renderSavedQueries === 'function') renderSavedQueries();
  showToast(`"${name}" is now available in the table picker`, 'ok');
}

// ── Toolbar ──────────────────────────────────────────────────────────────
// Every action here maps to a real implemented step. Actions that need a
// column selection are disabled until the preview actually has columns,
// rather than opening a dialog with nothing to choose from.
function transformPreviewColumns() {
  const { rows } = transformPreviewRows();
  return rows.length ? Object.keys(rows[0]) : [];
}

function openTransformDialog(title, fieldsHtml, onApply) {
  document.querySelectorAll('.tf-dialog').forEach(el => el.remove());
  const modal = document.createElement('div');
  modal.className = 'modal-bg tf-dialog';
  modal.style.display = 'flex';
  modal.innerHTML = `<div class="modal" style="width:380px;">
    <h3 style="margin-bottom:12px;">${escHtml(title)}</h3>
    ${fieldsHtml}
    <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:16px;">
      <button class="btn btn-ghost btn-sm" data-tf-cancel>Cancel</button>
      <button class="btn btn-primary btn-sm" data-tf-ok>Apply</button>
    </div></div>`;
  document.body.appendChild(modal);
  const close = () => modal.remove();
  modal.querySelector('[data-tf-cancel]').addEventListener('click', close);
  modal.addEventListener('click', e => { if (e.target === modal) close(); });
  modal.querySelector('[data-tf-ok]').addEventListener('click', () => {
    if (onApply(modal) !== false) close();
  });
  return modal;
}

const colOptions = () => transformPreviewColumns().map(c => `<option value="${escAttr(c)}">${escHtml(c)}</option>`).join('');
const otherQueryOptions = () => availableTables.map(t => `<option value="${escAttr(t.key)}">${escHtml(typeof mdlName === 'function' ? mdlName(t.key) : t.label)}</option>`).join('');

// "Columns to bring across" for a merge: the other table's columns, ticked
// when expandCols lists them (or all ticked when it is not set). A column
// the list names that the other table no longer has stays, marked.
function tfExpandChecklist(cols, expandCols) {
  const chosen = Array.isArray(expandCols) ? expandCols : cols;
  const all = [...cols, ...chosen.filter(c => !cols.includes(c))];
  if (!all.length) return `<div class="rpt-props-section"><div class="rpt-props-label">Columns to bring across</div>
    <div class="model-hint" style="margin:0;">Loading the other table's columns…</div></div>`;
  return `<div class="rpt-props-section"><div class="rpt-props-label">Columns to bring across</div>
    <div class="tf-col-checks" data-key="expandCols" role="group" aria-label="Columns to bring across">${all.map(c => {
      const gone = !cols.includes(c);
      return `<label class="tf-col-check${gone ? ' tf-missing' : ''}"><input type="checkbox" value="${escAttr(c)}"${chosen.includes(c) ? ' checked' : ''}/><span>${escHtml(c)}${gone ? ' (not found)' : ''}</span></label>`;
    }).join('')}</div></div>`;
}

const TRANSFORM_ACTIONS = {
  Filter: () => openTransformDialog('Filter rows', `
    <div class="rpt-props-label">Column</div><select class="chart-type-select" id="tfCol" style="width:100%;">${colOptions()}</select>
    <div class="rpt-props-label" style="margin-top:8px;">Condition</div>
    <select class="chart-type-select" id="tfOp" style="width:100%;">${['equals', 'not equals', 'contains', 'greater than', 'less than', 'is null', 'is not null'].map(o => `<option>${o}</option>`).join('')}</select>
    <div class="rpt-props-label" style="margin-top:8px;">Value</div><input class="field-search" id="tfVal" style="width:100%;"/>`,
    m => { addTransformStep('filter', { col: m.querySelector('#tfCol').value, op: m.querySelector('#tfOp').value, value: m.querySelector('#tfVal').value }); }),

  Sort: () => openTransformDialog('Sort rows', `
    <div class="rpt-props-label">Column</div><select class="chart-type-select" id="tfCol" style="width:100%;">${colOptions()}</select>
    <div class="rpt-props-label" style="margin-top:8px;">Direction</div>
    <select class="chart-type-select" id="tfDir" style="width:100%;"><option value="asc">Ascending</option><option value="desc">Descending</option></select>`,
    m => { addTransformStep('sort', { col: m.querySelector('#tfCol').value, dir: m.querySelector('#tfDir').value }); }),

  'Change Type': () => openTransformDialog('Change column type', `
    <div class="rpt-props-label">Column</div><select class="chart-type-select" id="tfCol" style="width:100%;">${colOptions()}</select>
    <div class="rpt-props-label" style="margin-top:8px;">Type</div>
    <select class="chart-type-select" id="tfType" style="width:100%;"><option value="number">Number</option><option value="text">Text</option><option value="date">Date</option></select>`,
    m => { addTransformStep('changeType', { col: m.querySelector('#tfCol').value, type: m.querySelector('#tfType').value }); }),

  Remove: () => openTransformDialog('Remove columns', `
    <div class="rpt-props-label">Columns (ctrl/cmd-click for several)</div>
    <select class="chart-type-select" id="tfCols" multiple size="8" style="width:100%;">${colOptions()}</select>`,
    m => {
      const cols = [...m.querySelector('#tfCols').selectedOptions].map(o => o.value);
      if (!cols.length) { showToast('Pick at least one column'); return false; }
      addTransformStep('removeColumns', { cols });
    }),

  Replace: () => openTransformDialog('Replace values', `
    <div class="rpt-props-label">Column</div><select class="chart-type-select" id="tfCol" style="width:100%;">${colOptions()}</select>
    <div class="rpt-props-label" style="margin-top:8px;">Find</div><input class="field-search" id="tfFind" style="width:100%;"/>
    <div class="rpt-props-label" style="margin-top:8px;">Replace with</div><input class="field-search" id="tfRep" style="width:100%;"/>`,
    m => { addTransformStep('replaceValues', { col: m.querySelector('#tfCol').value, find: m.querySelector('#tfFind').value, replace: m.querySelector('#tfRep').value }); }),

  Split: () => openTransformDialog('Split column by delimiter', `
    <div class="rpt-props-label">Column</div><select class="chart-type-select" id="tfCol" style="width:100%;">${colOptions()}</select>
    <div class="rpt-props-label" style="margin-top:8px;">Delimiter</div><input class="field-search" id="tfDelim" value="," style="width:100%;"/>`,
    m => {
      const d = m.querySelector('#tfDelim').value;
      if (!d) { showToast('Enter a delimiter'); return false; }
      addTransformStep('splitColumn', { col: m.querySelector('#tfCol').value, delimiter: d });
    }),

  Merge: () => openTransformDialog('Merge columns', `
    <div class="rpt-props-label">Columns (ctrl/cmd-click for several)</div>
    <select class="chart-type-select" id="tfCols" multiple size="6" style="width:100%;">${colOptions()}</select>
    <div class="rpt-props-label" style="margin-top:8px;">Separator</div><input class="field-search" id="tfSep" value=" " style="width:100%;"/>
    <div class="rpt-props-label" style="margin-top:8px;">New column name</div><input class="field-search" id="tfName" value="Merged" style="width:100%;"/>`,
    m => {
      const cols = [...m.querySelector('#tfCols').selectedOptions].map(o => o.value);
      if (cols.length < 2) { showToast('Pick at least two columns'); return false; }
      addTransformStep('mergeColumns', { cols, separator: m.querySelector('#tfSep').value, newName: m.querySelector('#tfName').value || 'Merged' });
    }),

  Group: () => openTransformDialog('Group by', `
    <div class="rpt-props-label">Group by (ctrl/cmd-click for several)</div>
    <select class="chart-type-select" id="tfGroup" multiple size="5" style="width:100%;">${colOptions()}</select>
    <div class="rpt-props-label" style="margin-top:8px;">Aggregate column</div>
    <select class="chart-type-select" id="tfAggCol" style="width:100%;">${colOptions()}</select>
    <div class="rpt-props-label" style="margin-top:8px;">Aggregation</div>
    <select class="chart-type-select" id="tfAgg" style="width:100%;">${['sum', 'avg', 'count', 'min', 'max'].map(a => `<option>${a}</option>`).join('')}</select>
    <div class="rpt-props-label" style="margin-top:8px;">New column name</div><input class="field-search" id="tfAggName" value="Result" style="width:100%;"/>`,
    m => {
      const groupCols = [...m.querySelector('#tfGroup').selectedOptions].map(o => o.value);
      if (!groupCols.length) { showToast('Pick at least one group-by column'); return false; }
      addTransformStep('groupBy', {
        groupCols,
        aggs: [{ col: m.querySelector('#tfAggCol').value, agg: m.querySelector('#tfAgg').value, newName: m.querySelector('#tfAggName').value || 'Result' }],
      });
    }),

  Pivot: () => openTransformDialog('Pivot column', `
    <div class="rpt-props-label">Column to pivot (its values become columns)</div>
    <select class="chart-type-select" id="tfCol" style="width:100%;">${colOptions()}</select>
    <div class="rpt-props-label" style="margin-top:8px;">Values from</div>
    <select class="chart-type-select" id="tfValCol" style="width:100%;">${colOptions()}</select>
    <div class="rpt-props-label" style="margin-top:8px;">Aggregation</div>
    <select class="chart-type-select" id="tfAgg" style="width:100%;">${['sum', 'avg', 'count'].map(a => `<option>${a}</option>`).join('')}</select>`,
    m => { addTransformStep('pivotColumn', { col: m.querySelector('#tfCol').value, valueCol: m.querySelector('#tfValCol').value, agg: m.querySelector('#tfAgg').value }); }),

  Unpivot: () => openTransformDialog('Unpivot columns', `
    <div class="rpt-props-label">Columns to unpivot (ctrl/cmd-click for several)</div>
    <select class="chart-type-select" id="tfCols" multiple size="8" style="width:100%;">${colOptions()}</select>`,
    m => {
      const cols = [...m.querySelector('#tfCols').selectedOptions].map(o => o.value);
      if (!cols.length) { showToast('Pick at least one column'); return false; }
      addTransformStep('unpivot', { cols, attrName: 'Attribute', valueName: 'Value' });
    }),

  Fill: () => openTransformDialog('Fill empty values', `
    <div class="rpt-props-label">Column</div><select class="chart-type-select" id="tfCol" style="width:100%;">${colOptions()}</select>
    <div class="rpt-props-label" style="margin-top:8px;">Direction</div>
    <select class="chart-type-select" id="tfDir" style="width:100%;"><option value="down">Down</option><option value="up">Up</option></select>`,
    m => { addTransformStep('fill', { col: m.querySelector('#tfCol').value, direction: m.querySelector('#tfDir').value }); }),

  'Add Column': () => openTransformDialog('Add custom column', `
    <div class="rpt-props-label">New column name</div><input class="field-search" id="tfName" style="width:100%;"/>
    <div class="rpt-props-label" style="margin-top:8px;">Expression</div><input class="field-search" id="tfExpr" placeholder="e.g. Amount * 1.2, or YEAR(OrderDate)" style="width:100%;"/>
    <div style="font-size:11px;color:var(--muted);margin-top:6px;">Uses the same expression language as calculated columns: field names, numbers, + - * / ( ) and YEAR MONTH DAY WEEKDAY ROUND ABS UPPER LOWER.</div>`,
    m => {
      const name = m.querySelector('#tfName').value.trim();
      const expr = m.querySelector('#tfExpr').value.trim();
      if (!name || !expr) { showToast('Enter a name and an expression'); return false; }
      try {
        compileCalculatedColumn(expr, transformPreviewColumns());
      } catch (e) { showToast(e.message, 'error'); return false; }
      addTransformStep('addColumn', { name, expression: expr });
    }),

  'Merge Queries': () => {
    const modal = openTransformDialog('Merge with another table', `
    <div class="rpt-props-label">Merge with</div><select class="chart-type-select" id="tfTable" style="width:100%;">${otherQueryOptions()}</select>
    <div class="rpt-props-label" style="margin-top:8px;">This query's column</div><select class="chart-type-select" id="tfLeft" style="width:100%;">${colOptions()}</select>
    <div class="rpt-props-label" style="margin-top:8px;">Other table's column</div><select class="chart-type-select" id="tfRight" style="width:100%;"></select>
    <div class="rpt-props-label" style="margin-top:8px;">Join kind</div>
    <select class="chart-type-select" id="tfJoin" style="width:100%;"><option value="left">Left outer</option><option value="inner">Inner</option></select>
    <div id="tfExpand" style="margin-top:8px;"></div>`,
    m => {
      const right = m.querySelector('#tfRight').value;
      if (!right) { showToast('Pick the matching column in the other table'); return false; }
      const box = m.querySelector('#tfExpand .tf-col-checks');
      const all = box ? [...box.querySelectorAll('input')].map(i => i.value) : [];
      const ticked = box ? [...box.querySelectorAll('input:checked')].map(i => i.value) : [];
      const config = {
        tableKey: m.querySelector('#tfTable').value,
        leftCol: m.querySelector('#tfLeft').value,
        rightCol: right,
        joinType: m.querySelector('#tfJoin').value,
      };
      // Everything ticked is saved as "all", so a column added to the
      // other table later still comes across, as before.
      if (box && ticked.length !== all.length) config.expandCols = ticked;
      addTransformStep('mergeQueries', config);
    });
    // The other table's columns are known once it has loaded; a column
    // whose name matches the chosen one on this side is picked for you.
    const fill = async () => {
      const key = modal.querySelector('#tfTable').value;
      const rightSel = modal.querySelector('#tfRight');
      rightSel.innerHTML = '<option value="">Loading…</option>';
      modal.querySelector('#tfExpand').innerHTML = tfExpandChecklist([], undefined);
      let cols = [];
      try { const src = await ensureTransformSource(key); cols = src.rows.length ? Object.keys(src.rows[0]) : []; } catch (_) { /* shown as empty */ }
      if (!modal.isConnected || modal.querySelector('#tfTable').value !== key) return;
      const left = modal.querySelector('#tfLeft').value;
      rightSel.innerHTML = cols.length
        ? cols.map(c => `<option value="${escAttr(c)}"${c === left ? ' selected' : ''}>${escHtml(c)}</option>`).join('')
        : '<option value="">No columns</option>';
      modal.querySelector('#tfExpand').innerHTML = tfExpandChecklist(cols, undefined);
    };
    modal.querySelector('#tfTable').addEventListener('change', fill);
    modal.querySelector('#tfLeft').addEventListener('change', () => {
      const rightSel = modal.querySelector('#tfRight');
      const left = modal.querySelector('#tfLeft').value;
      if ([...rightSel.options].some(o => o.value === left)) rightSel.value = left;
    });
    fill();
  },

  'Append Queries': () => openTransformDialog('Append another table', `
    <div class="rpt-props-label">Append rows from</div><select class="chart-type-select" id="tfTable" style="width:100%;">${otherQueryOptions()}</select>
    <div style="font-size:11px;color:var(--muted);margin-top:6px;">Columns that exist on only one side come through as empty rather than being dropped.</div>`,
    m => { addTransformStep('appendQueries', { tableKey: m.querySelector('#tfTable').value }); }),
};

function renderTransformToolbar() {
  const host = document.getElementById('tfToolbar');
  if (!host) return;
  host.innerHTML = '';
  Object.keys(TRANSFORM_ACTIONS).forEach(name => {
    const btn = document.createElement('button');
    btn.className = 'mdl-tool-btn';
    btn.style.cssText = 'width:auto;padding:0 8px;font-size:11px;font-weight:500;';
    btn.textContent = name;
    btn.addEventListener('click', () => {
      if (!currentTransformQuery()) { showToast('Create a query first'); return; }
      TRANSFORM_ACTIONS[name]();
    });
    host.appendChild(btn);
  });
}

// ── Init ─────────────────────────────────────────────────────────────────
function initTransformWorkspace() {
  renderTransformToolbar();
  const addBtn = document.getElementById('tfAddQueryBtn');
  if (addBtn && typeof icon === 'function') addBtn.innerHTML = icon('plus', { size: 13 }) + '<span>New query from table</span>';
  if (addBtn) addBtn.addEventListener('click', () => {
    const sel = document.getElementById('tfSourcePicker');
    addTransformQuery(sel ? sel.value : null);
  });
  const loadBtn = document.getElementById('tfLoadBtn');
  if (loadBtn) loadBtn.addEventListener('click', loadTransformResult);

  // Center tabs: Data Preview / Analysis. The Analysis tab holds the
  // pre-existing statistical Calculations tools unchanged — this phase
  // adds the steps pipeline alongside them rather than replacing them.
  document.querySelectorAll('[data-tf-tab]').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('[data-tf-tab]').forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
      const which = tab.dataset.tfTab;
      const prev = document.getElementById('tfTabPreview');
      const anal = document.getElementById('tfTabAnalysis');
      if (prev) prev.style.display = which === 'preview' ? 'flex' : 'none';
      if (anal) anal.style.display = which === 'analysis' ? 'block' : 'none';
    });
  });

  // Properties tabs: Step / Fields.
  document.querySelectorAll('[data-tf-props-tab]').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('[data-tf-props-tab]').forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
      const which = tab.dataset.tfPropsTab;
      const step = document.getElementById('tfPropsStep');
      const fieldsPane = document.getElementById('tfPropsFields');
      if (step) step.style.display = which === 'step' ? 'block' : 'none';
      if (fieldsPane) fieldsPane.style.display = which === 'fields' ? 'block' : 'none';
    });
  });
}

// Called when the Transform view is opened — populates the source picker
// from whatever tables actually exist right now.
function renderTransformWorkspace() {
  const sel = document.getElementById('tfSourcePicker');
  if (sel) {
    const prev = sel.value;
    sel.innerHTML = availableTables.map(t => `<option value="${escAttr(t.key)}">${escHtml(t.label)}</option>`).join('');
    if (prev) sel.value = prev;
  }
  renderTransformToolbar();
  refreshTransform();
}

document.addEventListener('DOMContentLoaded', initTransformWorkspace);
