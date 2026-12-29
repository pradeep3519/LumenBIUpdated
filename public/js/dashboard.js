// ── Branding + dashboard export ───────────────────────────────────────────
// The logo is inlined as base64 so exports work with no network and no extra
// file to keep alongside the app. Replace REPORT_LOGO to rebrand.
const REPORT_LOGO = 'data:image/png;base64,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';
let reportBrand = { show: true, title: 'Dashboard', subtitle: '' };

// Screenshots the dashboard exactly as rendered, so exported colours, fonts and
// gradients match the screen. jsPDF's autoTable redraws from scratch and cannot
// reproduce a chart, which is why this path exists.
async function captureDashboard(scale) {
  const el = document.getElementById('dashCanvas');
  if (!el || !dashTiles.length) { showToast('Add a visual first'); return null; }
  if (typeof html2canvas === 'undefined') { showToast('Export library did not load \u2014 check your connection', 'error'); return null; }
  // Read the real page background so the capture is not transparent.
  const bg = getComputedStyle(document.body).backgroundColor || '#0f1117';
  // Capture the whole canvas including anything scrolled out of view, otherwise
  // tall dashboards export with the bottom missing. Take the largest of the
  // available measurements: scrollHeight can read low (or zero) depending on
  // how the element is laid out, and a short capture silently loses content.
  const w = Math.max(el.scrollWidth, el.clientWidth, el.offsetWidth, 1);
  const h = Math.max(el.scrollHeight, el.clientHeight, el.offsetHeight, 1);
  return html2canvas(el, {
    backgroundColor: bg,
    scale: scale || 2,              // 2x keeps text crisp in the PDF
    logging: false,
    useCORS: true,
    width: w,
    height: h,
    windowWidth: w,
    windowHeight: h,
    scrollX: 0,
    scrollY: 0,
  });
}

// Bounded: an image that never fires onload would otherwise hang the export
// with no error and no file, which is worse than exporting without the logo.
function loadImage(src, timeoutMs) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    let done = false;
    const finish = (fn, arg) => { if (!done) { done = true; clearTimeout(timer); fn(arg); } };
    const timer = setTimeout(() => finish(reject, new Error('image load timed out')), timeoutMs || 3000);
    img.onload = () => finish(resolve, img);
    img.onerror = () => finish(reject, new Error('image failed to load'));
    img.src = src;
  });
}

async function exportDashboardPDF() {
  showToast('Rendering dashboard\u2026');
  try {
    const shot = await captureDashboard(2);
    if (!shot) return;
    const { jsPDF } = window.jspdf;
    const landscape = shot.width >= shot.height;
    const doc = new jsPDF({ orientation: landscape ? 'landscape' : 'portrait', unit: 'mm', format: 'a4' });
    const pw = doc.internal.pageSize.getWidth();
    const ph = doc.internal.pageSize.getHeight();
    const margin = 10;

    // Header height is reserved on page 1 only; later pages use the full height.
    let headerH = 0;
    let logoDataUrl = null;
    if (reportBrand.show) {
      try { await loadImage(REPORT_LOGO); logoDataUrl = REPORT_LOGO; headerH = 24; }
      catch (e) { headerH = 14; }   // a missing logo must not block the export
    }

    const availW = pw - margin * 2;
    // Scale to fit the width, then slice vertically across as many pages as
    // needed. Squashing the whole capture onto one page was what made tall
    // dashboards unreadable, and cropping it lost content outright.
    const scale = availW / shot.width;
    const fullH = shot.height * scale;

    const CAPTURE_SCALE = 2;                       // must match captureDashboard(2)
    const dashEl = document.getElementById('dashCanvas');
    const canvasTop = dashEl.getBoundingClientRect().top;

    // Tile bounds in capture pixels. Page breaks may only fall on these edges,
    // otherwise a chart is cut in half.
    const tileBounds = [...dashEl.children].map(node => {
      const r = node.getBoundingClientRect();
      return {
        top:    Math.round((r.top    - canvasTop + dashEl.scrollTop) * CAPTURE_SCALE),
        bottom: Math.round((r.bottom - canvasTop + dashEl.scrollTop) * CAPTURE_SCALE),
      };
    });
    const breakStops = [...new Set(tileBounds.map(t => t.bottom).concat([shot.height]))]
      .sort((a, b) => a - b);

    const paintPage = (isFirst) => {
      doc.setFillColor(15, 17, 23);
      doc.rect(0, 0, pw, ph, 'F');
      if (!isFirst || !reportBrand.show) return 0;
      if (logoDataUrl) {
        const lh = 11, lw = lh * 0.9;
        doc.addImage(logoDataUrl, 'PNG', margin, 8, lw, lh);
        doc.setTextColor(232, 234, 240); doc.setFontSize(14);
        doc.text(reportBrand.title || 'Dashboard', margin + lw + 5, 14);
        doc.setTextColor(122, 127, 154); doc.setFontSize(8);
        doc.text(reportBrand.subtitle || new Date().toLocaleString(), margin + lw + 5, 19.5);
      } else {
        doc.setTextColor(232, 234, 240); doc.setFontSize(14);
        doc.text(reportBrand.title || 'Dashboard', margin, 14);
      }
      return headerH;
    };

    const src = document.createElement('canvas');
    const sctx = src.getContext('2d');

    let y = 0, page = 0;
    while (y < shot.height - 1) {
      if (page > 0) doc.addPage();
      const top = paintPage(page === 0) + margin;
      const usableH = ph - top - margin;                       // mm

      // Largest tile edge that still fits on this page at natural scale.
      let cut = breakStops.filter(s => s > y + 1 && s <= y + usableH / scale + 0.5).pop();
      let pageScale = scale;
      if (cut === undefined) {
        // A single tile is taller than a whole page: give it its own page and
        // scale it down, rather than slicing it.
        cut = breakStops.find(s => s > y + 1);
        if (cut === undefined) cut = shot.height;
        pageScale = Math.min(scale, usableH / (cut - y));
      }

      const sliceH = cut - y;
      const wMM = shot.width * pageScale;
      const hMM = sliceH * pageScale;

      src.width  = shot.width;
      src.height = Math.max(1, sliceH);
      sctx.fillStyle = '#0f1117';
      sctx.fillRect(0, 0, src.width, src.height);
      sctx.drawImage(shot, 0, y, shot.width, sliceH, 0, 0, shot.width, sliceH);

      doc.addImage(src.toDataURL('image/png'), 'PNG',
        margin + (availW - wMM) / 2, top, wMM, hMM);

      y = cut;
      page++;
      if (page > 40) break;
    }

    if (page > 1) {
      // Page numbers only matter once there is more than one page.
      for (let i = 1; i <= page; i++) {
        doc.setPage(i);
        doc.setTextColor(122, 127, 154); doc.setFontSize(8);
        doc.text(`${i} / ${page}`, pw - margin, ph - 4, { align: 'right' });
      }
    }

    doc.save(`dashboard_${Date.now()}.pdf`);
    showToast(page > 1 ? `PDF exported (${page} pages)` : 'PDF exported', 'ok');
  } catch (e) {
    showErrorBanner('Dashboard export failed: ' + e.message);
  }
}

