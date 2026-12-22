// ── Chart type registry ───────────────────────────────────────────────────
// Each entry maps a friendly type to the Chart.js primitive plus the options
// that actually distinguish it. Horizontal bars are indexAxis:'y'; stacking is
// a scales option; area is a filled line. Keeping that mapping in one place
// means adding a type later is one entry, not edits scattered through render.
const CHART_TYPES = [
  { id:'column',        name:'Column',            base:'bar',       icon:'M3 20h18M6 20V9M11 20V4M16 20v-7' },
  { id:'bar',           name:'Bar',               base:'bar',       horizontal:true, icon:'M4 3v18M4 6h11M4 12h16M4 18h7' },
  { id:'stackedColumn', name:'Stacked column',    base:'bar',       stacked:true, icon:'M3 20h18M6 20v-4M6 16v-4M11 20v-5M11 15v-6M16 20v-3M16 17v-5' },
  { id:'stackedBar',    name:'Stacked bar',       base:'bar',       horizontal:true, stacked:true, icon:'M4 3v18M4 6h6M10 6h7M4 12h9M13 12h5M4 18h5M9 18h6' },
  { id:'pctColumn',     name:'100% stacked',      base:'bar',       stacked:true, percent:true, icon:'M3 20h18M6 20V4M6 12v-8M11 20V4M11 9V4M16 20V4M16 14V4' },
  { id:'line',          name:'Line',              base:'line',      icon:'M3 20h18M5 16l4-5 4 3 5-7' },
  { id:'area',          name:'Area',              base:'line',      area:true, icon:'M3 20h18M5 16l4-5 4 3 5-7v9z' },
  { id:'stackedArea',   name:'Stacked area',      base:'line',      area:true, stacked:true, icon:'M3 20h18M5 17l4-4 4 2 5-5v10z M5 12l4-4 4 2 5-4' },
  { id:'combo',         name:'Column + line',     base:'bar',       combo:true, icon:'M3 20h18M6 20v-6M11 20v-9M16 20v-4M5 11l5-4 5 3 4-5' },
  { id:'pie',           name:'Pie',               base:'pie',       icon:'M12 3a9 9 0 109 9h-9z M12 3v9h9A9 9 0 0012 3z' },
  { id:'donut',         name:'Donut',             base:'doughnut',  icon:'M12 3a9 9 0 109 9h-9z M12 8a4 4 0 100 8 4 4 0 000-8z' },
  { id:'scatter',       name:'Scatter',           base:'scatter',   icon:'M3 20h18M4 3v17M8 15a1 1 0 100-2 1 1 0 000 2M13 10a1 1 0 100-2 1 1 0 000 2M17 13a1 1 0 100-2 1 1 0 000 2M10 7a1 1 0 100-2 1 1 0 000 2' },
  { id:'radar',         name:'Radar',             base:'radar',     icon:'M12 3l8 6-3 10H7L4 9z M12 8l4 3-1.5 5h-5L8 11z' },
  { id:'polarArea',     name:'Polar',             base:'polarArea', icon:'M12 12V3a9 9 0 019 9zM12 12h9a9 9 0 01-9 9zM12 12v9a9 9 0 01-9-9z' },
  { id:'kpi',           name:'KPI cards',         base:'kpi',       icon:'M4 6h7v5H4zM13 6h7v5h-7zM4 13h7v5H4zM13 13h7v5h-7z' },
];
// Table is dashboard-only (the Pivot Builder has its own table view), but the
// lookup must know it or a table tile silently falls back to a column chart.
const TABLE_TYPE = { id:'table', name:'Table', base:'table', icon:'M3 6h18M3 12h18M3 18h18M8 4v16M15 4v16' };
const ALL_TYPES = [...CHART_TYPES, TABLE_TYPE];
/* BK_ALIASES maps the interim `bk*` ids to the ones that replaced them. They
   existed for a single build, but a report saved in that window must still
   open, and an unknown id silently becoming a column chart is exactly the
   kind of quiet wrong answer this codebase avoids elsewhere. */
const chartTypeDef = (id) => {
  const key = (typeof BK_ALIASES !== 'undefined' && BK_ALIASES[id]) || id;
  return ALL_TYPES.find(t => t.id === key) || CHART_TYPES[0];
};

