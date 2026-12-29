// ── Unified model: every table's columns available at once ────────────────
// Loads all tables, then joins whatever the relationships connect into one
// dataset. Everything downstream (pivot, calculations, dashboard) already works
// on a single flat table, so this reuses that path rather than teaching every
// view about multiple sources.
//
// Tables with no relationship to the rest cannot be combined — their numbers
// would be meaningless next to unrelated rows. Those are listed separately with
// a warning rather than silently joined on nothing.
let fieldSource = {};       // column -> the table it came from
let unrelatedTables = [];   // tables reachable in the list but not in the model
let fieldTreeOpen = {};     // table -> expanded?

async function loadAllTables() {
  const results = {};
  await Promise.all(availableTables.map(async t => {
    try { results[t.key] = await fetchTableForModel(t.key); } catch (e) { /* skip unreadable tables */ }
  }));
  return results;
}

// Walks the relationship graph from a starting table, joining as it goes.
function joinOrderFrom(startTable) {
  const visited = new Set([startTable]);
  const order = [];
  let progress = true;
  while (progress) {
    progress = false;
    for (const rel of relationships) {
      const fromIn = visited.has(rel.fromTable);
      const toIn = visited.has(rel.toTable);
      if (fromIn && !toIn) { order.push({ rel, attach: rel.toTable, reversed: false }); visited.add(rel.toTable); progress = true; }
      else if (toIn && !fromIn) { order.push({ rel, attach: rel.fromTable, reversed: true }); visited.add(rel.fromTable); progress = true; }
    }
  }
  return { order, visited };
}

async function buildUnifiedModel() {
  const loaded = await loadAllTables();
  const keys = Object.keys(loaded);
  if (!keys.length) throw new Error('No tables could be loaded.');

  // Start from the first table in a relationship, otherwise just the first table.
  const start = relationships.length ? relationships[0].fromTable : keys[0];
  const base = loaded[start];
  if (!base) throw new Error(`Table "${start}" could not be loaded.`);

  let rows = base.rows.slice();
  const numeric = new Set(base.numeric);
  const dims = new Set(base.dimensions);
  fieldSource = {};
  Object.keys(base.rows[0] || {}).forEach(c => { fieldSource[c] = start; });

  const { order, visited } = joinOrderFrom(start);
  for (const step of order) {
    const right = loaded[step.attach];
    if (!right) continue;
    const clauses = step.reversed
      ? step.rel.clauses.map(c => ({ fromCol: c.toCol, toCol: c.fromCol }))
      : step.rel.clauses;
    const before = rows.length ? Object.keys(rows[0]) : [];
    rows = joinRows(rows, right.rows, clauses, step.attach, step.rel.type);
    const after = rows.length ? Object.keys(rows[0]) : [];
    after.filter(c => !before.includes(c)).forEach(c => {
      const original = c.includes('.') ? c.split('.').slice(1).join('.') : c;
      if (right.numeric.includes(original)) numeric.add(c); else dims.add(c);
      fieldSource[c] = step.attach;
    });
  }

  unrelatedTables = keys.filter(k => !visited.has(k) && !bridgeTables[k]);
  return {
    rows,
    numeric: [...numeric],
    dimensions: [...dims].filter(d => !numeric.has(d)),
  };
}

