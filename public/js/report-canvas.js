// ── Report Canvas ──────────────────────────────────────────────────────────
// Replaces the old single-result Pivot Builder (Fields -> Rows/Columns/Values
// -> one Table/Chart/Both) with a multi-page, multi-visual canvas: each
// visual is an independent, positioned, resizable object, closer to how
// Power BI/Tableau report authoring actually works.
//
// Deliberately reuses the existing rendering/computation engine rather than
// rebuilding it: computeTileChartData, cellValueFor, renderThemedChart,
// renderTileTable, renderKpiCardsWith (all from dashboard.js/pivot-builder.js/
// viz-theme.js) all already operate on a {rows, cols, values, tableKey}
// shape — a "visual" here is that same shape, just independently positioned
// instead of grid-flowed, and with a wider set of possible `type`s.

let reportPages = [];
// Report-wide theme, saved with the report. font: an id from fonts.js
// (LM_FONT_FAMILIES), or null for the app's designed fonts. A visual can
// override it with v.font.
let reportTheme = { font: null };
let currentPageId = null;
let selectedVisualIds = [];
let reportEditMode = true;
let reportClipboard = [];
let reportVisualSeq = 1;
let reportPageSeq = 1;
let reportChartInstances = {}; // visual id -> Chart.js instance, mirrors dashCharts

/* Visual types that actually render. Everything else gets a real UI entry —
   per the original brief, "if a visual type does not yet have a renderer,
   create the UI structure but do not fake backend functionality" — and an
   honest "not available yet" body rather than a chart that quietly shows
   nothing.

   Treemap, waterfall, funnel and gauge were on the wrong side of this line
   for several phases: selectable in the picker, unimplemented behind it. They
   are real now, drawn by public/js/bkcharts.js like everything else here.

   `map` was held back until there was real boundary data: one built
   against a hand-typed country list would look authoritative and be wrong.
   It is in now (2026-12-29), drawn by report-map.js from Natural Earth
   boundaries with ISO 3166 names and codes, and anything that matches no
   country is listed under the map rather than dropped. */
const IMPLEMENTED_VISUAL_TYPES = new Set([
  // Tables and single values
  'card', 'kpi', 'table', 'matrix', 'slicer',

  // Comparison
  'bar', 'column', 'stackedColumn', 'stackedBar', 'pctColumn', 'combo', 'waterfall',

  // Trend
  'line', 'area', 'stackedArea', 'pnl', 'live',

  // Part to whole
  'pie', 'donut', 'polarArea', 'ring', 'sunburst', 'treemap',

  // Distribution
  'scatter', 'radar', 'heatmap', 'candlestick',

  // Flow and single value
  'funnel', 'sankey', 'gauge',

  // Location
  'map',
]);

const VISUAL_TYPES = [
  { id: 'card', label: 'Card' }, { id: 'kpi', label: 'KPI' },
  { id: 'table', label: 'Table' }, { id: 'matrix', label: 'Matrix' },
  { id: 'bar', label: 'Bar' }, { id: 'column', label: 'Column' },
  { id: 'line', label: 'Line' }, { id: 'area', label: 'Area' },
  { id: 'combo', label: 'Combo' }, { id: 'pie', label: 'Pie' },
  { id: 'donut', label: 'Donut' }, { id: 'scatter', label: 'Scatter' },
  { id: 'treemap', label: 'Treemap' }, { id: 'waterfall', label: 'Waterfall' },
  { id: 'funnel', label: 'Funnel' }, { id: 'gauge', label: 'Gauge' },
  { id: 'map', label: 'Map' },
  { id: 'stackedColumn', label: 'Stacked column' },
  { id: 'stackedBar', label: 'Stacked bar' },
  { id: 'pctColumn', label: '100% stacked column' },
  { id: 'stackedArea', label: 'Stacked area' },
  { id: 'radar', label: 'Radar' },
  { id: 'polarArea', label: 'Polar' },
  { id: 'slicer', label: 'Slicer' },
  // Added with the SVG chart engine.
  { id: 'ring', label: 'Ring' },
  { id: 'sunburst', label: 'Sunburst' },
  { id: 'heatmap', label: 'Heatmap' },
  { id: 'sankey', label: 'Sankey' },
  { id: 'candlestick', label: 'Candlestick' },
  { id: 'pnl', label: 'Profit / loss' },
  { id: 'live', label: 'Live line' },
];

