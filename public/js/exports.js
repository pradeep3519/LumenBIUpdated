// ── Exports ──────────────────────────────────────────────────────────────────
// exportExcel / exportPDF were written for the old single Pivot Builder: they
// look for its `pivotTable-*` table and `.visual-wrap`. The Report canvas and
// Explore have neither, so Export there said "Nothing to export yet" — or,
// worse, quietly exported the hidden Pivot Builder's stale table instead of
// what was on screen. They now route by the workspace that is showing.
function exportExcel() {
  const view = typeof lmCurrentView !== 'undefined' ? lmCurrentView : null;
  if (view === 'report') return exportReportExcel();
  if (view === 'explore' && typeof exploreExportExcel === 'function') return exploreExportExcel();
  if (view === 'data') return exportTableExcel();
  return exportPivotExcel();
}

function exportPivotExcel() {
  if (!exportLibsReady('xlsx')) return;
  const t = document.querySelector('[id^="pivotTable-"]');
  if (!t) { showToast('Nothing to export yet'); return; }
  const wb = XLSX.utils.table_to_book(t, { sheet:'Report' });
  XLSX.writeFile(wb, `pivot_report_${Date.now()}.xlsx`);
  showToast('Excel downloaded', 'ok');
}

async function exportPDF() {
  const view = typeof lmCurrentView !== 'undefined' ? lmCurrentView : null;
  if (view === 'report') return exportReportPDF();
  if (view === 'explore' && typeof exploreExportPDF === 'function') return exploreExportPDF();
  // Table mode: the table IS the report, autoTable reproduces it exactly and
  // cheaply. Chart/Both modes: autoTable can only draw from the underlying
  // <table>, which still exists in the DOM (hidden) even in Chart mode — so
  // exporting there used to silently swap the chart the user is looking at
  // for a plain data table. Route those two modes through the same
  // screenshot + boundary-aware pagination the dashboard export uses instead.
  if (pivotViewMode === 'table') {
    return exportPDFTable();
  }
  return exportPDFVisual();
}

function exportPDFTable() {
  const t = document.querySelector('[id^="pivotTable-"]');
  if (!t) { showToast('Nothing to export yet'); return; }
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ orientation:'landscape', unit:'mm', format:'a4' });
  const rfl = Object.entries(reportFilters).filter(([,v])=>v.size>0).map(([f,v])=>`${f}: ${[...v].join(', ')}`).join(' | ');
  const vfl = Object.entries(visualFilters.main||{}).filter(([,v])=>v.size>0).map(([f,v])=>`${f}: ${[...v].join(', ')}`).join(' | ');
  doc.setFontSize(13); doc.text('Pivot Report', 14, 14);
  doc.setFontSize(8); doc.setTextColor(120);
  let y = 20;
  if (rfl) { doc.text(`Report filter: ${rfl}`, 14, y); y += 5; }
  if (vfl) { doc.text(`Visual filter: ${vfl}`, 14, y); y += 5; }
  doc.text(`Generated: ${new Date().toLocaleString()}`, 14, y);
  doc.autoTable({ html: `#${t.id}`, startY: y + 5, styles:{fontSize:8,cellPadding:2.5}, headStyles:{fillColor:[30,32,53],textColor:[120,127,154]}, alternateRowStyles:{fillColor:[26,29,39]} });
  doc.save(`pivot_report_${Date.now()}.pdf`);
  showToast('PDF downloaded', 'ok');
}

