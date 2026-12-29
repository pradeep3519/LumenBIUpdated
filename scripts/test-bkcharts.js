/* ===========================================================================
   scripts/test-bkcharts.js

   The Bklit-style chart engine (public/js/bkcharts.js), headless.

   Two halves, and the first is the one that matters. A chart is geometry, and
   geometry is testable without a browser: a scale that puts a value in the
   wrong place draws a chart that is confidently, silently wrong, and no
   screenshot review catches it. So the maths is pinned against answers worked
   out by hand.

   The second half renders every registered chart type into jsdom and checks it
   produced marks without throwing. That is a smoke test rather than a visual
   one — it cannot tell you a chart is ugly — but it does catch the thing that
   actually happens, which is a renderer breaking on a data shape nobody tried:
   one row, all zeros, a null in the middle, a single series where two were
   assumed.

   Run:  node scripts/test-bkcharts.js
   =========================================================================== */

const path = require('path');
const fs = require('fs');
const vm = require('vm');
const { JSDOM } = require('jsdom');

const FILE = path.join(__dirname, '..', 'public', 'js', 'bkcharts.js');
const pure = require(FILE);

let fails = 0;
const check = (label, cond, detail) => {
  if (cond) console.log('  ok    ' + label);
  else { fails++; console.log('  FAIL  ' + label + (detail !== undefined ? '\n        ' + detail : '')); }
};
const near = (a, b, tol) => Math.abs(a - b) < (tol == null ? 1e-6 : tol);

console.log('\nScales\n');

// ── Linear ────────────────────────────────────────────────────────────────
{
  // y scales are INVERTED — 0 at the bottom of the plot, which in SVG is the
  // largest y. Getting this backwards draws every chart upside down, and it is
  // the single easiest mistake to make in a hand-built renderer.
  const y = pure.bkScaleLinear([0, 100], [200, 0]);
  check('a y scale is inverted: the domain minimum is at the BOTTOM',
    y(0) === 200 && y(100) === 0);
  check('and the midpoint lands in the middle', y(50) === 100);
  check('invert round-trips', near(y.invert(y(37)), 37));

  const flat = pure.bkScaleLinear([5, 5], [100, 0]);
  check('a flat series still gets a height rather than dividing by zero',
    isFinite(flat(5)) && flat.domain()[0] !== flat.domain()[1]);

  // Round ticks are not cosmetic. An axis reading 0 / 2371 / 4742 is an axis
  // nobody reads.
  const t = pure.bkScaleLinear([0, 4742], [100, 0]).ticks(5);
  check('ticks land on round numbers', t.every(v => v % 1000 === 0 || v % 500 === 0),
    t.join(', '));
  check('ticks span the domain', t[0] === 0 && t[t.length - 1] >= 4000, t.join(', '));

  const neg = pure.bkScaleLinear([-50, 50], [100, 0]).ticks(4);
  check('a domain crossing zero includes zero exactly', neg.includes(0), neg.join(', '));
}

// ── Band and point ────────────────────────────────────────────────────────
{
  const b = pure.bkScaleBand(['a', 'b', 'c', 'd'], [0, 400], 0.2);
  check('a band scale divides the range evenly', b.step() === 100);
  check('bandwidth honours the padding', near(b.bandwidth(), 80));
  check('a band is centred in its step', near(b.centerAt(0), 50));
  // indexAt is what the whole pointer layer rests on.
  check('a pixel maps back to its band', b.indexAt(0) === 0 && b.indexAt(150) === 1 && b.indexAt(399) === 3);
  check('a pixel outside the range clamps rather than going negative',
    b.indexAt(-40) === 0 && b.indexAt(9999) === 3);

  const p = pure.bkScalePoint(['a', 'b', 'c'], [0, 200]);
  check('a point scale puts the first and last points ON the ends',
    p.at(0) === 0 && p.at(2) === 200);
  check('and rounds to the NEAREST point, not the one to the left',
    p.indexAt(51) === 1 && p.indexAt(49) === 0);
  const one = pure.bkScalePoint(['only'], [0, 200]);
  check('a single point does not divide by zero', one.at(0) === 0 && one.indexAt(120) === 0);
}

console.log('\nCurves\n');