const PALETTES = {
  default: ['#4f8ef7','#7c5cfc','#34d399','#f59e0b','#f87171','#c4a7ff','#60d4c9','#f472b6'],
  ocean:   ['#0ea5e9','#0891b2','#0d9488','#14b8a6','#2dd4bf','#22d3ee','#38bdf8','#7dd3fc'],
  warm:    ['#f59e0b','#f97316','#ef4444','#ec4899','#f43f5e','#fb923c','#fbbf24','#fda4af'],
  forest:  ['#22c55e','#16a34a','#65a30d','#84cc16','#4ade80','#a3e635','#15803d','#bef264'],
  mono:    ['#4f8ef7','#6b9ef8','#87aef9','#a3befa','#bfcefb','#5b7cb8','#7d94c9','#9facd9'],
  slate:   ['#94a3b8','#64748b','#475569','#cbd5e1','#334155','#e2e8f0','#7c8da5','#8fa3bd'],
  vivid:   ['#ef4444','#f97316','#eab308','#22c55e','#06b6d4','#3b82f6','#8b5cf6','#ec4899'],
};

// Gradient presets. Each series gets a two-stop gradient built from its own
// pair — so a stacked chart still reads as distinct series rather than one
// smear of colour. Chart.js accepts a CanvasGradient anywhere a colour goes,
// but it has to be built against the live canvas context, hence the deferral.
const GRADIENTS = {
  gBlue:   [['#4f8ef7','#1e3a8a'],['#7c5cfc','#4c1d95'],['#22d3ee','#0e7490'],['#60a5fa','#1e40af'],['#a78bfa','#5b21b6'],['#38bdf8','#075985'],['#818cf8','#3730a3'],['#2dd4bf','#115e59']],
  gSunset: [['#fbbf24','#b45309'],['#fb923c','#c2410c'],['#f87171','#991b1b'],['#f472b6','#9d174d'],['#fda4af','#9f1239'],['#fcd34d','#a16207'],['#fca5a5','#7f1d1d'],['#f9a8d4','#831843']],
  gForest: [['#4ade80','#14532d'],['#a3e635','#3f6212'],['#34d399','#065f46'],['#86efac','#166534'],['#bef264','#4d7c0f'],['#6ee7b7','#047857'],['#d9f99d','#65a30d'],['#5eead4','#134e4a']],
  gRoyal:  [['#c4a7ff','#4c1d95'],['#f0abfc','#701a75'],['#a5b4fc','#312e81'],['#d8b4fe','#6b21a8'],['#f5d0fe','#86198f'],['#c7d2fe','#3730a3'],['#e9d5ff','#7e22ce'],['#bfdbfe','#1e3a8a']],
  gTeal:   [['#5eead4','#134e4a'],['#67e8f9','#155e75'],['#7dd3fc','#075985'],['#99f6e4','#0f766e'],['#a5f3fc','#0e7490'],['#bae6fd','#0369a1'],['#2dd4bf','#115e59'],['#22d3ee','#164e63']],
  gFire:   [['#fde047','#a16207'],['#fb923c','#9a3412'],['#f87171','#7f1d1d'],['#facc15','#854d0e'],['#fdba74','#c2410c'],['#fca5a5','#991b1b'],['#fef08a','#ca8a04'],['#fed7aa','#ea580c']],
};

/* The gradient reading of Bklit's ramp: each series keeps its own stone and
   fades to a darker one, so a monochrome scheme still separates its series by
   value rather than only by hue it does not have. Defined after GRADIENTS so
   it can be a getter for the same reason the palette is. */
