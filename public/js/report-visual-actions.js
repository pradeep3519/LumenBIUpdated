/* ===========================================================================
   public/js/report-visual-actions.js — the buttons on a visual's header.

   Hovering, selecting or tabbing into a visual shows a small toolbar:
     Focus      enlarge it over the canvas (Esc or Back to return)
     Show data  the numbers it shows, with a tab for the underlying rows
     Sort       largest / smallest first, A to Z, Z to A, or data order
     Export     CSV of what it shows, or of the underlying rows
     More       the existing menu (authors only)
   Readers get the same toolbar in the report viewer, minus More.

   Sorting: an author's choice is saved with the visual (v.sort). In view
   mode (Preview and the Overview viewer) a sort is the reader's own and is
   kept off the report (vaViewSort), so reading never creates unsaved work.
   =========================================================================== */

const VA_SORTABLE = new Set(['bar', 'column', 'stackedBar', 'stackedColumn', 'clusteredBar', 'clusteredColumn',
  'hbar', 'line', 'area', 'pie', 'donut', 'doughnut', 'table', 'kpi', 'combo', 'ribbon', 'treemap', 'funnel', 'waterfall', 'radar', 'polarArea']);
const VA_NO_TOOLBAR = new Set(['slicer', 'text', 'textbox', 'image', 'shape', 'button']);
const vaViewSort = {};   // visual id -> sort, view mode only, never saved

const VA_SORTS = [
  { key: 'value-desc', label: 'Largest first', sort: { by: 'value', dir: 'desc' } },
  { key: 'value-asc',  label: 'Smallest first', sort: { by: 'value', dir: 'asc' } },
  { key: 'label-asc',  label: 'A to Z',        sort: { by: 'label', dir: 'asc' } },
  { key: 'label-desc', label: 'Z to A',        sort: { by: 'label', dir: 'desc' } },
  { key: 'none',       label: 'Data order',    sort: null },
];
const vaSortKey = s => (s ? `${s.by}-${s.dir}` : 'none');

function vaInViewMode() { return typeof reportEditMode !== 'undefined' && !reportEditMode; }

function vaEffectiveSort(v) {
  if (vaInViewMode() && Object.prototype.hasOwnProperty.call(vaViewSort, v.id)) return vaViewSort[v.id];
  return v.sort || null;
}

function vaCanSort(v) { return VA_SORTABLE.has(v.type) && (v.rows || []).length > 0; }

function setVisualSort(v, sort) {
  if (vaInViewMode()) vaViewSort[v.id] = sort;
  else v.sort = sort;
  renderOneVisual(v);
  vaRefreshHeader(v);
}

// Reorders a {labels, datasets} result in place. Value sorts use the total
// across series, so a stacked bar ranks by its whole height. Any per-point
// array on a dataset (colours, for instance) moves with its point.
function applyVisualSort(v, chartData) {
  const s = vaEffectiveSort(v);
  if (!s || !chartData || !Array.isArray(chartData.labels) || chartData.labels.length < 2 || !vaCanSort(v)) return chartData;
  const n = chartData.labels.length;
  const total = i => chartData.datasets.reduce((acc, d) => {
    const x = Number(Array.isArray(d.data) ? d.data[i] : 0);
    return acc + (Number.isFinite(x) ? x : 0);
  }, 0);
  const idx = [...Array(n).keys()];
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  idx.sort((a, b) => {
    const c = s.by === 'label' ? collator.compare(String(chartData.labels[a]), String(chartData.labels[b])) : total(a) - total(b);
    return (s.dir === 'desc' ? -c : c) || a - b;
  });
  const reorder = arr => idx.map(i => arr[i]);
  chartData.labels = reorder(chartData.labels);
  chartData.datasets.forEach(d => {
    Object.keys(d).forEach(k => { if (Array.isArray(d[k]) && d[k].length === n) d[k] = reorder(d[k]); });
  });
  return chartData;
}

// ── The toolbar ───────────────────────────────────────────────────────────
function vaButton(act, ic, label) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'rpt-va-btn';
  b.dataset.act = act;
  b.title = label;
  b.setAttribute('aria-label', label);
  b.innerHTML = typeof icon === 'function' ? icon(ic) : label;
  b.addEventListener('mousedown', e => e.stopPropagation());
  return b;
}