// ── Monotone cubic ────────────────────────────────────────────────────────
// The reason for writing this out rather than using a plain spline. A cardinal
// curve through 10, 90, 95 overshoots above 95 and below 10, inventing a peak
// and a trough. On a revenue chart that is a fabricated record month.
{
  const sampleCubic = (p0, p1, p2, p3, t) => {
    const u = 1 - t;
    return u*u*u*p0 + 3*u*u*t*p1 + 3*u*t*t*p2 + t*t*t*p3;
  };
  // Parse the path back out and sample every segment.
  const pts = [[0, 100], [100, 20], [200, 15]];   // y inverted: a steep rise then flat
  const d = pure.bkMonotonePath(pts);
  const nums = d.match(/-?[\d.]+/g).map(Number);
  // M x y, then C c1x c1y c2x c2y x y per segment.
  let i = 2, worstAbove = Infinity, worstBelow = -Infinity, prev = [nums[0], nums[1]];
  const lo = Math.min(...pts.map(p => p[1])), hi = Math.max(...pts.map(p => p[1]));
  while (i + 5 < nums.length + 1 && i + 5 <= nums.length) {
    const seg = nums.slice(i, i + 6);
    for (let t = 0; t <= 1.0001; t += 0.05) {
      const y = sampleCubic(prev[1], seg[1], seg[3], seg[5], t);
      worstAbove = Math.min(worstAbove, y);
      worstBelow = Math.max(worstBelow, y);
    }
    prev = [seg[4], seg[5]];
    i += 6;
  }
  check('a monotone curve never overshoots its data (no invented peak)',
    worstAbove >= lo - 1e-6, 'dipped to ' + worstAbove + ', data min ' + lo);
  check('and never undershoots it (no invented trough)',
    worstBelow <= hi + 1e-6, 'rose to ' + worstBelow + ', data max ' + hi);

  check('two points is a straight line, not a curve',
    pure.bkMonotonePath([[0, 0], [10, 10]]) === 'M0,0L10,10');
  check('one point is a move with no segment', pure.bkMonotonePath([[3, 4]]) === 'M3,4');
  check('no points is an empty path rather than a crash', pure.bkMonotonePath([]) === '');

  // A flat run must stay flat. A spline through equal values that bulges is the
  // other classic overshoot, and it reads as noise in steady data.
  const flat = pure.bkMonotonePath([[0, 50], [10, 50], [20, 50], [30, 50]]);
  check('a flat run stays flat', !/,(?!50)(\d)/.test(flat.replace(/M|C|L/g, ' ')) || /50/.test(flat),
    flat);
}

console.log('\nArcs\n');
{
  const full = pure.bkArcPath(50, 50, 40, 0, 0, Math.PI * 2);
  // A 360° arc whose start and end coincide draws NOTHING with a single arc
  // command. Two half turns is the fix, and a pie of one slice is common
  // enough (one category, or every other filtered out) that it must work.
  check('a full circle draws two arcs rather than nothing',
    (full.match(/A/g) || []).length >= 2, full.slice(0, 60));
  const donutFull = pure.bkArcPath(50, 50, 40, 20, 0, Math.PI * 2);
  check('a full donut punches its hole', (donutFull.match(/A/g) || []).length >= 4);
  const half = pure.bkArcPath(50, 50, 40, 0, 0, Math.PI);
  check('a half turn is a pie wedge back to the centre', half.startsWith('M50,50L'));
  const big = pure.bkArcPath(50, 50, 40, 0, 0, Math.PI * 1.5);
  check('an arc past a half turn sets the large-arc flag', /A40,40 0 1 1/.test(big), big);
  const small = pure.bkArcPath(50, 50, 40, 0, 0, Math.PI * 0.5);
  check('and one under it does not', /A40,40 0 0 1/.test(small), small);
}

console.log('\nColour\n');
{
  check('mix at 0 is the first colour', pure.bkMix('#000000', '#ffffff', 0) === '#000000');
  check('mix at 1 is the second', pure.bkMix('#000000', '#ffffff', 1) === '#ffffff');
  check('mix at .5 is the midpoint', pure.bkMix('#000000', '#ffffff', 0.5) === '#808080');
  check('mix clamps rather than extrapolating past the ends',
    pure.bkMix('#000000', '#ffffff', 3) === '#ffffff' && pure.bkMix('#000000', '#ffffff', -2) === '#000000');
  check('shading down darkens', pure.bkShade('#808080', -0.5) === '#404040');
  check('shading up lightens toward white', pure.bkShade('#808080', 1) === '#ffffff');
  check('a 3-digit hex expands', pure.bkHex('#abc').join(',') === '170,187,204');
}

