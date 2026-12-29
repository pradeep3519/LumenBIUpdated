/* ===========================================================================
   public/js/report-build-assist.js — help while building a report.

   1. Drag feedback. While a field from the Fields pane is being dragged,
      every place it can go is outlined (wells, filter drop zones, the
      canvas), and a visual under the pointer says which well the field will
      land in. Dropping on empty canvas makes a new visual there (a card for
      a number, a table for a category). That last part is new: the empty
      page always said "Drag a field here" and dropping did nothing.
   2. Suggestions. An empty page offers starter visuals built from the
      current table's own columns; a selected visual suggests chart types
      that suit the fields it has.
   3. Empty states. A visual that is missing a field says which one, with a
      button that opens the field picker for that well.
   =========================================================================== */

let rbaDrag = null;   // { field, isMeasure, table, numeric } while a field is being dragged

function rbaStartDrag(info) {
  rbaDrag = info;
  document.body.classList.add('rpt-dragging-field');
}
function rbaEndDrag() {
  rbaDrag = null;
  document.body.classList.remove('rpt-dragging-field');
  document.querySelectorAll('.rpt-visual.drop-target').forEach(el => { el.classList.remove('drop-target'); delete el.dataset.dropHint; });
}
document.addEventListener('dragend', rbaEndDrag, true);
document.addEventListener('drop', () => setTimeout(rbaEndDrag, 0), true);

// Which well addFieldToVisualDefaultWell would choose, without changing
// anything, for the "Add to Y Axis" hint.
function rbaTargetWell(v, info) {
  if (!info) return null;
  if (v.type === 'slicer') return { label: 'Field' };
  const wells = typeof wellsFor === 'function' ? wellsFor(v.type) : [];
  const numeric = info.isMeasure || info.numeric;
  return (numeric ? wells.find(w => w.key === 'values') : wells.find(w => w.key !== 'values')) || wells[0] || null;
}

function rbaDropHint(v) {
  const w = rbaTargetWell(v, rbaDrag);
  if (!w) return '';
  const already = w.key === 'values' ? (v.values || []).some(x => x.name === rbaDrag.field) : (v[w.key] || []).includes(rbaDrag.field);
  return already ? `${rbaDrag.field} is already here` : `Add ${rbaDrag.field} to ${w.label || w.key}`;
}

// ── Drop on empty canvas: a new visual where it was dropped ──────────────
function rbaWireCanvasDrop() {
  const wrap = document.querySelector('#pivotViewWrap .rpt-canvas-wrap');
  if (!wrap || wrap.dataset.rbaWired) return;
  wrap.dataset.rbaWired = '1';
  const onCanvas = e => !e.target.closest('.rpt-visual');
  wrap.addEventListener('dragover', e => {
    if (!rbaDrag || !reportEditMode || !onCanvas(e)) { wrap.classList.remove('rba-drop-new'); return; }
    e.preventDefault();
    wrap.classList.add('rba-drop-new');
  });
  wrap.addEventListener('dragleave', e => { if (!wrap.contains(e.relatedTarget)) wrap.classList.remove('rba-drop-new'); });
  wrap.addEventListener('drop', e => {
    wrap.classList.remove('rba-drop-new');
    if (!reportEditMode || !onCanvas(e)) return;
    let payload;
    try { payload = JSON.parse(e.dataTransfer.getData('text/plain')); } catch (err) { return; }
    if (!payload || !payload.field) return;
    e.preventDefault();
    const canvas = document.getElementById('reportCanvas');
    const r = canvas.getBoundingClientRect();
    const zoom = (typeof lmCanvasZoom !== 'undefined' && lmCanvasZoom) || (canvas.getBoundingClientRect().width / (canvas.offsetWidth || 1)) || 1;
    const x = Math.max(0, Math.round((e.clientX - r.left) / zoom));
    const y = Math.max(0, Math.round((e.clientY - r.top) / zoom));
    const numeric = !payload.hierarchy && (payload.isMeasure || rbaIsNumeric(payload.field, payload.table));
    rbaAddVisual(numeric ? 'card' : 'table', {
      x, y, clamp: true, tableKey: payload.table || currentTable,
      // A hierarchy dropped on the page becomes a table of all its levels.
      rows: numeric ? [] : (Array.isArray(payload.hierarchy) && payload.hierarchy.length ? payload.hierarchy.slice() : [payload.field]),
      values: numeric ? [{ name: payload.field, agg: payload.isMeasure ? 'measure' : 'sum',
        measureId: payload.isMeasure && typeof measures !== 'undefined' ? (measures.find(m => m.name === payload.field) || {}).id : undefined }] : [],
    });
  });
}

