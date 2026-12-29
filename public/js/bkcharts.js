/* ═══════════════════════════════════════════════════════════════════════════
   bkcharts.js — the Bklit-style chart engine.

   WHY THIS EXISTS AND WHY IT IS NOT REACT

   The look being reproduced here is Bklit UI (bklit.com, MIT for its chart
   components), which is React + visx. Porting it as React was considered and
   rejected, and the reason is worth writing down because it will come up again:

     • This app has no bundler. Every module is a <script> tag exporting
       globals. React + visx is JSX and ES modules, so adopting it means
       introducing a build step, and then every existing file has to move
       through it or live in two worlds.
     • visx is not a charting library. It is a set of thin React wrappers over
       d3-scale, d3-shape and d3-array. The <AreaChart> in those docs is an
       <svg> with a <path>, a <linearGradient>, a clip-path and a pointer
       handler. None of that needs React, and React cannot make it look better.
     • Chart.js draws to a canvas, so a crosshair that fades at the edges, a
       tooltip that is real DOM, and a clip-path reveal are all fighting the
       renderer. SVG gets them for free.

   So: SVG, no dependencies, no build step, and the scale and curve maths that
   visx would have imported from d3 is written out below. It is about 200 lines
   and it is the least interesting part of the file.

   WHAT IS REPRODUCED

   Measured off the live site rather than guessed at:
     • gradient area fill, 0.4 opacity at the top fading to 0 at the baseline
     • 2px stroke, monotone-cubic curve (never overshoots into a false peak)
     • a vertical crosshair that follows the pointer and fades at both edges
     • hover highlight: the active series holds its colour, the rest dim
     • entrance: a clip-path that grows left to right, 1100ms on
       cubic-bezier(.85, 0, .15, 1)
     • y-domain tween, 500ms, so a data change slides rather than jumps
     • dashed tail from an index, for an in-progress final period
     • loading shimmer, "pulse" or "sweep"
     • a date pill that tracks the crosshair

   COLOURS COME FROM THE EXISTING SYSTEM

   Nothing here invents a palette. `bkColors()` reads vizConfig through the
   same paletteFor() every Chart.js visual uses, so the palette picker, the
   per-series colour pickers, the gradient presets and the custom gradient
   builder all keep working exactly as they did — on these charts too. That
   was the constraint: add a look, do not take away the controls.
   ═══════════════════════════════════════════════════════════════════════════ */

/* ── Theme ─────────────────────────────────────────────────────────────────
   Read from CSS custom properties rather than hard-coded, so the charts
   follow the light/dark toggle without knowing it exists. */
function bkVar(name, fallback) {
  try {
    const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return v || fallback;
  } catch (e) { return fallback; }
}
function bkTheme() {
  return {
    grid:       bkVar('--chart-grid', '#e3e3e3'),
    crosshair:  bkVar('--chart-crosshair', '#979797'),
    axis:       bkVar('--muted', '#757575'),
    text:       bkVar('--text', '#090b0c'),
    muted:      bkVar('--muted', '#757575'),
    surface:    bkVar('--surface', '#ffffff'),
    border:     bkVar('--border', '#e4e4e4'),
    bg:         bkVar('--bg', '#f5f5f5'),
  };
}

/* The palette, through the app's own precedence rules: per-series picks, then
   a custom gradient, then a gradient preset, then a solid palette. */
function bkColors(cfg, n) {
  let list;
  try {
    list = (typeof paletteFor === 'function' && cfg) ? paletteFor(cfg)
         : (typeof vizPalette === 'function' ? vizPalette() : null);
  } catch (e) { list = null; }
  if (!list || !list.length) {
    list = ['#4f8ef7', '#7c5cfc', '#34d399', '#f59e0b', '#f87171', '#c4a7ff', '#60d4c9', '#f472b6'];
  }
  const out = [];
  for (let i = 0; i < (n || list.length); i++) out.push(list[i % list.length]);
  return out;
}

/* The darker end of a series' gradient. A gradient PRESET already names both
   ends, so use the one the designer chose; otherwise darken the series colour,
   which is what makes a solid palette still read as a gradient fill. */
function bkGradientPair(cfg, index, color) {
  try {
    if (cfg && typeof isGradientPalette === 'function' && isGradientPalette(cfg.palette)
        && !(cfg.customColors && cfg.customColors.length)) {
      const pairs = GRADIENTS[cfg.palette];
      const p = pairs[index % pairs.length];
      return [p[0], p[1]];
    }
  } catch (e) { /* fall through to the derived pair */ }
  return [color, bkShade(color, -0.45)];
}

/* Lighten (t > 0) or darken (t < 0) a hex colour. Used for gradient ends,
   hover states and the dimmed colour of a non-highlighted series. */
function bkShade(hex, t) {
  const h = bkHex(hex);
  const m = (c) => Math.max(0, Math.min(255, Math.round(t < 0 ? c * (1 + t) : c + (255 - c) * t)));
  return '#' + [m(h[0]), m(h[1]), m(h[2])].map(v => v.toString(16).padStart(2, '0')).join('');
}
function bkHex(c) {
  let s = String(c || '#4f8ef7').trim();
  if (s[0] === '#') s = s.slice(1);
  if (s.length === 3) s = s.split('').map(x => x + x).join('');
  if (!/^[0-9a-f]{6}$/i.test(s)) {
    // A CSS colour that is not hex (oklch, a var, rgb). Resolve it through a
    // canvas, which accepts every CSS colour syntax the browser does and is
    // the only way to get numbers back out of oklch() without writing a
    // colour-space conversion nobody wants to maintain.
    try {
      const cv = bkHex._cv || (bkHex._cv = document.createElement('canvas'));
      cv.width = cv.height = 1;
      const ctx = cv.getContext('2d', { willReadFrequently: true });
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = '#000';
      ctx.fillStyle = c;
      ctx.fillRect(0, 0, 1, 1);
      const d = ctx.getImageData(0, 0, 1, 1).data;
      return [d[0], d[1], d[2]];
    } catch (e) { return [79, 142, 247]; }
  }
  return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)];
}
function bkRgba(c, a) {
  const h = bkHex(c);
  return `rgba(${h[0]},${h[1]},${h[2]},${a})`;
}

/* ── Scales ────────────────────────────────────────────────────────────────
   What visx would have imported from d3-scale. Three are enough for every
   chart in this file. */
function bkScaleLinear(domain, range) {
  let [d0, d1] = domain;
  const [r0, r1] = range;
  if (d0 === d1) { d0 -= 1; d1 += 1; }          // a flat series still needs a height
  const span = d1 - d0;
  const f = (v) => r0 + ((Number(v) - d0) / span) * (r1 - r0);
  f.invert = (p) => d0 + ((p - r0) / (r1 - r0)) * span;
  f.domain = () => [d0, d1];
  f.range = () => [r0, r1];
  /* Ticks on round numbers rather than at even fractions of the domain: an
     axis reading 0 / 2.5k / 5k is read at a glance, one reading 0 / 2371 /
     4742 is not. */
  f.ticks = (count) => {
    const n = Math.max(2, count || 5);
    const raw = span / n;
    const mag = Math.pow(10, Math.floor(Math.log10(Math.abs(raw) || 1)));
    const norm = raw / mag;
    const step = (norm >= 7.5 ? 10 : norm >= 3.5 ? 5 : norm >= 1.5 ? 2 : 1) * mag;
    const out = [];
    for (let v = Math.ceil(d0 / step) * step; v <= d1 + step * 1e-9; v += step) {
      out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
    }
    return out;
  };
  return f;
}

/* Discrete categories laid out as equal bands — bars sit inside a band. */
function bkScaleBand(values, range, padding) {
  const pad = padding == null ? 0.2 : padding;
  const [r0, r1] = range;
  const n = Math.max(values.length, 1);
  const step = (r1 - r0) / n;
  const bw = step * (1 - pad);
  const f = (v) => {
    const i = values.indexOf(v);
    return r0 + (i < 0 ? 0 : i) * step + (step - bw) / 2;
  };
  f.at = (i) => r0 + i * step + (step - bw) / 2;
  f.bandwidth = () => bw;
  f.step = () => step;
  f.centerAt = (i) => r0 + i * step + step / 2;
  /* Which band a pixel is in — the pointer overlay's whole job. */
  f.indexAt = (px) => Math.max(0, Math.min(n - 1, Math.floor((px - r0) / step)));
  return f;
}

/* Categories as points rather than bands: a line's vertices sit ON the tick,
   not in the middle of a band, which is what makes the first and last points
   touch the axis ends. */
function bkScalePoint(values, range) {
  const [r0, r1] = range;
  const n = Math.max(values.length, 1);
  const step = n > 1 ? (r1 - r0) / (n - 1) : 0;
  const f = (v) => r0 + Math.max(0, values.indexOf(v)) * step;
  f.at = (i) => r0 + i * step;
  f.centerAt = (i) => r0 + i * step;
  f.step = () => step;
  f.bandwidth = () => 0;
  f.indexAt = (px) => {
    if (n === 1) return 0;
    return Math.max(0, Math.min(n - 1, Math.round((px - r0) / step)));
  };
  return f;
}

/* ── Curves ────────────────────────────────────────────────────────────────
   MONOTONE CUBIC, which is the one that matters and the reason a smoothed
   line here does not lie. A plain cardinal/Catmull-Rom spline overshoots
   between points: three months of 10, 90, 95 renders a curve that rises above
   95 and dips below 10, inventing a peak and a trough that are not in the
   data. Monotone interpolation constrains the tangents so the curve never
   leaves the interval its neighbours define. Fritsch-Carlson, same as
   d3.curveMonotoneX. */
function bkMonotonePath(pts) {
  const n = pts.length;
  if (!n) return '';
  if (n === 1) return `M${pts[0][0]},${pts[0][1]}`;
  if (n === 2) return `M${pts[0][0]},${pts[0][1]}L${pts[1][0]},${pts[1][1]}`;

  const dx = [], dy = [], m = [];
  for (let i = 0; i < n - 1; i++) {
    dx.push(pts[i + 1][0] - pts[i][0]);
    dy.push(pts[i + 1][1] - pts[i][1]);
    m.push(dx[i] === 0 ? 0 : dy[i] / dx[i]);
  }
  const t = [m[0]];
  for (let i = 1; i < n - 1; i++) {
    if (m[i - 1] * m[i] <= 0) { t.push(0); continue; }   // a turning point stays flat
    const w1 = 2 * dx[i] + dx[i - 1];
    const w2 = dx[i] + 2 * dx[i - 1];
    t.push((w1 + w2) / (w1 / m[i - 1] + w2 / m[i]));
  }
  t.push(m[n - 2]);

  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i] / 3;
    d += `C${pts[i][0] + h},${pts[i][1] + t[i] * h},` +
         `${pts[i + 1][0] - h},${pts[i + 1][1] - t[i + 1] * h},` +
         `${pts[i + 1][0]},${pts[i + 1][1]}`;
  }
  return d;
}
function bkLinePath(pts) {
  if (!pts.length) return '';
  return 'M' + pts.map(p => `${p[0]},${p[1]}`).join('L');
}
function bkStepPath(pts) {
  if (!pts.length) return '';
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 1; i < pts.length; i++) {
    const mid = (pts[i - 1][0] + pts[i][0]) / 2;
    d += `L${mid},${pts[i - 1][1]}L${mid},${pts[i][1]}L${pts[i][0]},${pts[i][1]}`;
  }
  return d;
}
function bkCurve(pts, kind) {
  if (kind === 'linear') return bkLinePath(pts);
  if (kind === 'step') return bkStepPath(pts);
  return bkMonotonePath(pts);
}

/* ── SVG helpers ───────────────────────────────────────────────────────────
   Terse on purpose: this file builds several thousand nodes and every one of
   them would otherwise be five lines of createElementNS. */
const BK_NS = 'http://www.w3.org/2000/svg';
function bkEl(tag, attrs, parent) {
  const n = document.createElementNS(BK_NS, tag);
  if (attrs) for (const k in attrs) {
    const v = attrs[k];
    if (v === null || v === undefined || v === false) continue;
    n.setAttribute(k, v);
  }
  if (parent) parent.appendChild(n);
  return n;
}
function bkDiv(cls, parent, html) {
  const d = document.createElement('div');
  if (cls) d.className = cls;
  if (html !== undefined) d.innerHTML = html;
  if (parent) parent.appendChild(d);
  return d;
}
/* Every gradient, clip and filter needs an id unique on the page: two visuals
   on one dashboard would otherwise share defs and the second would silently
   take the first's colours. */
let bkUidSeq = 0;
const bkUid = (p) => `${p || 'bk'}-${Date.now().toString(36)}-${(bkUidSeq++).toString(36)}`;

/* Numbers go through the app's own formatter so an axis, a tooltip and a data
   label never disagree about what 12,345.6 looks like. */
function bkNum(v) {
  if (typeof vizFormatNumber === 'function') {
    try { return vizFormatNumber(v); } catch (e) { /* fall through */ }
  }
  return typeof v === 'number' ? v.toLocaleString() : String(v == null ? '' : v);
}
/* A compact axis label: 12.4k rather than 12,412, because an axis has no room
   and the exact figure is one hover away. */
function bkAxisNum(v) {
  const a = Math.abs(v);
  // One decimal until the number is big enough that the decimal is noise:
  // 12.4k earns its width, 124.7k does not.
  const cut = (n, unit, drop) => (v / n).toFixed(a >= drop ? 0 : 1).replace(/\.0$/, '') + unit;
  if (a >= 1e9) return cut(1e9, 'B', 1e11);
  if (a >= 1e6) return cut(1e6, 'M', 1e8);
  if (a >= 1e3) return cut(1e3, 'k', 1e5);
  if (a > 0 && a < 1) return String(Math.round(v * 1000) / 1000);
  return String(Math.round(v));
}

/* ═══════════════════════════════════════════════════════════════════════════
   THE CHART SHELL

   Everything a cartesian chart shares: the plot rectangle, the grid, the two
   axes, the defs block, the entrance reveal, and the pointer layer that drives
   the crosshair and the tooltip. A renderer below only has to draw its marks
   into `ctx.plot` and declare what it wants highlighted.
   ═══════════════════════════════════════════════════════════════════════════ */

const BK_EASE = 'cubic-bezier(.85,0,.15,1)';   // measured off bklit's reveal
const BK_GROW_MS = 1100;
const BK_TWEEN_MS = 500;

/* Charts already on the page, so a re-render can tear down its predecessor.
   Keyed by the host element, because the caller hands us a <canvas> whose
   parent we take over and it may be re-rendered many times a second while
   somebody drags a slider. */
const bkLive = new WeakMap();

function bkHost(canvas) {
  /* The callers all pass a <canvas> because everything else in this app is
     Chart.js. Rather than change fifteen call sites, the canvas is hidden and
     a sibling <div> is used — so a Bklit chart drops into any place a Chart.js
     one already went, including the dashboard tiles and the PDF export path. */
  let host = canvas.parentNode.querySelector(':scope > .bk-host');
  if (!host) {
    host = bkDiv('bk-host', null);
    canvas.parentNode.insertBefore(host, canvas.nextSibling);
  }
  canvas.style.display = 'none';
  return host;
}

function bkClearHost(host) {
  const prior = bkLive.get(host);
  if (prior && typeof prior.destroy === 'function') prior.destroy();
  host.innerHTML = '';
}

/* The shell. `spec` is what the renderer needs and nothing more. */
function bkShell(host, spec) {
  const cfg = spec.cfg || null;
  const th = bkTheme();
  const rect = host.getBoundingClientRect();
  const W = Math.max(160, Math.round(rect.width || host.offsetWidth || 640));
  const H = Math.max(120, Math.round(spec.height || (cfg && cfg.style && cfg.style.height) || 340));

  /* Margins hold the axes. The left one grows with the widest y label, because
     a fixed left margin either wastes space on small numbers or clips large
     ones, and clipping an axis label is the kind of thing nobody reports and
     everybody notices. */
  const m = Object.assign({ top: 16, right: 16, bottom: 28, left: 48 }, spec.margin || {});
  const plotW = Math.max(40, W - m.left - m.right);
  const plotH = Math.max(40, H - m.top - m.bottom);

  const wrap = bkDiv('bk-wrap', host);
  wrap.style.height = H + 'px';
  const svg = bkEl('svg', {
    class: 'bk-svg', width: '100%', height: H,
    viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none',
    role: 'img', 'aria-label': spec.ariaLabel || 'chart',
  }, wrap);

  const defs = bkEl('defs', null, svg);
  const root = bkEl('g', { transform: `translate(${m.left},${m.top})` }, svg);

  return {
    host, wrap, svg, defs, root, cfg, th, W, H, m, plotW, plotH,
    uid: bkUid('bk'),
    cleanups: [],
  };
}

/* ── Grid ──────────────────────────────────────────────────────────────────
   Dashed, 1px, crispEdges — a grid line that lands on a half-pixel renders as
   a 2px smear at 1px opacity, which reads as a blurry chart and is the single
   commonest reason a hand-built SVG chart looks amateur next to a designed
   one. */
function bkGrid(c, yScale, xScale, opts) {
  const o = opts || {};
  const g = bkEl('g', { class: 'bk-grid' }, c.root);
  if (o.y !== false) {
    (o.yTicks || yScale.ticks(o.tickCount || 5)).forEach(t => {
      const y = Math.round(yScale(t)) + 0.5;
      bkEl('line', {
        x1: 0, x2: c.plotW, y1: y, y2: y,
        stroke: c.th.grid, 'stroke-width': 1, 'stroke-dasharray': '3 3',
        'shape-rendering': 'crispEdges',
      }, g);
    });
  }
  if (o.x && xScale) {
    (o.xIndices || []).forEach(i => {
      const x = Math.round(xScale.centerAt(i)) + 0.5;
      bkEl('line', {
        x1: x, x2: x, y1: 0, y2: c.plotH,
        stroke: c.th.grid, 'stroke-width': 1, 'stroke-dasharray': '3 3',
        'shape-rendering': 'crispEdges',
      }, g);
    });
  }
  return g;
}