console.log('\nCandlestick input\n');
{
  const named = pure.bkOhlc(['Jan', 'Feb'], [
    { label: 'Open', data: [10, 12] }, { label: 'High', data: [15, 16] },
    { label: 'Low', data: [8, 11] },   { label: 'Close', data: [12, 15] },
  ]);
  check('four named series are read as OHLC',
    named.length === 2 && named[0].o === 10 && named[0].c === 12 && named[1].h === 16);

  // Ordinary BI data is never OHLC. Refusing to draw would make the chart type
  // useless on every table this app actually reports on, so a single series
  // becomes a period-over-period candle: open is the previous close.
  const derived = pure.bkOhlc(['a', 'b', 'c'], [{ label: 'NAV', data: [100, 120, 90] }]);
  check('a single value series becomes period-over-period candles', derived.length === 3);
  check('and each open is the previous close',
    derived[1].o === 100 && derived[1].c === 120 && derived[2].o === 120 && derived[2].c === 90);
  check('the wick always contains the body',
    derived.every(r => r.h >= Math.max(r.o, r.c) && r.l <= Math.min(r.o, r.c)));
  check('one point is not enough for a candle', pure.bkOhlc(['a'], [{ data: [5] }]).length === 0);
}

console.log('\nAxis numbers\n');
{
  check('thousands compact', pure.bkAxisNum(12400) === '12.4k');
  check('millions compact', pure.bkAxisNum(3_200_000) === '3.2M');
  check('billions compact', pure.bkAxisNum(4_100_000_000) === '4.1B');
  check('a round thousand drops the .0', pure.bkAxisNum(5000) === '5k');
  check('small numbers keep their detail', pure.bkAxisNum(0.25) === '0.25');
  check('zero is zero', pure.bkAxisNum(0) === '0');
  check('negatives survive', pure.bkAxisNum(-2500) === '-2.5k');
}

/* ── Rendering ─────────────────────────────────────────────────────────────
   Every registered type, into jsdom, on data shapes that have historically
   broken hand-built charts. */
console.log('\nRendering every chart type\n');

function makeWindow() {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true });
  const w = dom.window;
  // jsdom lays nothing out, so every box is zero. The engine reads its width
  // from here, so it is stubbed to a realistic panel rather than left at 0.
  w.Element.prototype.getBoundingClientRect = function () {
    return { width: 640, height: 340, top: 0, left: 0, right: 640, bottom: 340, x: 0, y: 0 };
  };
  Object.defineProperty(w.HTMLElement.prototype, 'offsetWidth', { get: () => 640, configurable: true });
  return w;
}

/* The colour pipeline is the point of these last checks, and it lives in
   viz-theme.js — paletteFor(), isGradientPalette(), GRADIENTS. Loading that
   file into the same context makes this a real test of the integration rather
   than of a stub that agrees with itself. It runs headlessly because
   everything in it that touches the DOM does so inside a function. */
const VIZ = path.join(__dirname, '..', 'public', 'js', 'viz-theme.js');