// ── Fields tree ───────────────────────────────────────────────────────────
// Groups the available columns by the table they came from, so you can see the
// whole model at once instead of one table at a time.
function renderFieldsTree(listId, searchId, makeDragPayload) {
  const list = document.getElementById(listId);
  if (!list) return;
  const searchEl = searchId ? document.getElementById(searchId) : null;
  const term = searchEl ? searchEl.value.trim().toLowerCase() : '';
  list.innerHTML = '';

  const all = [
    ...fields.dimensions.map(f => ({ name: f, type: 'dim' })),
    ...fields.numeric.map(f => ({ name: f, type: 'num' })),
  ].filter(f => !term || f.name.toLowerCase().includes(term));

  // Group by source table, preserving a stable order.
  const groups = {};
  all.forEach(f => {
    const src = fieldSource[f.name] || currentTableLabel();
    (groups[src] = groups[src] || []).push(f);
  });
  const groupNames = Object.keys(groups);

  if (!groupNames.length) {
    const none = document.createElement('div');
    none.className = 'no-field-match';
    none.textContent = term ? `No field matches "${term}"` : 'No fields';
    list.appendChild(none);
    return;
  }

  groupNames.forEach(tbl => {
    const wrap = document.createElement('div');
    wrap.className = 'ft-table';
    // A search should reveal what it found rather than leaving it collapsed.
    const open = term ? true : (fieldTreeOpen[tbl] !== false);

    const head = document.createElement('div');
    head.className = 'ft-table-head';
    // Groups are keyed by fieldSource, which holds the table key (DAX reads
    // it); the heading shows the table's name, as Model does (mdlName).
    const shown = typeof mdlName === 'function' ? mdlName(tbl) : tbl;
    const caret = typeof icon === 'function' ? icon(open ? 'chevron-down' : 'chevron-right', { size: 12 }) : (open ? '\u25bc' : '\u25b6');
    head.innerHTML = `<span class="ft-caret">${caret}</span>
      <span class="ft-table-name" title="${escAttr(shown)}">${escHtml(shown)}</span>
      <span class="ft-table-count">${groups[tbl].length}</span>`;
    head.addEventListener('click', () => {
      fieldTreeOpen[tbl] = !open;
      renderFieldsTree(listId, searchId, makeDragPayload);
    });
    wrap.appendChild(head);

    if (open) {
      const cols = document.createElement('div');
      cols.className = 'ft-cols';
      groups[tbl].forEach(f => {
        const col = document.createElement('div');
        col.className = `ft-col ${f.type}`;
        col.draggable = true;
        // Report's type icons (rptFieldKind): number, text or date.
        const kind = typeof rptFieldKind === 'function'
          ? rptFieldKind(f.name, fieldSource[f.name] || currentTable, f.type === 'num', false)
          : (f.type === 'num' ? 'number' : 'text');
        col.dataset.kind = kind;
        const ic = typeof rptKindIconHtml === 'function' ? rptKindIconHtml(kind) : (f.type === 'num' ? '\u2211' : 'A');
        col.innerHTML = `<span class="ft-icon">${ic}</span>
          <span class="ft-col-name">${escHtml(f.name)}</span>`;
        col.title = `${f.name} \u2014 from ${shown}`;
        col.addEventListener('dragstart', () => { dragField = makeDragPayload(f); col.classList.add('dragging'); });
        col.addEventListener('dragend', () => col.classList.remove('dragging'));
        cols.appendChild(col);
      });
      wrap.appendChild(cols);
    }
    list.appendChild(wrap);
  });

  // Say plainly which tables could not be included, rather than leaving the
  // user to wonder why a column is missing.
  if (unrelatedTables.length && !term) {
    const warn = document.createElement('div');
    warn.className = 'ft-warn';
    warn.innerHTML = `<strong>Not in the model:</strong> ${unrelatedTables.map(escHtml).join(', ')}.
      Nothing links ${unrelatedTables.length > 1 ? 'these' : 'this'} to the other tables, so ${unrelatedTables.length > 1 ? 'their' : 'its'}
      columns can't be combined here. Add a relationship in the Model tab to include ${unrelatedTables.length > 1 ? 'them' : 'it'}.`;
    list.appendChild(warn);
  }
}

function currentTableLabel() {
  if (currentTable === 'model' || currentTable === 'all') return relationshipLabel();
  if (currentTable && currentTable.startsWith('query:')) {
    const q = savedQueries.find(x => 'query:' + x.id === currentTable);
    return q ? q.name : 'Query';
  }
  return currentTable || 'Data';
}

// ── Drill down and drill through ──────────────────────────────────────────
// Drill DOWN used to REPLACE the row field with the next dimension — click
// into a region and the Region column vanished, leaving only Product. That
// throws away exactly the context you just drilled from. A proper drill
// down ADDS the next dimension as another row column, scoped to whatever
// you clicked, so Region stays visible and Product appears alongside it —
// the same "outline form" a real pivot table shows when you expand a level,
// not a wholesale swap. Drill THROUGH is unrelated: it leaves the
// aggregation entirely and shows the underlying source rows.
let drillPath = [];       // [{ field, value }] — the filters applied by drilling
let drillHierarchy = [];  // the dimension order to descend through

function drillFilteredData() {
  let data = applyAllFilters(rawData, {});
  drillPath.forEach(step => {
    data = data.filter(r => String(r[step.field]) === String(step.value));
  });
  return data;
}

// The next dimension to descend into: whatever the user configured,
// otherwise the remaining dimensions in field order. Excludes every field
// already showing as a row column, not just the first one — with
// accumulating columns, all of them are "already used."
function nextDrillField() {
  const used = new Set([...drillPath.map(s => s.field), ...zones.rows]);
  const chain = drillHierarchy.length ? drillHierarchy : fields.dimensions;
  return chain.find(f => !used.has(f)) || null;
}

// `value` is whatever was clicked on the DEEPEST currently-shown row level
// (the last column in zones.rows) — drilling always descends from there.
function drillInto(value) {
  const field = zones.rows[zones.rows.length - 1];
  if (!field) return;
  const next = nextDrillField();
  if (!next) { showDrillThrough(field, value); return; }
  drillPath.push({ field, value });
  zones.rows.push(next);
  renderZonePills();
  renderReport();
}

function drillUp() {
  if (!drillPath.length) return;
  drillPath.pop();
  zones.rows.pop();
  renderZonePills();
  renderReport();
}

function drillToLevel(i) {
  if (i >= drillPath.length) return;
  // Row columns accumulate 1:1 with drill steps beyond however many the
  // user had configured before drilling started — truncate both back to
  // level i, keeping whatever was manually configured intact.
  const baseRowCount = zones.rows.length - drillPath.length;
  drillPath = drillPath.slice(0, i);
  zones.rows = zones.rows.slice(0, baseRowCount + i);
  renderZonePills();
  renderReport();
}