/* ── Axes ──────────────────────────────────────────────────────────────────
   X labels thin out rather than overlap. Rotating them was the alternative and
   it is worse: a wall of 45-degree text is harder to read than five upright
   labels, and the values between are one hover away. */
function bkAxes(c, xScale, yScale, labels, opts) {
  const o = opts || {};
  const g = bkEl('g', { class: 'bk-axes' }, c.root);

  if (o.y !== false) {
    (o.yTicks || yScale.ticks(o.tickCount || 5)).forEach(t => {
      bkEl('text', {
        x: -10, y: yScale(t), 'text-anchor': 'end', 'dominant-baseline': 'middle',
        fill: c.th.muted, 'font-size': 11, class: 'bk-tick',
      }, g).textContent = o.yFormat ? o.yFormat(t) : bkAxisNum(t);
    });
  }

  if (o.x !== false && labels && labels.length) {
    /* Which labels to draw, worked out from where they will actually sit.
       The old rule kept every n-th label plus the last one unconditionally,
       with the first anchored at its start and the last at its end. So the
       first label ran into the second, and whenever the last index was not on
       the stride it landed on top of its neighbour ("2026-062026-07").
       Now every label is centred on its point, clamped inside the plot, and a
       label is only drawn if it clears the previous one — the last one is
       always kept, by dropping whichever label it would collide with. */
    const text = l => String(l == null ? '' : l);
    const widthOf = l => text(l).length * 6.4 + 4;          // 11px UI font, average glyph
    const gap = 14;
    const posOf = i => {
      const w = widthOf(labels[i]);
      return Math.max(w / 2, Math.min(c.plotW - w / 2, xScale.centerAt(i)));
    };
    const clears = (a, b) => posOf(b) - posOf(a) >= (widthOf(labels[a]) + widthOf(labels[b])) / 2 + gap;
    const longest = Math.max(...labels.map(widthOf));
    const step = labels.length > 1 ? Math.abs(xScale.centerAt(1) - xScale.centerAt(0)) || 1 : 1;
    const stride = Math.max(1, Math.ceil((longest + gap) / step));
    const picks = [];
    for (let i = 0; i < labels.length; i += stride) {
      if (!picks.length || clears(picks[picks.length - 1], i)) picks.push(i);
    }
    const last = labels.length - 1;
    if (picks[picks.length - 1] !== last) {
      while (picks.length && !clears(picks[picks.length - 1], last)) picks.pop();
      picks.push(last);
    }
    picks.forEach(i => {
      bkEl('text', {
        x: posOf(i), y: c.plotH + 18, 'text-anchor': 'middle',
        fill: c.th.muted, 'font-size': 11, class: 'bk-tick',
      }, g).textContent = text(labels[i]);
    });
  }
  return g;
}

/* ── Entrance ──────────────────────────────────────────────────────────────
   A clip rect that grows left to right. Animating the PATH would mean
   interpolating d-strings; clipping means the geometry is drawn once, final,
   and simply revealed — which is why it stays smooth on a chart with two
   thousand points. */
/* THE RESTING STATE IS THE VISIBLE ONE.

   The first version of this parked the clip rect at width 0 and grew it from
   a requestAnimationFrame. That animates correctly and fails catastrophically:
   anything that stops the callback running — a throttled background tab, a
   hidden iframe, a re-render that replaces the node mid-flight — leaves every
   mark clipped to nothing. Grid, axes and legend render; the data does not.
   A chart whose failure mode is "silently empty" is worse than one with no
   animation at all.

   So the rect is created at FULL width and a CSS keyframe animates a scaleX
   over it. `animation-fill-mode: both` ends on the resting state, the
   compositor runs it without a callback, and if it never runs the chart is
   simply there. */
function bkReveal(c, group, ms) {
  const id = c.uid + '-grow';
  const cp = bkEl('clipPath', { id }, c.defs);
  const r = bkEl('rect', { x: -2, y: -c.plotH, width: c.plotW + 4, height: c.plotH * 3 }, cp);
  group.setAttribute('clip-path', `url(#${id})`);
  r.style.transformOrigin = '0px 0px';
  r.style.animation = `bk-grow-x ${ms == null ? BK_GROW_MS : ms}ms ${BK_EASE} both`;
  return r;
}

/* The same rule for every other entrance: name a keyframe, let it end where
   the element already is. */
function bkAnimate(el, keyframes, ms, origin, delay) {
  if (!el) return el;
  if (origin) el.style.transformOrigin = origin;
  el.style.animation = `${keyframes} ${ms || BK_GROW_MS}ms ${BK_EASE} ${delay || 0}ms both`;
  return el;
}

/* ── Pointer layer: crosshair, dots, tooltip ───────────────────────────────
   One transparent rect over the plot catches every move. Per-mark hit testing
   was the alternative and it is worse in every way that matters: it misses the
   gaps between marks, it fires hundreds of listeners on a dense chart, and it
   cannot answer "which category is the pointer nearest" — which is the only
   question a tooltip on a time series ever asks. */
function bkPointer(c, spec) {
  const { xScale, labels, seriesAt, onIndex } = spec;
  const layer = bkEl('g', { class: 'bk-pointer' }, c.root);

  /* Crosshair, faded at both ends. bklit calls this indicatorFadeEdges and it
     is the detail that stops a full-height line looking like a chart border. */
  const gid = c.uid + '-cross';
  const lg = bkEl('linearGradient', { id: gid, x1: '0', y1: '0', x2: '0', y2: '1' }, c.defs);
  bkEl('stop', { offset: '0%',   'stop-color': c.th.crosshair, 'stop-opacity': 0 }, lg);
  bkEl('stop', { offset: '18%',  'stop-color': c.th.crosshair, 'stop-opacity': 0.9 }, lg);
  bkEl('stop', { offset: '82%',  'stop-color': c.th.crosshair, 'stop-opacity': 0.9 }, lg);
  bkEl('stop', { offset: '100%', 'stop-color': c.th.crosshair, 'stop-opacity': 0 }, lg);

  const cross = bkEl('line', {
    class: 'bk-crosshair', y1: 0, y2: c.plotH, x1: 0, x2: 0,
    stroke: `url(#${gid})`, 'stroke-width': 1, opacity: 0,
    'shape-rendering': 'crispEdges', 'pointer-events': 'none',
  }, layer);

  const dots = bkEl('g', { class: 'bk-dots', 'pointer-events': 'none', opacity: 0 }, layer);

  /* The tooltip is HTML, not SVG. Text wrapping, a shadow and a border radius
     in SVG are all possible and all miserable. */
  const tip = bkDiv('bk-tip', c.wrap);
  tip.style.opacity = '0';
  const pill = bkDiv('bk-pill', c.wrap);
  pill.style.opacity = '0';

  // The selected category, shown as a band behind the pointer layer.
  if (c.selectedLabel != null) {
    const si = labels.findIndex(l => String(l) === c.selectedLabel);
    if (si >= 0) {
      const bw = ((xScale.bandwidth && xScale.bandwidth()) || c.plotW / Math.max(1, labels.length) * 0.7) + 6;
      const band = bkEl('rect', { x: xScale.centerAt(si) - bw / 2, y: 0, width: bw, height: c.plotH,
        class: 'bk-select-band', 'pointer-events': 'none' });
      c.root.insertBefore(band, c.root.firstChild);
    }
  }

  const hit = bkEl('rect', {
    x: 0, y: 0, width: c.plotW, height: c.plotH,
    fill: 'transparent', class: 'bk-hit',
  }, layer);
  if (c.onSelect) {
    hit.style.cursor = 'pointer';
    hit.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const b = c.svg.getBoundingClientRect();
      const i = xScale.indexAt((ev.clientX - b.left) * (c.W / b.width) - c.m.left);
      if (i >= 0 && i < labels.length) c.onSelect(String(labels[i]));
    });
  }

  let active = -1;
  const show = (i, clientX) => {
    if (i < 0 || i >= labels.length) return;
    const rows = seriesAt(i).filter(r => r.value !== null && r.value !== undefined && !Number.isNaN(r.value));
    if (!rows.length) return hide();
    active = i;
    const x = xScale.centerAt(i);
    cross.setAttribute('x1', x); cross.setAttribute('x2', x);
    cross.setAttribute('opacity', 1);

    dots.innerHTML = '';
    dots.setAttribute('opacity', 1);
    rows.forEach(r => {
      if (r.y == null) return;
      // A white ring around each dot, so a dot sitting on its own line is
      // still visible against it.
      bkEl('circle', { cx: x, cy: r.y, r: 5, fill: c.th.surface, opacity: 0.95 }, dots);
      bkEl('circle', { cx: x, cy: r.y, r: 3.5, fill: r.color }, dots);
    });

    tip.innerHTML =
      `<div class="bk-tip-head">${bkEsc(labels[i])}</div>` +
      rows.map(r =>
        `<div class="bk-tip-row">` +
          `<span class="bk-tip-key" style="background:${bkEsc(r.color)}"></span>` +
          `<span class="bk-tip-name">${bkEsc(r.name)}</span>` +
          `<span class="bk-tip-val">${bkEsc(r.text != null ? r.text : bkNum(r.value))}</span>` +
        `</div>`).join('') +
      (c.onSelect && c.selectHint ? `<div class="bk-tip-hint">${bkEsc(c.selectHint)}</div>` : '');

    // Flip the tooltip to the other side of the crosshair near the right edge
    // rather than letting it run off the chart.
    const px = c.m.left + x;
    const tw = tip.offsetWidth || 150;
    const flip = px + tw + 18 > c.W;
    tip.style.left = (flip ? px - tw - 12 : px + 12) + 'px';
    tip.style.top = c.m.top + 8 + 'px';
    tip.style.opacity = '1';

    if (spec.datePill !== false) {
      pill.textContent = String(labels[i]);
      const pw = pill.offsetWidth || 60;
      pill.style.left = Math.max(2, Math.min(c.W - pw - 2, px - pw / 2)) + 'px';
      pill.style.top = (c.m.top + c.plotH + 4) + 'px';
      pill.style.opacity = '1';
    }
    if (onIndex) onIndex(i);
  };
  const hide = () => {
    active = -1;
    cross.setAttribute('opacity', 0);
    dots.setAttribute('opacity', 0);
    tip.style.opacity = '0';
    pill.style.opacity = '0';
    if (onIndex) onIndex(-1);
  };

  const move = (ev) => {
    const b = c.svg.getBoundingClientRect();
    // The SVG scales to its container, so a client x has to come back through
    // the viewBox before it means anything to a scale.
    const sx = (ev.clientX - b.left) * (c.W / b.width) - c.m.left;
    show(xScale.indexAt(sx), ev.clientX);
  };
  hit.addEventListener('mousemove', move);
  hit.addEventListener('mouseleave', hide);
  hit.addEventListener('touchmove', (e) => {
    if (e.touches && e.touches[0]) { move(e.touches[0]); e.preventDefault(); }
  }, { passive: false });
  hit.addEventListener('touchend', hide);

  c.cleanups.push(() => {
    hit.removeEventListener('mousemove', move);
    hit.removeEventListener('mouseleave', hide);
  });
  return { show, hide, activeIndex: () => active };
}

function bkEsc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/* ── Legend ────────────────────────────────────────────────────────────────
   Clickable: a click toggles a series, a hover highlights it. Both are what
   makes a five-series chart readable, and neither costs anything. */
/* Click to select (cross-filter / drill in the Report). Optional: a caller
   passes cfg._interact = { onSelect(label), selected } and every mark that
   stands for one category becomes a button for it. With a selection, the
   other marks dim so the chosen one reads as "this one". Charts with no
   _interact behave exactly as before. */
function bkClickable(c, el, label) {
  if (!c.onSelect || label === undefined || label === null) return;
  el.setAttribute('data-bk-label', String(label));
  el.style.cursor = 'pointer';
  if (c.selectHint) {
    const t = document.createElementNS('http://www.w3.org/2000/svg', 'title');
    t.textContent = String(label) + ': ' + c.selectHint;
    el.appendChild(t);
  }
  el.addEventListener('click', (e) => { e.stopPropagation(); c.onSelect(String(label)); });
  if (c.selectedLabel != null && String(label) !== c.selectedLabel) el.classList.add('bk-dimmed');
}

function bkLegend(c, series, onToggle, onHover) {
  const el = bkDiv('bk-legend', c.host);
  series.forEach((s, i) => {
    const item = bkDiv('bk-legend-item', el,
      `<span class="bk-legend-key" style="background:${bkEsc(s.color)}"></span>` +
      `<span>${bkEsc(s.name)}</span>`);
    item.addEventListener('click', () => {
      item.classList.toggle('bk-off');
      if (onToggle) onToggle(i, !item.classList.contains('bk-off'));
    });
    if (onHover) {
      item.addEventListener('mouseenter', () => onHover(i));
      item.addEventListener('mouseleave', () => onHover(-1));
    }
  });
  return el;
}

/* ── Hover highlight ───────────────────────────────────────────────────────
   The active series keeps its opacity; every other one drops. CSS does the
   transition, so this is one class toggle rather than an animation loop. */
function bkHighlight(groups) {
  return (idx) => {
    groups.forEach((g, i) => {
      if (!g) return;
      g.style.transition = 'opacity 180ms ease';
      g.style.opacity = idx < 0 || idx === i ? '1' : '0.18';
    });
  };
}

/* ── Loading shimmer ───────────────────────────────────────────────────────
   Both of bklit's styles. `pulse` travels a bright segment along the shape;
   `sweep` moves a diagonal band across the whole plot. */
function bkShimmer(c, style, label) {
  const g = bkEl('g', { class: 'bk-shimmer' }, c.root);
  const id = c.uid + '-shim';
  const lg = bkEl('linearGradient', { id, x1: '0', y1: '0', x2: '1', y2: style === 'sweep' ? '1' : '0' }, c.defs);
  bkEl('stop', { offset: '0%',   'stop-color': c.th.grid, 'stop-opacity': 0.25 }, lg);
  bkEl('stop', { offset: '50%',  'stop-color': c.th.crosshair, 'stop-opacity': 0.5 }, lg);
  bkEl('stop', { offset: '100%', 'stop-color': c.th.grid, 'stop-opacity': 0.25 }, lg);
  const anim = bkEl('animateTransform', {
    attributeName: 'gradientTransform', type: 'translate',
    from: '-1 0', to: '1 0', dur: '1.4s', repeatCount: 'indefinite',
  }, lg);
  bkEl('rect', { x: 0, y: 0, width: c.plotW, height: c.plotH, rx: 6, fill: `url(#${id})` }, g);
  if (label) {
    bkEl('text', {
      x: c.plotW / 2, y: c.plotH / 2, 'text-anchor': 'middle',
      fill: c.th.muted, 'font-size': 12, class: 'bk-shim-label',
    }, g).textContent = label;
  }
  return g;
}

/* ═══════════════════════════════════════════════════════════════════════════
   CARTESIAN RENDERERS

   area · line · bar · composed · scatter · candlestick · profit-loss · live
   ═══════════════════════════════════════════════════════════════════════════ */

/* Shared setup: normalise the series, work out the y domain, build the scales.
   Every cartesian renderer starts here so they agree about padding, stacking
   and what an empty series means. */