function rbaIsNumeric(field, tableKey) {
  const t = (typeof availableTables !== 'undefined' ? availableTables : []).find(x => x.key === (tableKey || currentTable));
  return t ? (t.numeric || []).includes(field) : (fields.numeric || []).includes(field);
}

// Adds a visual through the normal path, then gives it fields and a place.
function rbaAddVisual(type, spec) {
  addReportVisual(type);
  const v = currentPage().visuals.at(-1);
  if (spec.x != null) v.x = spec.x;
  if (spec.y != null) v.y = spec.y;
  if (spec.w) v.w = spec.w;
  if (spec.h) v.h = spec.h;
  if (spec.tableKey) v.tableKey = spec.tableKey;
  v.rows = spec.rows || [];
  v.cols = spec.cols || [];
  v.values = spec.values || [];
  if (spec.title) v.title = spec.title;
  if (spec.clamp && typeof rptClampToPage === 'function') rptClampToPage(currentPage(), v);
  (spec.rows || []).forEach(f => { if (typeof noteFieldTable === 'function') noteFieldTable(v, f, v.tableKey); });
  selectedVisualIds = [v.id];
  renderReportCanvas();
  renderPropertiesPanel();
  return v;
}

// ── What the current table offers, for suggestions ───────────────────────
const RBA_IDISH = c => /(^|_)(id|key|code)$/i.test(c) || /[a-z](Id|ID|Key|Code)$/.test(c);
const RBA_TIMEISH = c => /date|month|period|week|quarter|^year$|yearmonth/i.test(c);

function rbaTableShape(tableKey) {
  const key = tableKey || currentTable;
  const t = (typeof availableTables !== 'undefined' ? availableTables : []).find(x => x.key === key);
  // Columns whose names suggest an amount people add up come first (AUM,
  // amount, value, sales...). A price or a rate summed over months is a
  // number nobody wants; the name is the only hint available.
  const additive = c => /aum|amount|value|revenue|sales|total|qty|quantity|cost|profit|spend|balance|volume|units|count/i.test(c);
  const nums = ((t && t.numeric) || fields.numeric || []).filter(c => !RBA_IDISH(c) && !/^year$/i.test(c))
    .sort((a, b) => (additive(b) ? 1 : 0) - (additive(a) ? 1 : 0));
  const dims = ((t && t.dimensions) || fields.dimensions || []).filter(c => !RBA_IDISH(c));
  const rows = key === currentTable && Array.isArray(rawData) ? rawData : [];
  const distinct = c => rows.length ? new Set(rows.slice(0, 5000).map(r => r[c])).size : null;
  const time = dims.find(RBA_TIMEISH) || ((t && t.numeric) || []).find(c => /^year$/i.test(c)) || null;
  const cats = dims.filter(c => !RBA_TIMEISH(c)).map(c => ({ name: c, n: distinct(c) }))
    .filter(c => c.n == null || (c.n > 1 && c.n <= 50)).sort((a, b) => (a.n || 99) - (b.n || 99));
  return { key, label: t ? t.label : key, nums, cats, time };
}

function rbaStarterIdeas(tableKey) {
  const s = rbaTableShape(tableKey);
  const m = s.nums[0];
  const small = s.cats.find(c => c.n != null && c.n <= 8) || s.cats[0];
  const big = s.cats.find(c => c !== small) || small;
  const ideas = [];
  if (m) ideas.push({ type: 'card', title: `Total ${m}`, values: [m], w: 260, h: 140, icon: 'sigma' });
  if (m && small) ideas.push({ type: 'column', title: `${m} by ${small.name}`, rows: [small.name], values: [m], w: 480, h: 300, icon: 'bar-chart' });
  if (m && s.time) ideas.push({ type: 'line', title: `${m} over ${s.time}`, rows: [s.time], values: [m], w: 520, h: 300, icon: 'zap' });
  if (m && small && small.n != null && small.n <= 8) ideas.push({ type: 'donut', title: `${m} share by ${small.name}`, rows: [small.name], values: [m], w: 340, h: 300, icon: 'layout-grid' });
  if (m && big) ideas.push({ type: 'table', title: `${m} by ${big.name}`, rows: [big.name], values: [m], w: 380, h: 320, icon: 'table' });
  return { shape: s, ideas: ideas.filter(i => typeof IMPLEMENTED_VISUAL_TYPES === 'undefined' || IMPLEMENTED_VISUAL_TYPES.has(i.type)).slice(0, 5) };
}