async function exportDashboardPNG() {
  try {
    const shot = await captureDashboard(2);
    if (!shot) return;
    const a = document.createElement('a');
    a.href = shot.toDataURL('image/png');
    a.download = `dashboard_${Date.now()}.png`;
    a.click();
    showToast('PNG exported', 'ok');
  } catch (e) {
    showErrorBanner('Dashboard export failed: ' + e.message);
  }
}

// ── Dashboard: multiple visuals on one canvas ─────────────────────────────
// Each tile owns its complete spec — its own fields, chart type and formatting.
// That independence is the point: two tiles can show the same data as a column
// chart and a donut with different palettes, and neither affects the other.
let dashTiles = [];
let dashSeq = 1;
let dashSelectedId = null;
const dashCharts = {};   // tileId -> Chart instance

function newTileSpec() {
  const isPseudoTable =
    currentTable === 'model' ||
    currentTable === 'all';

  /*
   * Dashboard visuals now use the same coordinate
   * system as Report:
   *
   * x = horizontal position
   * y = vertical position
   * w = pixel width
   * h = pixel height
   */

  const existingCount =
    Array.isArray(dashTiles)
      ? dashTiles.length
      : 0;

  const defaultWidth = 480;
  const defaultHeight = 300;

  /*
   * Stagger newly created visuals instead of
   * putting everything at exactly the same location.
   */
  const defaultX =
    30 + (existingCount % 3) * 500;

  const defaultY =
    30 +
    Math.floor(existingCount / 3) * 340;

  return {
    id: 'tile' + (dashSeq++),

    title: 'Visual ' + dashSeq,

    rows: [],
    cols: [],
    values: [],

    chartType: 'column',

    /*
     * Pixel-based canvas positioning.
     */
    x: defaultX,
    y: defaultY,
    w: defaultWidth,
    h: defaultHeight,

    viz: JSON.parse(
      JSON.stringify(DEFAULT_VIZ)
    ),

    tableKey: currentTable,

    tableLabel:
      isPseudoTable
        ? null
        : currentTableLabel(),
  };
}

// For a normal table this is just its label; for the composite model
// ('model'/'all') the label is recomputed from the CURRENT relationships
// every time, rather than trusting whatever was true when the tile was made.
function tileTableDisplayName(spec) {
  if ((spec.tableKey === 'model' || spec.tableKey === 'all') && typeof relationshipLabel === 'function') {
    return relationshipLabel();
  }
  return spec.tableLabel || spec.tableKey || '';
}

function currentTableLabel() {
  const t = (typeof availableTables !== 'undefined' ? availableTables : []).find(t => t.key === currentTable);
  return t ? t.label : currentTable;
}

function addDashTile() {
  const t = newTileSpec();
  // Start from whatever the Pivot Builder is showing, so a new tile is
  // immediately useful rather than blank.
  if (zones.rows.length)   t.rows = [...zones.rows];
  if (zones.values.length) t.values = zones.values.map(v => ({ ...v }));
  if (zones.columns.length) t.cols = [...zones.columns];
  // Cache the currently-loaded table's rows now, cheaply, so the tile has
  // real data to compute against immediately — including after a reload,
  // when it's the ONLY table guaranteed to already be in memory.
  if (currentTable && rawData.length) {
    tableCache[currentTable] = { rows: rawData, numeric: fields.numeric, dimensions: fields.dimensions };
  }
  // Place it where it can be seen: the first free spot inside the visible
  // width (rptFirstFreeSpotIn, report-canvas.js). Three across at fixed
  // 500px steps put the third tile at x=1030, past the edge of the canvas
  // on a 1440px screen, so Add visual seemed to do nothing.
  const view = document.getElementById('dashCanvas');
  const visibleW = view && view.parentElement ? view.parentElement.clientWidth : 0;
  // Two across when the tile's default width would allow only one.
  if (visibleW && Math.floor((visibleW - 50) / (t.w + 20)) < 2) {
    const two = Math.floor((visibleW - 30 - 20 - 20) / 2);
    if (two >= 360) t.w = Math.min(t.w, two);
  }
  if (visibleW && typeof rptFirstFreeSpotIn === 'function') {
    const spot = rptFirstFreeSpotIn(dashTiles, t.w, t.h, visibleW - 20, Infinity, { gap: 20, origin: 30 });
    t.x = spot.x; t.y = spot.y;
  }
  dashTiles.push(t);
  dashSelectedId = t.id;
  renderDashboard();
  renderDashSide();
}