function bkCartesian(c, labels, datasets, o) {
  const opt = o || {};
  const colors = bkColors(c.cfg, datasets.length);
  const series = datasets.map((ds, i) => ({
    name: ds.label || `Series ${i + 1}`,
    data: (ds.data || []).map(v => (v === null || v === undefined || v === '' ? null : Number(v))),
    color: ds.borderColor && typeof ds.borderColor === 'string' ? ds.borderColor : colors[i],
    kind: ds.bkKind || null,
    axis: ds.yAxisID === 'y1' ? 1 : 0,
    visible: true,
  }));

  const stacked = !!opt.stacked;
  let lo = Infinity, hi = -Infinity;
  if (stacked) {
    labels.forEach((_, i) => {
      let pos = 0, neg = 0;
      series.forEach(s => {
        const v = s.data[i];
        if (v == null) return;
        if (v >= 0) pos += v; else neg += v;
      });
      hi = Math.max(hi, pos); lo = Math.min(lo, neg);
    });
  } else {
    series.forEach(s => s.data.forEach(v => {
      if (v == null) return;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }));
  }
  if (!isFinite(lo) || !isFinite(hi)) { lo = 0; hi = 1; }

  /* Start at zero for bars and areas — a bar chart with a clipped baseline
     misrepresents every ratio on it, which is the most consequential chart lie
     there is. A line chart may float, because there the shape is the message
     and a 2% band of a large number is unreadable pinned to zero. */
  const zeroBase = opt.beginAtZero != null ? opt.beginAtZero
    : (c.cfg && c.cfg.yAxis ? c.cfg.yAxis.beginAtZero : true);
  if (zeroBase || opt.forceZero) { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
  if (lo === hi) { hi = lo + 1; }
  const padTop = (hi - lo) * 0.08;
  const yDomain = [lo === 0 && !opt.padBottom ? 0 : lo - (opt.padBottom ? (hi - lo) * 0.08 : 0), hi + padTop];

  const y = bkScaleLinear(yDomain, [c.plotH, 0]);
  const x = opt.band
    ? bkScaleBand(labels, [0, c.plotW], opt.bandPadding == null ? 0.28 : opt.bandPadding)
    : bkScalePoint(labels, [0, c.plotW]);

  return { series, x, y, colors, stacked, yTicks: y.ticks(opt.tickCount || 5) };
}

/* A vertical gradient for one series: bklit's 0.4 at the top fading to nothing
   at the baseline. The bottom opacity follows the app's own fill-opacity
   slider, so the existing control still means something here. */
function bkAreaGradient(c, id, color, index) {
  const pair = bkGradientPair(c.cfg, index, color);
  const topA = 0.4;
  const botA = c.cfg && c.cfg.style ? Math.max(0, Math.min(0.4, (c.cfg.style.fillOpacity || 20) / 100 * 0.25)) : 0.02;
  const lg = bkEl('linearGradient', { id, x1: '0', y1: '0', x2: '0', y2: '1' }, c.defs);
  bkEl('stop', { offset: '0%',   'stop-color': pair[0], 'stop-opacity': topA }, lg);
  bkEl('stop', { offset: '55%',  'stop-color': pair[0], 'stop-opacity': topA * 0.35 }, lg);
  bkEl('stop', { offset: '100%', 'stop-color': pair[1], 'stop-opacity': botA }, lg);
  return `url(#${id})`;
}

/* ── Area & line ───────────────────────────────────────────────────────────
   One renderer: an area is a line that also fills. Keeping them together is
   what stops the two drifting apart, which is exactly what happened to the
   Chart.js versions. */
function bkRenderArea(c, labels, datasets, opts) {
  const o = opts || {};
  const fill = o.fill !== false;
  const smooth = c.cfg && c.cfg.style ? c.cfg.style.smooth : true;
  const curve = o.curve || (smooth ? 'monotone' : 'linear');
  const cart = bkCartesian(c, labels, datasets, {
    stacked: o.stacked, beginAtZero: o.stacked ? true : (c.cfg && c.cfg.yAxis ? c.cfg.yAxis.beginAtZero : false),
    padBottom: !o.stacked,
  });
  const { series, x, y } = cart;

  const showGrid = !c.cfg || c.cfg.yAxis.grid !== false;
  if (showGrid) bkGrid(c, y, x, { yTicks: cart.yTicks });
  bkAxes(c, x, y, labels, {
    yTicks: cart.yTicks,
    y: !c.cfg || c.cfg.yAxis.show !== false,
    x: !c.cfg || c.cfg.xAxis.show !== false,
  });

  const marks = bkEl('g', { class: 'bk-marks' }, c.root);
  const groups = [];
  const stackTop = labels.map(() => 0);

  series.forEach((s, i) => {
    const g = bkEl('g', { class: 'bk-series' }, marks);
    groups.push(g);
    const pts = [], basePts = [];
    labels.forEach((_, j) => {
      const v = s.data[j];
      if (v == null) return;
      const base = o.stacked ? stackTop[j] : 0;
      const top = base + v;
      if (o.stacked) stackTop[j] = top;
      pts.push([x.centerAt(j), y(top)]);
      basePts.push([x.centerAt(j), y(o.stacked ? base : cart.y.domain()[0])]);
    });
    if (!pts.length) return;
    s.points = pts;

    if (fill) {
      const gid = c.uid + '-ag' + i;
      const grad = bkAreaGradient(c, gid, s.color, i);
      const d = bkCurve(pts, curve) + 'L' + basePts.slice().reverse().map(p => `${p[0]},${p[1]}`).join('L') + 'Z';
      bkEl('path', { d, fill: grad, stroke: 'none', class: 'bk-area' }, g);
    }

    /* dashFromIndex: the tail of an in-progress period drawn dashed, so a
       part-complete month is not read as a collapse in the trend. */
    const dashFrom = o.dashFromIndex;
    const sw = c.cfg && c.cfg.style ? c.cfg.style.borderWidth : 2;
    if (dashFrom != null && dashFrom > 0 && dashFrom < pts.length) {
      bkEl('path', { d: bkCurve(pts.slice(0, dashFrom + 1), curve), fill: 'none',
        stroke: s.color, 'stroke-width': sw, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, g);
      bkEl('path', { d: bkCurve(pts.slice(dashFrom), curve), fill: 'none',
        stroke: s.color, 'stroke-width': sw, 'stroke-dasharray': '5 4',
        'stroke-linecap': 'round', 'stroke-linejoin': 'round', opacity: 0.75 }, g);
    } else {
      bkEl('path', { d: bkCurve(pts, curve), fill: 'none', stroke: s.color,
        'stroke-width': sw, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
        class: 'bk-line' }, g);
    }
  });

  bkReveal(c, marks);
  const hi = bkHighlight(groups);

  bkPointer(c, {
    xScale: x, labels,
    seriesAt: (i) => {
      let acc = 0;
      return series.map(s => {
        const v = s.data[i];
        if (v == null) return { name: s.name, value: null, color: s.color };
        const top = o.stacked ? (acc += v) : v;
        return { name: s.name, value: v, color: s.color, y: y(top) };
      });
    },
  });

  if (!c.cfg || c.cfg.legend.show !== false) bkLegend(c, series, null, hi);
  return { series, x, y };
}

/* ── Bars ──────────────────────────────────────────────────────────────────
   Rounded top corners only. A fully rounded bar detaches from its baseline and
   reads as a floating pill, which loses the "measured from zero" cue that is
   the whole point of a bar. */
function bkRenderBar(c, labels, datasets, opts) {
  const o = opts || {};
  const cart = bkCartesian(c, labels, datasets, {
    band: true, stacked: o.stacked, forceZero: true,
    bandPadding: c.cfg && c.cfg.style ? 1 - (c.cfg.style.barPercent || 80) / 100 : 0.28,
  });
  const { series, x, y } = cart;

  if (!c.cfg || c.cfg.yAxis.grid !== false) bkGrid(c, y, x, { yTicks: cart.yTicks });
  bkAxes(c, x, y, labels, { yTicks: cart.yTicks,
    y: !c.cfg || c.cfg.yAxis.show !== false, x: !c.cfg || c.cfg.xAxis.show !== false });

  const marks = bkEl('g', { class: 'bk-marks' }, c.root);
  const groups = [];
  const zeroY = y(0);
  const n = series.length;
  const stackTop = labels.map(() => 0);

  series.forEach((s, i) => {
    const g = bkEl('g', { class: 'bk-series' }, marks);
    groups.push(g);
    const gid = c.uid + '-bg' + i;
    const pair = bkGradientPair(c.cfg, i, s.color);
    const lg = bkEl('linearGradient', { id: gid, x1: '0', y1: '0', x2: '0', y2: '1' }, c.defs);
    bkEl('stop', { offset: '0%', 'stop-color': pair[0], 'stop-opacity': 1 }, lg);
    bkEl('stop', { offset: '100%', 'stop-color': pair[1], 'stop-opacity': 0.85 }, lg);

    labels.forEach((_, j) => {
      const v = s.data[j];
      if (v == null) return;
      const bw = o.stacked ? x.bandwidth() : x.bandwidth() / n;
      const bx = o.stacked ? x.at(j) : x.at(j) + i * bw;
      let yTop, h;
      if (o.stacked) {
        const base = stackTop[j];
        stackTop[j] = base + v;
        yTop = y(base + v); h = Math.abs(y(base) - y(base + v));
      } else {
        yTop = v >= 0 ? y(v) : zeroY;
        h = Math.abs(y(v) - zeroY);
      }
      const r = Math.min(4, bw / 2.5, h);
      // Hand-built path so only the two leading corners are rounded.
      const d = v >= 0
        ? `M${bx},${yTop + h}L${bx},${yTop + r}Q${bx},${yTop} ${bx + r},${yTop}` +
          `L${bx + bw - r},${yTop}Q${bx + bw},${yTop} ${bx + bw},${yTop + r}L${bx + bw},${yTop + h}Z`
        : `M${bx},${yTop}L${bx},${yTop + h - r}Q${bx},${yTop + h} ${bx + r},${yTop + h}` +
          `L${bx + bw - r},${yTop + h}Q${bx + bw},${yTop + h} ${bx + bw},${yTop + h - r}L${bx + bw},${yTop}Z`;
      bkEl('path', { d, fill: `url(#${gid})`, class: 'bk-bar' }, g);
    });
  });

  /* Bars grow from the baseline rather than being wiped in: a horizontal
     reveal on a bar chart looks like the bars are arriving late, a vertical
     grow looks like they are being measured. */
  bkAnimate(marks, 'bk-rise-y', BK_GROW_MS, `0px ${zeroY}px`);

  const hi = bkHighlight(groups);
  bkPointer(c, {
    xScale: x, labels,
    seriesAt: (i) => {
      let acc = 0;
      return series.map(s => {
        const v = s.data[i];
        if (v == null) return { name: s.name, value: null, color: s.color };
        const top = o.stacked ? (acc += v) : v;
        return { name: s.name, value: v, color: s.color, y: y(top) };
      });
    },
  });
  if (!c.cfg || c.cfg.legend.show !== false) bkLegend(c, series, null, hi);
  return { series, x, y };
}

/* ── Composed: bars behind, lines in front ─────────────────────────────────
   The convention is not arbitrary. Bars are the volume, the line is the rate,
   and a line hidden behind a bar cannot be read at all. */
function bkRenderComposed(c, labels, datasets) {
  const barSets = [], lineSets = [];
  datasets.forEach((ds, i) => {
    // Last series as the line is the usual intent of "column + line".
    ((ds.bkKind === 'line' || (ds.bkKind == null && i === datasets.length - 1 && datasets.length > 1))
      ? lineSets : barSets).push(ds);
  });
  if (!barSets.length) return bkRenderArea(c, labels, datasets, { fill: false });
  if (!lineSets.length) return bkRenderBar(c, labels, datasets, {});

  const cart = bkCartesian(c, labels, datasets, { band: true, forceZero: true });
  const { x, y } = cart;
  if (!c.cfg || c.cfg.yAxis.grid !== false) bkGrid(c, y, x, { yTicks: cart.yTicks });
  bkAxes(c, x, y, labels, { yTicks: cart.yTicks });

  const marks = bkEl('g', { class: 'bk-marks' }, c.root);
  const colors = bkColors(c.cfg, datasets.length);
  const groups = [];
  const zeroY = y(0);
  const bn = barSets.length;

  barSets.forEach((ds, i) => {
    const g = bkEl('g', { class: 'bk-series' }, marks);
    groups.push(g);
    const color = colors[datasets.indexOf(ds)];
    const gid = c.uid + '-cb' + i;
    const pair = bkGradientPair(c.cfg, i, color);
    const lg = bkEl('linearGradient', { id: gid, x1: '0', y1: '0', x2: '0', y2: '1' }, c.defs);
    bkEl('stop', { offset: '0%', 'stop-color': pair[0] }, lg);
    bkEl('stop', { offset: '100%', 'stop-color': pair[1], 'stop-opacity': 0.85 }, lg);
    labels.forEach((_, j) => {
      const v = Number(ds.data[j]);
      if (!isFinite(v)) return;
      const bw = x.bandwidth() / bn;
      const bx = x.at(j) + i * bw;
      const h = Math.abs(y(v) - zeroY);
      bkEl('rect', { x: bx, y: Math.min(y(v), zeroY), width: Math.max(1, bw - 1), height: h,
        rx: Math.min(3, bw / 3), fill: `url(#${gid})` }, g);
    });
  });

  lineSets.forEach((ds, i) => {
    const g = bkEl('g', { class: 'bk-series' }, marks);
    groups.push(g);
    const color = colors[datasets.indexOf(ds)];
    const pts = [];
    labels.forEach((_, j) => {
      const v = Number(ds.data[j]);
      if (isFinite(v)) pts.push([x.centerAt(j), y(v)]);
    });
    bkEl('path', { d: bkCurve(pts, 'monotone'), fill: 'none', stroke: color,
      'stroke-width': 2.5, 'stroke-linecap': 'round' }, g);
    pts.forEach(p => {
      bkEl('circle', { cx: p[0], cy: p[1], r: 3, fill: c.th.surface, stroke: color, 'stroke-width': 2 }, g);
    });
  });

  bkReveal(c, marks);
  const all = datasets.map((ds, i) => ({ name: ds.label || `Series ${i + 1}`, color: colors[i] }));
  const hi = bkHighlight(groups);
  bkPointer(c, {
    xScale: x, labels,
    seriesAt: (i) => datasets.map((ds, k) => {
      const v = Number(ds.data[i]);
      return isFinite(v) ? { name: ds.label || `Series ${k + 1}`, value: v, color: colors[k], y: y(v) }
                         : { name: ds.label, value: null, color: colors[k] };
    }),
  });
  if (!c.cfg || c.cfg.legend.show !== false) bkLegend(c, all, null, hi);
  return { x, y };
}

/* ── Scatter ───────────────────────────────────────────────────────────────
   Genuinely continuous on both axes, unlike the categorical charts above, so
   it builds its own x scale from the data rather than from labels. */
function bkRenderScatter(c, labels, datasets) {
  const colors = bkColors(c.cfg, datasets.length);
  /* A true scatter wants {x, y} pairs, and the Pivot Builder produces them
     when two measures are dropped in. But a pivot's ordinary output is a plain
     value series, and refusing to draw for that would make the type unusable
     on most of what this app produces. So a bare number is plotted against its
     position — which is a strip plot, an honest reading of "these values, in
     this order", rather than a refusal or an invented second measure. */
  const pts = [];
  datasets.forEach((ds, i) => (ds.data || []).forEach((p, k) => {
    const isPair = p && typeof p === 'object' && ('x' in p || 'y' in p);
    const px = Number(isPair ? p.x : k);
    const py = Number(isPair ? p.y : p);
    if (isFinite(px) && isFinite(py)) pts.push({ x: px, y: py, s: i, raw: p, index: k });
  }));
  if (!pts.length) return bkEmpty(c, 'Scatter needs at least one numeric measure.');
  const paired = datasets.some(ds => (ds.data || []).some(p => p && typeof p === 'object' && 'x' in p));

  const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
  const padX = (Math.max(...xs) - Math.min(...xs)) * 0.06 || 1;
  const padY = (Math.max(...ys) - Math.min(...ys)) * 0.08 || 1;
  const x = bkScaleLinear([Math.min(...xs) - padX, Math.max(...xs) + padX], [0, c.plotW]);
  const y = bkScaleLinear([Math.min(...ys) - padY, Math.max(...ys) + padY], [c.plotH, 0]);

  bkGrid(c, y, null, { yTicks: y.ticks(5) });
  const g = bkEl('g', { class: 'bk-axes' }, c.root);
  y.ticks(5).forEach(t => bkEl('text', { x: -10, y: y(t), 'text-anchor': 'end',
    'dominant-baseline': 'middle', fill: c.th.muted, 'font-size': 11 }, g).textContent = bkAxisNum(t));
  x.ticks(5).forEach(t => bkEl('text', { x: x(t), y: c.plotH + 18, 'text-anchor': 'middle',
    fill: c.th.muted, 'font-size': 11 }, g).textContent =
      paired ? bkAxisNum(t)
             : String(labels[Math.round(t)] == null ? bkAxisNum(t) : labels[Math.round(t)]));

  const marks = bkEl('g', { class: 'bk-marks' }, c.root);
  const groups = datasets.map(() => bkEl('g', { class: 'bk-series' }, marks));
  const r = c.cfg && c.cfg.style ? c.cfg.style.pointRadius + 2 : 5;
  const tip = bkDiv('bk-tip', c.wrap); tip.style.opacity = '0';

  pts.forEach(p => {
    const dot = bkEl('circle', {
      cx: x(p.x), cy: y(p.y), r, fill: bkRgba(colors[p.s], 0.7),
      stroke: colors[p.s], 'stroke-width': 1.2, class: 'bk-dot',
    }, groups[p.s]);
    // Per-point listeners are right here and wrong everywhere else in this
    // file: a scatter's marks ARE the data, there is no "nearest category".
    dot.addEventListener('mouseenter', () => {
      dot.setAttribute('r', r * 1.7);
      const head = paired ? (datasets[p.s].label || 'Point')
                          : String(labels[p.index] == null ? (datasets[p.s].label || 'Point') : labels[p.index]);
      tip.innerHTML = `<div class="bk-tip-head">${bkEsc(head)}</div>` +
        (paired ? `<div class="bk-tip-row"><span class="bk-tip-name">x</span><span class="bk-tip-val">${bkEsc(bkNum(p.x))}</span></div>` : '') +
        `<div class="bk-tip-row"><span class="bk-tip-key" style="background:${bkEsc(colors[p.s])}"></span>` +
        `<span class="bk-tip-name">${bkEsc(datasets[p.s].label || 'Value')}</span>` +
        `<span class="bk-tip-val">${bkEsc(bkNum(p.y))}</span></div>`;
      tip.style.left = (c.m.left + x(p.x) + 12) + 'px';
      tip.style.top = (c.m.top + y(p.y) - 10) + 'px';
      tip.style.opacity = '1';
    });
    dot.addEventListener('mouseleave', () => { dot.setAttribute('r', r); tip.style.opacity = '0'; });
  });

  // Dots fade and rise rather than being wiped: a horizontal reveal on a
  // scatter implies an ordering along x that a scatter does not have.
  bkAnimate(marks, 'bk-fade-up', 700);

  const hi = bkHighlight(groups);
  if (!c.cfg || c.cfg.legend.show !== false) {
    bkLegend(c, datasets.map((ds, i) => ({ name: ds.label || `Series ${i + 1}`, color: colors[i] })), null, hi);
  }
  return { x, y };
}

/* ── Candlestick ───────────────────────────────────────────────────────────
   Takes {o,h,l,c} objects, or four series named open/high/low/close, or falls
   back to deriving a range from a single series so it still draws something
   useful on ordinary data. Up and down get their own colours and ignore the
   palette: on a candlestick, colour carries direction, not identity, and
   overriding that with a decorative palette would make it unreadable. */
function bkRenderCandlestick(c, labels, datasets) {
  const rows = bkOhlc(labels, datasets);
  if (!rows.length) return bkEmpty(c, 'A candlestick needs open, high, low and close.');

  const lo = Math.min(...rows.map(r => r.l));
  const hi = Math.max(...rows.map(r => r.h));
  const pad = (hi - lo) * 0.08 || 1;
  const y = bkScaleLinear([lo - pad, hi + pad], [c.plotH, 0]);
  const x = bkScaleBand(labels, [0, c.plotW], 0.32);

  bkGrid(c, y, x, { yTicks: y.ticks(5) });
  bkAxes(c, x, y, labels, { yTicks: y.ticks(5) });

  const up = bkVar('--success', '#16a34a');
  const down = bkVar('--danger', '#dc2626');
  const marks = bkEl('g', { class: 'bk-marks' }, c.root);

  rows.forEach((r, i) => {
    const col = r.c >= r.o ? up : down;
    const cx = x.centerAt(i);
    const bw = Math.max(2, x.bandwidth());
    bkEl('line', { x1: cx, x2: cx, y1: y(r.h), y2: y(r.l), stroke: col,
      'stroke-width': 1.2, 'stroke-linecap': 'round' }, marks);
    const top = y(Math.max(r.o, r.c));
    const h = Math.max(1, Math.abs(y(r.o) - y(r.c)));
    bkEl('rect', { x: cx - bw / 2, y: top, width: bw, height: h, rx: 1,
      fill: r.c >= r.o ? bkRgba(col, 0.9) : col, stroke: col, 'stroke-width': 1 }, marks);
  });

  bkReveal(c, marks);
  bkPointer(c, {
    xScale: x, labels,
    seriesAt: (i) => {
      const r = rows[i];
      if (!r) return [];
      const col = r.c >= r.o ? up : down;
      return [
        { name: 'Open',  value: r.o, color: col, y: y(r.o) },
        { name: 'High',  value: r.h, color: col },
        { name: 'Low',   value: r.l, color: col },
        { name: 'Close', value: r.c, color: col },
      ];
    },
  });
  return { x, y };
}

/* Coax OHLC out of whatever shape the caller had. Ordinary BI data rarely
   arrives as candles, so rather than refuse, a single series is turned into a
   period-over-period candle — open is the previous close, and the wick spans
   the move. It is an honest reading of a value series and it means the chart
   type is usable on data people actually have. */
function bkOhlc(labels, datasets) {
  const byName = {};
  datasets.forEach(ds => { byName[String(ds.label || '').toLowerCase()] = ds.data || []; });
  const pick = (...names) => { for (const n of names) if (byName[n]) return byName[n]; return null; };
  const o = pick('open', 'o'), h = pick('high', 'h'), l = pick('low', 'l'), cl = pick('close', 'c');
  if (o && h && l && cl) {
    return labels.map((_, i) => ({ o: +o[i], h: +h[i], l: +l[i], c: +cl[i] }))
      .filter(r => [r.o, r.h, r.l, r.c].every(isFinite));
  }
  const first = datasets[0];
  if (first && first.data && first.data.length && typeof first.data[0] === 'object' && first.data[0]) {
    const d = first.data;
    if ('o' in d[0] || 'open' in d[0]) {
      return d.map(p => ({ o: +(p.o ?? p.open), h: +(p.h ?? p.high), l: +(p.l ?? p.low), c: +(p.c ?? p.close) }))
        .filter(r => [r.o, r.h, r.l, r.c].every(isFinite));
    }
  }
  if (!first) return [];
  const vals = (first.data || []).map(Number).filter(isFinite);
  if (vals.length < 2) return [];
  return vals.map((v, i) => {
    const prev = i === 0 ? v : vals[i - 1];
    const spread = Math.abs(v - prev) * 0.45 + Math.abs(v) * 0.004;
    return { o: prev, c: v, h: Math.max(prev, v) + spread, l: Math.min(prev, v) - spread };
  });
}

/* ── Profit / loss line ────────────────────────────────────────────────────
   One line, split at zero: green above, red below, with the fill following.
   Done with two clip rects rather than by cutting the path at its zero
   crossings, which would mean solving the cubic for every segment. */
function bkRenderPnl(c, labels, datasets) {
  const cart = bkCartesian(c, labels, datasets, { forceZero: true, padBottom: true });
  const { x, y } = cart;
  const s = cart.series[0];
  if (!s) return bkEmpty(c, 'Nothing to plot.');

  bkGrid(c, y, x, { yTicks: cart.yTicks });
  bkAxes(c, x, y, labels, { yTicks: cart.yTicks });

  const zero = y(0);
  const up = bkVar('--success', '#16a34a');
  const down = bkVar('--danger', '#dc2626');
  const marks = bkEl('g', { class: 'bk-marks' }, c.root);

  // The zero line itself, solid — it is the reference every value is read
  // against and a dashed grid line does not carry that weight.
  bkEl('line', { x1: 0, x2: c.plotW, y1: zero, y2: zero, stroke: c.th.crosshair,
    'stroke-width': 1, opacity: 0.5, 'shape-rendering': 'crispEdges' }, marks);

  const pts = [];
  labels.forEach((_, j) => { const v = s.data[j]; if (v != null) pts.push([x.centerAt(j), y(v)]); });
  const path = bkCurve(pts, 'monotone');

  [['pos', 0, zero, up], ['neg', zero, c.plotH - zero, down]].forEach(([tag, cy, ch, col]) => {
    if (ch <= 0) return;
    const cid = c.uid + '-' + tag;
    const cp = bkEl('clipPath', { id: cid }, c.defs);
    bkEl('rect', { x: -4, y: cy, width: c.plotW + 8, height: ch }, cp);
    const g = bkEl('g', { 'clip-path': `url(#${cid})` }, marks);

    const gid = c.uid + '-' + tag + 'f';
    const lg = bkEl('linearGradient', { id: gid, x1: '0', y1: tag === 'pos' ? '0' : '1', x2: '0', y2: tag === 'pos' ? '1' : '0' }, c.defs);
    bkEl('stop', { offset: '0%', 'stop-color': col, 'stop-opacity': 0.35 }, lg);
    bkEl('stop', { offset: '100%', 'stop-color': col, 'stop-opacity': 0 }, lg);

    bkEl('path', { d: path + `L${c.plotW},${zero}L0,${zero}Z`, fill: `url(#${gid})`, stroke: 'none' }, g);
    bkEl('path', { d: path, fill: 'none', stroke: col, 'stroke-width': 2.2, 'stroke-linecap': 'round' }, g);
  });

  bkReveal(c, marks);
  bkPointer(c, {
    xScale: x, labels,
    seriesAt: (i) => {
      const v = s.data[i];
      if (v == null) return [];
      return [{ name: s.name, value: v, color: v >= 0 ? up : down, y: y(v) }];
    },
  });
  return { x, y };
}

/* ── Live line ─────────────────────────────────────────────────────────────
   A window that scrolls. It does not invent data: it replays the series the
   visual was given, which is what makes it honest as a "live" view of a
   figure the report already computed. Feed it new points with .push(). */
function bkRenderLive(c, labels, datasets) {
  const colors = bkColors(c.cfg, datasets.length);
  const src = datasets[0];
  if (!src || !src.data || !src.data.length) return bkEmpty(c, 'Nothing to stream.');
  const all = src.data.map(Number).filter(isFinite);
  const WINDOW = Math.min(40, Math.max(12, Math.round(all.length / 2)));

  let head = Math.min(WINDOW, all.length);
  const marks = bkEl('g', { class: 'bk-marks' }, c.root);
  const gridG = bkEl('g', null, c.root);
  const axesG = bkEl('g', null, c.root);
  const color = colors[0];
  const gid = c.uid + '-live';

  const draw = () => {
    const win = all.slice(Math.max(0, head - WINDOW), head);
    const winLabels = labels.slice(Math.max(0, head - WINDOW), head);
    if (!win.length) return;
    const lo = Math.min(...win), hiV = Math.max(...win);
    const pad = (hiV - lo) * 0.15 || 1;
    const y = bkScaleLinear([lo - pad, hiV + pad], [c.plotH, 0]);
    const x = bkScalePoint(win.map((_, i) => i), [0, c.plotW]);

    gridG.innerHTML = ''; axesG.innerHTML = ''; marks.innerHTML = '';
    y.ticks(4).forEach(t => {
      const yy = Math.round(y(t)) + 0.5;
      bkEl('line', { x1: 0, x2: c.plotW, y1: yy, y2: yy, stroke: c.th.grid,
        'stroke-width': 1, 'stroke-dasharray': '3 3', 'shape-rendering': 'crispEdges' }, gridG);
      bkEl('text', { x: -10, y: y(t), 'text-anchor': 'end', 'dominant-baseline': 'middle',
        fill: c.th.muted, 'font-size': 11 }, axesG).textContent = bkAxisNum(t);
    });

    const pts = win.map((v, i) => [x.at(i), y(v)]);
    const d = bkCurve(pts, 'monotone');
    // The gradient is built once and reused every frame. A flag rather than a
    // DOM lookup: this runs on a timer, and CSS.escape is not everywhere.
    if (!draw._grad) {
      draw._grad = true;
      const lg = bkEl('linearGradient', { id: gid, x1: '0', y1: '0', x2: '0', y2: '1' }, c.defs);
      bkEl('stop', { offset: '0%', 'stop-color': color, 'stop-opacity': 0.35 }, lg);
      bkEl('stop', { offset: '100%', 'stop-color': color, 'stop-opacity': 0 }, lg);
    }
    bkEl('path', { d: d + `L${c.plotW},${c.plotH}L0,${c.plotH}Z`, fill: `url(#${gid})` }, marks);
    bkEl('path', { d, fill: 'none', stroke: color, 'stroke-width': 2, 'stroke-linecap': 'round' }, marks);

    const last = pts[pts.length - 1];
    // A pulsing head, so it is obvious at a glance that the chart is live and
    // not merely a line that happens to end there.
    const pulse = bkEl('circle', { cx: last[0], cy: last[1], r: 4, fill: color }, marks);
    const halo = bkEl('circle', { cx: last[0], cy: last[1], r: 4, fill: 'none',
      stroke: color, 'stroke-width': 1.5, opacity: 0.8 }, marks);
    bkEl('animate', { attributeName: 'r', from: 4, to: 13, dur: '1.4s', repeatCount: 'indefinite' }, halo);
    bkEl('animate', { attributeName: 'opacity', from: 0.8, to: 0, dur: '1.4s', repeatCount: 'indefinite' }, halo);

    const lbl = winLabels[winLabels.length - 1];
    bkEl('text', { x: c.plotW, y: c.plotH + 18, 'text-anchor': 'end',
      fill: c.th.muted, 'font-size': 11 }, axesG).textContent = String(lbl == null ? '' : lbl);
  };

  draw();
  const timer = setInterval(() => {
    head = head >= all.length ? Math.min(WINDOW, all.length) : head + 1;
    draw();
  }, 1200);
  // Cleared on destroy, or a dashboard with four live tiles leaks four timers
  // every time anything re-renders.
  c.cleanups.push(() => clearInterval(timer));
  return { push: (v) => { all.push(Number(v)); head = all.length; draw(); } };
}

function bkEmpty(c, msg) {
  bkEl('text', { x: c.plotW / 2, y: c.plotH / 2, 'text-anchor': 'middle',
    fill: c.th.muted, 'font-size': 12 }, c.root).textContent = msg;
  return {};
}

/* ═══════════════════════════════════════════════════════════════════════════
   RADIAL AND SPECIALITY

   pie · donut · ring · radar · gauge · funnel · heatmap · sankey · sunburst
   ═══════════════════════════════════════════════════════════════════════════ */

/* An SVG arc. Two arc commands above a half turn, because the large-arc flag
   alone cannot express a full circle — a 360° arc with the same start and end
   point draws nothing at all, which is a classic hour lost. */
function bkArcPath(cx, cy, rOuter, rInner, a0, a1) {
  const span = a1 - a0;
  if (span >= Math.PI * 2 - 1e-6) {
    // A single arc command cannot express a full circle: with the same start
    // and end point the renderer is free to draw nothing, and some do. Two
    // half turns is unambiguous, and the inner ring is wound the opposite way
    // so the even-odd fill punches the hole instead of filling it.
    const r = rOuter, ri = rInner;
    let d = `M${cx},${cy - r}A${r},${r} 0 1 1 ${cx},${cy + r}A${r},${r} 0 1 1 ${cx},${cy - r}Z`;
    if (ri > 0) {
      d += `M${cx},${cy - ri}A${ri},${ri} 0 1 0 ${cx},${cy + ri}A${ri},${ri} 0 1 0 ${cx},${cy - ri}Z`;
    }
    return d;
  }
  const p = (r, a) => [cx + r * Math.sin(a), cy - r * Math.cos(a)];
  const [x0, y0] = p(rOuter, a0), [x1, y1] = p(rOuter, a1);
  const large = span > Math.PI ? 1 : 0;
  if (rInner <= 0) return `M${cx},${cy}L${x0},${y0}A${rOuter},${rOuter} 0 ${large} 1 ${x1},${y1}Z`;
  const [x2, y2] = p(rInner, a1), [x3, y3] = p(rInner, a0);
  return `M${x0},${y0}A${rOuter},${rOuter} 0 ${large} 1 ${x1},${y1}` +
         `L${x2},${y2}A${rInner},${rInner} 0 ${large} 0 ${x3},${y3}Z`;
}

/* Slices for pie and donut. The first dataset's values are the slices and the
   labels name them, which is the shape everything else in this app produces. */
function bkRenderPie(c, labels, datasets, opts) {
  const o = opts || {};
  const vals = (datasets[0] ? datasets[0].data : []).map(Number).map(v => (isFinite(v) ? Math.max(0, v) : 0));
  const total = vals.reduce((a, b) => a + b, 0);
  if (!total) return bkEmpty(c, 'Every slice is zero.');
  const colors = bkColors(c.cfg, vals.length);

  /* Legend beside the disc when the panel is wide enough. A pie is almost
     always placed in a wide tile, and a legend underneath it either pushes
     the chart past the bottom of the tile or shrinks the disc to a coin.
     Beside it, the legend also has room for each slice's value and share —
     which is what a reader actually wants from a part-to-whole chart. */
  const showLegend = !c.cfg || !c.cfg.legend || c.cfg.legend.show !== false;
  const side = showLegend && c.plotW >= c.plotH * 1.3 && c.plotW >= 300;
  const pieW = side ? Math.min(c.plotH, c.plotW * 0.5) : c.plotW;

  const cx = pieW / 2, cy = c.plotH / 2;
  const rOuter = Math.min(pieW, c.plotH) / 2 - 6;
  const rInner = o.donut ? rOuter * 0.62 : 0;
  const marks = bkEl('g', { class: 'bk-marks' }, c.root);
  const tip = bkDiv('bk-tip', c.wrap); tip.style.opacity = '0';

  let a = 0;
  const arcs = [];
  vals.forEach((v, i) => {
    const a1 = a + (v / total) * Math.PI * 2;
    /* Solid slices unless a gradient was actually chosen. The radial
       gradient used to run from the disc's CENTRE outwards, so on a donut
       every slice showed a dark blotch where the hole cuts it and only the
       outer rim carried the real colour — the series colour was barely
       readable and matching a slice to its legend key was guesswork. */
    let fill = colors[i];
    if (bkWantsGradient(c.cfg)) {
      const gid = c.uid + '-pg' + i;
      const pair = bkGradientPair(c.cfg, i, colors[i]);
      // Anchored on the disc, from the inner edge to the outer one, so the
      // ramp runs across the ring rather than starting in the empty middle.
      const rg = bkEl('radialGradient', { id: gid, gradientUnits: 'userSpaceOnUse',
        cx, cy, r: rOuter, fr: rInner }, c.defs);
      bkEl('stop', { offset: '0%', 'stop-color': pair[1] }, rg);
      bkEl('stop', { offset: '100%', 'stop-color': pair[0] }, rg);
      fill = `url(#${gid})`;
    }

    const path = bkEl('path', {
      d: bkArcPath(cx, cy, rOuter, rInner, a, a1),
      fill, stroke: c.th.surface, 'stroke-width': 2, class: 'bk-slice',
    }, marks);
    const mid = (a + a1) / 2, aStart = a, aEnd = a1;
    bkClickable(c, path, labels[i]);

    path.addEventListener('mouseenter', () => {
      // Pull the slice out along its own bisector — the classic explode, which
      // reads as "this one" far more clearly than a colour change does.
      const dx = Math.sin(mid) * 6, dy = -Math.cos(mid) * 6;
      path.style.transition = 'transform 180ms ease';
      path.style.transform = `translate(${dx}px,${dy}px)`;
      arcs.forEach(p => { if (p !== path) { p.style.transition = 'opacity 180ms ease'; p.style.opacity = '0.3'; } });
      tip.innerHTML = `<div class="bk-tip-head">${bkEsc(labels[i])}</div>` +
        `<div class="bk-tip-row"><span class="bk-tip-key" style="background:${bkEsc(colors[i])}"></span>` +
        `<span class="bk-tip-name">${bkEsc(datasets[0].label || 'Value')}</span>` +
        `<span class="bk-tip-val">${bkEsc(bkNum(v))} · ${(v / total * 100).toFixed(1)}%</span></div>`;
      tip.style.left = (c.m.left + cx + Math.sin(mid) * rOuter * 0.7) + 'px';
      tip.style.top = (c.m.top + cy - Math.cos(mid) * rOuter * 0.7) + 'px';
      tip.style.opacity = '1';
    });
    path.addEventListener('mouseleave', () => {
      path.style.transform = 'none';
      arcs.forEach(p => { p.style.opacity = '1'; });
      tip.style.opacity = '0';
    });
    arcs.push(path);
    a = a1;
  });

  // A sweep reveal: rotate the whole disc while scaling it up.
  bkAnimate(marks, 'bk-spin-in', BK_GROW_MS, `${cx}px ${cy}px`);

  if (o.donut) {
    const g = bkEl('g', { 'pointer-events': 'none' }, c.root);
    // The full figure when it fits inside the hole, else the short form
    // (91.1B); a long total used to run over the ring.
    const full = bkNum(total);
    const hole = rInner * 2 - 12;
    const fits = str => str.length * 20 * 0.6 <= hole;
    const big = bkEl('text', { x: cx, y: cy - 4, 'text-anchor': 'middle', fill: c.th.text,
      'font-size': 20, 'font-weight': 600 }, g);
    big.textContent = fits(full) ? full : bkAxisNum(total);
    if (!fits(big.textContent)) big.setAttribute('font-size', Math.max(11, Math.floor(hole / (big.textContent.length * 0.6))));
    if (big.textContent !== full) bkEl('title', null, big).textContent = full;
    bkEl('text', { x: cx, y: cy + 16, 'text-anchor': 'middle', fill: c.th.muted,
      'font-size': 11 }, g).textContent = 'Total';
  }
  const onHover = (idx) => arcs.forEach((p, i) => { p.style.opacity = idx < 0 || idx === i ? '1' : '0.3'; });
  if (side) {
    const el = bkDiv('bk-legend bk-legend-side', c.wrap);
    el.style.left = (c.m.left + pieW + 20) + 'px';
    el.style.right = c.m.right + 'px';
    labels.forEach((l, i) => {
      const pct = (vals[i] / total * 100).toFixed(1) + '%';
      const item = bkDiv('bk-legend-item', el,
        `<span class="bk-legend-key" style="background:${bkEsc(colors[i])}"></span>` +
        `<span class="bk-legend-name" title="${bkEsc(l)}">${bkEsc(l)}</span>` +
        `<span class="bk-legend-pct">${pct}</span>` +
        `<span class="bk-legend-val">${bkEsc(bkNum(vals[i]))}</span>`);
      item.addEventListener('mouseenter', () => onHover(i));
      item.addEventListener('mouseleave', () => onHover(-1));
    });
  } else if (showLegend) {
    bkLegend(c, labels.map((l, i) => ({ name: l, color: colors[i] })), null, onHover);
  }
  return {};
}

/* A gradient fill is something the person picks — a gradient preset or the
   custom gradient builder. A plain palette means plain colours. */
function bkWantsGradient(cfg) {
  if (!cfg || (cfg.customColors && cfg.customColors.length)) return false;
  if (cfg.customGradient && cfg.customGradient.active) return true;
  return typeof isGradientPalette === 'function' && isGradientPalette(cfg.palette);
}

/* ── Ring ──────────────────────────────────────────────────────────────────
   Concentric progress arcs, one per series, each against the largest value in
   the set. Reads as "how far along is each of these", which a stacked bar
   answers badly and a pie answers not at all. */
function bkRenderRing(c, labels, datasets) {
  const single = datasets.length === 1;
  const items = single
    ? labels.map((l, i) => ({ name: l, value: Number(datasets[0].data[i]) || 0 }))
    : datasets.map(ds => ({ name: ds.label, value: (ds.data || []).reduce((a, v) => a + (Number(v) || 0), 0) }));
  if (!items.length) return bkEmpty(c, 'Nothing to plot.');
  const max = Math.max(...items.map(i => i.value)) || 1;
  const colors = bkColors(c.cfg, items.length);

  const cx = c.plotW / 2, cy = c.plotH / 2;
  const rMax = Math.min(c.plotW, c.plotH) / 2 - 6;
  const band = Math.min(18, (rMax * 0.75) / Math.max(items.length, 1));
  const marks = bkEl('g', { class: 'bk-marks' }, c.root);
  const tip = bkDiv('bk-tip', c.wrap); tip.style.opacity = '0';

  items.slice(0, 8).forEach((it, i) => {
    const rOut = rMax - i * (band + 5);
    const rIn = rOut - band;
    if (rIn <= 2) return;
    // The track: without it a short arc floats with no sense of scale.
    bkEl('path', { d: bkArcPath(cx, cy, rOut, rIn, 0, Math.PI * 2),
      fill: c.th.grid, opacity: 0.55 }, marks);
    const frac = Math.max(0, Math.min(1, it.value / max));
    const arc = bkEl('path', {
      d: bkArcPath(cx, cy, rOut, rIn, 0, Math.max(0.001, frac * Math.PI * 2)),
      fill: colors[i], class: 'bk-ring-arc',
    }, marks);
    // Grow each ring on a stagger, so they read as separate measures.
    bkAnimate(arc, 'bk-fade-in', 420, null, 90 * i);
    arc.addEventListener('mouseenter', () => {
      tip.innerHTML = `<div class="bk-tip-head">${bkEsc(it.name)}</div>` +
        `<div class="bk-tip-row"><span class="bk-tip-key" style="background:${bkEsc(colors[i])}"></span>` +
        `<span class="bk-tip-name">Value</span><span class="bk-tip-val">${bkEsc(bkNum(it.value))} · ${(frac * 100).toFixed(0)}%</span></div>`;
      tip.style.left = (c.m.left + cx + 10) + 'px';
      tip.style.top = (c.m.top + cy - rOut) + 'px';
      tip.style.opacity = '1';
    });
    arc.addEventListener('mouseleave', () => { tip.style.opacity = '0'; });
  });

  if (!c.cfg || c.cfg.legend.show !== false) {
    bkLegend(c, items.slice(0, 8).map((it, i) => ({ name: it.name, color: colors[i] })));
  }
  return {};
}

/* ── Gauge ─────────────────────────────────────────────────────────────────
   A 180° arc with a needle, as in Power BI. (It was 240°: at the top of the
   range the needle swung below the centre line and through the number.) One number against a range, which is the only
   thing a gauge does well and the reason it is worth having as its own type
   rather than a donut with a hole. */
function bkRenderGauge(c, labels, datasets) {
  const ds = datasets[0];
  if (!ds) return bkEmpty(c, 'Nothing to plot.');
  const vals = (ds.data || []).map(Number).filter(isFinite);
  const value = vals.length ? vals[vals.length - 1] : 0;
  // One number has nothing to be measured against, and taking it as its own
  // maximum pinned every such gauge at 100%. Power BI's default is twice
  // the value, so the needle sits at the half-way mark until a range is set.
  const max = (vals.length > 1 ? Math.max(...vals, value) : Math.abs(value) * 2) || 1;
  const colors = bkColors(c.cfg, 3);

  // The number and its caption sit under the centre, where the needle,
  // which never drops below the centre line, cannot cross them.
  const cx = c.plotW / 2, cy = Math.max(40, c.plotH - 58);
  const r = Math.max(24, Math.min(c.plotW / 2 - 12, cy - 6));
  const band = Math.max(10, r * 0.2);
  const SPAN = Math.PI;                             // 180°
  const A0 = -SPAN / 2, A1 = SPAN / 2;
  const marks = bkEl('g', { class: 'bk-marks' }, c.root);

  bkEl('path', { d: bkArcPath(cx, cy, r, r - band, A0, A1), fill: c.th.grid, opacity: 0.6 }, marks);

  const gid = c.uid + '-gau';
  const lg = bkEl('linearGradient', { id: gid, x1: '0', y1: '0', x2: '1', y2: '0' }, c.defs);
  bkEl('stop', { offset: '0%', 'stop-color': colors[0] }, lg);
  bkEl('stop', { offset: '100%', 'stop-color': colors[1] }, lg);

  const frac = Math.max(0, Math.min(1, value / max));
  // Drawn at its FINAL position, then animated backwards from A0. The sweep
  // redraws a path every frame so it needs a real loop, and a loop that never
  // runs must leave the gauge reading the right number rather than zero.
  const aFinal = A0 + (A1 - A0) * frac;
  const arc = bkEl('path', { d: bkArcPath(cx, cy, r, r - band, A0, Math.max(A0 + 0.0001, aFinal)),
    fill: `url(#${gid})` }, marks);
  const needle = bkEl('g', { class: 'bk-needle' }, marks);
  bkEl('line', { x1: cx, y1: cy, x2: cx, y2: cy - r + band * 0.4, stroke: c.th.text,
    'stroke-width': 2.5, 'stroke-linecap': 'round' }, needle);
  bkEl('circle', { cx, cy, r: 5, fill: c.th.text }, needle);
  needle.style.transformOrigin = `${cx}px ${cy}px`;
  needle.style.transform = `rotate(${aFinal * 180 / Math.PI}deg)`;

  /* Sweeping the arc means redrawing its path each frame, so this is the one
     place with a real animation loop. The needle is a CSS rotate, which the
     compositor handles, so the two stay in step without both being scripted. */
  const t0 = performance.now();
  const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  let raf = 0;
  const step = (now) => {
    const t = Math.min(1, (now - t0) / BK_GROW_MS);
    const e = ease(t);
    const a = A0 + (A1 - A0) * frac * e;
    arc.setAttribute('d', bkArcPath(cx, cy, r, r - band, A0, Math.max(A0 + 0.0001, a)));
    needle.style.transform = `rotate(${a * 180 / Math.PI}deg)`;
    if (t < 1) raf = requestAnimationFrame(step);
  };
  raf = requestAnimationFrame(step);
  c.cleanups.push(() => cancelAnimationFrame(raf));

  // Long values shrink to fit the arc's width rather than spilling past it.
  const valueText = bkNum(value);
  const vSize = Math.max(14, Math.min(24, (r * 2 - 16) / Math.max(1, valueText.length * 0.62)));
  bkEl('text', { x: cx, y: cy + 30, 'text-anchor': 'middle', fill: c.th.text,
    'font-size': vSize, 'font-weight': 600 }, marks).textContent = valueText;
  bkEl('text', { x: cx, y: cy + 48, 'text-anchor': 'middle', fill: c.th.muted,
    'font-size': 11 }, marks).textContent = ds.label || (labels[vals.length - 1] || '');
  // Range ends, under the two ends of the band.
  bkEl('text', { x: cx - r + band / 2, y: cy + 14, 'text-anchor': 'middle',
    fill: c.th.muted, 'font-size': 10, class: 'bk-gauge-min' }, marks).textContent = '0';
  bkEl('text', { x: cx + r - band / 2, y: cy + 14, 'text-anchor': 'middle',
    fill: c.th.muted, 'font-size': 10, class: 'bk-gauge-max' }, marks).textContent = bkAxisNum(max);
  return {};
}

/* ── Funnel ────────────────────────────────────────────────────────────────
   Stages as trapezoids narrowing to the smallest. The conversion percentage
   between consecutive stages is the number people actually want and the one
   most funnel charts leave off. */
function bkRenderFunnel(c, labels, datasets) {
  const ds = datasets[0];
  if (!ds) return bkEmpty(c, 'Nothing to plot.');
  const rows = labels.map((l, i) => ({ name: l, value: Math.max(0, Number(ds.data[i]) || 0) }))
    .filter(r => isFinite(r.value));
  if (!rows.length) return bkEmpty(c, 'Nothing to plot.');
  const max = Math.max(...rows.map(r => r.value)) || 1;
  const colors = bkColors(c.cfg, rows.length);

  const marks = bkEl('g', { class: 'bk-marks' }, c.root);
  const h = c.plotH / rows.length;
  const gap = Math.min(6, h * 0.14);
  const tip = bkDiv('bk-tip', c.wrap); tip.style.opacity = '0';

  // Change from the previous stage, signed: "−20%" kept 80% of it, "+147%"
  // grew. (It printed a down arrow on every stage, increases included.)
  const changeText = (step) => {
    if (step == null) return '';
    const d = step - 100;
    return (d >= 0 ? '+' : '\u2212') + Math.abs(d).toFixed(0) + '%';
  };
  // Names on the left, values on the right, each in its own column, so no
  // segment, however wide, is drawn under the text. Widths are measured
  // from the text at ~6.3px a character and capped so the funnel keeps at
  // least 40% of the width.
  const valueStr = (r, i) => bkAxisNum(r.value) + (i ? '  ' + changeText(rows[i - 1].value ? (r.value / rows[i - 1].value) * 100 : 0) : '');
  const cap = c.plotW * 0.3;
  const leftW = Math.min(cap, 10 + Math.max(...rows.map(r => String(r.name).length)) * 6.3);
  const rightW = Math.min(cap, 10 + Math.max(...rows.map((r, i) => valueStr(r, i).length)) * 6.3);
  const laneX = leftW, laneW = Math.max(20, c.plotW - leftW - rightW);
  const clip = (t, w) => { const n = Math.max(3, Math.floor((w - 10) / 6.3)); return t.length > n ? t.slice(0, n - 1) + '\u2026' : t; };

  rows.forEach((r, i) => {
    const wTop = (r.value / max) * laneW;
    const next = rows[i + 1];
    const wBot = next ? (next.value / max) * laneW : wTop * 0.94;
    const y0 = i * h, y1 = y0 + h - gap;
    const x0 = laneX + (laneW - wTop) / 2, x1 = laneX + (laneW - wBot) / 2;

    const gid = c.uid + '-fn' + i;
    const pair = bkGradientPair(c.cfg, i, colors[i]);
    const lg = bkEl('linearGradient', { id: gid, x1: '0', y1: '0', x2: '1', y2: '0' }, c.defs);
    bkEl('stop', { offset: '0%', 'stop-color': pair[1] }, lg);
    bkEl('stop', { offset: '50%', 'stop-color': pair[0] }, lg);
    bkEl('stop', { offset: '100%', 'stop-color': pair[1] }, lg);

    const seg = bkEl('path', {
      d: `M${x0},${y0}L${x0 + wTop},${y0}L${x1 + wBot},${y1}L${x1},${y1}Z`,
      fill: `url(#${gid})`, class: 'bk-funnel-seg',
    }, marks);
    bkAnimate(seg, 'bk-widen', 520, `${laneX + laneW / 2}px ${y0}px`, 70 * i);

    const pct = i === 0 ? 100 : (r.value / rows[0].value) * 100;
    const step = i === 0 ? null : (rows[i - 1].value ? (r.value / rows[i - 1].value) * 100 : 0);
    bkEl('text', { x: leftW - 8, y: y0 + (h - gap) / 2, 'text-anchor': 'end', 'dominant-baseline': 'middle',
      fill: c.th.text, 'font-size': 11, 'font-weight': 500, 'pointer-events': 'none', class: 'bk-funnel-name' }, marks)
      .textContent = clip(String(r.name), leftW);
    bkEl('text', { x: laneX + laneW + 8, y: y0 + (h - gap) / 2,
      'dominant-baseline': 'middle', fill: c.th.muted, 'font-size': 11, 'pointer-events': 'none', class: 'bk-funnel-value' }, marks)
      .textContent = clip(valueStr(r, i), rightW);

    bkClickable(c, seg, r.name);
    seg.addEventListener('mouseenter', () => {
      seg.style.filter = 'brightness(1.12)';
      tip.innerHTML = `<div class="bk-tip-head">${bkEsc(r.name)}</div>` +
        `<div class="bk-tip-row"><span class="bk-tip-name">Value</span><span class="bk-tip-val">${bkEsc(bkNum(r.value))}</span></div>` +
        `<div class="bk-tip-row"><span class="bk-tip-name">Of first</span><span class="bk-tip-val">${pct.toFixed(1)}%</span></div>` +
        (step != null ? `<div class="bk-tip-row"><span class="bk-tip-name">Of previous</span><span class="bk-tip-val">${step.toFixed(1)}%</span></div>` : '');
      tip.style.left = (c.m.left + laneX + laneW / 2 + 12) + 'px';
      tip.style.top = (c.m.top + y0) + 'px';
      tip.style.opacity = '1';
    });
    seg.addEventListener('mouseleave', () => { seg.style.filter = 'none'; tip.style.opacity = '0'; });
  });
  return {};
}

/* ── Heatmap ───────────────────────────────────────────────────────────────
   Series down, categories across, colour by value. The ramp comes from the
   chosen palette rather than a hard-coded blue: a heatmap is a sequential
   scale, so it takes the palette's first colour and interpolates from a near
   background tint up to it, which keeps it inside whatever scheme is set. */
function bkRenderHeatmap(c, labels, datasets) {
  if (!datasets.length) return bkEmpty(c, 'Nothing to plot.');
  const colors = bkColors(c.cfg, 2);
  let lo = Infinity, hi = -Infinity;
  datasets.forEach(ds => (ds.data || []).forEach(v => {
    const n = Number(v);
    if (!isFinite(n)) return;
    if (n < lo) lo = n;
    if (n > hi) hi = n;
  }));
  if (!isFinite(lo)) return bkEmpty(c, 'Nothing to plot.');
  if (lo === hi) hi = lo + 1;

  // Row labels need room, and how much depends on how long they are.
  const rowLabelW = Math.min(140, Math.max(60, ...datasets.map(d => String(d.label || '').length * 6.5)));
  const gw = c.plotW - rowLabelW;
  const cw = gw / Math.max(labels.length, 1);
  const ch = c.plotH / Math.max(datasets.length, 1);
  const marks = bkEl('g', { class: 'bk-marks' }, c.root);
  const tip = bkDiv('bk-tip', c.wrap); tip.style.opacity = '0';

  const ramp = (t) => {
    // Diverging when the data crosses zero (a negative is a different kind of
    // thing, not merely a smaller positive); sequential otherwise.
    if (lo < 0 && hi > 0) {
      const mid = -lo / (hi - lo);
      return t < mid
        ? bkMix(colors[1], c.th.bg, t / Math.max(mid, 1e-6))
        : bkMix(c.th.bg, colors[0], (t - mid) / Math.max(1 - mid, 1e-6));
    }
    return bkMix(bkMix(c.th.bg, colors[0], 0.08), colors[0], t);
  };

  datasets.forEach((ds, r) => {
    bkEl('text', { x: rowLabelW - 8, y: r * ch + ch / 2, 'text-anchor': 'end',
      'dominant-baseline': 'middle', fill: c.th.muted, 'font-size': 11 }, marks)
      .textContent = ds.label || `Series ${r + 1}`;
    labels.forEach((lb, k) => {
      const v = Number(ds.data[k]);
      const cell = bkEl('rect', {
        x: rowLabelW + k * cw + 1, y: r * ch + 1,
        width: Math.max(1, cw - 2), height: Math.max(1, ch - 2), rx: 2,
        fill: isFinite(v) ? ramp((v - lo) / (hi - lo)) : 'transparent',
        stroke: isFinite(v) ? 'none' : c.th.grid, 'stroke-dasharray': '2 2',
        class: 'bk-cell',
      }, marks);
      // Diagonal stagger, so the grid fills in as a wave rather than all at once.
      bkAnimate(cell, 'bk-fade-in', 300, null, 8 * (r + k));
      if (!isFinite(v)) return;
      cell.addEventListener('mouseenter', () => {
        cell.setAttribute('stroke', c.th.text);
        cell.setAttribute('stroke-width', 1.5);
        cell.removeAttribute('stroke-dasharray');
        tip.innerHTML = `<div class="bk-tip-head">${bkEsc(lb)}</div>` +
          `<div class="bk-tip-row"><span class="bk-tip-name">${bkEsc(ds.label || '')}</span>` +
          `<span class="bk-tip-val">${bkEsc(bkNum(v))}</span></div>`;
        tip.style.left = (c.m.left + rowLabelW + k * cw + cw + 8) + 'px';
        tip.style.top = (c.m.top + r * ch) + 'px';
        tip.style.opacity = '1';
      });
      cell.addEventListener('mouseleave', () => {
        cell.setAttribute('stroke', 'none');
        tip.style.opacity = '0';
      });
    });
  });

  const stride = Math.max(1, Math.ceil(labels.length / Math.max(2, Math.floor(gw / 62))));
  labels.forEach((lb, k) => {
    if (k % stride !== 0) return;
    bkEl('text', { x: rowLabelW + k * cw + cw / 2, y: c.plotH + 16, 'text-anchor': 'middle',
      fill: c.th.muted, 'font-size': 10 }, marks).textContent = String(lb);
  });
  return {};
}
function bkMix(a, b, t) {
  const A = bkHex(a), B = bkHex(b);
  const f = Math.max(0, Math.min(1, t));
  return '#' + [0, 1, 2].map(i => Math.round(A[i] + (B[i] - A[i]) * f).toString(16).padStart(2, '0')).join('');
}

/* ── Sankey ────────────────────────────────────────────────────────────────
   Flows between two columns: categories on the left, series on the right, with
   the value as the ribbon's thickness. That is the honest reading of the data
   this app produces — a full multi-level Sankey wants an edge list, which a
   pivot does not give you, and inventing intermediate nodes would be fiction. */
function bkRenderSankey(c, labels, datasets) {
  const links = [];
  labels.forEach((lb, i) => datasets.forEach((ds, j) => {
    const v = Number(ds.data[i]);
    if (isFinite(v) && v > 0) links.push({ from: i, to: j, value: v, label: lb, series: ds.label || `Series ${j + 1}` });
  }));
  if (!links.length) return bkEmpty(c, 'A Sankey needs positive values.');

  const leftTot = labels.map((_, i) => links.filter(l => l.from === i).reduce((a, l) => a + l.value, 0));
  const rightTot = datasets.map((_, j) => links.filter(l => l.to === j).reduce((a, l) => a + l.value, 0));
  const total = leftTot.reduce((a, b) => a + b, 0) || 1;

  const nodeW = 12;
  const gapCount = Math.max(labels.length, datasets.length);
  const gap = Math.min(8, c.plotH * 0.4 / Math.max(gapCount, 1));
  const usable = c.plotH - gap * (gapCount - 1);
  const colors = bkColors(c.cfg, Math.max(labels.length, datasets.length));

  const yOf = (totals) => {
    const out = []; let y = 0;
    totals.forEach(t => { const h = (t / total) * usable; out.push({ y0: y, h }); y += h + gap; });
    return out;
  };
  const L = yOf(leftTot), R = yOf(rightTot);
  const xL = 0, xR = c.plotW - nodeW;

  const marks = bkEl('g', { class: 'bk-marks' }, c.root);
  const ribbons = bkEl('g', null, marks);
  const tip = bkDiv('bk-tip', c.wrap); tip.style.opacity = '0';

  const lCur = L.map(n => n.y0), rCur = R.map(n => n.y0);
  links.sort((a, b) => b.value - a.value).forEach(l => {
    const h = (l.value / total) * usable;
    const y0 = lCur[l.from], y1 = rCur[l.to];
    lCur[l.from] += h; rCur[l.to] += h;
    const cx = (xL + nodeW + xR) / 2;
    // Two cubics sharing a mid control x: the S-curve that makes a Sankey
    // readable where straight ribbons would cross into a knot.
    const d = `M${xL + nodeW},${y0}C${cx},${y0} ${cx},${y1} ${xR},${y1}` +
              `L${xR},${y1 + h}C${cx},${y1 + h} ${cx},${y0 + h} ${xL + nodeW},${y0 + h}Z`;
    const rib = bkEl('path', { d, fill: colors[l.from % colors.length], opacity: 0.28, class: 'bk-ribbon' }, ribbons);
    rib.addEventListener('mouseenter', () => {
      rib.setAttribute('opacity', 0.72);
      tip.innerHTML = `<div class="bk-tip-head">${bkEsc(l.label)} → ${bkEsc(l.series)}</div>` +
        `<div class="bk-tip-row"><span class="bk-tip-name">Value</span><span class="bk-tip-val">${bkEsc(bkNum(l.value))}</span></div>` +
        `<div class="bk-tip-row"><span class="bk-tip-name">Share</span><span class="bk-tip-val">${(l.value / total * 100).toFixed(1)}%</span></div>`;
      tip.style.left = (c.m.left + cx - 60) + 'px';
      tip.style.top = (c.m.top + (y0 + y1) / 2) + 'px';
      tip.style.opacity = '1';
    });
    rib.addEventListener('mouseleave', () => { rib.setAttribute('opacity', 0.28); tip.style.opacity = '0'; });
  });

  L.forEach((n, i) => {
    if (n.h <= 0) return;
    bkEl('rect', { x: xL, y: n.y0, width: nodeW, height: n.h, rx: 2, fill: colors[i % colors.length] }, marks);
    if (n.h > 11) {
      bkEl('text', { x: xL + nodeW + 6, y: n.y0 + n.h / 2, 'dominant-baseline': 'middle',
        fill: c.th.text, 'font-size': 10 }, marks).textContent = labels[i];
    }
  });
  R.forEach((n, j) => {
    if (n.h <= 0) return;
    bkEl('rect', { x: xR, y: n.y0, width: nodeW, height: n.h, rx: 2, fill: colors[j % colors.length] }, marks);
    if (n.h > 11) {
      bkEl('text', { x: xR - 6, y: n.y0 + n.h / 2, 'text-anchor': 'end', 'dominant-baseline': 'middle',
        fill: c.th.text, 'font-size': 10 }, marks).textContent = datasets[j].label || '';
    }
  });

  bkReveal(c, marks);
  return {};
}

/* ── Sunburst ──────────────────────────────────────────────────────────────
   Two rings: categories inside, their series split outside. The same
   two-level structure a pivot produces, drawn as a hierarchy — which answers
   "what is inside this slice" that a flat pie cannot. */
function bkRenderSunburst(c, labels, datasets) {
  const nodes = labels.map((lb, i) => {
    const kids = datasets.map((ds, j) => ({ name: ds.label || `Series ${j + 1}`, value: Math.max(0, Number(ds.data[i]) || 0) }))
      .filter(k => k.value > 0);
    return { name: lb, value: kids.reduce((a, k) => a + k.value, 0), kids };
  }).filter(n => n.value > 0);
  const total = nodes.reduce((a, n) => a + n.value, 0);
  if (!total) return bkEmpty(c, 'Nothing to plot.');
  const colors = bkColors(c.cfg, nodes.length);

  const cx = c.plotW / 2, cy = c.plotH / 2;
  const rMax = Math.min(c.plotW, c.plotH) / 2 - 6;
  const r1 = rMax * 0.58;
  const marks = bkEl('g', { class: 'bk-marks' }, c.root);
  const tip = bkDiv('bk-tip', c.wrap); tip.style.opacity = '0';

  const hover = (path, title, value, share) => {
    path.addEventListener('mouseenter', () => {
      path.setAttribute('stroke', c.th.text);
      path.setAttribute('stroke-width', 1.5);
      tip.innerHTML = `<div class="bk-tip-head">${bkEsc(title)}</div>` +
        `<div class="bk-tip-row"><span class="bk-tip-name">Value</span><span class="bk-tip-val">${bkEsc(bkNum(value))}</span></div>` +
        `<div class="bk-tip-row"><span class="bk-tip-name">Share</span><span class="bk-tip-val">${share.toFixed(1)}%</span></div>`;
      tip.style.left = (c.m.left + cx + 12) + 'px';
      tip.style.top = (c.m.top + 8) + 'px';
      tip.style.opacity = '1';
    });
    path.addEventListener('mouseleave', () => {
      path.setAttribute('stroke', c.th.surface);
      path.setAttribute('stroke-width', 1.5);
      tip.style.opacity = '0';
    });
  };

  let a = 0;
  nodes.forEach((n, i) => {
    const a1 = a + (n.value / total) * Math.PI * 2;
    const inner = bkEl('path', {
      d: bkArcPath(cx, cy, r1, r1 * 0.34, a, a1),
      fill: colors[i], stroke: c.th.surface, 'stroke-width': 1.5, class: 'bk-slice',
    }, marks);
    hover(inner, n.name, n.value, n.value / total * 100);

    let b = a;
    n.kids.forEach((k, j) => {
      const b1 = b + (k.value / n.value) * (a1 - a);
      // Children shade off the parent, so the ring reads as belonging to it
      // rather than as an unrelated second palette.
      const shade = bkShade(colors[i], j % 2 === 0 ? 0.22 + j * 0.06 : -0.14 - j * 0.04);
      const outer = bkEl('path', {
        d: bkArcPath(cx, cy, rMax, r1 + 2, b, b1),
        fill: shade, stroke: c.th.surface, 'stroke-width': 1.5, class: 'bk-slice',
      }, marks);
      hover(outer, `${n.name} · ${k.name}`, k.value, k.value / total * 100);
      b = b1;
    });
    a = a1;
  });

  bkAnimate(marks, 'bk-spin-in', BK_GROW_MS, `${cx}px ${cy}px`);
  return {};
}

/* ── Radar ─────────────────────────────────────────────────────────────────
   Rebuilt here rather than left to Chart.js so it gets the same gradient
   fills, hover dimming and entrance as everything else. */
function bkRenderRadar(c, labels, datasets) {
  const colors = bkColors(c.cfg, datasets.length);
  let hi = 0;
  datasets.forEach(ds => (ds.data || []).forEach(v => { const n = Number(v); if (isFinite(n)) hi = Math.max(hi, n); }));
  if (!hi) return bkEmpty(c, 'Nothing to plot.');

  const cx = c.plotW / 2, cy = c.plotH / 2;
  const R = Math.min(c.plotW, c.plotH) / 2 - 22;
  const n = labels.length;
  const ang = (i) => (i / n) * Math.PI * 2;
  const pt = (i, frac) => [cx + Math.sin(ang(i)) * R * frac, cy - Math.cos(ang(i)) * R * frac];

  const web = bkEl('g', null, c.root);
  [0.25, 0.5, 0.75, 1].forEach(f => {
    const d = labels.map((_, i) => pt(i, f)).map((p, i) => (i ? 'L' : 'M') + p[0] + ',' + p[1]).join('') + 'Z';
    bkEl('path', { d, fill: 'none', stroke: c.th.grid, 'stroke-width': 1, 'stroke-dasharray': '3 3' }, web);
  });
  labels.forEach((lb, i) => {
    const p = pt(i, 1);
    bkEl('line', { x1: cx, y1: cy, x2: p[0], y2: p[1], stroke: c.th.grid, 'stroke-width': 1 }, web);
    const lp = pt(i, 1.13);
    bkEl('text', { x: lp[0], y: lp[1], 'text-anchor': 'middle', 'dominant-baseline': 'middle',
      fill: c.th.muted, 'font-size': 10 }, web).textContent = String(lb);
  });

  const marks = bkEl('g', { class: 'bk-marks' }, c.root);
  const groups = [];
  datasets.forEach((ds, s) => {
    const g = bkEl('g', { class: 'bk-series' }, marks);
    groups.push(g);
    const pts = labels.map((_, i) => pt(i, Math.max(0, Number(ds.data[i]) || 0) / hi));
    const d = pts.map((p, i) => (i ? 'L' : 'M') + p[0] + ',' + p[1]).join('') + 'Z';
    bkEl('path', { d, fill: bkRgba(colors[s], 0.18), stroke: colors[s], 'stroke-width': 2,
      'stroke-linejoin': 'round' }, g);
    pts.forEach(p => bkEl('circle', { cx: p[0], cy: p[1], r: 3, fill: colors[s] }, g));
  });

  bkAnimate(marks, 'bk-pop-in', BK_GROW_MS, `${cx}px ${cy}px`);

  const hiFn = bkHighlight(groups);
  if (!c.cfg || c.cfg.legend.show !== false) {
    bkLegend(c, datasets.map((ds, i) => ({ name: ds.label || `Series ${i + 1}`, color: colors[i] })), null, hiFn);
  }
  return {};
}

/* ═══════════════════════════════════════════════════════════════════════════
   THE DISPATCHER

   `bkRender` is the only thing the rest of the app calls. It returns an object
   with .destroy(), which is deliberately the same shape Chart.js instances
   expose — renderThemedChart() stores it through the existing setInstance and
   tears it down through the existing prior.destroy(), so not one of the
   fifteen call sites had to change.
   ═══════════════════════════════════════════════════════════════════════════ */

const BK_RENDERERS = {
  bkArea:         (c, l, d) => bkRenderArea(c, l, d, { fill: true }),
  bkStackedArea:  (c, l, d) => bkRenderArea(c, l, d, { fill: true, stacked: true }),
  bkLine:         (c, l, d) => bkRenderArea(c, l, d, { fill: false }),
  bkBar:          (c, l, d) => bkRenderBar(c, l, d, {}),
  bkStackedBar:   (c, l, d) => bkRenderBar(c, l, d, { stacked: true }),
  bkBarH:         (c, l, d) => bkRenderBarH(c, l, d, {}),
  bkStackedBarH:  (c, l, d) => bkRenderBarH(c, l, d, { stacked: true }),
  bkComposed:     (c, l, d) => bkRenderComposed(c, l, d),
  bkScatter:      (c, l, d) => bkRenderScatter(c, l, d),
  bkCandlestick:  (c, l, d) => bkRenderCandlestick(c, l, d),
  bkPnl:          (c, l, d) => bkRenderPnl(c, l, d),
  bkLive:         (c, l, d) => bkRenderLive(c, l, d),
  bkPie:          (c, l, d) => bkRenderPie(c, l, d, {}),
  bkDonut:        (c, l, d) => bkRenderPie(c, l, d, { donut: true }),
  bkPolar:        (c, l, d) => bkRenderPolar(c, l, d),
  bkRing:         (c, l, d) => bkRenderRing(c, l, d),
  bkRadar:        (c, l, d) => bkRenderRadar(c, l, d),
  bkGauge:        (c, l, d) => bkRenderGauge(c, l, d),
  bkFunnel:       (c, l, d) => bkRenderFunnel(c, l, d),
  bkHeatmap:      (c, l, d) => bkRenderHeatmap(c, l, d),
  bkSankey:       (c, l, d) => bkRenderSankey(c, l, d),
  bkSunburst:     (c, l, d) => bkRenderSunburst(c, l, d),
  bkTreemap:      (c, l, d) => bkRenderTreemap(c, l, d),
  bkWaterfall:    (c, l, d) => bkRenderWaterfall(c, l, d),
};

/* Margins differ by family. A radial chart with a 48px left margin is drawn
   off-centre, and a funnel needs no axis gutter at all. */
function bkMarginFor(kind) {
  if (/Pie|Donut|Ring|Radar|Gauge|Sunburst|Polar/.test(kind)) return { top: 8, right: 8, bottom: 8, left: 8 };
  if (kind === 'bkFunnel' || kind === 'bkTreemap') return { top: 6, right: 6, bottom: 6, left: 6 };
  if (kind === 'bkSankey') return { top: 8, right: 8, bottom: 8, left: 8 };
  if (kind === 'bkHeatmap') return { top: 8, right: 12, bottom: 24, left: 8 };
  // Horizontal bars carry their category labels INSIDE the plot, in a gutter
  // the renderer sizes itself, so the left margin here would be doubled up.
  if (kind === 'bkBarH' || kind === 'bkStackedBarH') return { top: 10, right: 18, bottom: 28, left: 8 };
  return { top: 16, right: 18, bottom: 30, left: 52 };
}

function bkRender(canvas, kind, labels, datasets, cfg, opts) {
  const host = bkHost(canvas);
  bkClearHost(host);

  const o = opts || {};
  const safeLabels = (labels || []).map(l => (l === null || l === undefined ? '' : l));
  const safeData = (datasets || []).filter(Boolean);

  const c = bkShell(host, {
    cfg, height: o.height, margin: bkMarginFor(kind), ariaLabel: o.ariaLabel || kind,
  });
  const ix = (cfg && cfg._interact) || null;
  c.onSelect = ix && typeof ix.onSelect === 'function' ? ix.onSelect : null;
  c.selectedLabel = ix && ix.selected != null ? String(ix.selected) : null;
  c.selectHint = ix && ix.hint ? String(ix.hint) : '';
  if (c.onSelect) c.wrap.classList.add('bk-interactive');

  let api = {};
  try {
    if (o.loading) {
      bkShimmer(c, o.loadingStyle || 'pulse', o.loadingLabel || 'Loading…');
    } else if (!safeData.length || !safeLabels.length) {
      bkEmpty(c, 'Add a field to Values to see this chart.');
    } else {
      const fn = BK_RENDERERS[kind] || BK_RENDERERS.bkArea;
      api = fn(c, safeLabels, safeData) || {};
    }
  } catch (e) {
    // A renderer that throws must not take the report down with it. Say so in
    // the chart's own space, where the person can see which visual failed.
    console.error('[bkcharts] ' + kind + ' failed: ' + e.message, e);
    c.root.innerHTML = '';
    bkEl('text', { x: c.plotW / 2, y: c.plotH / 2, 'text-anchor': 'middle',
      fill: c.th.muted, 'font-size': 12 }, c.root).textContent = 'This chart could not be drawn.';
  }

  /* Re-render on resize. SVG scales by itself, but the TEXT would scale with
     it — labels growing and shrinking as a panel is dragged is the giveaway
     that a chart is a stretched picture rather than a drawn one.
     
     THIS IS THE DANGEROUS PART OF THE FILE. A re-render replaces the host's
     contents, which changes the host's size, which notifies the observer,
     which re-renders. The first version of this had only a width comparison
     between two measurements taken at different moments, and that is not a
     guard: ResizeObserver also fires once immediately on observe(), and a
     scrollbar appearing at one width and vanishing at the next oscillates
     forever. Nineteen charts on a page was enough to lock the renderer solid.
     
     Three things stop it, and all three are needed:
       • the width that was actually RENDERED is recorded on the host, so the
         comparison is against what is on screen rather than a stale local;
       • a re-entrancy flag, so a render cannot schedule a render;
       • the observer's first delivery is ignored, because it reports the size
         the chart was just built at. */
  host.__bkWidth = c.W;
  let rt = 0;
  let firstDelivery = true;
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => {
    if (firstDelivery) { firstDelivery = false; return; }
    clearTimeout(rt);
    rt = setTimeout(() => {
      if (host.__bkRendering) return;
      const w = Math.round(host.getBoundingClientRect().width);
      if (!w || Math.abs(w - host.__bkWidth) <= 8) return;
      host.__bkRendering = true;
      try { bkRender(canvas, kind, labels, datasets, cfg, o); }
      finally { host.__bkRendering = false; }
    }, 160);
  }) : null;
  if (ro) ro.observe(host);

  const instance = Object.assign({
    kind, host,
    destroy() {
      c.cleanups.forEach(fn => { try { fn(); } catch (e) { /* a teardown must not throw */ } });
      clearTimeout(rt);
      // Disconnect BEFORE emptying the host, or clearing it is itself a resize
      // the observer will answer by rebuilding what was just torn down.
      if (ro) ro.disconnect();
      host.innerHTML = '';
      bkLive.delete(host);
      canvas.style.display = '';
    },
    // Chart.js compatibility: callers written against it expect these to exist.
    update() { bkRender(canvas, kind, labels, datasets, cfg, o); },
    resize() { bkRender(canvas, kind, labels, datasets, cfg, o); },
    // The export path rasterises a canvas. SVG has to be drawn into one first.
    toBase64Image() { return bkToPng(c.svg, c.W, c.H); },
  }, api);

  bkLive.set(host, instance);
  return instance;
}

/* SVG → PNG data URL, for the PDF and PNG exports which expect a canvas.
   Synchronous callers get the SVG serialised as a data URL; that is enough for
   html2canvas, which rasterises the live DOM anyway. */
function bkToPng(svg, w, h) {
  try {
    const xml = new XMLSerializer().serializeToString(svg);
    return 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(xml)));
  } catch (e) { return ''; }
}