async function exportPDFVisual() {
  const wrap = document.querySelector('.visual-wrap');
  if (!wrap) { showToast('Nothing to export yet'); return; }
  if (typeof html2canvas === 'undefined') { showToast('Export library did not load — check your connection', 'error'); return; }
  showToast('Rendering report…');
  try {
    const CAPTURE_SCALE = 2;
    const bg = getComputedStyle(document.body).backgroundColor || '#0f1117';
    const w = Math.max(wrap.scrollWidth, wrap.clientWidth, wrap.offsetWidth, 1);
    const h = Math.max(wrap.scrollHeight, wrap.clientHeight, wrap.offsetHeight, 1);
    const shot = await html2canvas(wrap, { backgroundColor: exportFixColorValue(bg), scale: CAPTURE_SCALE, logging: false, width: w, height: h, windowWidth: w, windowHeight: h, onclone: exportFixColors });

    const { jsPDF } = window.jspdf;
    const landscape = shot.width >= shot.height;
    const doc = new jsPDF({ orientation: landscape ? 'landscape' : 'portrait', unit: 'mm', format: 'a4' });
    const pw = doc.internal.pageSize.getWidth();
    const ph = doc.internal.pageSize.getHeight();
    const margin = 10;
    const availW = pw - margin * 2;
    const scale = availW / shot.width;

    // The chart and the (hidden-in-Chart-mode) table beneath it are the only
    // two sections worth treating as break candidates — same principle as
    // the dashboard's tile boundaries, just with fewer, coarser sections.
    const wrapTop = wrap.getBoundingClientRect().top;
    const sections = [...wrap.querySelectorAll('.chart-container, .pivot-scroll')].filter(el => el.offsetParent !== null);
    const tileBounds = (sections.length ? sections : [wrap]).map(node => {
      const r = node.getBoundingClientRect();
      return Math.round((r.bottom - wrapTop) * CAPTURE_SCALE);
    });
    const breakStops = [...new Set(tileBounds.concat([shot.height]))].sort((a, b) => a - b);

    const src = document.createElement('canvas');
    const sctx = src.getContext('2d');
    let y = 0, page = 0;
    while (y < shot.height - 1) {
      if (page > 0) doc.addPage();
      doc.setFillColor(15, 17, 23);
      doc.rect(0, 0, pw, ph, 'F');
      const top = margin;
      const usableH = ph - top - margin;

      let cut = breakStops.filter(s => s > y + 1 && s <= y + usableH / scale + 0.5).pop();
      let pageScale = scale;
      if (cut === undefined) {
        cut = breakStops.find(s => s > y + 1) || shot.height;
        pageScale = Math.min(scale, usableH / (cut - y));
      }
      const sliceH = cut - y;
      const wMM = shot.width * pageScale;
      const hMM = sliceH * pageScale;

      src.width = shot.width;
      src.height = Math.max(1, sliceH);
      sctx.fillStyle = '#0f1117';
      sctx.fillRect(0, 0, src.width, src.height);
      sctx.drawImage(shot, 0, y, shot.width, sliceH, 0, 0, shot.width, sliceH);
      doc.addImage(src.toDataURL('image/png'), 'PNG', margin + (availW - wMM) / 2, top, wMM, hMM);

      y = cut;
      page++;
      if (page > 40) break;
    }
    doc.save(`pivot_report_${Date.now()}.pdf`);
    showToast(page > 1 ? `PDF exported (${page} pages)` : 'PDF exported', 'ok');
  } catch (e) {
    showToast('PDF export failed: ' + e.message, 'error');
  }
}

// ── Shared helpers ───────────────────────────────────────────────────────
// The two libraries come from a CDN. On a locked-down network they may never
// load, and the old code then failed with "XLSX is not defined" in the console
// and nothing on screen.
function exportLibsReady(which) {
  if (which === 'xlsx' && typeof XLSX === 'undefined') {
    showToast('The Excel export library did not load. Check the network or proxy, then reload the page.', 'error');
    return false;
  }
  if (which === 'pdf' && (typeof html2canvas === 'undefined' || !window.jspdf)) {
    showToast('The PDF export libraries did not load. Check the network or proxy, then reload the page.', 'error');
    return false;
  }
  return true;
}

