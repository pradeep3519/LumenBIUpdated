// ── Agg Modal ─────────────────────────────────────────────────────────────────
function openAggModal(idx) {
  aggModalTarget = idx;
  pendingAgg = zones.values[idx].agg;
  document.getElementById('aggModalField').textContent = `Field: ${zones.values[idx].name}`;
  const opts = document.getElementById('aggOptions');
  opts.innerHTML = '';
  AGGREGATIONS.forEach(a => {
    const div = document.createElement('div');
    div.className = 'agg-option' + (a.key === pendingAgg ? ' selected' : '');
    div.textContent = a.label;
    div.addEventListener('click', () => { pendingAgg = a.key; opts.querySelectorAll('.agg-option').forEach(o=>o.classList.remove('selected')); div.classList.add('selected'); });
    opts.appendChild(div);
  });
  document.getElementById('aggModal').style.display = 'flex';
}
function closeAggModal() { document.getElementById('aggModal').style.display = 'none'; }
function applyAgg() { if (aggModalTarget!==null) { zones.values[aggModalTarget].agg = pendingAgg; renderZonePills(); renderReport(); } closeAggModal(); }

// ── Pivot Computation ─────────────────────────────────────────────────────────
// A value field is either a normal column+aggregation, or a measure —
// a formula computed over the whole subset's rows rather than one column's
// values. Every place that used to call computeValue(subset.map(...), v.agg)
// directly now goes through here so both kinds of value field work anywhere
// in the table (row cells, column-grouped cells, grand totals) uniformly.
// `cellFilters` is what makes a DAX measure possible: the row/column combo
// that defines this cell, as columns and values rather than as the rows that
// survived it. A DAX measure has to be able to REMOVE that filter —
// CALCULATE(..., ALL(Products)) is how percent-of-total is written — and it
// cannot remove a filter it was never told about. Every other aggregation
// ignores the argument entirely.
// `fieldTables` is the visual's column lineage for the fields named in
// `cellFilters` — field -> app table key. A DAX measure needs it because
// "Strategy" alone does not identify a column when eleven tables carry one;
// Power BI has no equivalent step only because its wells hold qualified
// references from the start. Every other aggregation ignores it.
// "Latest": the rows in the most recent month among `rows`, by `dateField`.
// One rule for Explore and the Report, so an answer opened as a report shows
// the same numbers: each group (an investor, a strategy) uses its OWN latest
// month, and a total uses the latest month across everything it covers.
// Month parsing is Explore's (exploreParseDate) when it is loaded, so a
// monthly snapshot dated the 1st stays in its own month in every time zone.
function latestPeriodRows(rows, dateField) {
  if (!dateField || !rows.length) return [];
  const parse = typeof exploreParseDate === 'function' ? exploreParseDate : (val => {
    if (val instanceof Date) return isNaN(val.getTime()) ? null : val;
    const m = typeof val === 'string' && /^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?/.exec(val.trim());
    return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3] || 1)) : null;
  });
  let max = -Infinity;
  const idx = new Array(rows.length);
  for (let i = 0; i < rows.length; i++) {
    const d = parse(rows[i][dateField]);
    idx[i] = d ? d.getFullYear() * 12 + d.getMonth() : null;
    if (idx[i] !== null && idx[i] > max) max = idx[i];
  }
  return isFinite(max) ? rows.filter((r, i) => idx[i] === max) : [];
}

function cellValueFor(v, subsetRows, allValsForPct, cellFilters, fieldTables) {
  if (v.agg === 'latest') {
    const use = latestPeriodRows(subsetRows, v.dateField);
    return computeValue(use.map(r => r[v.name]), 'sum', allValsForPct);
  }
  if (v.agg === 'measure') {
    return typeof evaluateMeasure === 'function'
      ? evaluateMeasure(v.measureId, subsetRows, cellFilters, fieldTables)
      : null;
  }
  // A ratio value field is sum(numerator) / sum(denominator), computed at
  // whatever level it is asked for. It exists so an average survives being
  // pre-aggregated by the database: server-side aggregation asks SQL Server
  // for SUM and COUNT of a column and forms the average here, which stays
  // correct when several groups roll up into a subtotal. Averaging the
  // per-group averages would not — that is the classic unweighted-mean bug.
  if (v.agg === 'ratio') {
    let num = 0, den = 0;
    for (let i = 0; i < subsetRows.length; i++) {
      const n = Number(subsetRows[i][v.numerator]);
      const d = Number(subsetRows[i][v.denominator]);
      if (!isNaN(n)) num += n;
      if (!isNaN(d)) den += d;
    }
    return den ? num / den : 0;
  }
  return computeValue(subsetRows.map(r => r[v.name]), v.agg, allValsForPct);
}