// Contextual field wells per visual type — same underlying rows/cols/values
// model computeTileChartData already consumes, just different labels and
// which wells are offered, so "Field wells must be contextual" doesn't
// require a second data model.
const WELL_LAYOUTS = {
  bar: [{ key: 'rows', label: 'X Axis' }, { key: 'cols', label: 'Legend' }, { key: 'values', label: 'Y Axis' }],
  column: [{ key: 'rows', label: 'X Axis' }, { key: 'cols', label: 'Legend' }, { key: 'values', label: 'Y Axis' }],
  line: [{ key: 'rows', label: 'X Axis' }, { key: 'cols', label: 'Legend' }, { key: 'values', label: 'Y Axis' }],
  area: [{ key: 'rows', label: 'X Axis' }, { key: 'cols', label: 'Legend' }, { key: 'values', label: 'Y Axis' }],
  combo: [{ key: 'rows', label: 'X Axis' }, { key: 'cols', label: 'Legend' }, { key: 'values', label: 'Y Axis' }],
  scatter: [{ key: 'rows', label: 'Details' }, { key: 'values', label: 'Values (X, Y)' }],
  pie: [{ key: 'rows', label: 'Legend' }, { key: 'values', label: 'Values' }],
  donut: [{ key: 'rows', label: 'Legend' }, { key: 'values', label: 'Values' }],
  table: [{ key: 'rows', label: 'Columns' }, { key: 'values', label: 'Values' }],
  // Matrix is the one visual that genuinely uses all three wells as a
  // hierarchy: Rows nest and expand, Columns nest as header levels.
  matrix: [{ key: 'rows', label: 'Rows' }, { key: 'cols', label: 'Columns' }, { key: 'values', label: 'Values' }],
  kpi: [{ key: 'rows', label: 'Category' }, { key: 'values', label: 'Values' }],
  card: [{ key: 'values', label: 'Value' }],
  slicer: [{ key: 'rows', label: 'Field' }],
};
// The remaining chart families reuse the same three-well shape as their
// unstacked counterparts, so a stacked column is not left with generic
// "Rows/Columns/Values" labels while a plain column gets real axis names.
['stackedColumn', 'stackedBar', 'pctColumn', 'stackedArea'].forEach(t => {
  WELL_LAYOUTS[t] = [{ key: 'rows', label: 'X Axis' }, { key: 'cols', label: 'Legend' }, { key: 'values', label: 'Y Axis' }];
});
WELL_LAYOUTS.radar = [{ key: 'rows', label: 'Axis' }, { key: 'cols', label: 'Legend' }, { key: 'values', label: 'Values' }];
WELL_LAYOUTS.polarArea = [{ key: 'rows', label: 'Legend' }, { key: 'values', label: 'Values' }];
WELL_LAYOUTS.treemap = [{ key: 'rows', label: 'Category' }, { key: 'cols', label: 'Details' }, { key: 'values', label: 'Values' }];
WELL_LAYOUTS.waterfall = [{ key: 'rows', label: 'Category' }, { key: 'values', label: 'Values' }];
WELL_LAYOUTS.funnel = [{ key: 'rows', label: 'Category' }, { key: 'values', label: 'Values' }];
WELL_LAYOUTS.gauge = [{ key: 'values', label: 'Value' }];
WELL_LAYOUTS.map = [{ key: 'rows', label: 'Location' }, { key: 'values', label: 'Color saturation' }];