// A tile is bound to the table it was built from (spec.tableKey), NOT
// whatever table happens to be selected in the picker right now — otherwise
// switching tables, or reloading a saved report, silently breaks every tile
// that isn't for the currently-loaded table (fields it references simply
// don't exist in a different table's rows). tableCache is model.js's shared
// per-table row cache; if a tile's table isn't cached yet, this kicks off a
// fetch (deduped via tileFetchesInFlight) and reports not-ready so the
// caller can show a loading state instead of an empty chart.
const tileFetchesInFlight = new Set();

// Every renderer — Report canvas, Dashboard tiles, Explore — asks for rows
// through here, which is why this is where relationship resolution belongs.
// A visual whose fields all come from one table takes exactly the path it
// always did. One that reaches across related tables gets them joined on
// demand, through the relationships defined in the Model tab.
function tileSourceRows(spec) {
  if (typeof visualIsMultiTable === 'function' && visualIsMultiTable(spec)) {
    const resolved = resolveModelRows(visualTables(spec), () => {
      if (typeof renderReportCanvas === 'function' &&
          document.getElementById('pivotViewWrap') &&
          document.getElementById('pivotViewWrap').style.display !== 'none') {
        computeAllVisibleVisuals();
      }
      if (typeof renderDashboard === 'function') renderDashboard();
    }, visualFieldPrefs(spec));
    if (resolved.status === 'ready') {
      return { rows: resolved.rows, ready: true, joined: true, ownership: resolved.ownership, fanout: resolved.fanout || [] };
    }
    if (resolved.status === 'pending') return { rows: [], ready: false };
    if (resolved.status === 'unrelated') {
      return { rows: [], ready: true, unrelated: true, missing: resolved.missing };
    }
    return { rows: resolved.rows || [], ready: true };
  }
  return tileSourceRowsSingle(spec);
}

function tileSourceRowsSingle(spec) {
  const key = spec.tableKey || currentTable;
  if (key === currentTable && !tableCache[key]) {
    // Cheap path: the currently-loaded table is already sitting in rawData.
    return { rows: rawData, ready: true };
  }
  const cached = tableCache[key];
  if (cached) return { rows: cached.rows, ready: true };
  if (!tileFetchesInFlight.has(key)) {
    tileFetchesInFlight.add(key);
    fetchTableForModel(key)
      .then(() => renderDashboard())
      .catch(e => console.error(`Could not load "${key}" for a dashboard tile:`, e.message))
      .finally(() => tileFetchesInFlight.delete(key));
  }
  return { rows: [], ready: false };
}

// Reuses the pivot maths so a tile and the Pivot Builder always agree.
// `rowsOverride`, when given, skips the readiness check (used by the main
// render loop, which already resolved readiness itself to decide whether to
// show a loading placeholder instead of an empty chart).
function computeTileChartData(spec, rowsOverride) {
  const rows = rowsOverride !== undefined ? rowsOverride : tileSourceRows(spec).rows;
  // `preFiltered` means the rows arrived already narrowed — today that is
  // server-side aggregation, where the filters were part of the GROUP BY
  // query. Re-applying them here would be worse than redundant: a filter on
  // a column that isn't one of the grouping keys doesn't exist in the
  // returned rows, so every row would fail the test and the visual would go
  // blank.
  let data = spec.preFiltered ? rows : applyAllFilters(rows, {});
  if (dashCrossFilter && spec.id !== dashCrossFilter.sourceTileId &&
      rows.length && Object.prototype.hasOwnProperty.call(rows[0], dashCrossFilter.field)) {
    data = data.filter(r => String(r[dashCrossFilter.field]) === String(dashCrossFilter.value));
  }
  const rowKeys = spec.rows, colKeys = spec.cols, valFields = spec.values;
  // Card and Gauge are single-value visuals with no Category/rows well at
  // all (see WELL_LAYOUTS in report-canvas.js) — there is nowhere on screen
  // to put a rows field even if you wanted to. Requiring rowKeys.length
  // unconditionally made both of them permanently unrenderable: Values could
  // be filled in and the tile would still say "Add fields to the wells on
  // the right" forever. getUniqueCombos(data, []) already returns [[]] — one
  // implicit group covering every row — so the fix is to only demand a rows
  // field for visual types that actually offer a rows well.
  // Report visuals carry their type on `.type`; Dashboard tiles carry the
  // same thing on `.chartType` (see the tile gallery below) — this function
  // is shared by both callers, so read whichever one is present.
  const needsRowField = wellsFor(spec.type || spec.chartType).some(w => w.key === 'rows');
  if ((needsRowField && !rowKeys.length) || !valFields.length) return null;

  const rowCombos = getUniqueCombos(data, rowKeys);
  const colCombos = colKeys.length ? getUniqueCombos(data, colKeys) : [[]];
  const grandTotals = {};
  valFields.forEach(v => { grandTotals[v.name] = data.map(r => r[v.name]); });

  // A tile is visual-shaped and already carries its own lineage — the same
  // field -> table record the report canvas keeps, and the same one
  // visualFieldPrefs reads above when it resolves the tile's rows.
  const dashFieldTables = typeof daxLineageHints === 'function' ? daxLineageHints(spec) : {};

  const labels = rowCombos.map(rc => rc.join(' / '));
  const datasets = [];
  if (colKeys.length) {
    colCombos.forEach(cc => {
      valFields.forEach(vf => {
        datasets.push({
          // `label` is set when a field has been rewritten for server-side
          // aggregation, where `name` is a SQL alias rather than something
          // a person should read.
          label: `${cc.join('/')} — ${vf.label || vf.name}`,
          data: rowCombos.map(rc => {
            const subset = data.filter(r => rowKeys.every((k, i) => r[k] === rc[i]) && colKeys.every((k, i) => r[k] === cc[i]));
            // cellValueFor rather than computeValue: identical for ordinary
            // aggregations, but it also handles custom measures (which used
            // to silently come back as 0 here) and ratio fields.
            const v = cellValueFor(vf, subset, grandTotals[vf.name],
              comboFilters(rowKeys, rc, colKeys, cc), dashFieldTables);
            return typeof v === 'string' ? parseFloat(v) : v;
          }),
        });
      });
    });
  } else {
    valFields.forEach(vf => {
      datasets.push({
        label: vf.label || vf.name,
        data: rowCombos.map(rc => {
          const subset = data.filter(r => rowKeys.every((k, i) => r[k] === rc[i]));
          const v = cellValueFor(vf, subset, grandTotals[vf.name],
            comboFilters(rowKeys, rc, [], []), dashFieldTables);
          return typeof v === 'string' ? parseFloat(v) : v;
        }),
      });
    });
  }
  // labelKeys: the category values behind each label, so a click on a
  // combined "Credit / Arcline" bar can filter by each field exactly.
  return { labels, datasets, labelKeys: rowCombos };
}