function buildVisualActions(v) {
  const bar = document.createElement('div');
  bar.className = 'rpt-va';
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', 'Visual actions');
  if (VA_NO_TOOLBAR.has(v.type)) return bar;

  const isFocused = vaFocusedId === v.id;
  bar.appendChild(vaButton('focus', isFocused ? 'minimize' : 'maximize', isFocused ? 'Back to report (Esc)' : 'Focus: enlarge this visual'));
  bar.appendChild(vaButton('data', 'table', 'Show the data behind this visual'));
  if (vaCanSort(v)) {
    const sb = vaButton('sort', 'sort', 'Sort');
    const cur = vaEffectiveSort(v);
    if (cur) { sb.classList.add('on'); sb.title = 'Sort: ' + (VA_SORTS.find(x => x.key === vaSortKey(cur)) || {}).label; }
    bar.appendChild(sb);
  }
  bar.appendChild(vaButton('export', 'download', 'Export'));
  if (!vaInViewMode()) bar.appendChild(vaButton('more', 'more', 'More options'));

  bar.addEventListener('click', e => {
    const b = e.target.closest('.rpt-va-btn');
    if (!b) return;
    e.stopPropagation();
    const act = b.dataset.act;
    if (act === 'focus') focusVisual(v.id);
    else if (act === 'data') showVisualData(v.id);
    else if (act === 'sort') vaSortMenu(v, b);
    else if (act === 'export') vaExportMenu(v, b);
    else if (act === 'more') openVisualContextMenu(v.id, b);
  });
  return bar;
}

function vaRefreshHeader(v) {
  document.querySelectorAll(`.rpt-visual[data-id="${v.id}"] .rpt-va, .rpt-focus-overlay[data-id="${v.id}"] .rpt-va`).forEach(old => {
    old.replaceWith(buildVisualActions(v));
  });
}

// A small menu of choices, the same look as the visual's ⋮ menu.
function vaMenu(anchor, items) {
  closeAnyOpenMenu();
  const menu = document.createElement('div');
  menu.className = 'rpt-context-menu rpt-va-menu';
  menu.setAttribute('role', 'menu');
  items.forEach(it => {
    if (it.heading) {
      const h = document.createElement('div');
      h.className = 'rpt-va-menu-head';
      h.textContent = it.heading;
      menu.appendChild(h);
      return;
    }
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'rpt-context-item' + (it.checked ? ' checked' : '');
    row.setAttribute('role', 'menuitemradio');
    row.setAttribute('aria-checked', it.checked ? 'true' : 'false');
    row.innerHTML = `<span class="rpt-va-check">${it.checked && typeof icon === 'function' ? icon('check') : ''}</span>${escHtml(it.label)}`;
    row.addEventListener('click', () => { closeAnyOpenMenu(); it.run(); });
    menu.appendChild(row);
  });
  document.body.appendChild(menu);
  positionPopup(menu, anchor, 190);
  armOutsideClose(menu, anchor);
  const first = menu.querySelector('.checked') || menu.querySelector('button');
  if (first) first.focus();
  menu.addEventListener('keydown', e => {
    const btns = [...menu.querySelectorAll('button')];
    const i = btns.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); btns[(i + 1) % btns.length].focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); btns[(i - 1 + btns.length) % btns.length].focus(); }
    else if (e.key === 'Escape') { e.preventDefault(); closeAnyOpenMenu(); anchor.focus(); }
  });
  return menu;
}

function vaSortMenu(v, anchor) {
  const cur = vaSortKey(vaEffectiveSort(v));
  vaMenu(anchor, [{ heading: vaInViewMode() ? 'Sort (just for you)' : 'Sort' }].concat(
    VA_SORTS.map(o => ({ label: o.label, checked: o.key === cur, run: () => setVisualSort(v, o.sort) }))));
}

function vaExportMenu(v, anchor) {
  vaMenu(anchor, [
    { label: 'CSV: the numbers shown', run: () => vaExportShown(v) },
    { label: 'CSV: the underlying rows', run: () => exportVisualCSV(v.id) },
  ]);
}

// ── Show data ─────────────────────────────────────────────────────────────
// The summarized numbers are exactly what the visual drew (recorded by
// renderVisualFromRows in reportVisualData, after sorting), so this view can
// never disagree with the chart.
function vaShownRows(v) {
  const d = (window.reportVisualData || {})[v.id];
  if (!d || !d.labels) return [];
  const cat = (v.rows || []).join(' / ') || 'Category';
  return d.labels.map((label, i) => {
    const r = { [cat]: label };
    d.datasets.forEach(ds => { r[ds.label || 'Value'] = ds.data[i]; });
    return r;
  });
}

function showVisualData(id) {
  const v = findVisual(id);
  if (!v) return;
  const source = tileSourceRows(v);
  const shown = vaShownRows(v);
  const underlying = source.ready ? applyReportScopedFilters(source.rows, v) : null;
  const tabs = [];
  if (shown.length) tabs.push({ label: 'Shown in the visual', rows: shown });
  tabs.push({ label: 'Underlying rows', rows: underlying ? underlying.slice(0, 500) : [], total: underlying ? underlying.length : 0,
    note: underlying ? null : 'Data is still loading.' });
  showRowsOverlay(tabs[0].rows, v.title || v.type, { tabs });
}