const BKLIT_GRAD = {
  light: [['#44403b','#1c1917'],['#79716b','#44403b'],['#a6a09b','#57534e'],['#d6d3d1','#79716b'],
          ['#5d5852','#292524'],['#8d857e','#4a443f'],['#bebab7','#6b645f'],['#e7e5e4','#8d857e']],
  dark:  [['#d4d4d8','#52525c'],['#9f9fa9','#3f3f46'],['#71717b','#27272a'],['#52525c','#18181b'],
          ['#e4e4e8','#63636d'],['#babac2','#4a4a53'],['#8a8a94','#2f2f35'],['#63636d','#1f1f24']],
};
Object.defineProperty(GRADIENTS, 'gBklit', {
  enumerable: true, configurable: true,
  get() {
    const dark = typeof document !== 'undefined'
      && document.documentElement.getAttribute('data-theme') === 'dark';
    return BKLIT_GRAD[dark ? 'dark' : 'light'];
  },
});
/* ── Bklit's own chart ramp ────────────────────────────────────────────────
   Read off bklit.com's running stylesheet, both themes, rather than sampled:

     light  --chart-1..5  #44403b  #79716b  #a6a09b  #d6d3d1  #f5f5f4
     dark   --chart-1..5  #27272a  #52525c  #71717b  #9f9fa9  #d4d4d8

   It is MONOCHROME, and that is a deliberate choice for a documentation site:
   the demos there plot one or two series, so colour is carrying no
   information and a neutral ramp keeps the charts from competing with the
   page. It is the wrong default for a BI tool, where colour IS the series
   identity and a six-strategy NAV chart in five greys is unreadable. So this
   ships as a palette you can pick, not as the default.

   Two departures from their literal values, both forced:

     • Their dark ramp starts at #27272a on a #08090b ground — a near-black
       line on a near-black page. Their dark demos evidently start from the
       light end, so the dark ramp is reversed here. Copying the order
       literally would give you an invisible chart, which is not "the same
       colours" in any sense that matters.
     • They define five steps; this app hands out eight. The extra three are
       interpolated between their own values rather than invented, so the ramp
       stays theirs.

   A getter rather than a fixed array, so it follows the theme toggle — which
   already calls renderAllViews(), so a switch redraws into the other ramp. */
const BKLIT_RAMP = {
  light: ['#44403b', '#79716b', '#a6a09b', '#d6d3d1', '#5d5852', '#8d857e', '#bebab7', '#e7e5e4'],
  dark:  ['#d4d4d8', '#9f9fa9', '#71717b', '#52525c', '#e4e4e8', '#babac2', '#8a8a94', '#63636d'],
};
Object.defineProperty(PALETTES, 'bklit', {
  enumerable: true, configurable: true,
  get() {
    const dark = typeof document !== 'undefined'
      && document.documentElement.getAttribute('data-theme') === 'dark';
    return BKLIT_RAMP[dark ? 'dark' : 'light'];
  },
});

const isGradientPalette = name => Object.prototype.hasOwnProperty.call(GRADIENTS, name);

// Flat colours representing a gradient, for swatches and for anything that
// can't take a CanvasGradient (legend keys, KPI text, borders).
function gradientBaseColors(name) {
  return (GRADIENTS[name] || []).map(pair => pair[0]);
}

// Builds the actual CanvasGradient. Vertical for upright charts, horizontal for
// bar charts, radial for pie/donut so the sweep follows the shape.
// Smoothly blends any number of stops, evenly spaced along the ramp. The
// two-colour presets go through buildGradient; user-built ramps come here.
function buildMultiGradient(ctx, area, stops, orientation) {
  if (!area || !stops || !stops.length) return (stops && stops[0]) || '#4f8ef7';
  if (stops.length === 1) return stops[0];
  let g;
  if (orientation === 'radial') {
    const cx = (area.left + area.right) / 2;
    const cy = (area.top + area.bottom) / 2;
    const r = Math.max(area.right - area.left, area.bottom - area.top) / 2;
    g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r || 1);
  } else if (orientation === 'horizontal') {
    g = ctx.createLinearGradient(area.left, 0, area.right, 0);
  } else {
    g = ctx.createLinearGradient(0, area.bottom, 0, area.top);
  }
  stops.forEach((c, i) => g.addColorStop(i / (stops.length - 1), c));
  return g;
}

function buildGradient(ctx, area, pair, orientation) {
  if (!area) return pair[0];
  let g;
  if (orientation === 'radial') {
    const cx = (area.left + area.right) / 2;
    const cy = (area.top + area.bottom) / 2;
    const r = Math.max(area.right - area.left, area.bottom - area.top) / 2;
    g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r || 1);
  } else if (orientation === 'horizontal') {
    g = ctx.createLinearGradient(area.left, 0, area.right, 0);
  } else {
    g = ctx.createLinearGradient(0, area.bottom, 0, area.top);
  }
  g.addColorStop(0, pair[1]);
  g.addColorStop(1, pair[0]);
  return g;
}