/* Wells for the types the SVG engine added. The labels are the point: a well
   called "Values" tells you nothing, where "Stages" on a funnel and "From" on
   a Sankey say what the visual will do with what you drop there. */
WELL_LAYOUTS.ring      = [{ key: 'rows', label: 'Category' }, { key: 'values', label: 'Values' }];
WELL_LAYOUTS.sunburst  = [{ key: 'rows', label: 'Inner ring' }, { key: 'cols', label: 'Outer ring' }, { key: 'values', label: 'Values' }];
WELL_LAYOUTS.heatmap   = [{ key: 'rows', label: 'Columns' }, { key: 'cols', label: 'Rows' }, { key: 'values', label: 'Value' }];
WELL_LAYOUTS.sankey    = [{ key: 'rows', label: 'From' }, { key: 'cols', label: 'To' }, { key: 'values', label: 'Flow' }];
WELL_LAYOUTS.candlestick = [{ key: 'rows', label: 'Period' }, { key: 'values', label: 'Open, High, Low, Close' }];
WELL_LAYOUTS.pnl       = [{ key: 'rows', label: 'Period' }, { key: 'values', label: 'Value' }];
WELL_LAYOUTS.live      = [{ key: 'rows', label: 'Period' }, { key: 'values', label: 'Value' }];
// Funnel stages and waterfall steps are ordered, which is what distinguishes
// them from a bar chart of the same numbers.
WELL_LAYOUTS.funnel    = [{ key: 'rows', label: 'Stages (in order)' }, { key: 'values', label: 'Value' }];
WELL_LAYOUTS.waterfall = [{ key: 'rows', label: 'Steps (in order)' }, { key: 'values', label: 'Change' }];

function wellsFor(type) { return WELL_LAYOUTS[type] || [{ key: 'rows', label: 'Rows' }, { key: 'cols', label: 'Columns' }, { key: 'values', label: 'Values' }]; }

// ── Page size ────────────────────────────────────────────────────────────
// A page is a fixed white sheet, as in Power BI: 1280×720 (16:9) unless the
// author picks another size. Pages saved before this have no `size`; they
// get a sheet of at least 1280×720 that grows to fit what is on them,
// computed each time and never saved, so no existing visual moves.
const LM_PAGE_SIZES = [
  { key: '16:9', label: '16:9 (1280 \u00d7 720)', w: 1280, h: 720 },
  { key: '4:3', label: '4:3 (960 \u00d7 720)', w: 960, h: 720 },
  { key: 'letter', label: 'Letter (816 \u00d7 1056)', w: 816, h: 1056 },
  { key: 'tall', label: 'Long page (1280 \u00d7 1440)', w: 1280, h: 1440 },
];
const LM_PAGE_DEFAULT = { w: 1280, h: 720 };
const LM_PAGE_PAD = 24;
const LM_PAGE_MIN = { w: 320, h: 240 };
const LM_PAGE_MAX = { w: 4000, h: 8000 };

// How far the visuals reach. An older page with no size gets a little room
// past its last visual; a sized page does not, so a visual placed flush
// against the edge does not grow the sheet.
function rptPageContentExtent(page) {
  if (!page || !page.visuals || !page.visuals.length) return { w: 0, h: 0 };
  const pad = page.size ? 0 : LM_PAGE_PAD;
  return {
    w: Math.max(...page.visuals.map(v => v.x + v.w)) + pad,
    h: Math.max(...page.visuals.map(v => v.y + v.h)) + pad,
  };
}

// The sheet as drawn. A sized page never hides a visual that sits past its
// edge (after a switch to a smaller size, say): the sheet grows to show it.
function rptPageSize(page) {
  const base = page && page.size ? page.size : LM_PAGE_DEFAULT;
  const c = rptPageContentExtent(page);
  return { w: Math.max(base.w, c.w), h: Math.max(base.h, c.h) };
}

// The bounds a visual is kept inside while moved or resized: the chosen
// size, or for an older page with no size, nothing to the right or below.
function rptPageBounds(page) {
  if (!page || !page.size) return { w: Infinity, h: Infinity };
  return { w: page.size.w, h: page.size.h };
}

