// ── Report canvas zoom ─────────────────────────────────────────────────────
// There was a zoom control in the ribbon already, but it targeted
// `#pivotViewWrap .rpt-page` — an element that does not exist in this app —
// so every click changed a percentage in the chrome and nothing on screen.
// This owns the real thing.
//
// Two ideas here, and they are separate:
//
//   • the ZOOM, a number, applied as a CSS transform on the canvas;
//   • the MODE, which decides whether that number stays put when the window
//     resizes or the report grows. "Fit to width" is not a zoom level, it is
//     a promise to keep recomputing one.

let lmCanvasZoom = 1;
// 'auto' (the default): shrink the page to the width available, never past
// 100%, and keep doing so as panes open and close, like Power BI's Fit. The
// person's own choice is remembered (lmZoomPref).
let lmZoomMode = 'auto';                         // 'auto' | 'manual' | 'fitWidth' | 'fitPage'
const LM_ZOOM_PREF_KEY = 'lmZoomPref';
(function lmLoadZoomPref() {
  try {
    const p = JSON.parse(localStorage.getItem(LM_ZOOM_PREF_KEY) || 'null');
    if (p && ['auto', 'manual', 'fitWidth', 'fitPage'].includes(p.mode)) {
      lmZoomMode = p.mode;
      if (p.mode === 'manual' && Number.isFinite(p.zoom)) lmCanvasZoom = Math.min(4, Math.max(0.1, p.zoom));
    }
  } catch (e) { /* default */ }
})();
function lmSaveZoomPref() {
  try { localStorage.setItem(LM_ZOOM_PREF_KEY, JSON.stringify({ mode: lmZoomMode, zoom: lmCanvasZoom })); } catch (e) { /* ignore */ }
}
const LM_ZOOM_STEPS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3];
// 10%, not 25%. A report three or four screens wide is a real thing people
// build, and Fit to width has to actually fit it rather than stopping at a
// floor and leaving a scrollbar it claimed to remove. Below this nothing is
// legible anyway, so a fit that needs less than 10% pins here and keeps the
// scrollbar — which is honest, and is what lmFitReachable() reports.
const LM_ZOOM_MIN = 0.1;
const LM_ZOOM_MAX = 4;
const LM_CANVAS_PAD = 24;                        // breathing room around the content

const lmZoomLabel = () => Math.round(lmCanvasZoom * 100) + '%';
const lmZoomModeLabel = () =>
  lmZoomMode === 'auto' ? 'Auto'
  : lmZoomMode === 'fitWidth' ? 'Fit to width'
  : lmZoomMode === 'fitPage' ? 'Fit to page'
  : lmZoomLabel();

function lmCanvasEls() {
  return {
    canvas: document.getElementById('reportCanvas'),
    sizer: document.getElementById('reportCanvasSizer'),
    wrap: document.querySelector('#pivotViewWrap .rpt-canvas-wrap'),
  };
}

// The extent the report actually occupies. Fit-to-width against the viewport
// would be meaningless — it is the content that has to fit.
function lmContentExtent() {
  const { wrap } = lmCanvasEls();
  const fallbackW = wrap ? wrap.clientWidth : 1200;
  const fallbackH = wrap ? wrap.clientHeight : 700;
  const page = typeof currentPage === 'function' ? currentPage() : null;
  if (!page || !page.visuals.length) return { w: fallbackW, h: fallbackH };
  const w = Math.max(...page.visuals.map(v => v.x + v.w)) + LM_CANVAS_PAD;
  const h = Math.max(...page.visuals.map(v => v.y + v.h)) + LM_CANVAS_PAD;
  return { w: Math.max(w, 320), h: Math.max(h, 240) };
}

const lmClampZoom = z => Math.min(LM_ZOOM_MAX, Math.max(LM_ZOOM_MIN, z));

// Whether the current fit mode can be honoured at all, or has bottomed out
// against the minimum zoom. Used by the tests and available to any caller
// that wants to explain a leftover scrollbar rather than let it puzzle people.
function lmFitReachable(mode) {
  const { wrap } = lmCanvasEls();
  if (!wrap) return true;
  const { w, h } = lmContentExtent();
  const need = mode === 'fitWidth' || mode === 'auto'
    ? (wrap.clientWidth - 4) / w
    : Math.min((wrap.clientWidth - 4) / w, (wrap.clientHeight - 4) / h);
  return need >= LM_ZOOM_MIN;
}