function buildDrillBar() {
  if (!drillPath.length && !zones.rows.length) return null;
  const bar = document.createElement('div');
  bar.className = 'drill-bar';

  if (drillPath.length) {
    const up = document.createElement('button');
    up.className = 'drill-up';
    up.textContent = '\u2191 Up';
    up.addEventListener('click', drillUp);
    bar.appendChild(up);
  }

  drillPath.forEach((step, i) => {
    const c = document.createElement('span');
    c.className = 'drill-crumb';
    c.textContent = `${step.field}: ${step.value}`;
    c.title = 'Back to this level';
    c.addEventListener('click', () => drillToLevel(i));
    bar.appendChild(c);
    const sep = document.createElement('span');
    sep.className = 'drill-sep';
    sep.textContent = '\u203a';
    bar.appendChild(sep);
  });

  if (zones.rows.length) {
    const cur = document.createElement('span');
    cur.className = 'drill-crumb current';
    cur.textContent = zones.rows[zones.rows.length - 1];
    bar.appendChild(cur);
  }

  const hint = document.createElement('span');
  hint.className = 'drill-hint';
  const next = nextDrillField();
  hint.textContent = next
    ? `Click a row to drill into ${next} \u00b7 right-click to see the underlying rows`
    : 'Click a row to see the underlying rows';
  bar.appendChild(hint);
  return bar;
}

// Drill through: the actual source rows behind an aggregated value.
function showDrillThrough(field, value) {
  const scoped = drillFilteredData().filter(r => field ? String(r[field]) === String(value) : true);
  const label = drillPath.map(s => `${s.field}: ${s.value}`).concat(field ? `${field}: ${value}` : []).join('  \u203a  ');

  const overlay = document.createElement('div');
  overlay.className = 'dt-overlay';
  overlay.id = 'drillThroughOverlay';

  const panel = document.createElement('div');
  panel.className = 'dt-panel';

  const head = document.createElement('div');
  head.className = 'dt-head';
  head.innerHTML = `<div>
      <div class="dt-title">Underlying rows</div>
      <div class="dt-sub">${escHtml(label || 'All data')}</div>
    </div>`;
  const close = document.createElement('span');
  close.className = 'dt-close';
  close.textContent = '\u00d7';
  close.addEventListener('click', () => overlay.remove());
  head.appendChild(close);

  const body = document.createElement('div');
  body.className = 'dt-body';
  if (!scoped.length) {
    body.innerHTML = '<div class="no-saved" style="padding:24px;text-align:center;">No rows behind this value.</div>';
  } else {
    const cols = Object.keys(scoped[0]);
    let html = '<div class="pivot-scroll"><table id="drillThroughTable"><thead><tr>' +
      cols.map(c => `<th>${escHtml(c)}</th>`).join('') + '</tr></thead><tbody>';
    scoped.slice(0, 500).forEach(r => {
      html += '<tr>' + cols.map(c => {
        const v = r[c];
        const isNum = typeof v === 'number';
        return `<td class="${isNum ? 'num-cell' : ''}">${v == null ? '\u2014' : escHtml(isNum ? fmt(v) : String(v))}</td>`;
      }).join('') + '</tr>';
    });
    html += '</tbody></table></div>';
    body.innerHTML = html;
  }

  const foot = document.createElement('div');
  foot.className = 'dt-foot';
  const stat = document.createElement('span');
  stat.className = 'dt-stat';
  stat.textContent = scoped.length > 500
    ? `${scoped.length.toLocaleString()} rows \u2014 showing the first 500`
    : `${scoped.length.toLocaleString()} row${scoped.length === 1 ? '' : 's'}`;
  foot.appendChild(stat);

  const xl = document.createElement('button');
  xl.className = 'btn btn-success btn-sm';
  xl.textContent = 'Export these rows';
  xl.style.marginLeft = 'auto';
  xl.addEventListener('click', () => {
    const t = document.getElementById('drillThroughTable');
    if (!t) return;
    const wb = XLSX.utils.table_to_book(t, { sheet: 'Detail' });
    XLSX.writeFile(wb, `drill_through_${Date.now()}.xlsx`);
  });
  foot.appendChild(xl);

  panel.appendChild(head); panel.appendChild(body); panel.appendChild(foot);
  overlay.appendChild(panel);
  overlay.addEventListener('click', e => { if (e.target === overlay) overlay.remove(); });
  document.body.appendChild(overlay);
}

// ── Visualization pane UI ─────────────────────────────────────────────────
// Mirrors the sidebar drop zones inside the visualization pane, so fields and
// formatting sit together the way they do in Power BI.
function renderVizWells() {
  const host = document.getElementById('vizWells');
  if (!host) return;
  host.innerHTML = '';
  [['rows', 'Axis / Rows', 'dim'], ['columns', 'Legend / Split by', 'dim'], ['values', 'Values', 'num']]
    .forEach(([key, label, want]) => {
      const well = document.createElement('div');
      well.className = 'viz-well';
      const h5 = document.createElement('h5');
      h5.textContent = label;
      well.appendChild(h5);

      const zone = document.createElement('div');
      zone.className = 'viz-well-zone';
      zones[key].forEach((item, i) => {
        const nm = key === 'values' ? item.name : item;
        const pill = document.createElement('div');
        pill.className = 'zone-pill' + (key === 'values' ? ' value-pill' : '');
        const t = document.createElement('span'); t.textContent = nm; pill.appendChild(t);
        if (key === 'values') {
          const badge = document.createElement('span');
          badge.className = 'agg-badge';
          badge.textContent = (AGGREGATIONS.find(a => a.key === item.agg) || {}).label || item.agg;
          pill.appendChild(badge);
          pill.addEventListener('click', e => { if (!e.target.classList.contains('remove')) openAggModal(i); });
        }
        const rm = document.createElement('span');
        rm.className = 'remove'; rm.textContent = '\u00d7';
        rm.addEventListener('click', e => { e.stopPropagation(); removeFromZone(key, i); renderVizWells(); });
        pill.appendChild(rm);
        zone.appendChild(pill);
      });
      if (!zones[key].length) {
        const hint = document.createElement('span');
        hint.style.cssText = 'font-size:11px;color:var(--muted);';
        hint.textContent = want === 'num' ? 'Drop a measure' : 'Drop a field';
        zone.appendChild(hint);
      }
      zone.addEventListener('dragover', e => { if (dragField) { e.preventDefault(); zone.classList.add('over'); } });
      zone.addEventListener('dragleave', () => zone.classList.remove('over'));
      zone.addEventListener('drop', e => {
        e.preventDefault(); zone.classList.remove('over');
        if (!dragField) return;
        onDrop(e, key);
        renderVizWells();
      });
      well.appendChild(zone);
      host.appendChild(well);
    });
}