// A row combo and a column combo, as {column: value}. Undefined keys are
// left out rather than sent as undefined, so a grand-total cell arrives with
// no filters at all — which is exactly what it means.
function comboFilters(rowKeys, rc, colKeys, cc) {
  const out = {};
  (rowKeys || []).forEach((k, i) => { if (rc && rc[i] !== undefined) out[k] = rc[i]; });
  (colKeys || []).forEach((k, i) => { if (cc && cc[i] !== undefined) out[k] = cc[i]; });
  return out;
}

// A blank (null, undefined or '') is "no value", not zero (2026-12-29,
// Pradeep's choice). Number(null) and Number('') are 0, so blanks used to
// enter every calculation as zeros: they dragged averages down, and made
// the minimum of positive numbers 0 — where SQL's AVG, MIN and MAX skip
// NULLs, so the in-browser engine and the pushdown disagreed. Average, min
// and max now skip blanks, matching SQL (the pushdown divides by COUNT(col),
// server-aggregate.js). Sum is unchanged (a zero adds nothing) and so is
// count, which still counts every row that has an entry.
function computeValue(vals, agg, allVals) {
  const nums = vals.map(Number).filter(n=>!isNaN(n));
  if (!nums.length) return 0;
  const present = vals.filter(v => v !== null && v !== undefined && v !== '').map(Number).filter(n => !isNaN(n));
  switch(agg) {
    case 'sum':    return nums.reduce((a,b)=>a+b,0);
    case 'avg':    return present.length ? present.reduce((a,b)=>a+b,0)/present.length : 0;
    case 'min':    { if (!present.length) return 0; let m = Infinity;  for (let i = 0; i < present.length; i++) if (present[i] < m) m = present[i]; return m; }
    case 'max':    { if (!present.length) return 0; let m = -Infinity; for (let i = 0; i < present.length; i++) if (present[i] > m) m = present[i]; return m; }
    case 'count':  return nums.length;
    case 'pct':
    case 'pctcol': {
      const t = allVals.map(Number).filter(n=>!isNaN(n)).reduce((a,b)=>a+b,0);
      return t ? (nums.reduce((a,b)=>a+b,0)/t*100).toFixed(1)+'%' : '0%';
    }
    default: return nums.reduce((a,b)=>a+b,0);
  }
}

function fmt(v) {
  if (typeof v==='string') return v;
  if (Math.abs(v)>=1000) return v.toLocaleString('en-IN',{maximumFractionDigits:1});
  return v.toLocaleString('en-IN',{maximumFractionDigits:2});
}

// Statistical outputs (slope, correlation, R2) live in small ranges where two
// decimals throws away real information -- 0.7143 and 0.71 are not the same
// answer. Use more precision for small non-integer values, plain fmt otherwise.
function fmtPrecise(v) {
  if (typeof v === 'string') return v;
  if (!isFinite(v)) return String(v);
  if (Number.isInteger(v)) return fmt(v);
  if (Math.abs(v) < 10) return v.toLocaleString('en-IN', { maximumFractionDigits: 4 });
  return fmt(v);
}

function getUniqueCombos(data, keys) {
  if (!keys.length) return [[]];
  const seen=new Set(), res=[];
  data.forEach(row => { const k=keys.map(k=>row[k]).join('|||'); if(!seen.has(k)){seen.add(k);res.push(keys.map(k=>row[k]));} });
  return res.sort((a,b)=>{ for(let i=0;i<a.length;i++){if(a[i]<b[i])return -1;if(a[i]>b[i])return 1;} return 0; });
}