function vaCsv(rows) {
  if (!rows.length) return '';
  const cols = Object.keys(rows[0]);
  const cell = x => { const s = x == null ? '' : String(x); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  return [cols.map(cell).join(',')].concat(rows.map(r => cols.map(c => cell(r[c])).join(','))).join('\n');
}

function vaExportShown(v) {
  const rows = vaShownRows(v);
  if (!rows.length) { showToast('Nothing to export yet', 'warn'); return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([vaCsv(rows)], { type: 'text/csv' }));
  a.download = (v.title || v.type).replace(/[^a-z0-9]+/gi, '_') + '_summary.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ── Focus ─────────────────────────────────────────────────────────────────
// The visual is drawn again, large, in an overlay over the canvas area. The
// overlay takes over the visual's body id while it is open, so every repaint
// (a filter, a slicer, a sort) lands in the enlarged copy and stays in step.
// Not a CSS position change on the frame: the canvas is scaled by the zoom,
// and a fixed element inside a transformed parent is placed relative to it.
let vaFocusedId = null;

function focusVisual(id) {
  if (vaFocusedId) { const was = vaFocusedId; vaExitFocus(); if (was === id) return; }
  const v = findVisual(id);
  const frameBody = document.getElementById('rptVisualBody-' + id);
  const wrap = document.querySelector('#pivotViewWrap .rpt-canvas-wrap') || document.getElementById('reportCanvas');
  if (!v || !frameBody || !wrap) return;
  vaFocusedId = id;
  frameBody.id = 'rptVisualBody-' + id + '-parked';

  const r = wrap.getBoundingClientRect();
  const ov = document.createElement('div');
  ov.className = 'rpt-focus-overlay';
  ov.dataset.id = id;
  ov.setAttribute('role', 'dialog');
  ov.setAttribute('aria-label', (v.title || v.type) + ', focused');
  Object.assign(ov.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
  const frame = document.createElement('div');
  frame.className = 'rpt-visual rpt-focus-frame';
  frame.dataset.type = v.type;
  frame.dataset.id = id;
  const head = document.createElement('div');
  head.className = 'rpt-visual-head';
  const back = document.createElement('button');
  back.type = 'button';
  back.className = 'lm-btn ghost rpt-focus-back';
  back.innerHTML = (typeof icon === 'function' ? '<span class="ov-back-ic">' + icon('arrow-right') + '</span>' : '') + 'Back to report';
  back.addEventListener('click', vaExitFocus);
  const title = document.createElement('span');
  title.className = 'rpt-visual-title';
  title.textContent = v.title || v.type;
  head.append(back, title, buildVisualActions(v));
  const body = document.createElement('div');
  body.className = 'rpt-visual-body';
  body.id = 'rptVisualBody-' + id;
  frame.append(head, body);
  ov.appendChild(frame);
  // Same fonts as the canvas (report theme font).
  const canvas = document.getElementById('reportCanvas');
  if (canvas) ['--font-sans', '--font-display'].forEach(t => { const val = canvas.style.getPropertyValue(t); if (val) ov.style.setProperty(t, val); });
  if (v.font && typeof lmFontStack === 'function') ['--font-sans', '--font-display'].forEach(t => ov.style.setProperty(t, lmFontStack(v.font)));
  document.body.appendChild(ov);
  renderOneVisual(v);
  document.addEventListener('keydown', vaFocusKey);
  window.addEventListener('resize', vaFocusResize);
  back.focus();
}

function vaExitFocus() {
  if (!vaFocusedId) return;
  const id = vaFocusedId;
  vaFocusedId = null;
  document.querySelectorAll('.rpt-focus-overlay').forEach(o => o.remove());
  const parked = document.getElementById('rptVisualBody-' + id + '-parked');
  if (parked) parked.id = 'rptVisualBody-' + id;
  document.removeEventListener('keydown', vaFocusKey);
  window.removeEventListener('resize', vaFocusResize);
  const v = findVisual(id);
  if (v) { renderOneVisual(v); vaRefreshHeader(v); }
  const btn = document.querySelector(`.rpt-visual[data-id="${id}"] .rpt-va-btn[data-act="focus"]`);
  if (btn) btn.focus();
}

function vaFocusKey(e) {
  if (e.key === 'Escape' && !document.querySelector('.rpt-context-menu, .dt-overlay')) { e.preventDefault(); vaExitFocus(); }
}

let vaResizeTimer = null;
function vaFocusResize() {
  clearTimeout(vaResizeTimer);
  vaResizeTimer = setTimeout(() => {
    const ov = document.querySelector('.rpt-focus-overlay');
    const wrap = document.querySelector('#pivotViewWrap .rpt-canvas-wrap');
    if (!ov || !wrap) return;
    const r = wrap.getBoundingClientRect();
    Object.assign(ov.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
    const v = findVisual(vaFocusedId);
    if (v) renderOneVisual(v);
  }, 150);
}