function renderVizGallery() {
  const el = document.getElementById('vizGallery');
  if (!el) return;
  el.innerHTML = '';

  /* Grouped, because there are now thirty-four types and a flat wall of
     unlabelled icons is a lookup table you have to hover your way through.
     The grouping key is the type's own `group`, so a type added later lands
     in the right place without this function knowing about it. Anything with
     no group is one of the originals and stays under "Standard", first,
     because that is where an existing user's muscle memory points. */
  const order = (typeof BK_GROUP_ORDER !== 'undefined' && BK_GROUP_ORDER)
    || ['Comparison', 'Trend', 'Part to whole', 'Distribution', 'Flow', 'Single value', 'Detail'];
  const groups = new Map();
  CHART_TYPES.forEach(t => {
    const key = t.group || 'Comparison';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t);
  });
  const ordered = order.filter(g => groups.has(g))
    .concat([...groups.keys()].filter(g => order.indexOf(g) === -1));

  ordered.forEach(name => {
    const types = groups.get(name) || [];
    if (!types.length) return;
    const head = document.createElement('div');
    head.className = 'viz-gallery-head';
    head.textContent = name;
    // What distinguishes the group, said once, rather than on every chip.
    head.title = {
      'Comparison': 'Sizes side by side, category against category.',
      'Trend': 'A measure over time, where the shape is the message.',
      'Part to whole': 'How one figure divides into its components.',
      'Distribution': 'Spread, density and where the outliers are.',
      'Flow': 'How a quantity moves from one thing to another.',
      'Single value': 'One number, against a target or on its own.',
      'Detail': 'The rows themselves.',
    }[name] || '';
    el.appendChild(head);

    const row = document.createElement('div');
    row.className = 'viz-gallery-row';
    types.forEach(t => {
      const chip = document.createElement('div');
      chip.className = 'viz-chip' + (t.id === pivotChartType ? ' active' : '');
      chip.title = t.name;
      chip.dataset.type = t.id;
      chip.innerHTML = `<svg viewBox="0 0 24 24"><path d="${t.icon}"/></svg>`;
      chip.addEventListener('click', () => {
        pivotChartType = t.id;
        renderVizGallery();
        renderFormatSections();   // available options differ per chart type
        renderReport();
      });
      row.appendChild(chip);
    });
    el.appendChild(row);
  });
}

// Each control declares what it edits; one generic builder renders them all,
// so adding an option later means adding a line here rather than new UI code.
function fmtControl(kind, path, label, extra) {
  return { kind, path, label, ...(extra || {}) };
}
// Each control is handed the exact config object it edits and the callbacks to
// run afterwards. This used to rely on shared mutable pointers, which meant the
// Pivot pane could end up editing a dashboard tile after you had visited the
// Dashboard once — silently, because both surfaces look the same.
function setCfgOn(cfgObj, path, val) {
  const parts = path.split('.');
  const last = parts.pop();
  parts.reduce((o, k) => o[k], cfgObj)[last] = val;
}
function getCfgFrom(cfgObj, path) {
  return path.split('.').reduce((o, k) => (o == null ? o : o[k]), cfgObj);
}

// Power BI and Tableau both keep the common controls visible and tuck the rest
// away. Basic covers what most reports need; All exposes everything.
let fmtLevel = 'basic';
const BASIC_SECTIONS = ['Title', 'Legend', 'Data labels', 'Colours'];

function formatSectionsFor(typeId, level) {
  const all = formatSectionsAll(typeId);
  if ((level || fmtLevel) === 'all') return all;
  return all.filter(([name]) => BASIC_SECTIONS.includes(name));
}