// Keeps a visual's top-left inside the page so the whole visual fits.
function rptClampToPage(page, v) {
  const b = rptPageBounds(page);
  v.x = Math.max(0, Math.min(v.x, b.w - v.w));
  v.y = Math.max(0, Math.min(v.y, b.h - v.h));
  return v;
}

function setReportPageSize(w, h) {
  const page = currentPage();
  if (!page) return;
  w = Math.round(Number(w)); h = Math.round(Number(h));
  if (!Number.isFinite(w) || !Number.isFinite(h)) return;
  w = Math.min(LM_PAGE_MAX.w, Math.max(LM_PAGE_MIN.w, w));
  h = Math.min(LM_PAGE_MAX.h, Math.max(LM_PAGE_MIN.h, h));
  page.size = { w, h };
  renderReportCanvas();
  if (typeof lmReapplyZoom === 'function') lmReapplyZoom();
  if (typeof lmRefreshChrome === 'function') lmRefreshChrome();
  const c = rptPageContentExtent(page);
  if (c.w > w || c.h > h) showToast('Some visuals sit past the new page edge, so the page is drawn larger until they are moved', 'warn');
}

function rptPageSizeLabel(page) {
  if (!page || !page.size) return 'Fit to content';
  const p = LM_PAGE_SIZES.find(s => s.w === page.size.w && s.h === page.size.h);
  return p ? p.key : page.size.w + ' \u00d7 ' + page.size.h;
}

function newPage(name) {
  return {
    id: 'page' + (reportPageSeq++), name: name || 'New Page', hidden: false,
    size: { ...LM_PAGE_DEFAULT },
    visuals: [], pageFilters: {}, advFilters: {},
  };
}

// ── Dashboard folded into Report (2026-12-29, Pradeep's choice) ─────────
// A saved dashboard comes back as a Report page called "Dashboard": each
// tile becomes a visual of the same type, with its title, fields, settings,
// table, position and size. Report renders with the same engine
// (computeTileChartData) and already has cross-filtering and export, so
// nothing the tile showed is lost. Tiles were framed cards, so the visuals
// keep a border and a shadow (Format > General > Effects can drop them).
function rptPageFromDashboard(tiles) {
  const page = newPage('Dashboard');
  page.visuals = (tiles || []).map((t, i) => {
    // Tiles saved before free positioning had grid widths; dashboard.js
    // knows how to turn those into pixels.
    if (typeof ensureDashTilePosition === 'function') ensureDashTilePosition(t, i);
    const v = newVisualSpec(t.chartType || 'column', Number(t.x) || 24, Number(t.y) || 24);
    v.title = t.title || v.title;
    v.rows = [...(t.rows || [])];
    v.cols = [...(t.cols || [])];
    v.values = (t.values || []).map(x => ({ ...x }));
    v.w = Number(t.w) || v.w;
    v.h = Number(t.h) || v.h;
    v.z = i + 1;
    if (t.viz) v.viz = JSON.parse(JSON.stringify(t.viz));
    if (t.tableKey) v.tableKey = t.tableKey;
    // Optional keys a tile can carry and Report reads the same way: which
    // table each field came from (relationship joins), and filters.
    ['fieldTables', 'filters', 'advFilters', 'fieldAliases'].forEach(k => {
      if (t[k] && typeof t[k] === 'object') v[k] = JSON.parse(JSON.stringify(t[k]));
    });
    v.effects = { background: true, border: true, shadow: true };
    return v;
  });
  // The sheet holds every tile: a dashboard could run past 1280 x 720.
  const right = Math.max(0, ...page.visuals.map(v => v.x + v.w));
  const bottom = Math.max(0, ...page.visuals.map(v => v.y + v.h));
  page.size = {
    w: Math.max(page.size.w, Math.ceil((right + 24) / 10) * 10),
    h: Math.max(page.size.h, Math.ceil((bottom + 24) / 10) * 10),
  };
  return page;
}