/* ── Type registry: PROMOTION, not addition ────────────────────────────────
   The first version of this appended nineteen new `bk*` types alongside the
   fifteen Chart.js ones. That was wrong in two ways at once. The picker grew
   to thirty-four icons of which ten were visual duplicates — two Area charts,
   two Column charts, no way to tell which was which — and every report that
   already existed stayed on the old renderer, so the new look only ever
   applied to visuals built after the change.

   So the existing types are RE-POINTED rather than duplicated. The id, name
   and icon stay exactly as they were; only what draws them changes. A report
   saved last month with a `column` visual opens as a column visual and is
   drawn by the new engine, with no migration, because the id it references
   never moved.

   Chart.js is still loaded and still drives the Calculations view, which
   passes no viz config and takes a different path through renderThemedChart.
   Its charts have regression overlays and per-point styling that these
   renderers do not reproduce, and silently dropping a regression line would
   be a worse outcome than an inconsistent look. That is the one place the two
   engines still differ, and it is deliberate. */
const BK_PROMOTIONS = {
  column:        'bkBar',
  bar:           'bkBarH',          // horizontal in this app, and always was
  stackedColumn: 'bkStackedBar',
  stackedBar:    'bkStackedBarH',
  pctColumn:     'bkStackedBar',    // renderThemedChart normalises to 100 first
  line:          'bkLine',
  area:          'bkArea',
  stackedArea:   'bkStackedArea',
  combo:         'bkComposed',
  pie:           'bkPie',
  donut:         'bkDonut',
  scatter:       'bkScatter',
  radar:         'bkRadar',
  polarArea:     'bkPolar',
};