function formatSectionsAll(typeId) {
  const def = chartTypeDef(typeId);
  const isArc = ['pie','doughnut','polarArea'].includes(def.base);
  const isKpi = def.base === 'kpi';
  const secs = [];

  if (!isKpi) {
    secs.push(['Title', [
      fmtControl('toggle', 'title.show', 'Show title'),
      fmtControl('text',   'title.text', 'Title text'),
      fmtControl('range',  'title.size', 'Font size', { min: 10, max: 24 }),
      fmtControl('select', 'title.align', 'Alignment', { options: [['start','Left'],['center','Centre'],['end','Right']] }),
    ]]);
    secs.push(['Legend', [
      fmtControl('toggle', 'legend.show', 'Show legend'),
      fmtControl('select', 'legend.position', 'Position', { options: [['top','Top'],['bottom','Bottom'],['left','Left'],['right','Right']] }),
      fmtControl('range',  'legend.size', 'Font size', { min: 8, max: 18 }),
    ]]);
    secs.push(['Data labels', [
      fmtControl('toggle', 'labels.show', 'Show values on chart'),
      fmtControl('range',  'labels.decimals', 'Decimal places', { min: 0, max: 4 }),
    ]]);
  }

  if (!isKpi) {
    secs.push(['Tooltip', [fmtControl('toggle', 'tooltip.show', 'Show on hover')]]);
  }
  if (!isKpi && (def.base === 'radar' || def.base === 'polarArea')) {
    secs.push(['Radial axis', [
      fmtControl('toggle', 'rAxis.showTicks', 'Show axis numbers'),
      fmtControl('toggle', 'rAxis.grid', 'Show rings'),
    ]]);
  }
  if (!isArc && !isKpi && def.base !== 'radar' && def.base !== 'polarArea') {
    const valueOnY = !def.horizontal;
    secs.push(['X axis', [
      fmtControl('toggle', 'xAxis.show', 'Show axis'),
      fmtControl('text',   'xAxis.title', 'Axis title'),
      fmtControl('toggle', 'xAxis.grid', 'Gridlines'),
    ]]);
    secs.push(['Y axis', [
      fmtControl('toggle', 'yAxis.show', 'Show axis'),
      fmtControl('text',   'yAxis.title', 'Axis title'),
      fmtControl('toggle', 'yAxis.grid', 'Gridlines'),
      ...(valueOnY ? [fmtControl('toggle', 'yAxis.beginAtZero', 'Start at zero')] : []),
    ]]);
  }

  secs.push(['Colours', [
    fmtControl('palette',   'palette', 'Solid palettes'),
    fmtControl('gradient',  'palette', 'Gradient presets'),
    fmtControl('gradbuild', 'customGradient', 'Build your own gradient'),
    fmtControl('custom',    'customColors', 'Custom series colours'),
  ]]);

  const style = [];
  if (def.base === 'line' || def.combo || def.base === 'radar') {
    style.push(fmtControl('toggle', 'style.smooth', 'Smooth lines'));
    style.push(fmtControl('range', 'style.pointRadius', 'Point size', { min: 0, max: 8 }));
    style.push(fmtControl('range', 'style.borderWidth', 'Line width', { min: 1, max: 6 }));
  }
  if (def.area || def.base === 'radar') style.push(fmtControl('range', 'style.fillOpacity', 'Fill opacity %', { min: 0, max: 100, step: 5 }));
  if (def.base === 'bar') style.push(fmtControl('range', 'style.barPercent', 'Bar width %', { min: 30, max: 100, step: 5 }));
  if (!isKpi) style.push(fmtControl('range', 'style.height', 'Chart height', { min: 220, max: 720, step: 20 }));
  if (style.length) secs.push(['Style', style]);

  if (!def.percent) {
    secs.push(['Numbers', [
      fmtControl('range',  'numbers.decimals', 'Decimal places', { min: 0, max: 4 }),
      fmtControl('toggle', 'numbers.compact', 'Compact (1.2M)'),
      fmtControl('text',   'numbers.prefix', 'Prefix', { placeholder: '₹' }),
      fmtControl('text',   'numbers.suffix', 'Suffix', { placeholder: '%' }),
    ]]);
  }
  return secs;
}

function renderFormatSections(overrideCtx) {
  const host = document.getElementById('fmtSections');
  if (!host) return;
  // Explicit context: these controls edit a viz config and redraw whatever
  // owns it. Defaults to the Pivot Builder's own config/redraw/chart-type
  // when called with no argument, so every existing caller (Reset
  // formatting, the Basic/All toggle, opening a section) keeps working
  // unchanged — the Report Canvas passes its own context instead.
  const ctx = overrideCtx || {
    cfg: vizConfig,
    redraw: () => renderReport(),
    rerender: () => renderFormatSections(),
    seriesSource: lastPivotChartData,
    chartType: pivotChartType,
  };
  host.innerHTML = '';
  formatSectionsFor(ctx.chartType || pivotChartType).forEach(([name, controls]) => {
    const sec = document.createElement('div');
    sec.className = 'fmt-section';

    const head = document.createElement('div');
    head.className = 'fmt-head';
    const isOpen = !!fmtOpen[name];
    head.innerHTML = `<span>${name}</span><span class="caret">${isOpen ? '▼' : '▶'}</span>`;
    head.addEventListener('click', () => { fmtOpen[name] = !fmtOpen[name]; renderFormatSections(overrideCtx); });
    sec.appendChild(head);

    if (isOpen) {
      const body = document.createElement('div');
      body.className = 'fmt-body';
      controls.forEach(c => body.appendChild(buildFmtControl(c, ctx)));
      sec.appendChild(body);
    }
    host.appendChild(sec);
  });
}