function currentPage() {
  return reportPages.find(p => p.id === currentPageId) || null;
}

function initReportCanvas() {
  if (!reportPages.length) {
    reportPages = [newPage('Page 1')];
    currentPageId = reportPages[0].id;
  }
  renderPagesList();
  renderReportCanvas();
  renderPropertiesPanel();
}

// ── Page CRUD ────────────────────────────────────────────────────────────
function addReportPage() {
  const page = newPage('Page ' + (reportPages.length + 1));
  reportPages.push(page);
  switchReportPage(page.id);
}

function switchReportPage(id) {
  currentPageId = id;
  selectedVisualIds = [];
  renderPagesList();
  renderReportCanvas();
  renderPropertiesPanel();
}

function renameReportPage(id, name) {
  const page = reportPages.find(p => p.id === id);
  if (page && name && name.trim()) page.name = name.trim();
  renderPagesList();
}

function duplicateReportPage(id) {
  const page = reportPages.find(p => p.id === id);
  if (!page) return;
  const copy = JSON.parse(JSON.stringify(page));
  copy.id = 'page' + (reportPageSeq++);
  copy.name = page.name + ' copy';
  copy.visuals.forEach(v => v.id = 'visual' + (reportVisualSeq++));
  const idx = reportPages.indexOf(page);
  reportPages.splice(idx + 1, 0, copy);
  switchReportPage(copy.id);
}

function deleteReportPage(id) {
  if (reportPages.length <= 1) { showToast('A report needs at least one page'); return; }
  const idx = reportPages.findIndex(p => p.id === id);
  if (idx === -1) return;
  reportPages.splice(idx, 1);
  if (currentPageId === id) switchReportPage(reportPages[Math.max(0, idx - 1)].id);
  else renderPagesList();
}

function toggleReportPageHidden(id) {
  const page = reportPages.find(p => p.id === id);
  if (page) page.hidden = !page.hidden;
  renderPagesList();
}

function moveReportPage(id, dir) {
  const idx = reportPages.findIndex(p => p.id === id);
  const target = idx + dir;
  if (idx === -1 || target < 0 || target >= reportPages.length) return;
  const [page] = reportPages.splice(idx, 1);
  reportPages.splice(target, 0, page);
  renderPagesList();
}

// ── Visual CRUD ──────────────────────────────────────────────────────────
const DEFAULT_VISUAL_SIZE = {
  card: [220, 120], kpi: [300, 150], slicer: [220, 240],
  table: [460, 300], matrix: [460, 300],
};

function newVisualSpec(type, x, y) {
  const [w, h] = DEFAULT_VISUAL_SIZE[type] || [400, 280];
  return {
    id: 'visual' + (reportVisualSeq++), type,
    x: x != null ? x : 24, y: y != null ? y : 24, w, h, z: nextZIndex(),
    title: (VISUAL_TYPES.find(t => t.id === type) || {}).label || type,
    tableKey: currentTable,
    rows: [], cols: [], values: [],
    viz: JSON.parse(JSON.stringify(DEFAULT_VIZ)),
    filters: {},
    advFilters: {},        // Advanced / Top-N modes; Basic still lives in .filters
    drillthrough: [],      // columns shown when drilling into a data point
    fieldAliases: {},      // per-visual display names for dimension fields
    analytics: { average: false, trend: false, target: null, referenceLine: null },
    interactions: { crossFilter: true, drillDown: true },
    slicerConfig: { field: null, mode: 'list' }, // only meaningful when type === 'slicer'
    // Column subtotals are on for new matrices, as in Power BI. Matrices
    // saved before they existed have no key and keep their layout (off).
    matrix: { colSubtotals: true },
  };
}

function nextZIndex() {
  const page = currentPage();
  if (!page || !page.visuals.length) return 1;
  return Math.max(...page.visuals.map(v => v.z || 1)) + 1;
}