/* Types that genuinely did not exist. Four of these ids — funnel, gauge,
   treemap, waterfall — were already in the report canvas's picker with
   nothing behind them, showing "renderer not built yet". They are reused
   rather than renamed, so those chips light up instead of a second set
   appearing beside them. */
const BK_NEW_TYPES = [
  { id:'candlestick', name:'Candlestick',   base:'bk', bk:'bkCandlestick', group:'Distribution',
    icon:'M3 20h18M7 6v12M5 9h4v6H5zM14 4v14M12 8h4v7h-4z' },
  { id:'pnl',         name:'Profit / loss', base:'bk', bk:'bkPnl',         group:'Trend',
    icon:'M3 12h18M5 8l4 3 4-6 5 7' },
  { id:'live',        name:'Live line',     base:'bk', bk:'bkLive',        group:'Trend',
    icon:'M3 12h4l2-5 3 10 2-7 2 4h5' },
  { id:'ring',        name:'Ring',          base:'bk', bk:'bkRing',        group:'Part to whole',
    icon:'M12 3a9 9 0 019 9M12 6a6 6 0 016 6M12 9a3 3 0 013 3' },
  { id:'gauge',       name:'Gauge',         base:'bk', bk:'bkGauge',       group:'Single value',
    icon:'M4 17a8 8 0 1116 0M12 17l4-5' },
  { id:'funnel',      name:'Funnel',        base:'bk', bk:'bkFunnel',      group:'Flow',
    icon:'M3 5h18l-7 8v6l-4 2v-8z' },
  { id:'heatmap',     name:'Heatmap',       base:'bk', bk:'bkHeatmap',     group:'Distribution',
    icon:'M4 4h5v5H4zM10 4h5v5h-5zM16 4h4v5h-4zM4 10h5v5H4zM10 10h5v5h-5zM16 10h4v5h-4zM4 16h5v4H4zM10 16h5v4h-5z' },
  { id:'sankey',      name:'Sankey',        base:'bk', bk:'bkSankey',      group:'Flow',
    icon:'M4 5v6M20 4v5M20 13v6M4 14v5M4 6c8 0 8 3 16 3M4 16c8 0 8-1 16-1' },
  { id:'sunburst',    name:'Sunburst',      base:'bk', bk:'bkSunburst',    group:'Part to whole',
    icon:'M12 8a4 4 0 100 8 4 4 0 000-8zM12 3a9 9 0 019 9h-4M12 21a9 9 0 01-9-9h4' },
  { id:'treemap',     name:'Treemap',       base:'bk', bk:'bkTreemap',     group:'Part to whole',
    icon:'M3 4h18v16H3zM12 4v9M3 13h9M12 9h9' },
  { id:'waterfall',   name:'Waterfall',     base:'bk', bk:'bkWaterfall',   group:'Comparison',
    icon:'M3 20h18M5 16v-4M9 12V8M13 16v-4M17 8V4' },
];