function renderDashboard() {
  const canvas = document.getElementById('dashCanvas');
  if (!canvas) return;
  Object.values(dashCharts).forEach(c => { if (c) c.destroy(); });
  Object.keys(dashCharts).forEach(k => delete dashCharts[k]);
  canvas.innerHTML = '';

  if (!dashTiles.length) {
    canvas.innerHTML = `<div class="dash-empty"><div class="big-icon">${icon('layout-grid')}</div>
      <h3 style="color:var(--text);margin-bottom:6px;">No visuals yet</h3>
      <p>Click "+ Add visual" to place one. Each tile has its own fields, chart type and colours.</p></div>`;
    return;
  }

  /*
 * Ensure every tile has Report-style coordinates.
 */
dashTiles.forEach(
  (spec, index) => {
    ensureDashTilePosition(
      spec,
      index
    );
  }
);


/*
 * Create absolute-positioned tiles.
 */
dashTiles.forEach(
  spec => {
    canvas.appendChild(
      buildDashTile(spec)
    );
  }
);


/*
 * Grow the canvas around its content.
 */
resizeDashCanvasToContent(
  canvas
);

  // Charts must be instantiated after the tiles are in the document, or
  // Chart.js measures a zero-size canvas and renders nothing.
  dashTiles.forEach(spec => {
    const holder = document.getElementById('tileBody-' + spec.id);
    if (!holder) return;
    try {
      const source = tileSourceRows(spec);
      if (!source.ready) {
        holder.innerHTML = '<div class="loading" style="padding:20px;justify-content:center;"><div class="spinner"></div> Loading ' + escHtml(tileTableDisplayName(spec)) + '…</div>';
        return;
      }
      const chartData = computeTileChartData(spec, source.rows);
      if (!chartData) {
        const isPseudoTable = spec.tableKey === 'model' || spec.tableKey === 'all';
        const missingTable = spec.tableKey && !isPseudoTable &&
          !availableTables.some(t => t.key === spec.tableKey);
        holder.innerHTML = missingTable
          ? `<div class="no-saved" style="padding:20px;text-align:center;color:var(--danger);">This tile's table ("${escHtml(tileTableDisplayName(spec))}") no longer exists.</div>`
          : '<div class="no-saved" style="padding:20px;text-align:center;">Add a row field and a value field on the right.</div>';
        return;
      }
      const def = chartTypeDef(spec.chartType);
      if (def.base === 'table') { renderTileTable(holder, spec, chartData); return; }
      if (def.base === 'kpi') { holder.innerHTML = ''; renderKpiCardsWith(holder, chartData.labels, chartData.datasets, spec.viz); return; }
      const cv = document.createElement('canvas');
      holder.innerHTML = '';
      holder.appendChild(cv);
      const saved = vizConfig;
      vizConfig = spec.viz;              // the renderer reads the active config
      try {
        // Size the chart to the tile, as Report does (reportChartFitHeight):
        // the engine draws at a fixed 340px by default, so in a 300px tile
        // the bottom of every chart was cut off, axis labels and all. A copy
        // of the settings carries the height, so it is never saved.
        const fit = typeof reportChartFitHeight === 'function' ? reportChartFitHeight(holder) : 0;
        const draw = h => renderThemedChart(cv, spec.chartType, chartData.labels, chartData.datasets,
          () => dashCharts[spec.id], inst => { dashCharts[spec.id] = inst; },
          h ? { ...spec.viz, style: { ...((spec.viz && spec.viz.style) || {}), height: h } } : spec.viz);
        draw(fit);
        if (fit) {
          const host = holder.querySelector('.bk-host');
          const over = host ? host.scrollHeight - fit : 0;
          if (over > 2) draw(Math.max(120, fit - over));
        }
        wireDashCrossFilterClick(cv, spec, chartData);
      } finally {
        vizConfig = saved;
      }
    } catch (e) {
      // One tile's data or chart config being broken (e.g. a corrupted
      // saved report, or a charting library hiccup) shouldn't take the
      // whole dashboard down with it — every other tile still renders.
      console.error(`Tile "${spec.title || spec.id}" failed to render:`, e);
      holder.innerHTML = `<div class="no-saved" style="padding:20px;text-align:center;color:var(--danger);">This visual couldn't be rendered (${escHtml(e.message)}).</div>`;
    }
  });
}

// ── Dashboard cross-filtering ─────────────────────────────────────────────
// Click a bar, slice, or table row on one tile and every OTHER tile whose
// table has that same column narrows to match — the standard "click to
// cross-filter" behaviour from Power BI/Tableau dashboards. Deliberately
// simple: one active filter at a time, cleared by clicking the same point
// again or the chip in the toolbar. A tile whose table doesn't have the
// filtered column is left alone rather than silently showing nothing.
let dashCrossFilter = null; // { field, value, sourceTileId } | null