function rbaAddIdea(idea, at) {
  return rbaAddVisual(idea.type, {
    x: at ? at.x : undefined, y: at ? at.y : undefined, w: idea.w, h: idea.h, title: idea.title,
    tableKey: currentTable, rows: idea.rows || [],
    values: (idea.values || []).map(name => ({ name, agg: 'sum' })),
  });
}

// Lays the ideas out left to right, wrapping, as a first page.
function rbaAddStarterPage() {
  const { ideas } = rbaStarterIdeas();
  const GAP = 20;
  // Wrap at the page's own width, not the window's: the page is the sheet.
  // Each idea goes into the first row with room for it, so a narrow one
  // fills a gap instead of starting a row that runs off the bottom.
  const maxW = (typeof rptPageSize === 'function' ? rptPageSize(currentPage()).w : 1280) - GAP;
  const rows = [];
  ideas.forEach(idea => {
    let row = rows.find(r => r.used + idea.w + GAP <= maxW);
    if (!row) { row = { used: GAP, items: [] }; rows.push(row); }
    row.items.push({ idea, x: row.used });
    row.used += idea.w + GAP;
  });
  let y = GAP;
  rows.forEach(r => {
    r.items.forEach(({ idea, x }) => rbaAddIdea(idea, { x, y }));
    y += Math.max(...r.items.map(i => i.idea.h)) + GAP;
  });
  selectedVisualIds = [];
  renderReportCanvas();
  renderPropertiesPanel();
}

// Empty page: what to show instead of a bare "Build your report".
function rbaEmptyPageHtml() {
  const { shape, ideas } = rbaStarterIdeas();
  const cards = ideas.map((i, k) => `<button type="button" class="rba-idea" data-idea="${k}">
      <span class="rba-idea-ic">${typeof icon === 'function' ? icon(i.icon) : ''}</span>
      <span class="rba-idea-title">${escHtml(i.title)}</span>
      <span class="rba-idea-type">${escHtml((VISUAL_TYPES.find(t => t.id === i.type) || {}).label || i.type)}</span>
    </button>`).join('');
  return `<div class="empty-state rpt-empty rba-empty">
    <h3>Build your report</h3>
    <p>Drag a field from the Fields pane onto the canvas, pick a visual type, or start from one of these${shape.label ? ' for <strong>' + escHtml(shape.label) + '</strong>' : ''}.</p>
    ${ideas.length ? `<div class="rba-ideas">${cards}</div>
      <div class="rba-empty-actions">
        <button class="btn btn-primary btn-sm" data-rba="starter">Add all ${ideas.length} as a starter page</button>
        <button class="btn btn-ghost btn-sm" data-rba="blank">Add an empty visual</button>
      </div>` : `<button class="btn btn-primary btn-sm" data-rba="blank">+ Add Visual</button>`}
  </div>`;
}

function rbaWireEmptyPage(canvas) {
  const { ideas } = rbaStarterIdeas();
  canvas.querySelectorAll('[data-idea]').forEach(b => b.addEventListener('click', () => {
    const idea = ideas[Number(b.dataset.idea)];
    if (idea) rbaAddIdea(idea, { x: 20, y: 20 });
  }));
  const starter = canvas.querySelector('[data-rba="starter"]');
  if (starter) starter.addEventListener('click', rbaAddStarterPage);
  const blank = canvas.querySelector('[data-rba="blank"]');
  if (blank) blank.addEventListener('click', () => addReportVisual());
}