// The complete editable state of the current visual. One object so it can be
// reset, and later saved, in a single step.
const DEFAULT_VIZ = {
  title:   { show:true,  text:'', size:14, align:'center' },
  legend:  { show:true,  position:'top', size:11 },
  labels:  { show:false, decimals:0 },
  xAxis:   { show:true,  title:'', grid:true },
  rAxis:   { showTicks:false, grid:true },
  tooltip: { show:true },
  yAxis:   { show:true,  title:'', grid:true, beginAtZero:true },
  palette: 'default',
  customColors: [],
  customGradient: null,   // { stops:[...], perSeries:bool, active:bool }
  style:   { smooth:true, fillOpacity:20, pointRadius:3, borderWidth:2, barPercent:80, height:340 },
  numbers: { decimals:0, prefix:'', suffix:'', compact:false },
};
let vizConfig = JSON.parse(JSON.stringify(DEFAULT_VIZ));
let fmtOpen = { Title:false, Legend:false, 'Data labels':false, 'X axis':false, 'Y axis':false, Colours:false, Style:false, Numbers:false };

// <input type="color"> only accepts #rrggbb, so normalise anything shorter.
function toHex(c) {
  if (typeof c !== 'string') return '#4f8ef7';
  if (/^#[0-9a-f]{6}$/i.test(c)) return c;
  if (/^#[0-9a-f]{3}$/i.test(c)) return '#' + c.slice(1).split('').map(ch => ch + ch).join('');
  return '#4f8ef7';
}

// Colour precedence, most specific first: per-series picks, then a custom
// gradient you built, then a gradient preset, then a solid palette.
function paletteFor(cfg) {
  if (cfg.customColors && cfg.customColors.length) return cfg.customColors;
  if (cfg.customGradient && cfg.customGradient.active) return customGradientStops(cfg, 8);
  if (isGradientPalette(cfg.palette)) return gradientBaseColors(cfg.palette);
  return PALETTES[cfg.palette] || PALETTES.default;
}
function vizPalette() { return paletteFor(vizConfig); }

// Samples the custom ramp at n evenly spaced points. Used for legend keys, KPI
// text and borders — anywhere a flat colour is needed rather than a gradient.
function customGradientStops(cfg, n) {
  const stops = (cfg.customGradient && cfg.customGradient.stops) || ['#4f8ef7', '#7c5cfc'];
  const out = [];
  for (let i = 0; i < n; i++) out.push(sampleRamp(stops, n === 1 ? 0 : i / (n - 1)));
  return out;
}

// Linear interpolation between the ramp's stops at position t (0..1).
function sampleRamp(stops, t) {
  if (stops.length === 1) return stops[0];
  const clamped = Math.max(0, Math.min(1, t));
  const seg = clamped * (stops.length - 1);
  const i = Math.min(Math.floor(seg), stops.length - 2);
  const f = seg - i;
  return mixHex(stops[i], stops[i + 1], f);
}

function mixHex(a, b, f) {
  const pa = hexToRgb(a), pb = hexToRgb(b);
  const ch = (x, y) => Math.round(x + (y - x) * f);
  return '#' + [ch(pa[0], pb[0]), ch(pa[1], pb[1]), ch(pa[2], pb[2])]
    .map(v => v.toString(16).padStart(2, '0')).join('');
}
function hexToRgb(h) {
  const s = toHex(h).slice(1);
  return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)];
}

// Number formatting used by axis ticks, data labels, tooltips and KPI cards,
// so every part of a chart shows a value the same way.
function vizFormatNumber(v) {
  if (typeof v !== 'number' || !isFinite(v)) return String(v ?? '');
  const n = vizConfig.numbers;
  return n.compact ? vizFormatCompact(v)
    : (n.prefix || '') + v.toLocaleString('en-IN', { minimumFractionDigits: n.decimals, maximumFractionDigits: n.decimals }) + (n.suffix || '');
}