function toggleDashCrossFilter(field, value, sourceTileId) {
  const same = dashCrossFilter && dashCrossFilter.field === field &&
    String(dashCrossFilter.value) === String(value) && dashCrossFilter.sourceTileId === sourceTileId;
  dashCrossFilter = same ? null : { field, value, sourceTileId };
  renderDashboard();
  renderDashCrossFilterChip();
}

function clearDashCrossFilter() {
  dashCrossFilter = null;
  renderDashboard();
  renderDashCrossFilterChip();
}

function renderDashCrossFilterChip() {
  const host = document.getElementById('dashXfilterChip');
  if (!host) return;
  if (!dashCrossFilter) { host.innerHTML = ''; host.style.display = 'none'; return; }
  host.style.display = 'flex';
  host.innerHTML = `<span>Filtering by <strong>${escHtml(dashCrossFilter.field)}: ${escHtml(String(dashCrossFilter.value))}</strong></span>`;
  const clear = document.createElement('span');
  clear.className = 'chip-remove';
  clear.textContent = '\u00d7';
  clear.title = 'Clear cross-filter';
  clear.addEventListener('click', clearDashCrossFilter);
  host.appendChild(clear);
}

// Only wired when a tile shows exactly one row field — a compound
// "North / Widget" bar label doesn't cleanly map to one column=value pair,
// same limitation the Pivot Builder's chart-click-drill has.
function wireDashCrossFilterClick(canvas, spec, chartData) {
  if (spec.rows.length !== 1) return;
  canvas.addEventListener('click', evt => {
    const inst = dashCharts[spec.id];
    if (!inst || !inst.getElementsAtEventForMode) return;
    const hit = inst.getElementsAtEventForMode(evt, 'nearest', { intersect: true }, true);
    if (!hit || !hit.length) return;
    const label = chartData.labels[hit[0].index];
    if (label !== undefined) toggleDashCrossFilter(spec.rows[0], label, spec.id);
  });
}

// opts.interact (the Report): { onSelect(label), selected } makes each row a
// button that cross-filters the report page, with the selected row marked.
// Without it the Dashboard's own row cross-filter is wired, as before.
function renderTileTable(holder, spec, chartData, opts) {
  const ix = opts && opts.interact;
  let html = '<table class="dash-tile-table"><thead><tr><th>' + escHtml(spec.rows.join(' / ')) + '</th>';
  chartData.datasets.forEach(d => { html += `<th>${escHtml(d.label)}</th>`; });
  html += '</tr></thead><tbody>';
  chartData.labels.forEach((lbl, i) => {
    const state = ix && ix.selected != null ? (String(lbl) === ix.selected ? ' xf-selected' : ' xf-dimmed') : '';
    html += `<tr class="dash-xfilter-row${state}" data-label="${escAttr(lbl)}"${ix ? ` tabindex="0" title="${escAttr(lbl + ': ' + (ix.hint || 'Click to filter the page'))}"` : ''}><td class="row-key">${escHtml(lbl)}</td>`;
    chartData.datasets.forEach(d => {
      const saved = vizConfig; vizConfig = spec.viz;
      const cell = vizFormatNumber(d.data[i]);
      vizConfig = saved;
      html += `<td class="num-cell">${escHtml(cell)}</td>`;
    });
    html += '</tr>';
  });
  html += '</tbody></table>';
  holder.innerHTML = html;
  if (ix) {
    holder.querySelectorAll('.dash-xfilter-row').forEach(tr => {
      tr.addEventListener('click', e => { e.stopPropagation(); ix.onSelect(tr.dataset.label); });
      tr.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); ix.onSelect(tr.dataset.label); } });
    });
    return;
  }
  if (spec.rows.length === 1) {
    holder.querySelectorAll('.dash-xfilter-row').forEach(tr => {
      tr.addEventListener('click', () => toggleDashCrossFilter(spec.rows[0], tr.dataset.label, spec.id));
    });
  }
}

function renderKpiCardsWith(container, labels, datasets, viz) {
  const saved = vizConfig;
  vizConfig = viz;
  try { renderKpiCards(container, labels, datasets); }
  finally { vizConfig = saved; }
}

/*
 * Convert old Dashboard tiles to the new
 * Report-style x/y/w/h coordinate system.
 *
 * Existing tiles that already have x/y are left alone.
 */
function ensureDashTilePosition(spec, index) {
  if (
    Number.isFinite(spec.x) &&
    Number.isFinite(spec.y) &&
    Number.isFinite(spec.w) &&
    Number.isFinite(spec.h)
  ) {
    return;
  }

  /*
   * Old Dashboard width was expressed as
   * 3 / 4 / 6 / 12 grid columns.
   *
   * Convert that to a sensible pixel width.
   */
  const oldGridWidth =
    Number.isFinite(spec.w)
      ? spec.w
      : 6;

  const pixelWidth =
    oldGridWidth >= 12
      ? 980
      : oldGridWidth >= 6
        ? 480
        : oldGridWidth >= 4
          ? 320
          : 230;

  const pixelHeight =
    Number.isFinite(spec.h)
      ? spec.h
      : 300;

  /*
   * Arrange legacy visuals in rows.
   */
  const col =
    index % 2;

  const row =
    Math.floor(index / 2);

  spec.x =
    30 + col * 500;

  spec.y =
    30 + row * 340;

  spec.w =
    Math.max(
      160,
      pixelWidth
    );

  spec.h =
    Math.max(
      120,
      pixelHeight
    );
}


/*
 * Make the Dashboard canvas large enough
 * to contain all absolute-positioned visuals.
 *
 * This is copied conceptually from Report's
 * computeAllVisibleVisuals behaviour.
 */