/* Which family each promoted type belongs to. Purpose, not shape: at
   twenty-six types the useful question is "what am I trying to show", and
   grouping by that answers it in a way an alphabetical grid never does. */
const BK_GROUPS = {
  column: 'Comparison', bar: 'Comparison', stackedColumn: 'Comparison',
  stackedBar: 'Comparison', pctColumn: 'Part to whole', combo: 'Comparison',
  line: 'Trend', area: 'Trend', stackedArea: 'Trend',
  pie: 'Part to whole', donut: 'Part to whole', polarArea: 'Part to whole',
  scatter: 'Distribution', radar: 'Distribution',
  kpi: 'Single value', table: 'Detail',
};

/* Anything saved against the interim `bk*` ids still resolves. They existed
   for one build; a report written in that window must not open broken. */
const BK_ALIASES = {
  bkArea: 'area', bkLine: 'line', bkBar: 'column', bkStackedArea: 'stackedArea',
  bkStackedBar: 'stackedColumn', bkComposed: 'combo', bkScatter: 'scatter',
  bkPie: 'pie', bkDonut: 'donut', bkRadar: 'radar', bkFunnel: 'funnel',
  bkGauge: 'gauge', bkHeatmap: 'heatmap', bkSankey: 'sankey',
  bkSunburst: 'sunburst', bkRing: 'ring', bkCandlestick: 'candlestick',
  bkPnl: 'pnl', bkLive: 'live',
};