// The compact form (1.2K / 3.4M / 91.1B) with the visual's prefix, suffix and
// decimals, whatever its compact setting. vizFormatNumber uses it when the
// visual asks for compact numbers; a card falls back to it when even its
// smallest text cannot fit the full number (fitCardValue).
function vizFormatCompact(v) {
  if (typeof v !== 'number' || !isFinite(v)) return String(v ?? '');
  const n = vizConfig.numbers;
  const abs = Math.abs(v);
  let out;
  if (abs >= 1e9)      out = (v / 1e9).toFixed(Math.max(n.decimals, 1)) + 'B';
  else if (abs >= 1e6) out = (v / 1e6).toFixed(Math.max(n.decimals, 1)) + 'M';
  else if (abs >= 1e3) out = (v / 1e3).toFixed(Math.max(n.decimals, 1)) + 'K';
  else                 out = v.toFixed(n.decimals);
  return (n.prefix || '') + out + (n.suffix || '');
}

// Chart.js has no built-in data labels, so this draws them after each render.
const dataLabelPlugin = {
  id: 'pivotDataLabels',
  afterDatasetsDraw(chart, args, opts) {
    if (!opts || !opts.show) return;
    const { ctx } = chart;
    ctx.save();
    ctx.font = '600 10px Inter, "Segoe UI", sans-serif';
    ctx.fillStyle = '#e8eaf0';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    chart.data.datasets.forEach((ds, di) => {
      const meta = chart.getDatasetMeta(di);
      if (meta.hidden) return;
      meta.data.forEach((el, i) => {
        const raw = ds.data[i];
        const val = (raw && typeof raw === 'object') ? raw.y : raw;
        if (val === null || val === undefined || val === 0) return;
        const txt = opts.format ? opts.format(val) : String(val);
        const pos = el.tooltipPosition ? el.tooltipPosition() : { x: el.x, y: el.y };
        // Nudge above the point for upright charts, centre it inside arcs.
        const isArc = el.constructor && /Arc/.test(el.constructor.name || '');
        ctx.textBaseline = isArc ? 'middle' : 'bottom';
        ctx.fillText(txt, pos.x, isArc ? pos.y : pos.y - 4);
      });
    });
    ctx.restore();
  }
};
if (typeof Chart !== 'undefined' && Chart.register) Chart.register(dataLabelPlugin);
let pivotChartInstance = null;
let lastPivotChartData = null;
let calcChartInstance = null;

const CHART_COLORS = ['#4f8ef7', '#7c5cfc', '#34d399', '#f59e0b', '#f87171', '#c4a7ff', '#60d4c9', '#f472b6'];