function resizeDashCanvasToContent(canvas) {
  if (!canvas || !dashTiles.length) {
    return;
  }

  let maxX = 100;
  let maxY = 100;

  dashTiles.forEach(spec => {
    maxX = Math.max(
      maxX,
      (spec.x || 0) +
      (spec.w || 0) +
      40
    );

    maxY = Math.max(
      maxY,
      (spec.y || 0) +
      (spec.h || 0) +
      40
    );
  });

  canvas.style.width =
    maxX + 'px';

  canvas.style.height =
    maxY + 'px';
}

function buildDashTile(spec) {

  /*
   * Make sure old saved tiles have coordinates.
   */
  ensureDashTilePosition(
    spec,
    dashTiles.indexOf(spec)
  );

  const tile =
    document.createElement('div');

  tile.className =
    'dash-tile' +
    (
      spec.id === dashSelectedId
        ? ' selected'
        : ''
    );

  /*
   * Report-style positioning.
   */
  tile.style.left =
    spec.x + 'px';

  tile.style.top =
    spec.y + 'px';

  tile.style.width =
    spec.w + 'px';

  tile.style.height =
    spec.h + 'px';

  tile.dataset.tileId =
    spec.id;


  /*
   * Select visual.
   */
  tile.addEventListener(
    'mousedown',
    e => {

      /*
       * Don't select/move when clicking
       * action buttons.
       */
      if (
        e.target.closest('.dash-tile-btn') ||
        e.target.closest('.dash-resize-handle')
      ) {
        return;
      }

      dashSelectedId =
        spec.id;

      /*
       * Do not render here.
       *
       * This is intentionally different from
       * the old Dashboard implementation.
       */
      document
        .querySelectorAll('.dash-tile')
        .forEach(el => {
          el.classList.toggle(
            'selected',
            el.dataset.tileId === spec.id
          );
        });

      renderDashSide();
    }
  );


  /*
   * Header.
   */
  const head =
    document.createElement('div');

  head.className =
    'dash-tile-head';

  /*
   * IMPORTANT:
   *
   * We are no longer using native HTML drag/drop
   * for movement.
   *
   * Report uses mouse movement, which is much smoother.
   */
  head.draggable = false;


  /*
   * Title.
   */
  const title =
    document.createElement('div');

  title.className =
    'dash-tile-title';

  title.textContent =
    spec.title;

  const sub =
    document.createElement('span');

  sub.className =
    'dash-tile-sub';

  sub.textContent =
    '  ' +
    chartTypeDef(
      spec.chartType
    ).name;

  title.appendChild(sub);


  /*
   * Duplicate.
   */
  const dup =
    document.createElement('span');

  dup.className =
    'dash-tile-btn';

  dup.textContent =
    '\u29c9';

  dup.title =
    'Duplicate';

  dup.addEventListener(
    'mousedown',
    e => e.stopPropagation()
  );

  dup.addEventListener(
    'click',
    e => {
      e.stopPropagation();

      const copy =
        JSON.parse(
          JSON.stringify(spec)
        );

      copy.id =
        'tile' +
        (dashSeq++);

      copy.title =
        spec.title +
        ' copy';

      /*
       * Offset the duplicate so it
       * doesn't sit directly over the
       * original.
       */
      copy.x =
        (spec.x || 0) + 30;

      copy.y =
        (spec.y || 0) + 30;

      dashTiles.splice(
        dashTiles.indexOf(spec) + 1,
        0,
        copy
      );

      dashSelectedId =
        copy.id;

      renderDashboard();
      renderDashSide();
    }
  );


  /*
   * Delete.
   */
  const del =
    document.createElement('span');

  del.className =
    'dash-tile-btn del';

  del.textContent =
    '\u00d7';

  del.title =
    'Remove';

  del.addEventListener(
    'mousedown',
    e => e.stopPropagation()
  );

  del.addEventListener(
    'click',
    e => {
      e.stopPropagation();

      dashTiles =
        dashTiles.filter(
          t => t.id !== spec.id
        );

      if (
        dashSelectedId === spec.id
      ) {
        dashSelectedId =
          dashTiles.length
            ? dashTiles[0].id
            : null;
      }

      renderDashboard();
      renderDashSide();
    }
  );


  head.appendChild(title);
  head.appendChild(dup);
  head.appendChild(del);

  tile.appendChild(head);


  /*
   * Chart body.
   */
  const body =
    document.createElement('div');

  body.className =
    'dash-tile-body';

  body.id =
    'tileBody-' +
    spec.id;

  tile.appendChild(body);


  /*
   * Resize handle.
   *
   * Exactly the same interaction model as Report.
   */
  const handle =
    document.createElement('div');

  handle.className =
    'dash-resize-handle';

  handle.title =
    'Drag to resize';

  tile.appendChild(handle);

  wireDashVisualResize(
    handle,
    tile,
    spec
  );


  /*
   * Move visual by dragging the header.
   */
  head.addEventListener(
    'mousedown',
    e => {

      if (
        e.target.closest('.dash-tile-btn')
      ) {
        return;
      }

      wireDashVisualMove(
        e,
        tile,
        spec
      );
    }
  );


  return tile;
}

/*
 * Dashboard visual movement.
 *
 * This intentionally mirrors Report's wireVisualMove().
 *
 * Most important rule:
 *
 * DO NOT call renderDashboard() while moving.
 *
 * renderDashboard() destroys/recreates Chart.js instances,
 * which is exactly what makes a drag feel sticky.
 */