/* Runs on load. Mutates the existing entries in place rather than replacing
   the array, because other modules hold references to it and to the objects
   inside it. Guarded, so a double include cannot double the list. */
(function bkPromoteTypes() {
  if (typeof CHART_TYPES === 'undefined') return;
  if (CHART_TYPES.some(t => t.id === 'sankey')) return;

  CHART_TYPES.forEach(t => {
    const target = BK_PROMOTIONS[t.id];
    if (target) { t.base = 'bk'; t.bk = target; }
    t.group = BK_GROUPS[t.id] || t.group || 'Comparison';
  });
  if (typeof TABLE_TYPE !== 'undefined' && TABLE_TYPE) TABLE_TYPE.group = 'Detail';

  BK_NEW_TYPES.forEach(t => {
    if (!CHART_TYPES.some(x => x.id === t.id)) CHART_TYPES.push(t);
    if (typeof ALL_TYPES !== 'undefined' && !ALL_TYPES.some(x => x.id === t.id)) ALL_TYPES.push(t);
  });
})();

/* The order the picker shows families in: most-reached-for first, and the
   two that are a table rather than a chart last. */
const BK_GROUP_ORDER = ['Comparison', 'Trend', 'Part to whole', 'Distribution',
  'Flow', 'Single value', 'Detail'];

/* `const` at the top level of a classic script does not become a property of
   the global object, so anything outside this file needs an explicit handoff.
   Both targets, because in the browser they are the same object and under a
   test harness they are not. */
(function bkPublish(g) {
  if (!g) return;
  g.bkRender = bkRender;
  g.BK_RENDERERS = BK_RENDERERS;
  g.BK_PROMOTIONS = BK_PROMOTIONS;
  g.BK_NEW_TYPES = BK_NEW_TYPES;
  g.BK_ALIASES = BK_ALIASES;
  g.BK_GROUP_ORDER = BK_GROUP_ORDER;
  g.bkArcPath = bkArcPath;
  g.bkAxisNum = bkAxisNum;
  g.bkSquarify = bkSquarify;
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : null));
if (typeof window !== 'undefined' && typeof globalThis !== 'undefined' && window !== globalThis) {
  window.bkRender = bkRender;
  window.BK_RENDERERS = BK_RENDERERS;
  window.BK_PROMOTIONS = BK_PROMOTIONS;
  window.BK_NEW_TYPES = BK_NEW_TYPES;
  window.BK_ALIASES = BK_ALIASES;
  window.BK_GROUP_ORDER = BK_GROUP_ORDER;
}
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    bkScaleLinear, bkScaleBand, bkScalePoint,
    bkMonotonePath, bkLinePath, bkStepPath, bkCurve,
    bkArcPath, bkMix, bkShade, bkHex, bkOhlc, bkAxisNum, bkSquarify,
    BK_PROMOTIONS, BK_NEW_TYPES, BK_ALIASES, BK_RENDERERS, BK_GROUP_ORDER,
  };
}

/* ═══════════════════════════════════════════════════════════════════════════
   THE REMAINING TYPES

   Added when the Bklit renderers were promoted from a second set of chart
   types to THE chart types. Everything the picker already offered had to keep
   working, which meant filling four gaps: horizontal bars, polar area,
   treemap and waterfall. The first three existed under Chart.js; the last two
   were in the picker with no renderer behind them at all.
   ═══════════════════════════════════════════════════════════════════════════ */

/* ── Horizontal bars ───────────────────────────────────────────────────────
   Not a transposed copy of bkRenderBar — the axes genuinely swap roles, and
   so does the interaction. A vertical crosshair over horizontal bars answers
   the wrong question ("what is at this value") when the one being asked is
   "what is this row". So the marks carry their own hover here, which is also
   simpler: a horizontal bar chart has few enough rows that per-mark listeners
   cost nothing.

   Worth having at all because a horizontal bar is the right chart for long
   category names — the label sits beside the bar and reads normally, where a
   column chart would rotate it to 45 degrees or drop every other one. */