// No type argument means Table. A table renders something readable from any
// field you give it, which is why it is the right thing to land on a blank
// canvas — you can see your data immediately and retype the visual from the
// gallery once you know what shape it is.
function addReportVisual(type) {
  const page = currentPage();
  if (!page) return;
  const v = newVisualSpec(type || 'table');
  const spot = firstFreeSpot(page, v.w, v.h);
  v.x = spot.x; v.y = spot.y;
  page.visuals.push(v);
  selectVisual(v.id);
  closeAddVisualMenu();
  renderReportCanvas();
  renderPropertiesPanel();
}

// Cascading every new visual from the top-left buries the earlier ones. This
// walks a coarse grid and takes the first cell that does not overlap anything
// already placed, falling back to a cascade only when the page is full.
function firstFreeSpot(page, w, h) {
  const sheet = rptPageSize(page), bounds = rptPageBounds(page);
  return rptFirstFreeSpotIn(page.visuals, w, h, sheet.w, Math.min(bounds.h, Infinity));
}

// The placement itself, over any list of {x, y, w, h} inside a width and
// height. Dashboard uses it too (addDashTile), with the visible canvas width.
function rptFirstFreeSpotIn(items, w, h, width, height, opts) {
  const GAP = (opts && opts.gap) || 16, COLS = (opts && opts.cols) || 4;
  const ORIGIN = (opts && opts.origin != null) ? opts.origin : GAP;
  const overlaps = (x, y) => items.some(o =>
    x < o.x + o.w + GAP && x + w + GAP > o.x && y < o.y + o.h + GAP && y + h + GAP > o.y);

  for (let row = 0; row < 12; row++) {
    for (let col = 0; col < COLS; col++) {
      const x = ORIGIN + col * (w + GAP);
      const y = ORIGIN + row * (h + GAP);
      if (x + w > width && col > 0) break;
      if (y + h > height) break;
      if (!overlaps(x, y)) return { x, y };
    }
  }
  const n = items.length;
  return { x: 24 + (n % 5) * 20, y: 24 + (n % 5) * 20 };
}

function findVisual(id) {
  const page = currentPage();
  return page ? page.visuals.find(v => v.id === id) : null;
}

function selectVisual(id, additive) {
  if (additive) {
    if (selectedVisualIds.includes(id)) selectedVisualIds = selectedVisualIds.filter(v => v !== id);
    else selectedVisualIds.push(id);
  } else {
    selectedVisualIds = id ? [id] : [];
  }
  // Selecting changes one class on the frames, not what any visual shows.
  // It used to rebuild the whole canvas, so one click re-rendered (and
  // re-aggregated, and re-animated) every visual on the page.
  if (!applyCanvasSelection()) renderReportCanvas();
  renderPropertiesPanel();
}

// Marks the selected frames in place. Returns false when the canvas on
// screen does not hold exactly this page's visuals (a page switch, a visual
// added or removed), in which case the caller rebuilds it.
function applyCanvasSelection() {
  const canvas = document.getElementById('reportCanvas');
  const page = currentPage();
  if (!canvas || !page) return false;
  const frames = [...canvas.querySelectorAll(':scope > .rpt-visual')];
  if (frames.length !== page.visuals.length) return false;
  const onPage = new Set(page.visuals.map(v => v.id));
  if (!frames.every(f => onPage.has(f.dataset.id))) return false;
  frames.forEach(f => f.classList.toggle('selected', selectedVisualIds.includes(f.dataset.id)));
  return true;
}

function deleteSelectedVisuals() {
  const page = currentPage();
  if (!page || !selectedVisualIds.length) return;
  page.visuals = page.visuals.filter(v => !selectedVisualIds.includes(v.id));
  selectedVisualIds = [];
  renderReportCanvas();
  renderPropertiesPanel();
}