function wireDashVisualMove(
  e,
  el,
  spec
) {
  e.preventDefault();
  e.stopPropagation();

  const startX =
    e.clientX;

  const startY =
    e.clientY;

  const startLeft =
    spec.x;

  const startTop =
    spec.y;

  el.classList.add(
    'is-moving'
  );

  const move = ev => {

    const dx =
      ev.clientX -
      startX;

    const dy =
      ev.clientY -
      startY;

    spec.x =
      Math.max(
        0,
        startLeft + dx
      );

    spec.y =
      Math.max(
        0,
        startTop + dy
      );

    /*
     * Only update the DOM.
     *
     * No chart recreation.
     * No dashboard render.
     * No properties-panel render.
     */
    el.style.left =
      spec.x + 'px';

    el.style.top =
      spec.y + 'px';

    /*
     * Keep the canvas large enough
     * while dragging.
     */
    resizeDashCanvasToContent(
      document.getElementById(
        'dashCanvas'
      )
    );
  };

  const up = () => {

    window.removeEventListener(
      'mousemove',
      move
    );

    window.removeEventListener(
      'mouseup',
      up
    );

    el.classList.remove(
      'is-moving'
    );

    /*
     * Only now refresh the chart.
     */
    renderDashboard();
    renderDashSide();
  };

  window.addEventListener(
    'mousemove',
    move
  );

  window.addEventListener(
    'mouseup',
    up
  );
}

/*
 * Dashboard visual resize.
 *
 * Direct copy of the Report resize interaction model,
 * adapted to Dashboard's spec object.
 */
function wireDashVisualResize(
  handle,
  el,
  spec
) {
  handle.addEventListener(
    'mousedown',
    e => {

      e.preventDefault();
      e.stopPropagation();

      const startX =
        e.clientX;

      const startY =
        e.clientY;

      const startW =
        spec.w;

      const startH =
        spec.h;

      el.classList.add(
        'is-resizing'
      );

      const move = ev => {

        /*
         * Exact same calculation as Report.
         */
        spec.w =
          Math.max(
            160,
            startW +
            (
              ev.clientX -
              startX
            )
          );

        spec.h =
          Math.max(
            120,
            startH +
            (
              ev.clientY -
              startY
            )
          );

        /*
         * Direct DOM update.
         */
        el.style.width =
          spec.w + 'px';

        el.style.height =
          spec.h + 'px';

        /*
         * Grow the canvas when necessary.
         */
        resizeDashCanvasToContent(
          document.getElementById(
            'dashCanvas'
          )
        );
      };

      const up = () => {

        window.removeEventListener(
          'mousemove',
          move
        );

        window.removeEventListener(
          'mouseup',
          up
        );

        el.classList.remove(
          'is-resizing'
        );

        /*
         * Same as Report:
         * render only after resize finishes.
         */
        renderDashboard();
        renderDashSide();
      };

      window.addEventListener(
        'mousemove',
        move
      );

      window.addEventListener(
        'mouseup',
        up
      );
    }
  );
}

function wireDashTileResize(
  handle,
  tile,
  spec
) {
  handle.addEventListener(
    'mousedown',
    e => {
      e.preventDefault();
      e.stopPropagation();

      const canvas =
        document.getElementById(
          'dashCanvas'
        );

      if (!canvas) return;

      const startX = e.clientX;
      const startY = e.clientY;

      const startW = spec.w;
      const startH = spec.h;

      const gap = 14;

      /*
       * Dashboard uses a 12-column grid.
       *
       * Convert horizontal mouse movement into
       * a number of grid columns instead of using
       * arbitrary pixel widths.
       */
      const getColumnWidth = () => {
        const availableWidth =
          canvas.clientWidth -
          gap * 11;

        return Math.max(
          1,
          availableWidth / 12
        );
      };

      tile.classList.add(
        'is-resizing'
      );

      const move = ev => {
        const dx =
          ev.clientX - startX;

        const dy =
          ev.clientY - startY;

        const columnWidth =
          getColumnWidth();

        /*
         * Account for the grid gap when calculating
         * how many columns the pointer crossed.
         */
        const columnStep =
          columnWidth + gap;

        let newWidth =
          startW +
          Math.round(
            dx / columnStep
          );

        /*
         * Keep dashboard visuals between
         * 1 and 12 columns.
         */
        newWidth =
          Math.max(
            1,
            Math.min(
              12,
              newWidth
            )
          );

        /*
         * Height is pixel based.
         */
        let newHeight =
          startH + dy;

        newHeight =
          Math.max(
            180,
            Math.min(
              900,
              newHeight
            )
          );

        /*
         * Snap height to 10px increments.
         */
        newHeight =
          Math.round(
            newHeight / 10
          ) * 10;

        spec.w = newWidth;
        spec.h = newHeight;

        tile.style.gridColumn =
          `span ${spec.w}`;

        tile.style.height =
          spec.h + 'px';
      };

      const up = () => {
        window.removeEventListener(
          'mousemove',
          move
        );

        window.removeEventListener(
          'mouseup',
          up
        );

        tile.classList.remove(
          'is-resizing'
        );

        /*
         * Persist the new size and refresh
         * the selected visual controls.
         */
        renderDashboard();
        renderDashSide();
      };

      window.addEventListener(
        'mousemove',
        move
      );

      window.addEventListener(
        'mouseup',
        up
      );
    }
  );
}