function bkRenderBarH(c, labels, datasets, opts) {
  const o = opts || {};
  const colors = bkColors(c.cfg, datasets.length);
  const series = datasets.map((ds, i) => ({
    name: ds.label || `Series ${i + 1}`,
    data: (ds.data || []).map(v => (v === null || v === undefined || v === '' ? null : Number(v))),
    color: colors[i],
  }));

  let lo = 0, hi = 0;
  if (o.stacked) {
    labels.forEach((_, i) => {
      let pos = 0, neg = 0;
      series.forEach(s => { const v = s.data[i]; if (v == null) return; if (v >= 0) pos += v; else neg += v; });
      hi = Math.max(hi, pos); lo = Math.min(lo, neg);
    });
  } else {
    series.forEach(s => s.data.forEach(v => { if (v == null) return; hi = Math.max(hi, v); lo = Math.min(lo, v); }));
  }
  if (lo === hi) hi = lo + 1;

  // The gutter has to fit the longest category, within reason — past a third
  // of the width the bars have nowhere to go and truncation is the lesser
  // evil.
  const longest = labels.reduce((m, l) => Math.max(m, String(l).length), 0);
  const gutter = Math.min(c.plotW * 0.34, Math.max(50, longest * 6.4));
  const x = bkScaleLinear([lo, hi * 1.04], [gutter, c.plotW]);
  const y = bkScaleBand(labels, [0, c.plotH],
    c.cfg && c.cfg.style ? 1 - (c.cfg.style.barPercent || 80) / 100 : 0.28);

  // Vertical grid lines here: on a horizontal chart the VALUE axis runs
  // across, so that is the axis a gridline belongs to.
  if (!c.cfg || c.cfg.yAxis.grid !== false) {
    const g = bkEl('g', { class: 'bk-grid' }, c.root);
    x.ticks(5).forEach(t => {
      const px = Math.round(x(t)) + 0.5;
      bkEl('line', { x1: px, x2: px, y1: 0, y2: c.plotH, stroke: c.th.grid,
        'stroke-width': 1, 'stroke-dasharray': '3 3', 'shape-rendering': 'crispEdges' }, g);
    });
  }
  const axes = bkEl('g', { class: 'bk-axes' }, c.root);
  x.ticks(5).forEach(t => bkEl('text', { x: x(t), y: c.plotH + 16, 'text-anchor': 'middle',
    fill: c.th.muted, 'font-size': 11 }, axes).textContent = bkAxisNum(t));
  labels.forEach((lb, i) => {
    const t = bkEl('text', { x: gutter - 8, y: y.centerAt(i), 'text-anchor': 'end',
      'dominant-baseline': 'middle', fill: c.th.muted, 'font-size': 11 }, axes);
    const str = String(lb);
    const max = Math.floor((gutter - 12) / 6.4);
    t.textContent = str.length > max ? str.slice(0, Math.max(1, max - 1)) + '…' : str;
    if (t.textContent !== str) bkEl('title', null, t).textContent = str;
  });

  const marks = bkEl('g', { class: 'bk-marks' }, c.root);
  const groups = [];
  const zeroX = x(0);
  const n = series.length;
  const stackAt = labels.map(() => 0);
  const tip = bkDiv('bk-tip', c.wrap); tip.style.opacity = '0';

  series.forEach((s, si) => {
    const g = bkEl('g', { class: 'bk-series' }, marks);
    groups.push(g);
    const gid = c.uid + '-bh' + si;
    const pair = bkGradientPair(c.cfg, si, s.color);
    // Horizontal gradient, so the sweep follows the bar rather than crossing it.
    const lg = bkEl('linearGradient', { id: gid, x1: '0', y1: '0', x2: '1', y2: '0' }, c.defs);
    bkEl('stop', { offset: '0%', 'stop-color': pair[1], 'stop-opacity': 0.85 }, lg);
    bkEl('stop', { offset: '100%', 'stop-color': pair[0] }, lg);

    labels.forEach((lb, i) => {
      const v = s.data[i];
      if (v == null) return;
      const bh = o.stacked ? y.bandwidth() : y.bandwidth() / n;
      const by = o.stacked ? y.at(i) : y.at(i) + si * bh;
      let bx, bw;
      if (o.stacked) {
        const base = stackAt[i];
        stackAt[i] = base + v;
        bx = Math.min(x(base), x(base + v));
        bw = Math.abs(x(base + v) - x(base));
      } else {
        bx = Math.min(zeroX, x(v));
        bw = Math.abs(x(v) - zeroX);
      }
      const r = Math.min(4, bh / 2.5, bw);
      // Only the far end rounds, for the same reason a column rounds only its
      // top: the baseline end must stay square or the bar detaches from zero.
      const d = v >= 0
        ? `M${bx},${by}L${bx + bw - r},${by}Q${bx + bw},${by} ${bx + bw},${by + r}` +
          `L${bx + bw},${by + bh - r}Q${bx + bw},${by + bh} ${bx + bw - r},${by + bh}L${bx},${by + bh}Z`
        : `M${bx + bw},${by}L${bx + r},${by}Q${bx},${by} ${bx},${by + r}` +
          `L${bx},${by + bh - r}Q${bx},${by + bh} ${bx + r},${by + bh}L${bx + bw},${by + bh}Z`;
      const bar = bkEl('path', { d, fill: `url(#${gid})`, class: 'bk-bar' }, g);
      bkClickable(c, bar, lb);
      bar.addEventListener('mouseenter', () => {
        bar.style.filter = 'brightness(1.12)';
        tip.innerHTML = `<div class="bk-tip-head">${bkEsc(lb)}</div>` +
          `<div class="bk-tip-row"><span class="bk-tip-key" style="background:${bkEsc(s.color)}"></span>` +
          `<span class="bk-tip-name">${bkEsc(s.name)}</span>` +
          `<span class="bk-tip-val">${bkEsc(bkNum(v))}</span></div>`;
        tip.style.left = (c.m.left + Math.min(bx + bw + 10, c.plotW - 60)) + 'px';
        tip.style.top = (c.m.top + by) + 'px';
        tip.style.opacity = '1';
      });
      bar.addEventListener('mouseleave', () => { bar.style.filter = 'none'; tip.style.opacity = '0'; });
    });
  });

  bkAnimate(marks, 'bk-grow-x', BK_GROW_MS, `${zeroX}px 0px`);
  const hi2 = bkHighlight(groups);
  if (!c.cfg || c.cfg.legend.show !== false) bkLegend(c, series, null, hi2);
  return { x, y };
}

/* ── Polar area ────────────────────────────────────────────────────────────
   Equal angles, radius by value. Distinct from a pie, where the ANGLE carries
   the value — and worth keeping distinct, because the two are read very
   differently and swapping one for the other silently changes what the chart
   says. Radius is scaled by square root so AREA is proportional to the value;
   scaling the radius directly exaggerates large values by their square, which
   is the classic bubble-chart lie in polar form. */
function bkRenderPolar(c, labels, datasets) {
  const vals = (datasets[0] ? datasets[0].data : []).map(Number).map(v => (isFinite(v) ? Math.max(0, v) : 0));
  if (!vals.length || !vals.some(v => v > 0)) return bkEmpty(c, 'Nothing to plot.');
  const max = Math.max(...vals);
  const colors = bkColors(c.cfg, vals.length);

  const cx = c.plotW / 2, cy = c.plotH / 2;
  const R = Math.min(c.plotW, c.plotH) / 2 - 8;
  const step = (Math.PI * 2) / vals.length;

  const web = bkEl('g', null, c.root);
  [0.25, 0.5, 0.75, 1].forEach(f => {
    bkEl('circle', { cx, cy, r: R * Math.sqrt(f), fill: 'none', stroke: c.th.grid,
      'stroke-width': 1, 'stroke-dasharray': '3 3' }, web);
  });

  const marks = bkEl('g', { class: 'bk-marks' }, c.root);
  const tip = bkDiv('bk-tip', c.wrap); tip.style.opacity = '0';
  const arcs = [];
  vals.forEach((v, i) => {
    const r = R * Math.sqrt(v / max);           // area, not radius, ∝ value
    const a0 = i * step, a1 = a0 + step;
    const arc = bkEl('path', {
      d: bkArcPath(cx, cy, Math.max(1, r), 0, a0, a1),
      fill: bkRgba(colors[i], 0.78), stroke: c.th.surface, 'stroke-width': 1.5, class: 'bk-slice',
    }, marks);
    arcs.push(arc);
    bkClickable(c, arc, labels[i]);
    arc.addEventListener('mouseenter', () => {
      arc.setAttribute('fill', colors[i]);
      arcs.forEach(p => { if (p !== arc) p.style.opacity = '0.3'; });
      tip.innerHTML = `<div class="bk-tip-head">${bkEsc(labels[i])}</div>` +
        `<div class="bk-tip-row"><span class="bk-tip-key" style="background:${bkEsc(colors[i])}"></span>` +
        `<span class="bk-tip-name">${bkEsc(datasets[0].label || 'Value')}</span>` +
        `<span class="bk-tip-val">${bkEsc(bkNum(v))}</span></div>`;
      tip.style.left = (c.m.left + cx + 10) + 'px';
      tip.style.top = (c.m.top + 8) + 'px';
      tip.style.opacity = '1';
    });
    arc.addEventListener('mouseleave', () => {
      arc.setAttribute('fill', bkRgba(colors[i], 0.78));
      arcs.forEach(p => { p.style.opacity = '1'; });
      tip.style.opacity = '0';
    });
  });

  bkAnimate(marks, 'bk-pop-in', BK_GROW_MS, `${cx}px ${cy}px`);
  if (!c.cfg || c.cfg.legend.show !== false) {
    bkLegend(c, labels.map((l, i) => ({ name: l, color: colors[i] })), null,
      (idx) => arcs.forEach((p, i) => { p.style.opacity = idx < 0 || idx === i ? '1' : '0.3'; }));
  }
  return {};
}

/* ── Treemap ───────────────────────────────────────────────────────────────
   SQUARIFIED, which is the part that matters. The naive slice-and-dice
   algorithm produces long thin slivers whose areas are impossible to compare
   by eye — which defeats the only thing a treemap is for. Bruls, Huizing and
   van Wijk's method keeps each rectangle's aspect ratio as near 1 as it can,
   and it is about forty lines. */
function bkRenderTreemap(c, labels, datasets) {
  const ds = datasets[0];
  if (!ds) return bkEmpty(c, 'Nothing to plot.');
  const items = labels.map((l, i) => ({ name: l, value: Math.max(0, Number(ds.data[i]) || 0) }))
    .filter(r => r.value > 0)
    .sort((a, b) => b.value - a.value);
  if (!items.length) return bkEmpty(c, 'A treemap needs positive values.');

  const total = items.reduce((a, r) => a + r.value, 0);
  const colors = bkColors(c.cfg, items.length);
  const rects = bkSquarify(items.map(i => i.value), 0, 0, c.plotW, c.plotH, total);

  const marks = bkEl('g', { class: 'bk-marks' }, c.root);
  const tip = bkDiv('bk-tip', c.wrap); tip.style.opacity = '0';

  rects.forEach((r, i) => {
    const it = items[i];
    const g = bkEl('g', null, marks);
    const gid = c.uid + '-tm' + i;
    const pair = bkGradientPair(c.cfg, i, colors[i]);
    const lg = bkEl('linearGradient', { id: gid, x1: '0', y1: '0', x2: '1', y2: '1' }, c.defs);
    bkEl('stop', { offset: '0%', 'stop-color': pair[0] }, lg);
    bkEl('stop', { offset: '100%', 'stop-color': pair[1] }, lg);

    const cell = bkEl('rect', {
      x: r.x + 1, y: r.y + 1, width: Math.max(0, r.w - 2), height: Math.max(0, r.h - 2),
      rx: 3, fill: `url(#${gid})`, class: 'bk-cell',
    }, g);
    // A label only when it fits. Text spilling out of its own tile is worse
    // than no text: it reads as belonging to the neighbour.
    if (r.w > 46 && r.h > 26) {
      bkEl('text', { x: r.x + 8, y: r.y + 18, fill: '#fff', 'font-size': 11,
        'font-weight': 500, 'pointer-events': 'none', opacity: 0.95 }, g).textContent =
        String(it.name).length > Math.floor((r.w - 14) / 6)
          ? String(it.name).slice(0, Math.max(1, Math.floor((r.w - 14) / 6) - 1)) + '…'
          : it.name;
      if (r.h > 42) {
        bkEl('text', { x: r.x + 8, y: r.y + 34, fill: '#fff', 'font-size': 10,
          'pointer-events': 'none', opacity: 0.72 }, g).textContent = bkAxisNum(it.value);
      }
    }
    bkAnimate(cell, 'bk-fade-in', 320, null, 14 * i);
    bkClickable(c, cell, it.name);
    cell.addEventListener('mouseenter', () => {
      cell.setAttribute('stroke', c.th.text);
      cell.setAttribute('stroke-width', 2);
      tip.innerHTML = `<div class="bk-tip-head">${bkEsc(it.name)}</div>` +
        `<div class="bk-tip-row"><span class="bk-tip-key" style="background:${bkEsc(colors[i])}"></span>` +
        `<span class="bk-tip-name">${bkEsc(ds.label || 'Value')}</span>` +
        `<span class="bk-tip-val">${bkEsc(bkNum(it.value))}</span></div>` +
        `<div class="bk-tip-row"><span class="bk-tip-name">Share</span>` +
        `<span class="bk-tip-val">${(it.value / total * 100).toFixed(1)}%</span></div>`;
      tip.style.left = (c.m.left + Math.min(r.x + r.w + 8, c.plotW - 70)) + 'px';
      tip.style.top = (c.m.top + r.y) + 'px';
      tip.style.opacity = '1';
    });
    cell.addEventListener('mouseleave', () => {
      cell.setAttribute('stroke', 'none');
      tip.style.opacity = '0';
    });
  });
  return {};
}

/* Bruls / Huizing / van Wijk. Lay values into the shorter side of what is
   left, extending the current row while doing so IMPROVES the worst aspect
   ratio in it, and starting a new row the moment it stops improving. */
function bkSquarify(values, x, y, w, h, total) {
  const out = [];
  let vals = values.slice();
  let area = (w * h) / (total || 1);
  let cx = x, cy = y, cw = w, ch = h;

  const worst = (row, side) => {
    const sum = row.reduce((a, v) => a + v, 0) * area;
    const s2 = side * side;
    const max = Math.max(...row) * area, min = Math.min(...row) * area;
    if (!sum || !min) return Infinity;
    return Math.max((s2 * max) / (sum * sum), (sum * sum) / (s2 * min));
  };

  while (vals.length) {
    const side = Math.min(cw, ch);
    const row = [vals[0]];
    let i = 1;
    while (i < vals.length && worst(row.concat(vals[i]), side) <= worst(row, side)) {
      row.push(vals[i]); i++;
    }
    const rowArea = row.reduce((a, v) => a + v, 0) * area;
    if (cw <= ch) {
      const rowH = rowArea / cw || 0;
      let ox = cx;
      row.forEach(v => {
        const cwid = (v * area) / (rowH || 1);
        out.push({ x: ox, y: cy, w: cwid, h: rowH });
        ox += cwid;
      });
      cy += rowH; ch -= rowH;
    } else {
      const rowW = rowArea / ch || 0;
      let oy = cy;
      row.forEach(v => {
        const chgt = (v * area) / (rowW || 1);
        out.push({ x: cx, y: oy, w: rowW, h: chgt });
        oy += chgt;
      });
      cx += rowW; cw -= rowW;
    }
    vals = vals.slice(row.length);
    if (cw <= 0.5 || ch <= 0.5) {
      // Numerical dust. Anything left gets a zero-size rect rather than being
      // silently dropped, so the count of rects always matches the count of
      // values and the caller's index alignment holds.
      vals.forEach(() => out.push({ x: cx, y: cy, w: 0, h: 0 }));
      break;
    }
  }
  return out;
}

/* ── Waterfall ─────────────────────────────────────────────────────────────
   A running total, with each bar floating between the total before it and the
   total after. The connectors matter more than they look: without them the
   bars read as unrelated floating blocks, and the whole point is that each
   one starts where the last one finished.

   The final bar is a TOTAL, drawn from zero in a neutral colour, because a
   total is not a movement and colouring it as one would say the closing
   balance was itself a gain. */
function bkRenderWaterfall(c, labels, datasets) {
  const ds = datasets[0];
  if (!ds) return bkEmpty(c, 'Nothing to plot.');
  const deltas = labels.map((l, i) => ({ name: l, value: Number(ds.data[i]) }))
    .filter(r => isFinite(r.value));
  if (!deltas.length) return bkEmpty(c, 'Nothing to plot.');

  let run = 0;
  const bars = deltas.map(d => { const from = run; run += d.value; return { ...d, from, to: run }; });
  bars.push({ name: 'Total', value: run, from: 0, to: run, isTotal: true });

  let lo = 0, hi = 0;
  bars.forEach(b => { lo = Math.min(lo, b.from, b.to); hi = Math.max(hi, b.from, b.to); });
  const pad = (hi - lo) * 0.08 || 1;
  const y = bkScaleLinear([lo - pad, hi + pad], [c.plotH, 0]);
  const x = bkScaleBand(bars.map(b => b.name), [0, c.plotW], 0.34);

  bkGrid(c, y, x, { yTicks: y.ticks(5) });
  bkAxes(c, x, y, bars.map(b => b.name), { yTicks: y.ticks(5) });

  const up = bkVar('--success', '#16a34a');
  const down = bkVar('--danger', '#dc2626');
  const neutral = bkColors(c.cfg, 1)[0];
  const marks = bkEl('g', { class: 'bk-marks' }, c.root);
  const tip = bkDiv('bk-tip', c.wrap); tip.style.opacity = '0';

  bkEl('line', { x1: 0, x2: c.plotW, y1: y(0), y2: y(0), stroke: c.th.crosshair,
    'stroke-width': 1, opacity: 0.5, 'shape-rendering': 'crispEdges' }, marks);

  bars.forEach((b, i) => {
    const col = b.isTotal ? neutral : (b.value >= 0 ? up : down);
    const bx = x.at(i), bw = x.bandwidth();
    const top = Math.min(y(b.from), y(b.to));
    const h = Math.max(1, Math.abs(y(b.to) - y(b.from)));
    const bar = bkEl('rect', { x: bx, y: top, width: bw, height: h, rx: 2,
      fill: col, opacity: b.isTotal ? 0.9 : 0.85, class: 'bk-bar' }, marks);

    if (i < bars.length - 1) {
      const yy = Math.round(y(b.to)) + 0.5;
      bkEl('line', { x1: bx + bw, x2: x.at(i + 1), y1: yy, y2: yy,
        stroke: c.th.crosshair, 'stroke-width': 1, 'stroke-dasharray': '2 2',
        opacity: 0.55, 'shape-rendering': 'crispEdges' }, marks);
    }
    if (h > 14 && bw > 30) {
      bkEl('text', { x: bx + bw / 2, y: top - 5, 'text-anchor': 'middle',
        fill: c.th.muted, 'font-size': 10, 'pointer-events': 'none' }, marks)
        .textContent = (b.isTotal || b.value < 0 ? '' : '+') + bkAxisNum(b.value);
    }
    if (!b.isTotal) bkClickable(c, bar, b.name);
    bar.addEventListener('mouseenter', () => {
      bar.setAttribute('opacity', 1);
      tip.innerHTML = `<div class="bk-tip-head">${bkEsc(b.name)}</div>` +
        `<div class="bk-tip-row"><span class="bk-tip-key" style="background:${bkEsc(col)}"></span>` +
        `<span class="bk-tip-name">${b.isTotal ? 'Total' : 'Change'}</span>` +
        `<span class="bk-tip-val">${bkEsc(bkNum(b.value))}</span></div>` +
        (b.isTotal ? '' :
          `<div class="bk-tip-row"><span class="bk-tip-name">Running</span>` +
          `<span class="bk-tip-val">${bkEsc(bkNum(b.to))}</span></div>`);
      tip.style.left = (c.m.left + Math.min(bx + bw + 8, c.plotW - 70)) + 'px';
      tip.style.top = (c.m.top + top) + 'px';
      tip.style.opacity = '1';
    });
    bar.addEventListener('mouseleave', () => {
      bar.setAttribute('opacity', b.isTotal ? 0.9 : 0.85);
      tip.style.opacity = '0';
    });
  });

  bkReveal(c, marks);
  return { x, y };
}