// Shared, theme-matched Chart.js renderer. Always destroys any prior instance
// on that canvas first — Chart.js throws if you reuse a canvas without it.
//
// `opts` carries the visualization-pane settings. The Calculations view calls
// this without them and gets sensible defaults, so its charts are unaffected
// by whatever the Pivot Builder's formatting pane is set to.
function renderThemedChart(canvas, type, labels, datasets, getInstance, setInstance, opts) {
  const prior = getInstance();
  if (prior) prior.destroy();

  const cfg = opts || null;
  const def = cfg ? chartTypeDef(type) : { id: type, base: type };

  const palette = cfg ? vizPalette() : CHART_COLORS;
  const base = def.base;
  const isArcType = base === 'pie' || base === 'doughnut' || base === 'polarArea';

  let workLabels = labels;
  let workData = datasets;

  // 100% stacked: normalise each category to sum to 100 so the axis is a share,
  // not a total. Done on a copy — the underlying table stays untouched.
  if (def.percent) {
    const totals = labels.map((_, i) => datasets.reduce((a, ds) => a + (Number(ds.data[i]) || 0), 0));
    workData = datasets.map(ds => ({
      ...ds,
      data: ds.data.map((v, i) => (totals[i] ? (Number(v) || 0) / totals[i] * 100 : 0)),
    }));
  }

  /* ── Hand-off to the SVG engine ─────────────────────────────────────────
     Below the 100% normalisation deliberately: a `pctColumn` reaches the
     renderer with its values already scaled to sum to 100, so the stacked
     renderer draws a share axis without needing to know that percent charts
     exist. Above everything else, because the rest of this function is
     Chart.js dataset shaping that would be thrown away.

     Dispatched here rather than at the fifteen call sites because the
     contract those sites depend on is exactly three things — destroy the old,
     build the new, hand it to setInstance — and bkRender returns an object
     with .destroy(), .update() and .resize(). So the Pivot Builder, the
     report canvas, the dashboard tiles and the export path all get the new
     renderers without a line changing in any of them.

     Colours are NOT re-derived. bkRender reads vizConfig through the same
     paletteFor() this function uses, so the palette picker, the per-series
     colour pickers, the gradient presets and the custom gradient builder
     apply identically. */
  if (def.base === 'bk' && typeof bkRender === 'function') {
    const instance = bkRender(canvas, def.bk || def.id, workLabels, workData, cfg, {
      height: cfg && cfg.style ? cfg.style.height : undefined,
      ariaLabel: (cfg && cfg.title && cfg.title.text) || def.name || def.id,
      percent: !!def.percent,
    });
    setInstance(instance);
    return instance;
  }
  /* A Chart.js chart re-taking a canvas an SVG chart held has to reclaim it,
     or the canvas stays display:none and the visual renders into nothing.
     This is reachable: the Calculations view still uses Chart.js, and a
     dashboard tile retyped from a chart to a KPI card and back goes through
     both engines on the same element. */
  if (canvas && canvas.style && canvas.style.display === 'none') {
    canvas.style.display = '';
    const host = canvas.parentNode && canvas.parentNode.querySelector('.bk-host');
    if (host) host.remove();
  }

  const fillAlpha = cfg ? Math.round((cfg.style.fillOpacity / 100) * 255).toString(16).padStart(2, '0') : '22';
  const hasCustomColors = cfg && cfg.customColors && cfg.customColors.length;
  const customGrad = cfg && cfg.customGradient && cfg.customGradient.active && !hasCustomColors
    ? cfg.customGradient : null;
  const useGradient = !!customGrad
    || (cfg && isGradientPalette(cfg.palette) && !hasCustomColors);
  const gradPairs = (cfg && isGradientPalette(cfg.palette)) ? GRADIENTS[cfg.palette] : null;
  const gradOrient = isArcType ? 'radial' : (def.horizontal ? 'horizontal' : 'vertical');
  const seriesCount = Math.max(workData.length, 1);

  // Chart.js calls scriptable colours after layout, which is the only point at
  // which the plot area — and therefore the gradient geometry — is known.
  const scriptableFill = (idx) => (ctx) => {
    const area = ctx.chart.chartArea;
    const c2d = ctx.chart.ctx;
    if (customGrad) {
      const stops = customGrad.stops;
      if (customGrad.perSeries) {
        // Each series takes a narrow band of the same ramp, so they stay
        // distinguishable while clearly belonging to one scheme.
        const lo = seriesCount === 1 ? 0 : (idx / seriesCount);
        const hi = seriesCount === 1 ? 1 : ((idx + 1) / seriesCount);
        return buildMultiGradient(c2d, area, [sampleRamp(stops, lo), sampleRamp(stops, hi)], gradOrient);
      }
      // Otherwise every series shows the full blend across all stops.
      return buildMultiGradient(c2d, area, stops, gradOrient);
    }
    const pair = gradPairs[idx % gradPairs.length];
    return buildGradient(c2d, area, pair, gradOrient);
  };

  const themed = workData.map((ds, i) => {
    const color = palette[i % palette.length];
    if (isArcType) {
      return { ...ds,
        backgroundColor: useGradient
          ? workLabels.map((_, j) => scriptableFill(j))
          : workLabels.map((_, j) => palette[j % palette.length]),
        borderColor: '#1a1d27',
        borderWidth: cfg ? Math.min(cfg.style.borderWidth, 4) : 2 };
    }
    if (base === 'scatter') {
      return { ...ds, backgroundColor: color, borderColor: color,
        pointRadius: ds.pointRadius !== undefined ? ds.pointRadius : (cfg ? cfg.style.pointRadius + 2 : 5),
        showLine: !!ds.showLine, borderWidth: ds.showLine ? 2 : 0 };
    }
    if (base === 'radar') {
      return { ...ds,
        backgroundColor: useGradient ? scriptableFill(i) : color + fillAlpha,
        borderColor: color,
        borderWidth: cfg ? cfg.style.borderWidth : 2, pointRadius: cfg ? cfg.style.pointRadius : 3 };
    }
    // Combo: first series stays a column, the rest become lines. That is the
    // usual shape — volume as bars with a rate or average tracked over it.
    if (def.combo && i > 0) {
      return { ...ds, type: 'line', backgroundColor: color + fillAlpha, borderColor: color,
        borderWidth: cfg ? cfg.style.borderWidth : 2,
        tension: cfg && cfg.style.smooth ? 0.35 : 0,
        pointRadius: cfg ? cfg.style.pointRadius : 3, fill: false };
    }
    if (base === 'line') {
      return { ...ds,
        backgroundColor: useGradient && def.area ? scriptableFill(i) : color + fillAlpha,
        borderColor: color,
        borderWidth: cfg ? cfg.style.borderWidth : 2,
        tension: cfg ? (cfg.style.smooth ? 0.35 : 0) : 0.3,
        pointRadius: cfg ? cfg.style.pointRadius : 3,
        fill: def.area ? (def.stacked ? '-1' : 'origin') : false };
    }
    return { ...ds,
      backgroundColor: useGradient ? scriptableFill(i) : color + (cfg ? 'dd' : 'cc'),
      borderColor: color, borderWidth: 0,
      barPercentage: cfg ? cfg.style.barPercent / 100 : 0.9 };
  });

  const tickColor = '#7a7f9a';
  const gridColor = 'rgba(46,50,72,.4)';
  const fmt = cfg ? vizFormatNumber : (v => v);

  // Radial charts (radar, polar) draw their scale labels through the centre of
  // the plot, straight over the data. Hidden by default — the tooltip carries
  // the number, which is what you actually want on hover.
  const radialScale = {
    r: {
      ticks: { display: cfg ? cfg.rAxis.showTicks : false, color: tickColor,
               backdropColor: 'transparent', callback: v => fmt(v) },
      grid: { color: gridColor, display: cfg ? cfg.rAxis.grid : true },
      angleLines: { color: gridColor },
      pointLabels: { color: '#e8eaf0', font: { size: 11 } },
      beginAtZero: true,
    }
  };
  const scales = (base === 'radar' || base === 'polarArea') ? radialScale : isArcType ? {} : {
    x: {
      display: cfg ? cfg.xAxis.show : true,
      stacked: !!def.stacked,
      title: cfg && cfg.xAxis.title ? { display: true, text: cfg.xAxis.title, color: '#e8eaf0', font: { size: 11 } } : { display: false },
      ticks: { color: tickColor, callback(v, idx) {
        // On a horizontal chart the value axis is x, so format numbers there.
        if (def.horizontal) return fmt(v);
        const lbl = this.getLabelForValue(idx);
        return lbl !== undefined ? lbl : v;
      } },
      grid: { color: gridColor, display: cfg ? cfg.xAxis.grid : true },
    },
    y: {
      display: cfg ? cfg.yAxis.show : true,
      stacked: !!def.stacked,
      beginAtZero: cfg ? cfg.yAxis.beginAtZero : true,
      max: def.percent ? 100 : undefined,
      title: cfg && cfg.yAxis.title ? { display: true, text: cfg.yAxis.title, color: '#e8eaf0', font: { size: 11 } } : { display: false },
      ticks: { color: tickColor, callback(v, idx) {
        if (def.horizontal) { const lbl = this.getLabelForValue(idx); return lbl !== undefined ? lbl : v; }
        return def.percent ? v + '%' : fmt(v);
      } },
      grid: { color: gridColor, display: cfg ? cfg.yAxis.grid : true },
    },
  };

  const instance = new Chart(canvas.getContext('2d'), {
    type: base === 'scatter' ? 'scatter' : base,
    data: base === 'scatter' ? { datasets: themed } : { labels: workLabels, datasets: themed },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      indexAxis: def.horizontal ? 'y' : 'x',
      plugins: {
        title: cfg && cfg.title.show && cfg.title.text
          ? { display: true, text: cfg.title.text, color: '#e8eaf0', align: cfg.title.align,
              font: { size: cfg.title.size, weight: '600' }, padding: { bottom: 12 } }
          : { display: false },
        legend: {
          display: cfg ? cfg.legend.show : true,
          position: cfg ? cfg.legend.position : 'top',
          labels: { color: '#e8eaf0', font: { size: cfg ? cfg.legend.size : 11 }, boxWidth: 12, usePointStyle: true },
        },
        tooltip: {
          enabled: cfg ? cfg.tooltip.show : true,
          backgroundColor: 'rgba(26,29,39,.96)',
          borderColor: 'rgba(46,50,72,1)',
          borderWidth: 1,
          titleColor: '#e8eaf0',
          bodyColor: '#e8eaf0',
          padding: 10,
          displayColors: true,
          callbacks: {
            label(ctx) {
              const raw = ctx.parsed;
              let v = raw;
              if (raw && typeof raw === 'object') {
                v = raw.r !== undefined ? raw.r : (def.horizontal ? raw.x : raw.y);
              }
              const shown = def.percent ? (Number(v).toFixed(1) + '%') : fmt(v);
              // On pie/radar the slice name is the useful label, not the series.
              const name = isArcType || base === 'radar'
                ? (ctx.label || ctx.dataset.label || '')
                : (ctx.dataset.label || ctx.label || '');
              return `${name}: ${shown}`;
            },
          },
        },
        pivotDataLabels: cfg && cfg.labels.show
          ? { show: true, format: (v) => (def.percent ? Number(v).toFixed(cfg.labels.decimals) + '%'
              : vizFormatNumber(Number(v.toFixed ? v.toFixed(cfg.labels.decimals) : v))) }
          : { show: false },
      },
      scales,
    },
  });
  setInstance(instance);
  return instance;
}