// ── Suggested types for a selected visual ─────────────────────────────────
function rbaSuggestTypes(v) {
  const rows = v.rows || [], cols = v.cols || [], vals = v.values || [];
  if (!vals.length && !rows.length) return [];
  const time = rows.length === 1 && RBA_TIMEISH(rows[0]);
  const out = [];
  if (!rows.length && vals.length) out.push(['card', 'One number']);
  if (rows.length === 1 && vals.length) {
    if (time) out.push(['line', 'Trend over time'], ['area', 'Trend with volume']);
    out.push(['column', 'Compare'], ['bar', 'Compare long names']);
    const n = v.tableKey === currentTable && Array.isArray(rawData) ? new Set(rawData.map(r => r[rows[0]])).size : null;
    if (n != null && n <= 8 && vals.length === 1 && !cols.length) out.push(['donut', 'Share of total']);
    out.push(['table', 'Exact values']);
  }
  if (rows.length >= 2 || (rows.length && cols.length)) out.push(['matrix', 'Two categories'], ['stackedColumn', 'Stacked']);
  if (rows.length && !vals.length) out.push(['table', 'List the values'], ['slicer', 'Filter by it']);
  const ok = t => typeof IMPLEMENTED_VISUAL_TYPES === 'undefined' || IMPLEMENTED_VISUAL_TYPES.has(t);
  const seen = new Set([v.type]);
  return out.filter(([t]) => ok(t) && !seen.has(t) && seen.add(t)).slice(0, 3);
}

function rbaRenderSuggestions(body, v) {
  if (!body || v.type === 'slicer') return;
  const sug = rbaSuggestTypes(v);
  if (!sug.length) return;
  const strip = document.createElement('div');
  strip.className = 'rba-suggest';
  strip.innerHTML = `<div class="pbi-well-label"><span>Suggested for these fields</span></div>
    <div class="rba-suggest-row">${sug.map(([t, why]) => {
      const name = (VISUAL_TYPES.find(x => x.id === t) || {}).label || t;
      const g = typeof reportGalleryTypes === 'function' ? reportGalleryTypes().find(x => x.id === t) : null;
      const ico = g ? `<svg class="rba-s-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="${g.icon}"></path></svg>` : '';
      return `<button type="button" data-type="${escHtml(t)}" title="Change to ${escHtml(name)}">${ico}`
        + `<span class="rba-s-text"><span class="rba-s-name">${escHtml(name)}</span><span class="rba-s-why">${escHtml(why)}</span></span></button>`;
    }).join('')}</div>`;
  strip.querySelectorAll('[data-type]').forEach(b => b.addEventListener('click', () => {
    v.type = b.dataset.type;
    if (!v.slicerConfig) v.slicerConfig = { field: null, mode: 'list' };
    if (v.type === 'slicer' && v.rows[0]) v.slicerConfig.field = v.rows[0];
    renderReportCanvas();
    renderPropertiesPanel();
  }));
  body.insertBefore(strip, body.firstChild);
}

// ── A visual that is missing fields ───────────────────────────────────────
function rbaMissingWells(v) {
  const wells = typeof wellsFor === 'function' ? wellsFor(v.type) : [];
  return wells.filter(w => {
    if (w.key === 'drillthrough') return false;
    if (w.key === 'values') return !(v.values || []).length;
    if (w.key === 'cols') return false;   // a legend is optional
    return !(v[w.key] || []).length;
  });
}

function rbaEmptyVisualHtml(v) {
  if (typeof reportEditMode !== 'undefined' && !reportEditMode) return '<div class="rba-vempty">No data to show yet.</div>';
  const miss = rbaMissingWells(v);
  const label = (VISUAL_TYPES.find(t => t.id === v.type) || {}).label || v.type;
  if (!miss.length) return '<div class="rba-vempty">No data for the current filters.</div>';
  return `<div class="rba-vempty">
    <div>This ${escHtml(label.toLowerCase())} needs ${miss.map(w => '<strong>' + escHtml(w.label || w.key) + '</strong>').join(' and ')}.</div>
    <div class="rba-vempty-actions">${miss.map(w => `<button type="button" class="btn btn-ghost btn-sm" data-well="${escHtml(w.key)}">Add ${escHtml(w.label || w.key)}</button>`).join('')}</div>
    <div class="rba-vempty-tip">or drag a field onto it</div>
  </div>`;
}

function rbaWireEmptyVisual(holder, v) {
  holder.querySelectorAll('[data-well]').forEach(b => {
    b.addEventListener('mousedown', e => e.stopPropagation());
    b.addEventListener('click', e => {
      e.stopPropagation();
      const real = findVisual(v.id) || v;
      const well = wellsFor(real.type).find(w => w.key === b.dataset.well);
      if (!well) return;
      if (!selectedVisualIds.includes(real.id)) { selectedVisualIds = [real.id]; if (typeof applyCanvasSelection === 'function') applyCanvasSelection(); renderPropertiesPanel(); }
      openWellFieldPicker(real, well, b);
    });
  });
}

document.addEventListener('DOMContentLoaded', rbaWireCanvasDrop);