function buildFmtControl(c, ctx) {
  const cfg = ctx.cfg;
  const redraw = ctx.redraw;
  const rerender = ctx.rerender;
  const get = (path) => getCfgFrom(cfg, path);
  const set = (path, v) => { setCfgOn(cfg, path, v); redraw(); };

  const row = document.createElement('div');
  row.className = 'fmt-row' + (['palette','gradient','custom','gradbuild'].includes(c.kind) ? ' full' : '');
  const lbl = document.createElement('label');
  lbl.textContent = c.label;
  row.appendChild(lbl);

  if (c.kind === 'toggle') {
    const t = document.createElement('div');
    t.className = 'fmt-toggle' + (get(c.path) ? ' on' : '');
    t.addEventListener('click', () => { set(c.path, !get(c.path)); t.classList.toggle('on'); });
    row.appendChild(t);

  } else if (c.kind === 'text') {
    const i = document.createElement('input');
    i.type = 'text';
    i.value = get(c.path) || '';
    if (c.placeholder) i.placeholder = c.placeholder;
    i.addEventListener('input', () => set(c.path, i.value));
    row.appendChild(i);

  } else if (c.kind === 'range') {
    const wrap = document.createElement('div');
    wrap.style.cssText = 'display:flex;align-items:center;gap:6px;';
    const i = document.createElement('input');
    i.type = 'range';
    i.min = c.min; i.max = c.max; i.step = c.step || 1;
    i.value = get(c.path);
    i.style.width = '82px';
    const out = document.createElement('span');
    out.style.cssText = 'font-size:11px;color:var(--accent);min-width:30px;text-align:right;';
    out.textContent = get(c.path);
    i.addEventListener('input', () => { out.textContent = i.value; set(c.path, Number(i.value)); });
    wrap.appendChild(i); wrap.appendChild(out);
    row.appendChild(wrap);

  } else if (c.kind === 'select') {
    const sel = document.createElement('select');
    c.options.forEach(([v, t]) => {
      const o = document.createElement('option');
      o.value = v; o.textContent = t;
      if (get(c.path) === v) o.selected = true;
      sel.appendChild(o);
    });
    sel.addEventListener('change', () => set(c.path, sel.value));
    row.appendChild(sel);

  } else if (c.kind === 'palette') {
    const wrap = document.createElement('div');
    wrap.className = 'palette-row';
    Object.entries(PALETTES).forEach(([name, cols]) => {
      const opt = document.createElement('div');
      opt.className = 'palette-opt' + (cfg.palette === name && !cfg.customGradient && !(cfg.customColors || []).length ? ' active' : '');
      opt.title = name;
      cols.slice(0, 4).forEach(col => {
        const sw = document.createElement('div');
        sw.className = 'palette-sw';
        sw.style.background = col;
        opt.appendChild(sw);
      });
      opt.addEventListener('click', () => {
        cfg.palette = name;
        cfg.customColors = [];       // an explicit palette choice clears per-series picks
        cfg.customGradient = null;   // ...and any custom gradient
        rerender(); redraw();
      });
      wrap.appendChild(opt);
    });
    row.appendChild(wrap);

  } else if (c.kind === 'gradient') {
    const wrap = document.createElement('div');
    wrap.className = 'palette-row';
    Object.entries(GRADIENTS).forEach(([name, pairs]) => {
      const opt = document.createElement('div');
      opt.className = 'palette-opt' + (cfg.palette === name && !cfg.customGradient ? ' active' : '');
      opt.title = name;
      pairs.slice(0, 4).forEach(pair => {
        const sw = document.createElement('div');
        sw.className = 'palette-sw';
        sw.style.background = 'linear-gradient(to bottom, ' + pair[0] + ', ' + pair[1] + ')';
        opt.appendChild(sw);
      });
      opt.addEventListener('click', () => {
        cfg.palette = name;
        cfg.customColors = [];
        cfg.customGradient = null;
        rerender(); redraw();
      });
      wrap.appendChild(opt);
    });
    row.appendChild(wrap);

  } else if (c.kind === 'gradbuild') {
    // Pick 2-4 colours and they blend smoothly. This is the "choose your own"
    // version of the presets above, which are fixed two-colour ramps.
    const wrap = document.createElement('div');
    wrap.style.cssText = 'display:flex;flex-direction:column;gap:7px;';
    if (!cfg.customGradient) cfg.customGradient = { stops: ['#4f8ef7', '#7c5cfc'], perSeries: false, active: false };
    const g = cfg.customGradient;

    const preview = document.createElement('div');
    preview.style.cssText = 'height:24px;border-radius:6px;border:1px solid var(--border);';
    const paint = () => { preview.style.background = 'linear-gradient(to right, ' + g.stops.join(', ') + ')'; };
    paint();
    wrap.appendChild(preview);

    const stopsRow = document.createElement('div');
    stopsRow.style.cssText = 'display:flex;gap:6px;align-items:center;flex-wrap:wrap;';
    g.stops.forEach((col, i) => {
      const pk = document.createElement('input');
      pk.type = 'color';
      pk.value = toHex(col);
      pk.title = 'Colour ' + (i + 1);
      pk.style.cssText = 'width:34px;height:26px;padding:0;border:1px solid var(--border);border-radius:5px;background:none;cursor:pointer;';
      pk.addEventListener('input', () => {
        g.stops[i] = pk.value;
        g.active = true;
        cfg.customColors = [];
        paint();
        redraw();
      });
      stopsRow.appendChild(pk);
    });
    wrap.appendChild(stopsRow);

    const btns = document.createElement('div');
    btns.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap;';
    if (g.stops.length < 4) {
      const add = document.createElement('button');
      add.className = 'btn btn-ghost btn-sm';
      add.textContent = '+ colour';
      add.addEventListener('click', () => {
        g.stops.push(g.stops[g.stops.length - 1]);
        g.active = true; cfg.customColors = [];
        rerender(); redraw();
      });
      btns.appendChild(add);
    }
    if (g.stops.length > 2) {
      const rm = document.createElement('button');
      rm.className = 'btn btn-ghost btn-sm';
      rm.textContent = '\u2212 colour';
      rm.addEventListener('click', () => {
        g.stops.pop();
        g.active = true; cfg.customColors = [];
        rerender(); redraw();
      });
      btns.appendChild(rm);
    }
    const apply = document.createElement('button');
    apply.className = g.active ? 'btn btn-ghost btn-sm' : 'btn btn-primary btn-sm';
    apply.textContent = g.active ? 'Turn off' : 'Use this gradient';
    apply.addEventListener('click', () => {
      g.active = !g.active;
      if (g.active) cfg.customColors = [];
      rerender(); redraw();
    });
    btns.appendChild(apply);
    wrap.appendChild(btns);

    // How the ramp is distributed: within each bar/slice, or spread so each
    // series takes a different band of the same ramp.
    const modeSel = document.createElement('select');
    [['false', 'Blend inside each bar'], ['true', 'Spread across series']].forEach(([v, t]) => {
      const o = document.createElement('option'); o.value = v; o.textContent = t;
      if (String(!!g.perSeries) === v) o.selected = true;
      modeSel.appendChild(o);
    });
    modeSel.style.cssText = 'width:100%;background:var(--surface2);border:1px solid var(--border);color:var(--text);border-radius:6px;padding:4px 6px;font-size:11px;outline:none;';
    modeSel.addEventListener('change', () => {
      g.perSeries = modeSel.value === 'true';
      g.active = true; cfg.customColors = [];
      redraw();
    });
    wrap.appendChild(modeSel);

    row.appendChild(wrap);

  } else if (c.kind === 'custom') {
    const wrap = document.createElement('div');
    wrap.style.cssText = 'display:flex;flex-direction:column;gap:6px;';
    const src = ctx.seriesSource;
    const series = (src && src.datasets) ? src.datasets : [];
    const seriesNames = series.length ? series.map(d => d.label) : (src ? src.labels : []).slice(0, 8);
    if (!seriesNames.length) {
      const hint = document.createElement('div');
      hint.className = 'no-saved';
      hint.textContent = 'Build a chart first, then set colours per series.';
      wrap.appendChild(hint);
    } else {
      const current = paletteFor(cfg);
      seriesNames.slice(0, 12).forEach((name, i) => {
        const line = document.createElement('div');
        line.style.cssText = 'display:flex;align-items:center;gap:8px;font-size:12px;';
        const picker = document.createElement('input');
        picker.type = 'color';
        picker.value = toHex(current[i % current.length]);
        picker.style.cssText = 'width:30px;height:24px;padding:0;border:1px solid var(--border);border-radius:5px;background:none;cursor:pointer;flex-shrink:0;';
        const lab = document.createElement('span');
        lab.style.cssText = 'color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
        lab.textContent = name;
        picker.addEventListener('input', () => {
          const base = paletteFor(cfg);
          const cols = (cfg.customColors && cfg.customColors.length)
            ? cfg.customColors.slice()
            : seriesNames.map((_, j) => toHex(base[j % base.length]));
          cols[i] = picker.value;
          cfg.customColors = cols;
          if (cfg.customGradient) cfg.customGradient.active = false;
          redraw();
        });
        line.appendChild(picker); line.appendChild(lab);
        wrap.appendChild(line);
      });
      const clear = document.createElement('button');
      clear.className = 'btn btn-ghost btn-sm';
      clear.textContent = 'Clear custom colours';
      clear.style.marginTop = '2px';
      clear.addEventListener('click', () => { cfg.customColors = []; rerender(); redraw(); });
      wrap.appendChild(clear);
    }
    row.appendChild(wrap);
  }
  return row;
}