// ── Render Report ─────────────────────────────────────────────────────────────
function renderReport() {
  // Obsolete as the Report workspace's own renderer (replaced by the
  // report-canvas.js multi-visual system) but left here, guarded, since
  // its computation internals (cellValueFor, buildPivotIndex, drill logic)
  // are still the engine other code reuses — only the DOM target is gone.
  const area = document.getElementById('reportArea');
  if (!area) return;
  if (!zones.rows.length && !zones.values.length) {
    area.innerHTML = `<div class="empty-state"><div class="big-icon">${icon('filter')}</div><h3>Build your report</h3><p>Drag fields into Rows, Columns, and Values.<br/>Use the filter bar above to narrow your data.</p></div>`;
    return;
  }
  if (!zones.values.length) {
    area.innerHTML = `<div class="empty-state"><div class="big-icon">${icon('sigma')}</div><h3>Add a value field</h3><p>Drag a numeric field into Values.</p></div>`;
    return;
  }
  area.innerHTML = '';
  const visual = renderVisual('main');
  area.appendChild(visual);
  if (pivotViewMode === 'chart' || pivotViewMode === 'both') {
    const holder = visual.querySelector('.chart-container');
    if (holder && lastPivotChartData) {
      const def = chartTypeDef(pivotChartType);
      if (def.base === 'kpi') {
        // KPI cards are HTML, not a canvas — swap the canvas out for them.
        if (pivotChartInstance) { pivotChartInstance.destroy(); pivotChartInstance = null; }
        holder.innerHTML = '';
        holder.style.height = 'auto';
        renderKpiCards(holder, lastPivotChartData.labels, lastPivotChartData.datasets);
      } else {
        holder.style.height = vizConfig.style.height + 'px';
        const canvas = holder.querySelector('canvas');
        if (canvas) {
          renderThemedChart(
            canvas, pivotChartType, lastPivotChartData.labels, lastPivotChartData.datasets,
            () => pivotChartInstance, inst => { pivotChartInstance = inst; }, vizConfig
          );
          // Clicking a bar or slice drills the same way clicking a row does.
          // Only unambiguous with exactly one row level showing — a compound
          // "North / Widget" chart label doesn't cleanly map to one value.
          if (zones.rows.length === 1 && nextDrillField()) {
            canvas.addEventListener('click', evt => {
              if (!pivotChartInstance || !pivotChartInstance.getElementsAtEventForMode) return;
              const hit = pivotChartInstance.getElementsAtEventForMode(evt, 'nearest', { intersect: true }, true);
              if (!hit || !hit.length) return;
              const label = lastPivotChartData.labels[hit[0].index];
              if (label !== undefined) drillInto(label);
            });
          }
        }
      }
    }
  }
}

function buildPivotChartData(tableRows, colKeys, colCombos, valFields) {
  const labels = tableRows.map(r => r.rc.join(' / '));
  const datasets = [];
  if (colKeys.length) {
    colCombos.forEach((cc, ccIdx) => {
      valFields.forEach((vf, vfIdx) => {
        const cellIdx = ccIdx * valFields.length + vfIdx;
        datasets.push({
          label: `${cc.join('/')} — ${vf.name}`,
          data: tableRows.map(r => { const v = r.cells[cellIdx].val; return typeof v === 'string' ? parseFloat(v) : v; })
        });
      });
    });
  } else {
    valFields.forEach((vf, vfIdx) => {
      datasets.push({
        label: vf.name,
        data: tableRows.map(r => { const v = r.cells[vfIdx].val; return typeof v === 'string' ? parseFloat(v) : v; })
      });
    });
  }
  return { labels, datasets };
}

// One pass over the data buckets every cell, replacing two full table scans per
// cell. Buckets hold the rows themselves (not running totals) so every existing
// aggregation - including custom measures via evaluateMeasure - keeps working.
const PIVOT_KEY_SEP = '\u0001';
const EMPTY_ROWS = [];

function pivotKeyOfRow(row, keys) {
  let k = '';
  for (let i = 0; i < keys.length; i++) k += row[keys[i]] + PIVOT_KEY_SEP;
  return k;
}

function pivotKeyOfCombo(combo) {
  let k = '';
  for (let i = 0; i < combo.length; i++) k += combo[i] + PIVOT_KEY_SEP;
  return k;
}

function buildPivotIndex(data, rowKeys, colKeys) {
  const cellRows = new Map();   // row key -> Map(col key -> rows[])
  const colRows  = new Map();   // col key -> rows[]   (for pctcol)
  for (let i = 0; i < data.length; i++) {
    const row = data[i];
    const rk = pivotKeyOfRow(row, rowKeys);
    const ck = pivotKeyOfRow(row, colKeys);
    let byCol = cellRows.get(rk);
    if (!byCol) cellRows.set(rk, byCol = new Map());
    let bucket = byCol.get(ck);
    if (!bucket) byCol.set(ck, bucket = []);
    bucket.push(row);
    let colBucket = colRows.get(ck);
    if (!colBucket) colRows.set(ck, colBucket = []);
    colBucket.push(row);
  }
  return { cellRows, colRows };
}