const exportStamp = () => {
  const d = new Date(), p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`;
};
const exportSafeName = s => String(s || 'report').replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 80) || 'report';

// Excel sheet names: 31 characters, none of []:*?/\ and unique in the book.
function exportSheetName(wb, want) {
  let base = String(want || 'Sheet').replace(/[\[\]:*?\/\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 28) || 'Sheet';
  let name = base, n = 2;
  while (wb.SheetNames.includes(name)) name = base.slice(0, 26) + ' ' + (n++);
  return name;
}

// Plain-language list of what narrows a visual: report, page and visual
// filters of every kind. Written into the sheet so a number in Excel can be
// traced back to exactly what produced it.
function exportFilterText(v) {
  const parts = [];
  const sets = (obj, scope) => Object.entries(obj || {}).forEach(([f, vals]) => {
    const list = vals instanceof Set ? [...vals] : Array.isArray(vals) ? vals : [];
    if (list.length) parts.push(`${f} in (${list.join(', ')})${scope}`);
  });
  const adv = (obj, scope) => Object.entries(obj || {}).forEach(([f, m]) => {
    if (!m || m.mode !== 'advanced') return;
    const conds = (m.conds || []).filter(c => c.op && (c.val !== '' || /blank/i.test(c.op)));
    if (!conds.length) return;
    if (conds.every(c => c.op === 'is' || c.op === 'eq')) parts.push(`${f} in (${conds.map(c => c.val).join(', ')})${scope}`);
    else parts.push(`${f} ${conds.map(c => c.op + ' ' + c.val).join(m.join === 'or' ? ' or ' : ' and ')}${scope}`);
  });
  sets(typeof reportFilters !== 'undefined' ? reportFilters : null, ' [report]');
  adv(typeof reportAdvFilters !== 'undefined' ? reportAdvFilters : null, ' [report]');
  const page = typeof currentPage === 'function' ? currentPage() : null;
  if (page) { sets(page.pageFilters, ' [page]'); adv(page.advFilters, ' [page]'); }
  if (v) { sets(v.filters, ''); adv(v.advFilters, ''); }
  if (typeof reportSlicerSelection !== 'undefined' && reportSlicerSelection.field && reportSlicerSelection.values.size) {
    parts.push(`${reportSlicerSelection.field} in (${[...reportSlicerSelection.values].join(', ')}) [slicer]`);
  }
  return parts.length ? parts.join('; ') : 'none';
}

const exportNum = x => (x === null || x === undefined || x === '' || isNaN(Number(x)) ? x : Number(x));

// ── Report: Excel ────────────────────────────────────────────────────────
// One sheet per visual on the current page, holding the figures that visual
// is showing (captured at render time in renderVisualFromRows), as real
// numbers rather than formatted text so they can be summed and charted.
function exportReportExcel() {
  if (!exportLibsReady('xlsx')) return;
  const page = typeof currentPage === 'function' ? currentPage() : null;
  if (!page || !page.visuals.length) { showToast('This page has no visuals to export', 'info'); return; }
  const store = window.reportVisualData || {};
  const wb = XLSX.utils.book_new();
  const reportName = (typeof currentReportName !== 'undefined' && currentReportName) || 'Untitled report';
  const summary = [
    ['Report', reportName], ['Page', page.name], ['Exported', new Date().toLocaleString()], [],
    ['Sheet', 'Visual', 'Type', 'Source table', 'Filters'],
  ];
  let exported = 0;
  const skipped = [];
  page.visuals.slice().sort((a, b) => (a.y - b.y) || (a.x - b.x)).forEach(v => {
    const title = v.title || v.type;
    const holder = document.getElementById('rptVisualBody-' + v.id);
    let ws = null;
    if (v.type === 'matrix') {
      const t = holder && holder.querySelector('table');
      if (t) ws = XLSX.utils.table_to_sheet(t, { raw: false });
    } else if (store[v.id]) {
      const d = store[v.id];
      const head = [(v.rows || []).join(' / ') || 'Category', ...d.datasets.map(x => x.label)];
      const body = d.labels.map((l, i) => [l, ...d.datasets.map(x => exportNum(x.data[i]))]);
      if (v.type === 'card' || v.type === 'kpi') {
        ws = XLSX.utils.aoa_to_sheet([[title], [], ['Measure', 'Value'], ...d.datasets.map(x => [x.label, exportNum(x.data[0])])]);
      } else {
        // A Total row only where adding the rows up IS the total, matching
        // what the table visual itself shows.
        const additive = (v.values || []).map(f => f && (f.agg === 'sum' || f.agg === 'count'));
        const rows = [[title], ['Filters: ' + exportFilterText(v)], [], head, ...body];
        if (body.length > 1 && !(v.cols || []).length && additive.some(Boolean)) {
          rows.push(['Total', ...d.datasets.map((x, i) => additive[i] ? x.data.reduce((a, n) => a + (Number(n) || 0), 0) : '')]);
        }
        ws = XLSX.utils.aoa_to_sheet(rows);
        ws['!cols'] = head.map((h, i) => ({ wch: i === 0 ? Math.min(40, Math.max(12, ...body.map(r => String(r[0]).length))) : 16 }));
      }
    }
    if (!ws) { skipped.push(title); return; }
    const name = exportSheetName(wb, title);
    XLSX.utils.book_append_sheet(wb, ws, name);
    summary.push([name, title, v.type, (typeof lmTableLabel === 'function' ? lmTableLabel(v.tableKey) : v.tableKey) || '', exportFilterText(v)]);
    exported++;
  });
  if (!exported) { showToast('None of the visuals on this page have data to export yet', 'info'); return; }
  if (skipped.length) summary.push([], ['Not exported (no data shown):', skipped.join(', ')]);
  const sws = XLSX.utils.aoa_to_sheet(summary);
  sws['!cols'] = [{ wch: 22 }, { wch: 34 }, { wch: 10 }, { wch: 18 }, { wch: 60 }];
  XLSX.utils.book_append_sheet(wb, sws, exportSheetName(wb, 'Summary'));
  // Summary first.
  wb.SheetNames.unshift(wb.SheetNames.pop());
  XLSX.writeFile(wb, `${exportSafeName(reportName)} - ${exportSafeName(page.name)} ${exportStamp()}.xlsx`);
  showToast(`Exported ${exported} visual${exported === 1 ? '' : 's'} to Excel`, 'ok');
}

// ── Data workspace: the table as loaded ──────────────────────────────────
function exportTableExcel() {
  if (!exportLibsReady('xlsx')) return;
  const rows = typeof rawData !== 'undefined' ? rawData : [];
  if (!rows.length) { showToast('No rows loaded to export', 'info'); return; }
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Data');
  const name = typeof lmTableLabel === 'function' ? lmTableLabel(currentTable) : 'table';
  XLSX.writeFile(wb, `${exportSafeName(name)} ${exportStamp()}.xlsx`);
  showToast(`Exported ${rows.length.toLocaleString()} rows`, 'ok');
}

// ── Colours html2canvas can read ─────────────────────────────────────────
// THIS is why every PDF export failed: the design tokens are oklch() and the
// stylesheet uses color-mix(), and html2canvas 1.4.1 — the last release —
// throws "Attempting to parse an unsupported color function" on either. The
// fix is not to change the tokens: in the throwaway clone html2canvas renders,
// every colour property that uses a modern colour function is rewritten to the
// rgba() the browser itself resolves it to. The browser does the colour maths
// (by painting one pixel), so the PDF matches the screen exactly.
const EXPORT_COLOR_FN = /\b(oklch|oklab|lch|lab|color-mix|color|hwb)\(/i;
const EXPORT_COLOR_PROPS = ['color', 'background-color', 'border-top-color', 'border-right-color', 'border-bottom-color',
  'border-left-color', 'outline-color', 'text-decoration-color', 'column-rule-color', 'row-rule-color', 'caret-color',
  'text-emphasis-color', '-webkit-text-fill-color', '-webkit-text-stroke-color', 'fill', 'stroke', 'stop-color',
  'box-shadow', 'text-shadow', 'background-image'];
let exportProbeCtx = null;
const exportColorCache = new Map();

function exportResolveColor(css) {
  if (exportColorCache.has(css)) return exportColorCache.get(css);
  if (!exportProbeCtx) {
    const c = document.createElement('canvas'); c.width = c.height = 1;
    exportProbeCtx = c.getContext('2d', { willReadFrequently: true });
  }
  const ctx = exportProbeCtx;
  ctx.clearRect(0, 0, 1, 1);
  ctx.fillStyle = '#000';
  ctx.fillStyle = css;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
  const out = `rgba(${r}, ${g}, ${b}, ${Math.round(a / 255 * 1000) / 1000})`;
  exportColorCache.set(css, out);
  return out;
}

// Replaces each modern colour function in a value — including nested ones
// like color-mix(in oklab, oklch(…) 20%, transparent) — with plain rgba().
function exportFixColorValue(val) {
  let out = '', i = 0;
  while (i < val.length) {
    const rest = val.slice(i);
    const m = /\b(oklch|oklab|lch|lab|color-mix|color|hwb)\(/i.exec(rest);
    if (!m) { out += rest; break; }
    out += rest.slice(0, m.index);
    let j = i + m.index + m[0].length, depth = 1;
    while (j < val.length && depth) { if (val[j] === '(') depth++; else if (val[j] === ')') depth--; j++; }
    out += exportResolveColor(val.slice(i + m.index, j));
    i = j;
  }
  return out;
}

function exportFixColors(clonedDoc) {
  const win = clonedDoc.defaultView;
  clonedDoc.querySelectorAll('*').forEach(el => {
    const cs = win.getComputedStyle(el);
    EXPORT_COLOR_PROPS.forEach(prop => {
      const v = cs.getPropertyValue(prop);
      if (v && EXPORT_COLOR_FN.test(v)) el.style.setProperty(prop, exportFixColorValue(v), 'important');
    });
    // SVG presentation attributes (the chart engine writes theme colours into them).
    ['fill', 'stroke', 'stop-color'].forEach(attr => {
      const v = el.getAttribute && el.getAttribute(attr);
      if (v && EXPORT_COLOR_FN.test(v)) el.setAttribute(attr, exportFixColorValue(v));
    });
  });
}

// ── Screenshot to PDF, shared by Report and Explore ──────────────────────
// html2canvas draws the live DOM. Two things have to be switched off first or
// the picture is wrong: entrance animations (a chart caught mid-reveal is
// half drawn) and the editing chrome (grid, handles, selection outlines).
async function exportCapture(el, opts) {
  const o = opts || {};
  document.body.classList.add('lm-exporting');
  try {
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const bg = getComputedStyle(document.body).backgroundColor || '#ffffff';
    return await html2canvas(el, {
      backgroundColor: exportFixColorValue(o.background || bg), scale: 2, logging: false, useCORS: true,
      onclone: exportFixColors,
      width: o.width, height: o.height, windowWidth: Math.max(o.width || 0, document.documentElement.clientWidth),
      windowHeight: Math.max(o.height || 0, document.documentElement.clientHeight),
    });
  } finally {
    document.body.classList.remove('lm-exporting');
  }
}

function exportPdfPage(doc, shot, heading, first) {
  if (!first) doc.addPage();
  const pw = doc.internal.pageSize.getWidth(), ph = doc.internal.pageSize.getHeight();
  const m = 10, top = heading ? 18 : m;
  if (heading) {
    doc.setFontSize(12); doc.setTextColor(30); doc.text(heading.title, m, 11);
    doc.setFontSize(8); doc.setTextColor(120); doc.text(heading.sub, pw - m, 11, { align: 'right' });
  }
  const availW = pw - 2 * m, availH = ph - top - m;
  const k = Math.min(availW / shot.width, availH / shot.height);
  // JPEG at high quality: a PNG of a full report page at 2x came to ~18 MB,
  // too big to email; this is under 1 MB and indistinguishable on paper.
  doc.addImage(shot.toDataURL('image/jpeg', 0.92), 'JPEG', m + (availW - shot.width * k) / 2, top, shot.width * k, shot.height * k, undefined, 'FAST');
}

// ── Report: PDF ──────────────────────────────────────────────────────────
// Every visible page of the report, one PDF page each, drawn the way it looks
// in View mode — not the old Pivot Builder table the previous export reached for.
async function exportReportPDF() {
  if (!exportLibsReady('pdf')) return;
  const pages = (typeof reportPages !== 'undefined' ? reportPages : []).filter(p => !p.hidden && p.visuals.length);
  if (!pages.length) { showToast('There are no visuals to export', 'info'); return; }
  const canvas = document.getElementById('reportCanvas');
  if (!canvas) return;
  const startPage = currentPageId;
  const wasEdit = typeof reportEditMode !== 'undefined' ? reportEditMode : true;
  const savedSel = typeof selectedVisualIds !== 'undefined' ? selectedVisualIds.slice() : [];
  const reportName = (typeof currentReportName !== 'undefined' && currentReportName) || 'Untitled report';
  showToast(pages.length > 1 ? `Rendering ${pages.length} pages…` : 'Rendering report…', 'info');

  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const savedTransform = canvas.style.transform;
  try {
    if (typeof selectedVisualIds !== 'undefined') selectedVisualIds = [];
    if (wasEdit && typeof setReportMode === 'function') setReportMode('view');
    for (let i = 0; i < pages.length; i++) {
      const p = pages[i];
      if (currentPageId !== p.id) { currentPageId = p.id; renderReportCanvas(); if (typeof renderPagesList === 'function') renderPagesList(); }
      // Visuals that ask SQL Server to aggregate draw a spinner first; wait
      // until every visual on the page has drawn something real.
      for (let t = 0; t < 40; t++) {
        const busy = canvas.querySelector('.rpt-visual-body .spinner');
        if (!busy) break;
        await new Promise(r => setTimeout(r, 250));
      }
      canvas.style.transform = '';     // capture at 100%, whatever the zoom
      const w = Math.max(...p.visuals.map(v => v.x + v.w)) + 16;
      const h = Math.max(...p.visuals.map(v => v.y + v.h)) + 16;
      const shot = await exportCapture(canvas, { width: w, height: h });
      canvas.style.transform = savedTransform;
      exportPdfPage(doc, shot, { title: `${reportName} — ${p.name}`, sub: `Page ${i + 1} of ${pages.length} · ${new Date().toLocaleString()}` }, i === 0);
    }
    doc.save(`${exportSafeName(reportName)} ${exportStamp()}.pdf`);
    showToast(pages.length > 1 ? `PDF exported (${pages.length} pages)` : 'PDF exported', 'ok');
  } catch (e) {
    console.error('[export] report PDF', e);
    showToast('PDF export failed: ' + e.message, 'error');
  } finally {
    canvas.style.transform = savedTransform;
    if (currentPageId !== startPage) { currentPageId = startPage; renderReportCanvas(); if (typeof renderPagesList === 'function') renderPagesList(); }
    if (wasEdit && typeof setReportMode === 'function') setReportMode('edit');
    if (typeof selectedVisualIds !== 'undefined') { selectedVisualIds = savedSel; }
    if (typeof lmReapplyZoom === 'function') lmReapplyZoom();
  }
}

// ── Toast ─────────────────────────────────────────────────────────────────────
/**
 * A transient message.
 *
 * @param {string} msg
 * @param {string} [tone]  'ok' | 'warn' | 'error' | 'info'.
 *
 * Toasts used to carry their own \u2705 / \u26a0\ufe0f prefix and, for failures,
 * a hardcoded hex border colour that ignored the design tokens. Now the tone
 * picks both the icon and the colour, so every toast raised from anywhere in
 * the app looks the same and matches the theme. A raw colour string is still
 * accepted and treated as an error, so any call site missed here degrades to
 * something sensible rather than breaking.
 */
const TOAST_TONES = { ok: 'check-circle', warn: 'alert-triangle', error: 'x-circle', info: 'info' };

function showToast(msg, tone) {
  let kind = 'info';
  if (tone && TOAST_TONES[tone]) kind = tone;
  else if (tone) kind = 'error';

  let text = String(msg == null ? '' : msg);
  const leading = text.match(/^\s*(\u2705|\u26a0\ufe0f?|\u2139\ufe0f?)\s*/);
  if (leading) {
    text = text.slice(leading[0].length);
    if (!tone) kind = leading[1].charAt(0) === '\u2705' ? 'ok' : 'warn';
  }

  const t = document.createElement('div');
  t.className = 'toast t-' + kind;
  t.setAttribute('role', kind === 'error' || kind === 'warn' ? 'alert' : 'status');
  t.innerHTML = (typeof icon === 'function' ? icon(TOAST_TONES[kind]) : '');
  const span = document.createElement('span');
  span.textContent = text;
  t.appendChild(span);
  toastStack().appendChild(t);
  // Errors stay longer: they are the ones worth reading twice, and usually
  // the ones that appear while you are looking somewhere else.
  setTimeout(() => t.remove(), kind === 'error' ? 6000 : 3200);
}

// One container, created on first use. Without it every toast is absolutely
// positioned in the same corner and they stack on top of one another.
function toastStack() {
  let stack = document.getElementById('toastStack');
  if (!stack) {
    stack = document.createElement('div');
    stack.id = 'toastStack';
    stack.className = 'toast-stack';
    stack.setAttribute('aria-live', 'polite');
    document.body.appendChild(stack);
  }
  return stack;
}