// ── Tile configuration panel ──────────────────────────────────────────────
function renderDashSide() {
  const host = document.getElementById('dashSideBody');
  if (!host) return;
  host.innerHTML = '';
  const spec = dashTiles.find(t => t.id === dashSelectedId);
  if (!spec) {
    host.innerHTML = '<div class="dash-cfg-note">Add a visual, then select it to configure its fields, chart type and colours.</div>';
    return;
  }

  const nameRow = document.createElement('div');
  nameRow.className = 'fmt-row full';
  nameRow.innerHTML = '<label>Tile title</label>';
  const nameIn = document.createElement('input');
  nameIn.type = 'text'; nameIn.value = spec.title;
  nameIn.addEventListener('input', () => { spec.title = nameIn.value; renderDashboard(); });
  nameRow.appendChild(nameIn);
  host.appendChild(nameRow);

  const sizeInfo =
  document.createElement('div');

sizeInfo.className =
  'dash-cfg-note';

sizeInfo.innerHTML = `
  <strong>Canvas size</strong><br>
  ${Math.round(spec.w)} × ${Math.round(spec.h)} px
  <br><br>
  Drag the bottom-right corner of the visual
  to resize it freely.
`;

host.appendChild(
  sizeInfo
);



  // Field drop zones for this tile
  const note = document.createElement('div');
  note.className = 'dash-cfg-note';
  note.style.marginTop = '10px';
  note.textContent = 'Drag fields from the Pivot Builder\u2019s field list, or use the picker below.';
  host.appendChild(note);

  [['rows', 'Rows (categories)', 'dim'], ['cols', 'Split by (optional)', 'dim'], ['values', 'Values', 'num']].forEach(([key, label, want]) => {
    const zone = document.createElement('div');
    zone.className = 'dash-mini-zone';
    const h5 = document.createElement('h5');
    h5.textContent = label;
    zone.appendChild(h5);

    const pills = document.createElement('div');
    pills.style.cssText = 'display:flex;flex-wrap:wrap;gap:4px;';
    spec[key].forEach((item, i) => {
      const nm = key === 'values' ? item.name : item;
      const pill = document.createElement('div');
      pill.className = 'zone-pill' + (key === 'values' ? ' value-pill' : '');
      const t = document.createElement('span'); t.textContent = nm; pill.appendChild(t);
      if (key === 'values') {
        const sel = document.createElement('select');
        sel.style.cssText = 'background:transparent;border:none;color:var(--accent);font-size:10px;outline:none;cursor:pointer;';
        ['sum','avg','min','max','count','median'].forEach(a => {
          const o = document.createElement('option'); o.value = a; o.textContent = a.toUpperCase();
          if (item.agg === a) o.selected = true; sel.appendChild(o);
        });
        sel.addEventListener('click', e => e.stopPropagation());
        sel.addEventListener('change', () => { item.agg = sel.value; renderDashboard(); });
        pill.appendChild(sel);
      }
      const rm = document.createElement('span');
      rm.className = 'remove'; rm.textContent = '\u00d7';
      rm.addEventListener('click', e => { e.stopPropagation(); spec[key].splice(i, 1); renderDashboard(); renderDashSide(); });
      pill.appendChild(rm);
      pills.appendChild(pill);
    });
    zone.appendChild(pills);

    const picker = document.createElement('select');
    picker.style.cssText = 'width:100%;margin-top:6px;background:var(--surface2);border:1px solid var(--border);color:var(--text);border-radius:6px;padding:4px 6px;font-size:11px;outline:none;';
    const ph = document.createElement('option'); ph.value = ''; ph.textContent = '+ add field…'; picker.appendChild(ph);
    (want === 'num' ? fields.numeric : fields.dimensions).forEach(f => {
      const o = document.createElement('option'); o.value = f; o.textContent = f; picker.appendChild(o);
    });
    picker.addEventListener('change', () => {
      if (!picker.value) return;
      if (key === 'values') spec.values.push({ name: picker.value, agg: 'sum' });
      else if (!spec[key].includes(picker.value)) spec[key].push(picker.value);
      picker.value = '';
      renderDashboard(); renderDashSide();
    });
    zone.appendChild(picker);

    zone.addEventListener('dragover', e => { if (dragField) { e.preventDefault(); zone.classList.add('over'); } });
    zone.addEventListener('dragleave', () => zone.classList.remove('over'));
    zone.addEventListener('drop', e => {
      e.preventDefault(); zone.classList.remove('over');
      if (!dragField) return;
      const nm = dragField.name;
      const isNum = dragField.type === 'num';
      if (want === 'num' && !isNum) { showToast('That zone needs a numeric field'); dragField = null; return; }
      if (want === 'dim' && isNum) { showToast('That zone needs a dimension'); dragField = null; return; }
      if (key === 'values') spec.values.push({ name: nm, agg: 'sum' });
      else if (!spec[key].includes(nm)) spec[key].push(nm);
      dragField = null;
      renderDashboard(); renderDashSide();
    });

    host.appendChild(zone);
  });

  // Chart type gallery for this tile
  const gal = document.createElement('div');
  gal.className = 'viz-gallery';
  gal.style.marginTop = '10px';
  ALL_TYPES.forEach(t => {
    const chip = document.createElement('div');
    chip.className = 'viz-chip' + (t.id === spec.chartType ? ' active' : '');
    chip.title = t.name;
    chip.dataset.type = t.id;
    chip.innerHTML = `<svg viewBox="0 0 24 24"><path d="${t.icon}"/></svg>`;
    chip.addEventListener('click', () => { spec.chartType = t.id; renderDashboard(); renderDashSide(); });
    gal.appendChild(chip);
  });
  host.appendChild(gal);

  // Per-tile formatting, driven by the same control builder as the Pivot pane
  const fmtHost = document.createElement('div');
  fmtHost.id = 'dashFmtSections';
  host.appendChild(fmtHost);
  renderTileFormatSections(spec, fmtHost);
}

// A tile's controls edit that tile's own config and redraw the dashboard.
// Everything they need is passed in, so there is no way for them to reach the
// Pivot Builder by accident.
function renderTileFormatSections(spec, host) {
  const ctx = {
    cfg: spec.viz,
    redraw: () => renderDashboard(),
    rerender: () => renderDashSide(),
    seriesSource: computeTileChartData(spec),
  };
  const typeForOptions = spec.chartType === 'table' ? 'column' : spec.chartType;
  host.innerHTML = '';
  formatSectionsFor(typeForOptions).forEach(([name, controls]) => {
    const sec = document.createElement('div');
    sec.className = 'fmt-section';
    const head = document.createElement('div');
    head.className = 'fmt-head';
    const key = 'dash:' + name;
    const isOpen = !!fmtOpen[key];
    head.innerHTML = `<span>${name}</span><span class="caret">${isOpen ? '▼' : '▶'}</span>`;
    head.addEventListener('click', () => { fmtOpen[key] = !fmtOpen[key]; renderDashSide(); });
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