function lmFitZoom(mode) {
  const { wrap } = lmCanvasEls();
  if (!wrap) return 1;
  const { w, h } = lmContentExtent();
  // The scrollbar the fit is meant to remove still takes width while it is
  // there, so leave a little room or "fit to width" lands one pixel short and
  // keeps it.
  const availW = wrap.clientWidth - 4;
  const availH = wrap.clientHeight - 4;
  if (mode === 'fitWidth') return lmClampZoom(availW / w);
  if (mode === 'auto') return lmClampZoom(Math.min(1, availW / w));
  return lmClampZoom(Math.min(availW / w, availH / h));
}

// A CSS transform does not change layout size, so the wrapper would keep
// scrolling as if nothing had been scaled — zoomed out you would get dead
// space, zoomed in the bottom of the report would be unreachable. Sizing the
// canvas to the scaled extent is what makes the scrollbars tell the truth.
function lmApplyCanvasZoom() {
  const { canvas, sizer, wrap } = lmCanvasEls();
  if (!canvas || !wrap) return;
  const { w, h } = lmContentExtent();
  const z = lmCanvasZoom;

  // The canvas keeps its true size and is scaled; the sizer carries the
  // scaled size as real layout, which is the only thing the scroll container
  // measures. Both are floored at the viewport so a small report still fills
  // the window instead of floating in a corner.
  const canvasW = Math.max(w, wrap.clientWidth / z);
  const canvasH = Math.max(h, wrap.clientHeight / z);

  canvas.style.transformOrigin = 'top left';
  canvas.style.transform = z === 1 ? '' : `scale(${z})`;
  canvas.style.width = canvasW + 'px';
  canvas.style.height = canvasH + 'px';

  if (sizer) {
    sizer.style.width = (canvasW * z) + 'px';
    sizer.style.height = (canvasH * z) + 'px';
  }

  const bar = document.getElementById('lmZoomValue');
  if (bar) bar.textContent = lmZoomLabel();
  const slider = document.getElementById('lmZoomSlider');
  // Guard against writing back to the slider mid-drag, which fights the user's
  // thumb; only sync it when the change came from somewhere else.
  if (slider && document.activeElement !== slider) slider.value = Math.round(lmCanvasZoom * 100);
  const modeEl = document.getElementById('lmZoomMode');
  if (modeEl) {
    modeEl.textContent = lmZoomMode === 'manual' ? '' : lmZoomModeLabel();
    modeEl.style.display = lmZoomMode === 'manual' ? 'none' : '';
  }
}

function lmSetZoom(z, mode) {
  lmCanvasZoom = lmClampZoom(z);
  lmZoomMode = mode || 'manual';
  lmSaveZoomPref();
  lmApplyCanvasZoom();
  if (typeof lmRefreshChrome === 'function') lmRefreshChrome();
}

function lmSetZoomMode(mode) {
  if (mode === 'manual') return lmSetZoom(1, 'manual');
  lmZoomMode = mode;
  lmCanvasZoom = lmFitZoom(mode);
  lmSaveZoomPref();
  lmApplyCanvasZoom();
  if (typeof lmRefreshChrome === 'function') lmRefreshChrome();
}

// A fit mode is a standing promise, so anything that changes either side of
// the equation has to re-honour it. Called after a render and on resize.
function lmReapplyZoom() {
  if (lmZoomMode === 'manual') { lmApplyCanvasZoom(); return; }
  lmCanvasZoom = lmFitZoom(lmZoomMode);
  lmApplyCanvasZoom();
}

function lmZoomStep(dir) {
  const current = lmCanvasZoom;
  const steps = LM_ZOOM_STEPS;
  let next;
  if (dir > 0) next = steps.find(s => s > current + 0.001);
  else next = [...steps].reverse().find(s => s < current - 0.001);
  lmSetZoom(next != null ? next : lmClampZoom(current + dir * 0.1), 'manual');
}

// Kept because the old ribbon entry called it. Cycling is a poor primary
// control — you cannot get to 75% from 150% without four clicks — so the
// ribbon now opens the menu instead, and this only survives for old callers.
function lmCycleCanvasZoom() {
  const i = LM_ZOOM_STEPS.indexOf(lmCanvasZoom);
  lmSetZoom(LM_ZOOM_STEPS[(i + 1) % LM_ZOOM_STEPS.length], 'manual');
}