// KPI cards are plain HTML, not Chart.js — one card per series/category with a
// single aggregated figure. Useful as a headline above a detailed table.
function renderKpiCards(container, labels, datasets) {
  const palette = vizPalette();
  const wrap = document.createElement('div');
  wrap.className = 'kpi-wrap';
  const cards = [];
  if (datasets.length === 1) {
    labels.forEach((lbl, i) => cards.push({ label: lbl, value: Number(datasets[0].data[i]) || 0, color: palette[i % palette.length] }));
  } else {
    datasets.forEach((ds, i) => {
      const total = ds.data.reduce((a, v) => a + (Number(v) || 0), 0);
      cards.push({ label: ds.label, value: total, color: palette[i % palette.length] });
    });
  }
  cards.slice(0, 24).forEach(c => {
    const card = document.createElement('div');
    card.className = 'kpi-card';
    const v = document.createElement('div');
    v.className = 'kpi-value';
    v.style.color = c.color;
    v.textContent = vizFormatNumber(c.value);
    // Kept for fitCardValue: the full text for the tooltip, the compact text
    // as the last resort when the full one cannot fit.
    v.title = v.textContent;
    v.dataset.compact = vizFormatCompact(c.value);
    const l = document.createElement('div');
    l.className = 'kpi-label';
    l.textContent = c.label;
    card.appendChild(v); card.appendChild(l);
    wrap.appendChild(card);
  });
  container.appendChild(wrap);
}