[['fieldSearch', renderFieldList], ['calcFieldSearch', renderCalcFieldList], ['rbFieldSearch', renderRbFieldList]]
  .forEach(([id, fn]) => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('input', fn);
  });

(function wireModel() {
  const canvas = document.getElementById('modelCanvas');
  if (!canvas) return;
  // Dropping a table from the sidebar places it where you dropped it.
  canvas.addEventListener('dragover', e => e.preventDefault());
  canvas.addEventListener('drop', e => {
    const payload = e.dataTransfer.getData('text/plain') || '';
    if (!payload.startsWith('modeltable:')) return;
    e.preventDefault();
    const table = payload.slice('modeltable:'.length);
    if (modelCards.some(c => c.table === table)) { showToast('That table is already on the canvas'); return; }
    const rect = canvas.getBoundingClientRect();
    const x = Math.max(0, e.clientX - rect.left - 100);
    const y = Math.max(0, e.clientY - rect.top - 20);
    addModelCard(table).then(() => {
      const card = modelCards.find(c => c.table === table);
      if (card) { card.x = x; card.y = y; renderModelCanvas(); }
    });
  });
  // Clicking empty canvas clears the selected connector.
  canvas.addEventListener('click', e => {
    if (e.target === canvas || e.target.closest('.mdl-noodles')) {
      selectedRelId = null;
      renderModelCanvas();
      renderJoinEditor();
    }
  });
})();