function duplicateSelectedVisuals() {
  const page = currentPage();
  if (!page || !selectedVisualIds.length) return;
  const copies = [];
  selectedVisualIds.forEach(id => {
    const v = findVisual(id);
    if (!v) return;
    const copy = JSON.parse(JSON.stringify(v));
    copy.id = 'visual' + (reportVisualSeq++);
    copy.x += 20; copy.y += 20; copy.z = nextZIndex();
    page.visuals.push(copy);
    copies.push(copy.id);
  });
  selectedVisualIds = copies;
  renderReportCanvas();
  renderPropertiesPanel();
}

function copySelectedVisuals() {
  reportClipboard = selectedVisualIds.map(id => findVisual(id)).filter(Boolean).map(v => JSON.parse(JSON.stringify(v)));
  if (reportClipboard.length) showToast(`Copied ${reportClipboard.length} visual${reportClipboard.length > 1 ? 's' : ''}`);
}

function pasteVisuals() {
  const page = currentPage();
  if (!page || !reportClipboard.length) return;
  const pasted = reportClipboard.map(v => {
    const copy = JSON.parse(JSON.stringify(v));
    copy.id = 'visual' + (reportVisualSeq++);
    copy.x += 24; copy.y += 24; copy.z = nextZIndex();
    page.visuals.push(copy);
    return copy.id;
  });
  selectedVisualIds = pasted;
  renderReportCanvas();
  renderPropertiesPanel();
}

function bringForward(id) {
  const v = findVisual(id);
  if (v) v.z = nextZIndex();
  renderReportCanvas();
}
function sendBackward(id) {
  const page = currentPage();
  if (!page) return;
  const v = findVisual(id);
  if (!v) return;
  const minZ = Math.min(...page.visuals.map(x => x.z || 1));
  v.z = minZ - 1;
  renderReportCanvas();
}

// ── Align / distribute (multi-select) ───────────────────────────────────
function alignSelectedVisuals(edge) {
  const visuals = selectedVisualIds.map(findVisual).filter(Boolean);
  if (visuals.length < 2) return;
  if (edge === 'left') { const x = Math.min(...visuals.map(v => v.x)); visuals.forEach(v => v.x = x); }
  else if (edge === 'right') { const r = Math.max(...visuals.map(v => v.x + v.w)); visuals.forEach(v => v.x = r - v.w); }
  else if (edge === 'top') { const y = Math.min(...visuals.map(v => v.y)); visuals.forEach(v => v.y = y); }
  else if (edge === 'bottom') { const b = Math.max(...visuals.map(v => v.y + v.h)); visuals.forEach(v => v.y = b - v.h); }
  else if (edge === 'centerH') { const cx = visuals.reduce((a, v) => a + v.x + v.w / 2, 0) / visuals.length; visuals.forEach(v => v.x = cx - v.w / 2); }
  else if (edge === 'centerV') { const cy = visuals.reduce((a, v) => a + v.y + v.h / 2, 0) / visuals.length; visuals.forEach(v => v.y = cy - v.h / 2); }
  renderReportCanvas();
}

function distributeSelectedVisuals(axis) {
  const visuals = selectedVisualIds.map(findVisual).filter(Boolean);
  if (visuals.length < 3) return;
  if (axis === 'horizontal') {
    visuals.sort((a, b) => a.x - b.x);
    const first = visuals[0], last = visuals[visuals.length - 1];
    const totalW = visuals.reduce((a, v) => a + v.w, 0);
    const gap = (last.x + last.w - first.x - totalW) / (visuals.length - 1);
    let cursor = first.x;
    visuals.forEach(v => { v.x = cursor; cursor += v.w + gap; });
  } else {
    visuals.sort((a, b) => a.y - b.y);
    const first = visuals[0], last = visuals[visuals.length - 1];
    const totalH = visuals.reduce((a, v) => a + v.h, 0);
    const gap = (last.y + last.h - first.y - totalH) / (visuals.length - 1);
    let cursor = first.y;
    visuals.forEach(v => { v.y = cursor; cursor += v.h + gap; });
  }
  renderReportCanvas();
}