let dragField = null;

let reportFilters = {};           // { fieldName: Set(values) }
let visualFilters  = { main: {} }; // { visualId: { fieldName: Set(values) } }

let aggModalTarget = null;
let pendingAgg = null;

let filterModalCtx = null;    // 'report' | 'visual'
let filterModalVid = null;
let filterModalField = null;
let filterModalPending = new Set();

const AGGREGATIONS = [
  { key:'sum',   label:'Sum'        },
  { key:'avg',   label:'Average'    },
  { key:'min',   label:'Minimum'    },
  { key:'max',   label:'Maximum'    },
  { key:'count', label:'Count'      },
  { key:'pct',   label:'% of Total' },
  { key:'pctcol',label:'% of Column'},
];

function escHtml(s) {
  return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}
function escAttr(s) {
  return escHtml(s).replace(/"/g,'&quot;');
}

// If anything ever throws, show it on screen instead of failing silently —
// so a real error can actually be read and reported back, rather than just
// looking like "the button did nothing".
function showErrorBanner(msg) {
  let banner = document.getElementById('errBanner');
  if (!banner) {
    banner = document.createElement('div');
    banner.id = 'errBanner';
    banner.style.cssText = 'position:fixed;top:0;left:0;right:0;background:#7f1d1d;color:#fff;padding:10px 16px;font-size:12px;z-index:9999;font-family:monospace;white-space:pre-wrap;word-break:break-word;';
    document.body.prepend(banner);
  }
  banner.innerHTML = icon('alert-triangle') + ' <span></span>';
  banner.querySelector('span').textContent = 'Error: ' + msg;
}
window.addEventListener('error', e => showErrorBanner(`${e.message} (line ${e.lineno})`));
window.addEventListener('unhandledrejection', e => showErrorBanner(String(e.reason)));