function lmZoomMenu(anchor) {
  if (typeof closeAnyOpenMenu === 'function') closeAnyOpenMenu();
  const items = [
    ['Auto (fit width, up to 100%)', () => lmSetZoomMode('auto'), lmZoomMode === 'auto'],
    ['Fit to width', () => lmSetZoomMode('fitWidth'), lmZoomMode === 'fitWidth'],
    ['Fit to page', () => lmSetZoomMode('fitPage'), lmZoomMode === 'fitPage'],
    ['Default (100%)', () => lmSetZoom(1, 'manual'), lmZoomMode === 'manual' && lmCanvasZoom === 1],
    null,
    ...LM_ZOOM_STEPS.map(s => [
      Math.round(s * 100) + '%',
      () => lmSetZoom(s, 'manual'),
      lmZoomMode === 'manual' && Math.abs(lmCanvasZoom - s) < 0.001,
    ]),
  ];

  const menu = document.createElement('div');
  menu.className = 'rpt-context-menu lm-zoom-menu';
  const rect = (anchor || document.body).getBoundingClientRect();
  menu.style.left = Math.min(rect.left, window.innerWidth - 190) + 'px';
  // Anchored above when the anchor is near the bottom of the window — the page
  // bar is the natural home for this control and it lives at the bottom.
  const openUp = rect.bottom > window.innerHeight - 280;
  if (openUp) menu.style.bottom = (window.innerHeight - rect.top + 6) + 'px';
  else menu.style.top = (rect.bottom + 6) + 'px';

  items.forEach(entry => {
    if (!entry) {
      const sep = document.createElement('div');
      sep.style.cssText = 'border-top:1px solid var(--border);margin:4px 0;';
      menu.appendChild(sep);
      return;
    }
    const [label, fn, on] = entry;
    const el = document.createElement('div');
    el.className = 'rpt-context-item' + (on ? ' checked' : '');
    el.textContent = (on ? '✓  ' : '     ') + label;
    el.addEventListener('click', () => { fn(); closeAnyOpenMenu(); });
    menu.appendChild(el);
  });

  document.body.appendChild(menu);
  armOutsideClose(menu, anchor);
}

function wireCanvasZoom() {
  const minus = document.getElementById('lmZoomOut');
  const plus = document.getElementById('lmZoomIn');
  const value = document.getElementById('lmZoomValue');
  const mode = document.getElementById('lmZoomMode');
  if (minus) minus.addEventListener('click', () => lmZoomStep(-1));
  if (plus) plus.addEventListener('click', () => lmZoomStep(1));
  if (value) value.addEventListener('click', e => lmZoomMenu(e.currentTarget));
  if (mode) mode.addEventListener('click', e => lmZoomMenu(e.currentTarget));

  const slider = document.getElementById('lmZoomSlider');
  if (slider) {
    slider.addEventListener('input', () => lmSetZoom(Number(slider.value) / 100, 'manual'));
  }

  // Ctrl/⌘ + wheel is the zoom gesture people already have in their fingers.
  // Without preventDefault the browser zooms the whole page instead, which
  // scales the panes too and is not what was asked for.
  const { wrap } = lmCanvasEls();
  if (wrap) {
    wrap.addEventListener('wheel', e => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      lmSetZoom(lmCanvasZoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1), 'manual');
    }, { passive: false });
  }

  // Ctrl+0 / Ctrl+= / Ctrl+- , the same keys every document app uses.
  document.addEventListener('keydown', e => {
    const pivot = document.getElementById('pivotViewWrap');
    if (!pivot || pivot.style.display === 'none') return;
    if (!e.ctrlKey && !e.metaKey) return;
    if (e.key === '0') { e.preventDefault(); lmSetZoom(1, 'manual'); }
    else if (e.key === '=' || e.key === '+') { e.preventDefault(); lmZoomStep(1); }
    else if (e.key === '-' || e.key === '_') { e.preventDefault(); lmZoomStep(-1); }
  });

  window.addEventListener('resize', lmReapplyZoom);
  lmWatchCanvasSize();
  lmReapplyZoom();
}

// The canvas is floored at its container's size, so it has to be re-measured
// whenever that container changes size, whatever changed it. A window resize
// was the only trigger, which missed the common cases: the side panes
// turning into off-screen drawers below 1280px, the sidebar's Collapse
// button, and the Report view being shown after it was laid out hidden. At
// 1024px wide the canvas was measured while the panes still took 573px and
// stayed 265px wide with empty space beside it.
//
// Only a real change in the container's size re-applies, at most once a
// frame. It cannot feed itself: the floor it applies is the container's own
// size, which adds no scrollbar.
let lmLastWrapSize = '';
function lmWatchCanvasSize() {
  const { wrap } = lmCanvasEls();
  if (!wrap || typeof ResizeObserver === 'undefined') return;
  let queued = false;
  new ResizeObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      // A hidden view measures 0x0; nothing to fit until it is shown.
      if (!wrap.clientWidth || !wrap.clientHeight) return;
      const size = `${wrap.clientWidth}x${wrap.clientHeight}`;
      if (size === lmLastWrapSize) return;
      lmLastWrapSize = size;
      lmReapplyZoom();
    });
  }).observe(wrap);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', wireCanvasZoom);
} else {
  wireCanvasZoom();
}