function renderVisual(vid) {
  const visFilter = visualFilters[vid] || {};
  // Drilling narrows the data before anything else is computed, so totals and
  // charts always describe the level you are actually looking at.
  let data = applyAllFilters(rawData, visFilter);
  drillPath.forEach(step => { data = data.filter(r => String(r[step.field]) === String(step.value)); });

  const rowKeys   = zones.rows;
  const colKeys   = zones.columns;
  const valFields = zones.values;

  const rowCombos = getUniqueCombos(data, rowKeys);
  const colCombos = colKeys.length ? getUniqueCombos(data, colKeys) : [[]];

  const grandTotals = {};
  valFields.forEach(v => { grandTotals[v.name] = data.map(r=>r[v.name]); });

  // Computed once for the whole visual rather than per cell: the lineage does
  // not change between cells, and a matrix asks for it several hundred times.
  const fieldTables = typeof daxLineageHints === 'function' ? daxLineageHints(null) : {};

  const rfActive = Object.entries(reportFilters).filter(([,v])=>v.size>0);
  const vfActive = Object.entries(visFilter).filter(([,v])=>v.size>0);
  const filterSummary = [
    rfActive.length ? `${rfActive.length} report filter${rfActive.length>1?'s':''}` : '',
    vfActive.length ? `${vfActive.length} visual filter${vfActive.length>1?'s':''}` : '',
  ].filter(Boolean).join(' + ');

  const wrap = document.createElement('div');
  wrap.className = 'visual-wrap';
  wrap.id = `visual-${vid}`;

  const header = document.createElement('div');
  header.className = 'visual-header';
  header.innerHTML = `<div>
      <div class="visual-title">${escHtml(rowKeys.length ? rowKeys.join(' × ') : 'Summary')}${colKeys.length ? ' → '+escHtml(colKeys.join(' / ')) : ''}</div>
      <div class="visual-meta">${data.length} rows${filterSummary ? ' · '+filterSummary+' active' : ''} · ${new Date().toLocaleTimeString()}</div>
    </div>`;
  wrap.appendChild(header);

  wrap.appendChild(buildVisualFilterStrip(vid));
  const drillBar = buildDrillBar();
  if (drillBar) wrap.appendChild(drillBar);

  if (pivotViewMode === 'chart' || pivotViewMode === 'both') {
    const chartContainer = document.createElement('div');
    chartContainer.className = 'chart-container';
    const canvas = document.createElement('canvas');
    canvas.id = `pivotChart-${vid}`;
    chartContainer.appendChild(canvas);
    wrap.appendChild(chartContainer);
  }

  let html = `<div class="pivot-scroll"><table>`;
  html += '<thead><tr>';
  rowKeys.forEach(k => { html += `<th class="row-header">${escHtml(k)}</th>`; });
  if (colKeys.length) {
    colCombos.forEach(cc => {
      valFields.forEach(v => {
        const lbl = AGGREGATIONS.find(a=>a.key===v.agg)?.label||v.agg;
        const sk = cc.join('_')+'_'+v.name;
        html += `<th data-sortkey="${escAttr(sk)}" class="${sortState.col===sk?'sorted':''}">${escHtml(cc.join(' / '))}<br/><span style="font-weight:400;font-size:10px;color:var(--accent)">${escHtml(v.name)} (${lbl})</span>${sortState.col===sk?(sortState.dir==='asc'?' ↑':' ↓'):''}</th>`;
      });
    });
  } else {
    valFields.forEach(v => {
      const lbl = AGGREGATIONS.find(a=>a.key===v.agg)?.label||v.agg;
      html += `<th data-sortkey="${escAttr(v.name)}" class="${sortState.col===v.name?'sorted':''}">${escHtml(v.name)} <span style="font-weight:400;font-size:10px;color:var(--accent)">(${lbl})</span>${sortState.col===v.name?(sortState.dir==='asc'?' ↑':' ↓'):''}</th>`;
    });
  }
  html += '</tr></thead><tbody>';

  const pivotIndex = buildPivotIndex(data, rowKeys, colKeys);

  let tableRows = [];
  (rowKeys.length ? rowCombos : [[]]).forEach(rc => {
    const byCol = pivotIndex.cellRows.get(pivotKeyOfCombo(rc)) || new Map();
    let cells = [];
    if (colKeys.length) {
      colCombos.forEach(cc => {
        const ck = pivotKeyOfCombo(cc);
        const subset = byCol.get(ck) || EMPTY_ROWS;
        valFields.forEach(v => {
          const colAll = v.agg === 'pctcol'
            ? (pivotIndex.colRows.get(ck) || EMPTY_ROWS).map(r => r[v.name])
            : grandTotals[v.name];
          cells.push({
            val: cellValueFor(v, subset, colAll, comboFilters(rowKeys, rc, colKeys, cc), fieldTables),
            sk: cc.join('_')+'_'+v.name,
          });
        });
      });
    } else {
      // With no column field there is exactly one bucket per row combo.
      const subset = rowKeys.length ? (byCol.get('') || EMPTY_ROWS) : data;
      valFields.forEach(v => {
        cells.push({
          val: cellValueFor(v, subset, grandTotals[v.name], comboFilters(rowKeys, rc, [], []), fieldTables),
          sk: v.name,
        });
      });
    }
    tableRows.push({ rc: rowKeys.length ? rc : ['All Data'], cells });
  });

  if (sortState.col) {
    tableRows.sort((a,b) => {
      const av = a.cells.find(c=>c.sk===sortState.col)?.val;
      const bv = b.cells.find(c=>c.sk===sortState.col)?.val;
      const an = typeof av==='string'&&av.includes('%') ? parseFloat(av) : Number(av);
      const bn = typeof bv==='string'&&bv.includes('%') ? parseFloat(bv) : Number(bv);
      return sortState.dir==='asc' ? an-bn : bn-an;
    });
  }

  lastPivotChartData = buildPivotChartData(tableRows, colKeys, colCombos, valFields);

  const drillable = !!nextDrillField();
  tableRows.forEach(({rc, cells}) => {
    const deepestValue = rc[rc.length - 1];
    html += drillable ? `<tr class="drillable" data-drill="${escAttr(deepestValue)}">` : '<tr>';
    rc.forEach(v => { html += `<td class="row-key">${escHtml(v)}</td>`; });
    cells.forEach(({val}) => { html += `<td class="num-cell">${escHtml(fmt(val))}</td>`; });
    html += '</tr>';
  });

  html += '<tr class="total-row">';
  (rowKeys.length ? rowKeys : ['x']).forEach((_,i) => { html += `<td class="row-key">${i===0?'Grand Total':''}</td>`; });
  if (colKeys.length) {
    colCombos.forEach(cc => {
      valFields.forEach(v => {
        const colAll = data.filter(row=>colKeys.every((k,i)=>row[k]===cc[i]));
        html += `<td class="num-cell">${escHtml(fmt(cellValueFor(v, colAll, grandTotals[v.name])))}</td>`;
      });
    });
  } else {
    valFields.forEach(v => { html += `<td class="num-cell">${escHtml(fmt(cellValueFor(v, data, grandTotals[v.name])))}</td>`; });
  }
  html += '</tr></tbody></table></div>';

  const tableWrap = document.createElement('div');
  tableWrap.innerHTML = html;
  const scrollDiv = tableWrap.firstElementChild;
  const tableEl = scrollDiv.querySelector('table');
  tableEl.id = `pivotTable-${vid}`;
  tableEl.querySelectorAll('th[data-sortkey]').forEach(th => {
    th.addEventListener('click', () => sortBy(th.dataset.sortkey));
  });
  // Left click drills down a level; right click jumps straight to the rows
  // behind the number, which is the quicker route when you just want evidence.
  tableEl.querySelectorAll('tr.drillable').forEach(tr => {
    tr.addEventListener('click', () => drillInto(tr.dataset.drill));
    tr.addEventListener('contextmenu', e => {
      e.preventDefault();
      showDrillThrough(zones.rows[zones.rows.length - 1], tr.dataset.drill);
    });
  });
  wrap.appendChild(scrollDiv);

  if (pivotViewMode === 'chart') {
    scrollDiv.style.display = 'none';
  }

  return wrap;
}

function sortBy(col) {
  sortState = sortState.col===col ? { col, dir: sortState.dir==='asc'?'desc':'asc' } : { col, dir:'desc' };
  renderReport();
}