(function wireDashboard() {
  const add = document.getElementById('dashAddBtn');
  if (!add) return;
  if (typeof icon === 'function') add.innerHTML = icon('plus', { size: 13 }) + '<span>Add visual</span>';
  add.addEventListener('click', addDashTile);
  document.getElementById('dashPdfBtn').addEventListener('click', exportDashboardPDF);
  document.getElementById('dashPngBtn').addEventListener('click', exportDashboardPNG);
})();

(function wireQueryWindow() {
  const runBtn = document.getElementById('qRunBtn');
  if (!runBtn) return;
  runBtn.addEventListener('click', runQuery);
  document.getElementById('qSaveBtn').addEventListener('click', saveQueryAsTable);
  document.getElementById('qExplainBtn').addEventListener('click', explainQuery);
  document.getElementById('qSaveViewBtn').addEventListener('click', focusSaveAsView);
  document.getElementById('qEditor').addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); runQuery(); }
  });
  renderSavedQueries();
})();

(function wireReportCanvas() {
  const addBtn = document.getElementById('addVisualBtn');
  if (!addBtn) return;
  // No menu: a Table lands on the canvas and the gallery in the
  // Visualizations pane is how you change it to anything else.
  addBtn.addEventListener('click', () => addReportVisual());

  const fieldSearch = document.getElementById('rptFieldSearch');
  if (fieldSearch) fieldSearch.addEventListener('input', renderReportFieldsPanel);

  if (typeof wireVizModeTabs === 'function') wireVizModeTabs();
  if (typeof wireFiltersPane === 'function') wireFiltersPane();
  if (typeof wireRail === 'function') wireRail();

  const prev = document.getElementById('rptPagePrev');
  const next = document.getElementById('rptPageNext');
  if (prev) prev.addEventListener('click', () => stepReportPage(-1));
  if (next) next.addEventListener('click', () => stepReportPage(1));
  if (typeof initCanvasRubberBand === 'function') initCanvasRubberBand();
  document.addEventListener('keydown', e => {
    const pivotVisible = document.getElementById('pivotViewWrap') &&
      document.getElementById('pivotViewWrap').style.display !== 'none';
    if (!pivotVisible || !reportEditMode) return;
    const tag = (document.activeElement && document.activeElement.tagName) || '';
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
    if ((e.key === 'Delete' || e.key === 'Backspace') && selectedVisualIds.length) { e.preventDefault(); deleteSelectedVisuals(); }
    if (e.key === 'Escape') { selectVisual(null); }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c' && selectedVisualIds.length) copySelectedVisuals();
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v' && typeof reportClipboard !== 'undefined' && reportClipboard.length) pasteVisuals();
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd' && selectedVisualIds.length) { e.preventDefault(); duplicateSelectedVisuals(); }
  });
  // The alignment toolbar only makes sense with 2+ visuals selected —
  // polled the same lightweight way the header's unsaved-changes dot is.
  setInterval(() => {
    const bar = document.getElementById('rptAlignToolbar');
    if (bar) bar.style.display = selectedVisualIds.length >= 2 ? 'flex' : 'none';
  }, 400);
})();

document.getElementById('tableSelect').addEventListener('change', async e => {
  currentTable = e.target.value;
  resetAllStateForTableSwitch();
  await boot();
  const meta = availableTables.find(t => t.key === currentTable);
  updateHeaderSubtitle();
  showToast(`Switched to ${meta ? meta.label : currentTable} — report cleared`);
});
// vizPaneToggle/vizResetBtn belonged to the old single-result Pivot
// Builder's Visualization pane; the Report workspace's properties panel is
// always visible now (no toggle) and its own Format tab has its own reset
// affordance. Guarded rather than removed since report-builder.js (a
// different, out-of-scope workspace) still references the same toggle id
// for its own pane.
const vizPaneToggleBtn = document.getElementById('vizPaneToggle');
if (vizPaneToggleBtn) {
  vizPaneToggleBtn.addEventListener('click', () => {
    const pane = document.getElementById('vizPane');
    if (pane) pane.style.display = pane.style.display === 'none' ? '' : 'none';
  });
}
const vizResetBtnEl = document.getElementById('vizResetBtn');
if (vizResetBtnEl) {
  vizResetBtnEl.addEventListener('click', () => {
    vizConfig = JSON.parse(JSON.stringify(DEFAULT_VIZ));
    renderFormatSections();
    if (typeof renderReport === 'function') renderReport();
    showToast('Formatting reset');
  });
}
document.querySelectorAll('.fmt-level-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.fmt-level-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    fmtLevel = btn.dataset.level;
    renderFormatSections();
  });
});
renderVizGallery();
renderVizWells();
renderFormatSections();
document.getElementById('calcRunBtn').addEventListener('click', runCalculation);

boot().then(() => { if (typeof updateHeaderSubtitle === 'function') updateHeaderSubtitle(); }).then(loadMostRecentReportOnBoot);