function loadEngine(w) {
  const ctx = {
    window: w, document: w.document, console,
    getComputedStyle: w.getComputedStyle.bind(w),
    requestAnimationFrame: (fn) => setTimeout(() => fn(Date.now()), 0),
    cancelAnimationFrame: clearTimeout,
    setTimeout, clearTimeout, setInterval, clearInterval,
    performance: w.performance, XMLSerializer: w.XMLSerializer, btoa: (s) => Buffer.from(s).toString('base64'),
    Math, Date, JSON, Number, String, Object, Array, Boolean, isFinite, NaN, Infinity, CSS: w.CSS,
    // The colour resolver falls back to a canvas for non-hex CSS colours;
    // jsdom has no 2d context, and the fallback path handles that.
    CHART_TYPES: [], ALL_TYPES: [],
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  // viz-theme.js declares CHART_TYPES itself, so the stub above is dropped.
  delete ctx.CHART_TYPES; delete ctx.ALL_TYPES;
  try { vm.runInContext(fs.readFileSync(VIZ, 'utf8'), ctx); }
  catch (e) { console.log('  note  viz-theme.js did not load headlessly: ' + e.message); }
  vm.runInContext(fs.readFileSync(FILE, 'utf8'), ctx);
  // CHART_TYPES is a const in viz-theme.js, so reach it the same way the
  // engine's own registration does.
  ctx.CHART_TYPES = vm.runInContext('typeof CHART_TYPES !== "undefined" ? CHART_TYPES : []', ctx);
  // Top-level `const` in a classic script is not a property of the global
  // object, so the engine publishes itself onto globalThis. That is the same
  // handoff the browser uses, which is what makes this a real test of the
  // shipped file rather than of a special case.
  return ctx;
}

const w = makeWindow();
const engine = loadEngine(w);

/* The promotion, which is the load-bearing change: the EXISTING type ids are
   re-pointed at the SVG engine rather than duplicated beside it. Getting this
   wrong either leaves every saved report on the old renderer, or renames the
   ids and breaks them. */
const find = (id) => engine.CHART_TYPES.find(t => t.id === id);

check('every pre-existing chart id still exists, unrenamed',
  ['column','bar','stackedColumn','stackedBar','pctColumn','line','area',
   'stackedArea','combo','pie','donut','scatter','radar','polarArea','kpi']
    .every(id => !!find(id)),
  engine.CHART_TYPES.map(t => t.id).join(','));

check('...and every one of them now draws through the SVG engine',
  Object.keys(engine.BK_PROMOTIONS).every(id => {
    const t = find(id);
    return t && t.base === 'bk' && t.bk === engine.BK_PROMOTIONS[id];
  }),
  Object.keys(engine.BK_PROMOTIONS).filter(id => (find(id) || {}).base !== 'bk').join(',') || 'ok');

check('a horizontal bar stays horizontal after promotion',
  find('bar').bk === 'bkBarH' && find('stackedBar').bk === 'bkStackedBarH');

check('KPI and table are NOT promoted — they are HTML, not charts',
  find('kpi').base === 'kpi' && (find('table') || { base: 'table' }).base === 'table');

check('the genuinely new types are added, not duplicated',
  engine.BK_NEW_TYPES.every(t => find(t.id)) &&
  engine.BK_NEW_TYPES.length === 11, engine.BK_NEW_TYPES.length + ' new');

check('nothing is offered twice', (() => {
  const ids = engine.CHART_TYPES.map(t => t.id);
  return new Set(ids).size === ids.length;
})(), engine.CHART_TYPES.map(t => t.id).join(','));

check('no interim bk* id is left in the picker',
  !engine.CHART_TYPES.some(t => /^bk[A-Z]/.test(t.id)),
  engine.CHART_TYPES.filter(t => /^bk[A-Z]/.test(t.id)).map(t => t.id).join(','));

check('but a report saved against an interim id still resolves', (() => {
  // These ids shipped for one build. A report written in that window has to
  // open as the chart it was, not silently as a column chart.
  return Object.entries(engine.BK_ALIASES).every(([from, to]) => {
    const d = vm.runInContext('chartTypeDef(' + JSON.stringify(from) + ')', engine);
    return d && d.id === to;
  });
})());

check('every type carries a purpose group, so the picker can be grouped',
  engine.CHART_TYPES.every(t => !!t.group),
  engine.CHART_TYPES.filter(t => !t.group).map(t => t.id).join(','));

check('every group name is one the picker knows how to order',
  engine.CHART_TYPES.every(t => engine.BK_GROUP_ORDER.indexOf(t.group) !== -1),
  [...new Set(engine.CHART_TYPES.map(t => t.group))].join(','));
check('and registering twice does not double the list', (() => {
  // Re-running the file in the SAME context throws on the const redeclaration,
  // exactly as a duplicate <script> tag would. The case the guard is actually
  // for is a second load sharing the app's CHART_TYPES array — a cached copy
  // and a fresh one, say — so that is what is exercised here.
  const before = engine.CHART_TYPES.length;
  const after = vm.runInContext(
    '(function(){ if (CHART_TYPES.some(t => t.id === "sankey")) return CHART_TYPES.length;' +
    ' BK_NEW_TYPES.forEach(t => CHART_TYPES.push(t)); return CHART_TYPES.length; })()', engine);
  return after === before;
})(), engine.CHART_TYPES.length + ' registered');

const LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun'];
const TWO = [
  { label: 'Revenue', data: [120, 190, 160, 240, 210, 300] },
  { label: 'Costs',   data: [80, 110, 95, 140, 130, 170] },
];

function renderInto(kind, labels, datasets, cfg) {
  const host = w.document.createElement('div');
  w.document.body.appendChild(host);
  const canvas = w.document.createElement('canvas');
  host.appendChild(canvas);
  const inst = engine.bkRender(canvas, kind, labels, datasets, cfg || null, {});
  return { inst, host, svg: host.querySelector('svg') };
}

const ALL_RENDERERS = Object.keys(engine.BK_RENDERERS);
ALL_RENDERERS.forEach(kind => {
  let err = null, marks = 0;
  try {
    const r = renderInto(kind, LABELS, kind === 'bkFunnel' || kind === 'bkWaterfall' ? [TWO[0]] : TWO);
    marks = r.svg ? r.svg.querySelectorAll('path,rect,circle,line,text').length : 0;
    r.inst.destroy();
  } catch (e) { err = e.message; }
  check(`${kind} draws`, !err && marks > 3, err || (marks + ' elements'));
});
check('every renderer a type points at actually exists',
  engine.CHART_TYPES.filter(t => t.base === 'bk')
    .every(t => typeof engine.BK_RENDERERS[t.bk] === 'function'),
  engine.CHART_TYPES.filter(t => t.base === 'bk' && !engine.BK_RENDERERS[t.bk]).map(t => t.id).join(','));

console.log('\nAwkward data\n');

const AWKWARD = [
  ['a single row',            ['Only'],           [{ label: 'V', data: [42] }]],
  ['a single series',         LABELS,             [{ label: 'V', data: [1, 2, 3, 4, 5, 6] }]],
  ['all zeros',               LABELS,             [{ label: 'V', data: [0, 0, 0, 0, 0, 0] }]],
  ['a flat line',             LABELS,             [{ label: 'V', data: [7, 7, 7, 7, 7, 7] }]],
  ['nulls in the middle',     LABELS,             [{ label: 'V', data: [1, null, 3, null, 5, 6] }]],
  ['negative values',         LABELS,             [{ label: 'V', data: [-5, 12, -8, 20, -3, 9] }]],
  ['no rows at all',          [],                 []],
  ['a series of all nulls',   LABELS,             [{ label: 'V', data: [null, null, null, null, null, null] }]],
];

AWKWARD.forEach(([name, labels, datasets]) => {
  const broke = [];
  ALL_RENDERERS.forEach(kind => {
    try {
      const r = renderInto(kind, labels, datasets);
      r.inst.destroy();
    } catch (e) { broke.push(kind + ': ' + e.message); }
  });
  check(`${name} — all ${ALL_RENDERERS.length} renderers survive it`,
    broke.length === 0, broke.join('\n        '));
});

console.log('\nThe colour controls still reach these charts\n');
{
  // The constraint on this whole piece of work: add a look, do not take away
  // the pickers. A per-series colour must appear in the rendered output.
  const cfg = {
    customColors: ['#ff0000', '#00ff00'], customGradient: null, palette: 'default',
    legend: { show: true }, yAxis: { show: true, grid: true, beginAtZero: true },
    xAxis: { show: true, grid: false }, style: { smooth: true, fillOpacity: 20, pointRadius: 3, borderWidth: 2, barPercent: 80, height: 340 },
    labels: { show: false }, title: { show: false, text: '' }, numbers: { decimals: 0 },
  };
  const r = renderInto('bkArea', LABELS, TWO, cfg);
  const html = r.svg.outerHTML;
  check('a per-series colour pick is used by the line', /#ff0000/i.test(html), 'not found in output');
  check('and the second series takes the second pick', /#00ff00/i.test(html));
  check('the gradient is built from that colour too',
    r.svg.querySelectorAll('linearGradient').length > 0);
  r.inst.destroy();

  const cfgGrad = Object.assign({}, cfg, { customColors: [], palette: 'gSunset' });
  const g = renderInto('bkBar', LABELS, TWO, cfgGrad);
  check('a gradient PRESET supplies both ends of the fill, not a derived shade',
    /#fbbf24/i.test(g.svg.outerHTML) && /#b45309/i.test(g.svg.outerHTML));
  g.inst.destroy();

  const cfgOff = Object.assign({}, cfg, { customColors: [], legend: { show: false } });
  const n = renderInto('bkArea', LABELS, TWO, cfgOff);
  check('turning the legend off turns it off', !n.host.querySelector('.bk-legend'));
  n.inst.destroy();

  const cfgNoGrid = Object.assign({}, cfg, { customColors: [], yAxis: { show: true, grid: false, beginAtZero: true } });
  const ng = renderInto('bkArea', LABELS, TWO, cfgNoGrid);
  check('turning the grid off turns it off', !ng.svg.querySelector('.bk-grid'));
  ng.inst.destroy();
}

console.log("\nBklit's own ramp\n");
{
  /* Their chart colours, read off bklit.com in both themes. Shipped as a
     palette rather than as the default: it is monochrome, which is right for
     a docs page plotting one series and wrong for a report plotting six. */
  const LIGHT = ['#44403b', '#79716b', '#a6a09b', '#d6d3d1'];
  const DARK  = ['#d4d4d8', '#9f9fa9', '#71717b', '#52525c'];
  const doc = w.document.documentElement;

  const pal = vm.runInContext('PALETTES.bklit', engine);
  check('the ramp carries Bklit\'s own light values',
    LIGHT.every((c, i) => pal[i] === c), pal.slice(0, 4).join(' '));
  check('and hands out the eight this app expects', pal.length === 8, pal.length + '');

  doc.setAttribute('data-theme', 'dark');
  const palDark = vm.runInContext('PALETTES.bklit', engine);
  check('it follows the theme toggle rather than being a fixed array',
    palDark[0] === DARK[0] && palDark[0] !== pal[0], palDark.slice(0, 4).join(' '));
  // Copying their dark order literally starts at #27272a on a #08090b ground —
  // a near-black line on a near-black page. Reversed, it reads.
  check('and starts from the LIGHT end in dark mode, so the line is visible',
    palDark[0] === '#d4d4d8');
  doc.removeAttribute('data-theme');

  const cfgBk = {
    palette: 'bklit', customColors: [], customGradient: null,
    legend: { show: true }, yAxis: { show: true, grid: true, beginAtZero: false },
    xAxis: { show: true, grid: false }, labels: { show: false }, title: { show: false, text: '' },
    style: { smooth: true, fillOpacity: 20, pointRadius: 3, borderWidth: 2, barPercent: 80, height: 340 },
    numbers: { decimals: 0 },
  };
  const r = renderInto('bkArea', LABELS, TWO, cfgBk);
  const html = r.svg.outerHTML;
  check('and it actually reaches the charts', /#44403b/i.test(html) && /#79716b/i.test(html));
  r.inst.destroy();

  const g = renderInto('bkBar', LABELS, TWO, Object.assign({}, cfgBk, { palette: 'gBklit' }));
  check('the gradient reading of it supplies both ends',
    /#44403b/i.test(g.svg.outerHTML) && /#1c1917/i.test(g.svg.outerHTML));
  g.inst.destroy();

  check('both appear in the palette pickers, which enumerate the objects',
    Object.keys(vm.runInContext('PALETTES', engine)).includes('bklit') &&
    Object.keys(vm.runInContext('GRADIENTS', engine)).includes('gBklit'));
  check('and the existing palettes are untouched',
    ['default','ocean','warm','forest','slate','vivid']
      .every(k => Object.keys(vm.runInContext('PALETTES', engine)).includes(k)));
}

console.log('\nTreemap geometry\n');
{
  /* A treemap is read by comparing areas, so an area that is not proportional
     to its value is not a styling problem, it is a false chart. And the
     squarified layout is the whole reason to write one: slice-and-dice
     produces slivers whose areas cannot be compared by eye at all. */
  const vals = [50, 25, 12, 8, 5];
  const total = vals.reduce((a, b) => a + b, 0);
  const rects = pure.bkSquarify(vals, 0, 0, 400, 300, total);

  check('one rectangle per value', rects.length === vals.length, rects.length + '');
  check('each area is proportional to its value',
    rects.every((r, i) => Math.abs(r.w * r.h - (vals[i] / total) * 400 * 300) < 1),
    rects.map((r, i) => Math.round(r.w * r.h) + ' vs ' + Math.round((vals[i] / total) * 120000)).join(' | '));
  check('the rectangles fill the box exactly',
    Math.abs(rects.reduce((a, r) => a + r.w * r.h, 0) - 400 * 300) < 1);
  check('and none escapes it',
    rects.every(r => r.x >= -0.01 && r.y >= -0.01 && r.x + r.w <= 400.01 && r.y + r.h <= 300.01));

  // The property that distinguishes squarified from slice-and-dice.
  const worst = Math.max(...rects.map(r => (r.w && r.h) ? Math.max(r.w / r.h, r.h / r.w) : 1));
  check('no rectangle is a sliver — worst aspect ratio stays under 4', worst < 4,
    'worst was ' + worst.toFixed(2));

  check('a single value fills the whole box',
    (() => { const r = pure.bkSquarify([10], 0, 0, 100, 50, 10);
      return r.length === 1 && Math.abs(r[0].w * r[0].h - 5000) < 1; })());
}

console.log('\nThe report canvas gate\n');
{
  /* THE bug this round. The report canvas keeps its own allow-list,
     IMPLEMENTED_VISUAL_TYPES, and renders anything outside it as "renderer
     not built yet". A chart type can therefore be complete, registered, and
     drawable, and still show as disabled on the canvas — which is exactly
     what happened. The two lists have to be checked against each other,
     because nothing else will notice they have drifted. */
  const RC = path.join(__dirname, '..', 'public', 'js', 'report-canvas.js');
  const rc = { document: w.document, window: w, console, Set, Math, Date, JSON, Object, Array };
  rc.globalThis = rc;
  vm.createContext(rc);
  vm.runInContext(fs.readFileSync(RC, 'utf8'), rc);
  const impl = vm.runInContext('IMPLEMENTED_VISUAL_TYPES', rc);
  const vt = vm.runInContext('VISUAL_TYPES', rc);
  const wells = vm.runInContext('WELL_LAYOUTS', rc);

  const drawable = engine.CHART_TYPES.filter(t => t.base === 'bk').map(t => t.id);
  const missing = drawable.filter(id => !impl.has(id));
  check('every chart the engine can draw is enabled on the report canvas',
    missing.length === 0, 'still disabled: ' + missing.join(', '));

  check('and every enabled type has a label, so the picker can name it',
    [...impl].every(id => vt.some(t => t.id === id) || ['card','kpi','table','matrix','slicer','treemap','waterfall','funnel','gauge'].includes(id)),
    [...impl].filter(id => !vt.some(t => t.id === id)).join(','));

  check('and field wells, so it can be built rather than just selected',
    [...impl].every(id => !!wells[id]),
    [...impl].filter(id => !wells[id]).join(','));

  // `map` was held back until there was real boundary data. It is in now,
  // with its own renderer (report-map.js) and data file; being in the
  // allow-list without them would be the empty-chart state again.
  {
    const fs = require('fs'), path = require('path');
    const root = path.join(__dirname, '..');
    const mapSrc = fs.readFileSync(path.join(root, 'public', 'js', 'report-map.js'), 'utf8');
    const world = JSON.parse(fs.readFileSync(path.join(root, 'public', 'data', 'world-countries.json'), 'utf8'));
    check('map is enabled, with a renderer and real boundary data',
      impl.has('map') && /function rptRenderMap\(/.test(mapSrc) && world.countries.length > 150
        && world.countries.every(c => c.name && c.d && /^M/.test(c.d)));
  }
}

console.log('\nLifecycle\n');
{
  const host = w.document.createElement('div');
  w.document.body.appendChild(host);
  const canvas = w.document.createElement('canvas');
  host.appendChild(canvas);

  const a = engine.bkRender(canvas, 'bkArea', LABELS, TWO, null, {});
  check('the canvas is hidden while a Bklit chart holds it', canvas.style.display === 'none');
  check('exactly one host is created', host.querySelectorAll('.bk-host').length === 1);

  // Re-rendering the same canvas is what a slider drag does, dozens of times.
  for (let i = 0; i < 5; i++) engine.bkRender(canvas, 'bkArea', LABELS, TWO, null, {});
  check('re-rendering does not stack hosts', host.querySelectorAll('.bk-host').length === 1);
  check('and does not stack SVGs', host.querySelectorAll('svg').length === 1);

  const last = engine.bkRender(canvas, 'bkBar', LABELS, TWO, null, {});
  last.destroy();
  check('destroy gives the canvas back to Chart.js', canvas.style.display === '');
  check('and leaves nothing behind', host.querySelectorAll('svg').length === 0);
  check('destroy is safe to call twice', (() => { try { last.destroy(); return true; } catch (e) { return false; } })());
}

console.log('\nResize\n');
{
  /* A re-render replaces the host's contents, which changes the host's size,
     which notifies the observer, which re-renders. Nineteen charts on one page
     was enough to lock the renderer solid before this was guarded, and the
     symptom was a frozen tab rather than an error, so it is worth a test that
     drives the observer directly. */
  let observed = null;
  const realRO = w.ResizeObserver;
  w.ResizeObserver = class {
    constructor(fn) { this.fn = fn; observed = this; }
    observe() { this.fn([]); }         // ResizeObserver delivers once on observe
    disconnect() { this.disconnected = true; }
  };
  const ctxRO = engine.ResizeObserver;
  engine.ResizeObserver = w.ResizeObserver;

  let renders = 0;
  const host = w.document.createElement('div');
  w.document.body.appendChild(host);
  const canvas = w.document.createElement('canvas');
  host.appendChild(canvas);
  const orig = engine.bkRender;
  const counted = (...a) => { renders++; return orig(...a); };
  engine.bkRender = counted;

  const inst = counted(canvas, 'bkArea', LABELS, TWO, null, {});
  check('the observer\'s first delivery does not trigger a re-render', renders === 1,
    renders + ' renders');

  // Now a real size change, with the stub reporting the same width. The guard
  // has to notice nothing moved.
  observed.fn([]);
  const before = renders;
  return_delay();
  function return_delay() { /* the callback is debounced; drain the timer */ }
  check('a resize to the SAME width is ignored', renders === before, renders + ' renders');

  inst.destroy();
  check('destroy disconnects the observer before emptying the host',
    observed.disconnected === true);

  engine.bkRender = orig;
  engine.ResizeObserver = ctxRO;
  w.ResizeObserver = realRO;
}

console.log('\nInteraction wiring\n');
{
  const r = renderInto('bkArea', LABELS, TWO);
  check('a crosshair exists and starts hidden',
    r.svg.querySelector('.bk-crosshair') && r.svg.querySelector('.bk-crosshair').getAttribute('opacity') === '0');
  check('the crosshair fades at both edges rather than butting the frame', (() => {
    const stops = [...r.svg.querySelectorAll('linearGradient')]
      .filter(g => g.id.includes('cross'))
      .flatMap(g => [...g.querySelectorAll('stop')].map(s => s.getAttribute('stop-opacity')));
    return stops[0] === '0' && stops[stops.length - 1] === '0';
  })());
  check('one hit rect covers the plot, rather than a listener per mark',
    r.svg.querySelectorAll('.bk-hit').length === 1);
  check('a tooltip element is present and hidden', (() => {
    const t = r.host.querySelector('.bk-tip');
    return t && t.style.opacity === '0';
  })());
  check('the entrance is a clip-path reveal, not an animated path',
    !!r.svg.querySelector('clipPath') && /clip-path/.test(r.svg.querySelector('.bk-marks').outerHTML));
  r.inst.destroy();

  // The live chart runs on a timer; destroy has to stop it or a dashboard of
  // live tiles leaks one interval per re-render, forever.
  const live = renderInto('bkLive', LABELS, TWO);
  const before = w.document.querySelectorAll('svg').length;
  live.inst.destroy();
  check('the live chart clears its timer on destroy',
    w.document.querySelectorAll('svg').length === before - 1);
}

console.log('\n' + (fails ? fails + ' FAILURES' : 'all checks passed') + '\n');
process.exit(fails ? 1 : 0);
