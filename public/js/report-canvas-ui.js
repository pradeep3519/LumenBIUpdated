// ── Report Canvas: rendering & interaction ─────────────────────────────────
// Split from report-canvas.js (state/CRUD) to keep each file a manageable
// size — this one owns everything that touches the DOM.

// ── Pages ────────────────────────────────────────────────────────────────
function renderPagesList() {
  const host = document.getElementById('rptPageList');
  if (!host) return;
  host.innerHTML = '';
  reportPages.forEach(page => {
    const tab = document.createElement('div');
    tab.className = 'rpt-page-tab' + (page.id === currentPageId ? ' active' : '') + (page.hidden ? ' hidden-page' : '');
    tab.title = page.hidden ? page.name + ' (hidden in Preview)' : page.name;
    tab.addEventListener('click', () => switchReportPage(page.id));

    const name = document.createElement('span');
    name.textContent = page.name;
    tab.appendChild(name);

    // Only the open tab carries its menu, so a row of eight pages does not
    // become a row of eight identical ⋮ glyphs.
    if (page.id === currentPageId) {
      const menu = document.createElement('span');
      menu.className = 'pt-menu';
      menu.textContent = '\u22ee';
      menu.title = 'Page actions';
      menu.addEventListener('click', e => { e.stopPropagation(); openPageContextMenu(page.id, menu); });
      tab.appendChild(menu);
    }
    host.appendChild(tab);
  });

  const meta = document.getElementById('rptPageMeta');
  if (meta) {
    const idx = reportPages.findIndex(p => p.id === currentPageId);
    meta.textContent = `Page ${idx + 1} of ${reportPages.length}`;
  }
  const active = host.querySelector('.rpt-page-tab.active');
  if (active && active.scrollIntoView) active.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

// The ‹ › buttons step through pages without needing the strip to be wide
// enough to show them all.
function stepReportPage(dir) {
  const idx = reportPages.findIndex(p => p.id === currentPageId);
  const next = idx + dir;
  if (next < 0 || next >= reportPages.length) return;
  switchReportPage(reportPages[next].id);
}

function openPageContextMenu(pageId, anchorEl) {
  closeAnyOpenMenu();
  const page = reportPages.find(p => p.id === pageId);
  if (!page) return;
  const menu = document.createElement('div');
  menu.className = 'rpt-context-menu';
  const rect = anchorEl.getBoundingClientRect();
  menu.style.left = rect.left + 'px';
  menu.style.top = rect.bottom + 4 + 'px';
  const items = [
    ['Rename', () => { const n = prompt('Page name', page.name); if (n) renameReportPage(pageId, n); }],
    ['Duplicate', () => duplicateReportPage(pageId)],
    [page.hidden ? 'Unhide' : 'Hide', () => toggleReportPageHidden(pageId)],
    ['Move up', () => moveReportPage(pageId, -1)],
    ['Move down', () => moveReportPage(pageId, 1)],
    ['Delete', () => { if (confirm(`Delete page "${page.name}"?`)) deleteReportPage(pageId); }],
  ];
  items.forEach(([label, fn]) => {
    const item = document.createElement('div');
    item.className = 'rpt-context-item' + (label === 'Delete' ? ' danger' : '');
    item.textContent = label;
    item.addEventListener('click', () => { fn(); closeAnyOpenMenu(); });
    menu.appendChild(item);
  });
  document.body.appendChild(menu);
  if (anchorEl) positionPopup(menu, anchorEl, 180);
  armOutsideClose(menu, anchorEl);
}

// Every pop-up menu here closes on the next click outside it, and each one
// used to arm that with its own `{ once: true }` document listener. Closing a
// menu any other way — programmatically, or by opening a different one — left
// that listener armed, so the NEXT click ran a stale close: you would click a
// well, the picker would open, and the leftover listener would remove it
// before you saw it. The listener is now owned centrally and torn down with
// the menu it belongs to.
let lmOutsideClickHandler = null;

function armOutsideClose(menu, anchorEl) {
  disarmOutsideClose();
  const handler = e => {
    if (menu.contains(e.target)) return;
    if (anchorEl && (e.target === anchorEl || anchorEl.contains(e.target))) return;
    closeAnyOpenMenu();
  };
  lmOutsideClickHandler = handler;
  // Deferred by one task so the click that opened the menu does not close it.
  setTimeout(() => {
    if (lmOutsideClickHandler === handler) document.addEventListener('click', handler);
  }, 0);
}

function disarmOutsideClose() {
  if (!lmOutsideClickHandler) return;
  document.removeEventListener('click', lmOutsideClickHandler);
  lmOutsideClickHandler = null;
}

function closeAnyOpenMenu() {
  disarmOutsideClose();
  document.querySelectorAll('.rpt-context-menu, .rpt-add-visual-menu').forEach(m => m.remove());
}
// ── Field picker: one searchable list, shared by every "pick a field" spot ──
// Replaces the tile grid the Filters drop zones and the wells used to open
// (two narrow columns that spilled out of the rail and off the screen).
//
//   openFieldPicker(anchorEl, {
//     title, placeholder,
//     groups: [{ title, items: [{ name, kind: 'num'|'text'|'measure', used }] }],
//     onPick(item),
//   })
//
// Type to filter, arrows to move, Enter to pick, Esc to close. Items already
// in use are shown ticked and cannot be picked twice. The menu opens below
// its anchor, flips above when there is more room there, and never leaves
// the window.
const FP_KIND_BADGE = { num: '#', text: 'Aa', measure: 'fx' };

function openFieldPicker(anchorEl, opts) {
  closeAnyOpenMenu();
  const o = opts || {};
  const menu = document.createElement('div');
  menu.className = 'rpt-add-visual-menu lm-field-picker';
  menu.setAttribute('role', 'dialog');
  menu.setAttribute('aria-label', o.title || 'Choose a field');
  menu.innerHTML = `
    ${o.title ? `<div class="fp-title">${escHtml(o.title)}</div>` : ''}
    <div class="fp-search">${typeof icon === 'function' ? icon('search') : ''}
      <input type="text" placeholder="${escHtml(o.placeholder || 'Search fields')}" aria-label="Search fields"/></div>
    <div class="fp-list" role="listbox"></div>`;
  const input = menu.querySelector('input');
  const list = menu.querySelector('.fp-list');
  let active = -1;
  let rows = [];

  const render = () => {
    const q = input.value.trim().toLowerCase();
    list.innerHTML = '';
    rows = [];
    (o.groups || []).forEach(g => {
      const items = (g.items || []).filter(it => !q || it.name.toLowerCase().includes(q));
      if (!items.length) return;
      if (g.title) {
        const h = document.createElement('div');
        h.className = 'fp-group';
        h.textContent = g.title;
        list.appendChild(h);
      }
      items.forEach(it => {
        const row = document.createElement('div');
        row.className = 'fp-item' + (it.used ? ' used' : '');
        row.setAttribute('role', 'option');
        row.title = it.used ? `${it.name} is already added` : it.name;
        row.innerHTML = `<span class="fp-badge fp-${it.kind || 'text'}">${FP_KIND_BADGE[it.kind] || 'Aa'}</span>
          <span class="fp-name">${escHtml(it.name)}</span>
          ${it.used && typeof icon === 'function' ? `<span class="fp-used">${icon('check-circle')}</span>` : ''}`;
        if (!it.used) {
          row.addEventListener('click', () => pick(it));
          row.addEventListener('mousemove', () => setActive(rows.indexOf(row)));
          rows.push(row);
        }
        list.appendChild(row);
      });
    });
    if (!list.children.length) {
      list.innerHTML = `<div class="fp-empty">${q ? 'No field matches “' + escHtml(input.value.trim()) + '”' : 'No fields loaded yet'}</div>`;
    }
    setActive(rows.length ? 0 : -1);
  };
  const setActive = i => {
    rows.forEach((r, k) => { r.classList.toggle('active', k === i); r.setAttribute('aria-selected', k === i ? 'true' : 'false'); });
    active = i;
    if (rows[i]) rows[i].scrollIntoView({ block: 'nearest' });
  };
  const pick = it => { closeAnyOpenMenu(); if (o.onPick) o.onPick(it); };

  input.addEventListener('input', render);
  input.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); if (rows.length) setActive((active + 1) % rows.length); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); if (rows.length) setActive((active - 1 + rows.length) % rows.length); }
    else if (e.key === 'Enter') { e.preventDefault(); if (rows[active]) rows[active].click(); }
    else if (e.key === 'Escape') { e.preventDefault(); closeAnyOpenMenu(); if (anchorEl && anchorEl.focus) anchorEl.focus(); }
  });

  render();
  document.body.appendChild(menu);
  positionPopup(menu, anchorEl, 260);
  armOutsideClose(menu, anchorEl);
  input.focus();
  return menu;
}

// Place a fixed popup next to its anchor without leaving the window: below
// when it fits, otherwise on whichever side has more room, capped to that
// room and scrolling inside. Right-aligned to the anchor when it would run
// off the right edge (the rail sits there).
function positionPopup(menu, anchorEl, width) {
  const r = anchorEl.getBoundingClientRect();
  const gap = 6, margin = 8;
  menu.style.width = width + 'px';
  let left = r.left;
  if (left + width > window.innerWidth - margin) left = Math.max(margin, r.right - width);
  menu.style.left = Math.max(margin, left) + 'px';
  const below = window.innerHeight - r.bottom - gap - margin;
  const above = r.top - gap - margin;
  const want = Math.min(menu.scrollHeight, 360);
  const useBelow = below >= want || below >= above;
  const room = Math.max(140, useBelow ? below : above);
  menu.style.maxHeight = Math.min(360, room) + 'px';
  const h = Math.min(menu.scrollHeight, Math.min(360, room));
  menu.style.top = (useBelow ? r.bottom + gap : r.top - gap - h) + 'px';
}

function closeAddVisualMenu() {
  disarmOutsideClose();
  document.querySelectorAll('.rpt-add-visual-menu').forEach(m => m.remove());
}


// ── Report theme font ─────────────────────────────────────────────────────
// Set as CSS variables on the canvas (report font) and on each visual frame
// (override), so everything inside follows without any renderer knowing:
// SVG chart text reads --font-sans, card numbers --font-display, tables
// inherit. The preview and PDF export render the same DOM, so they follow too.
function applyReportFonts() {
  const canvas = document.getElementById('reportCanvas');
  if (!canvas || typeof lmFontStack !== 'function') return;
  const setVars = (el, id) => {
    const stack = id ? lmFontStack(id) : '';
    ['--font-sans', '--font-display'].forEach(t => { if (stack) el.style.setProperty(t, stack); else el.style.removeProperty(t); });
    if (stack) el.style.fontFamily = 'var(--font-sans)'; else el.style.removeProperty('font-family');
  };
  setVars(canvas, reportTheme && reportTheme.font);
  const page = typeof currentPage === 'function' ? currentPage() : null;
  (page ? page.visuals : []).forEach(v => {
    const frame = canvas.querySelector(`.rpt-visual[data-id="${v.id}"]`);
    if (frame) setVars(frame, v.font || null);
  });
}

function setReportFont(id) {
  reportTheme = Object.assign({}, reportTheme, { font: id || null });
  applyReportFonts();
  computeAllVisibleVisuals();   // card values re-fit to the new letter widths
}

function setVisualFont(v, id) {
  v.font = id || null;
  applyReportFonts();
  renderOneVisual(v);
}

// Effects (Format > General > Effects), as Power BI's: a background, a
// border and a shadow, each on or off per visual. Visuals sit on the page
// with no border and no shadow unless asked; a visual saved before this has
// no `effects` and gets the same defaults.
const RPT_EFFECT_DEFAULTS = { background: true, border: false, shadow: false };
function rptEffects(v) { return Object.assign({}, RPT_EFFECT_DEFAULTS, (v && v.effects) || {}); }
function rptApplyEffects(el, v) {
  const fx = rptEffects(v);
  el.classList.toggle('fx-border', !!fx.border);
  el.classList.toggle('fx-shadow', !!fx.shadow);
  el.classList.toggle('fx-nobg', !fx.background);
}
function setVisualEffect(v, key, on) {
  if (!(key in RPT_EFFECT_DEFAULTS)) return;
  v.effects = Object.assign(rptEffects(v), { [key]: !!on });
  document.querySelectorAll(`.rpt-visual[data-id="${CSS.escape(String(v.id))}"]`)
    .forEach(el => { if (!el.classList.contains('rpt-focus-frame')) rptApplyEffects(el, v); });
}

// <select> for a font: first entry is the inherited value, then the list.
function reportFontSelectHtml(id, selected, inheritLabel) {
  const opts = (typeof LM_FONT_FAMILIES !== 'undefined' ? LM_FONT_FAMILIES : []);
  const group = (kind, title) => `<optgroup label="${title}">${opts.filter(f => f.kind === kind).map(f =>
    `<option value="${f.id}"${f.id === selected ? ' selected' : ''} style="font-family:${lmFontStack(f.id).replace(/"/g, '&quot;')}">${escHtml(f.label)}</option>`).join('')}</optgroup>`;
  return `<select class="pbi-search rpt-font-select" id="${id}"${selected ? ` style="font-family:${lmFontStack(selected).replace(/"/g, '&quot;')}"` : ''}>
    <option value=""${!selected ? ' selected' : ''}>${escHtml(inheritLabel)}</option>
    ${group('sans', 'Sans serif')}${group('mono', 'Monospace')}
  </select>`;
}

// ── Canvas ───────────────────────────────────────────────────────────────
function renderReportCanvas() {
  const canvas = document.getElementById('reportCanvas');
  if (!canvas) return;
  // A rebuilt canvas would duplicate a focused visual's body; close it first.
  if (typeof vaExitFocus === 'function' && vaFocusedId) vaExitFocus();
  canvas.innerHTML = '';
  const page = currentPage();
  if (typeof vaRenderCrossChip === 'function') vaRenderCrossChip();   // also on an empty page
  if (!page) return;

  if (!page.visuals.length) {
    // Readers (view mode, the Overview viewer) get no authoring prompt.
    canvas.innerHTML = (typeof reportEditMode !== 'undefined' && !reportEditMode)
      ? `<div class="empty-state rpt-empty"><h3>This page is empty</h3><p>Nothing has been added to this page yet.</p></div>`
      : (typeof rbaEmptyPageHtml === 'function' ? rbaEmptyPageHtml() : `<div class="empty-state rpt-empty">
      <h3>Build your report</h3>
      <p>Drag a field here or add a visual.</p>
      <button class="btn btn-primary btn-sm" onclick="addReportVisual()">+ Add Visual</button>
    </div>`);
    if (reportEditMode && typeof rbaWireEmptyPage === 'function') rbaWireEmptyPage(canvas);
    return;
  }

  page.visuals.slice().sort((a, b) => (a.z || 1) - (b.z || 1)).forEach(v => canvas.appendChild(buildVisualElement(v)));

  // A visual placed or resized past the wrapper's current size would simply
  // be clipped with no way to scroll to it — .rpt-canvas's min-width/height
  // of 100% only ever matches the wrapper, it does not grow to contain
  // absolutely-positioned children that overflow it. Sizing the canvas is now
  // the zoom module's job, because the size it needs depends on the scale;
  // this also re-honours a Fit-to-width promise after the report changes.
  if (typeof lmReapplyZoom === 'function') lmReapplyZoom();
  else {
    canvas.style.width = Math.max(100, ...page.visuals.map(v => v.x + v.w + 40)) + 'px';
    canvas.style.height = Math.max(100, ...page.visuals.map(v => v.y + v.h + 40)) + 'px';
  }

  applyReportFonts();   // before computing, so card values fit with the right letter widths
  if (typeof vaRenderCrumbs === 'function') page.visuals.forEach(x => vaRenderCrumbs(x));
  computeAllVisibleVisuals();
}

// A visual used to be locked to a single table: the second field from
// anywhere else was refused outright. That is what forced the Model tab to
// materialise a combined table before anyone could put "sales by product
// name" on a page.
//
// Now the question is not "is this the same table" but "is this table related
// to the ones already in use". If it is, the field is accepted and the join
// happens at render time (see tileSourceRows). If it is not, it is still
// refused — but the message says what is actually wrong and where to fix it.
function acceptFieldTable(v, table, wellsInUse) {
  if (!table || v.tableKey === table) return true;

  if (!wellsInUse) { v.tableKey = table; return true; }

  const wanted = [...new Set(visualTables(v).concat([table]))];
  if (typeof tablesAreRelated === 'function' && tablesAreRelated(wanted)) return true;

  showToast(
    shortTableName(table) + ' is not related to '
    + shortTableName(v.tableKey) + '. Add a relationship between them in the Model tab '
    + 'and the visual will combine them on its own.', 'error');
  return false;
}

// Drops directly onto a visual (rather than a specific well in the
// properties panel) don't specify which well — pick the sensible default:
// a numeric field/measure goes into the visual's Values-equivalent well,
// a dimension goes into whichever comes first that isn't Values. Reuses
// the same table-switch safety check the properties-panel well drop uses,
// so a visual never silently ends up mixing fields from two tables.
function addFieldToVisualDefaultWell(v, payload) {
  if (v.type === 'slicer') {
    v.slicerConfig.field = payload.field;
    return true;
  }
  const wells = wellsFor(v.type);
  const wellsInUse = wells.some(w => (w.key === 'values' ? v.values.length : v[w.key].length) > 0);
  if (!acceptFieldTable(v, payload.table, wellsInUse)) return false;
  // Which well a field belongs in depends on whether IT is numeric, and that
  // has to be read from the field's own table. Reading it from the globally
  // "current" table sent every numeric column of any other table into a
  // dimension well.
  const owner = payload.table && typeof availableTables !== 'undefined'
    ? (availableTables || []).find(t => t.key === payload.table) : null;
  const numericNames = owner ? (owner.numeric || []) : (fields.numeric || []);
  const isNumericField = payload.isMeasure || numericNames.includes(payload.field);
  let target = isNumericField ? wells.find(w => w.key === 'values') : wells.find(w => w.key !== 'values');
  if (!target) target = wells[0];
  if (!target) return false;
  if (target.key === 'values') {
    v.values.push({ name: payload.field, agg: payload.isMeasure ? 'measure' : 'sum', measureId: payload.isMeasure ? (measures.find(m => m.name === payload.field) || {}).id : undefined });
  } else if (!v[target.key].includes(payload.field)) {
    v[target.key].push(payload.field);
  }
  if (!payload.isMeasure) noteFieldTable(v, payload.field, payload.table);
  return true;
}

function buildVisualElement(v) {
  const el = document.createElement('div');
  el.className = 'rpt-visual' + (selectedVisualIds.includes(v.id) ? ' selected' : '');
  el.style.left = v.x + 'px'; el.style.top = v.y + 'px';
  el.style.width = v.w + 'px'; el.style.height = v.h + 'px';
  el.style.zIndex = v.z || 1;
  el.dataset.id = v.id;
  el.dataset.type = v.type;   // lets the stylesheet treat cards, tables and charts differently
  rptApplyEffects(el, v);

  const head = document.createElement('div');
  head.className = 'rpt-visual-head';
  head.innerHTML = `<span class="rpt-visual-title">${escHtml(v.title || v.type)}</span>`;
  // Focus / Show data / Sort / Export / More (report-visual-actions.js).
  head.appendChild(buildVisualActions(v));
  el.appendChild(head);

  const body = document.createElement('div');
  body.className = 'rpt-visual-body';
  body.id = 'rptVisualBody-' + v.id;
  el.appendChild(body);

  if (reportEditMode) {
    const handle = document.createElement('div');
    handle.className = 'rpt-resize-handle';
    el.appendChild(handle);
    wireVisualResize(handle, el, v);

    // Drag a field straight onto the visual — this is the natural,
    // expected interaction in any BI authoring tool, and previously the
    // ONLY way to add fields was the small wells in the properties panel,
    // which nothing on the canvas pointed a person toward.
    // "Add AUM to Y Axis": which well this drop will use (report-build-assist.js).
    // Set on dragenter as well as dragover: a pointer that stops as it
    // reaches the visual gets no dragover, and the hint should show at once.
    const markTarget = e => {
      e.preventDefault();
      el.classList.add('drop-target');
      if (typeof rbaDropHint === 'function' && rbaDrag) el.dataset.dropHint = rbaDropHint(v);
    };
    el.addEventListener('dragenter', markTarget);
    el.addEventListener('dragover', markTarget);
    el.addEventListener('dragleave', e => { if (!el.contains(e.relatedTarget)) { el.classList.remove('drop-target'); delete el.dataset.dropHint; } });
    el.addEventListener('drop', e => {
      e.preventDefault();
      el.classList.remove('drop-target');
      let payload;
      try { payload = JSON.parse(e.dataTransfer.getData('text/plain')); } catch (err) { return; }
      let added = false;
      (typeof rptPayloadFields === 'function' ? rptPayloadFields(payload) : [payload]).forEach(one => {
        if (payload && payload.hierarchy && fieldsInUse(v).has(one.field)) return;
        if (addFieldToVisualDefaultWell(v, one)) added = true;
      });
      if (added) {
        selectVisual(v.id);
        renderReportCanvas();
        renderPropertiesPanel();
      }
    });
  }

  el.addEventListener('mousedown', e => {
    if (e.target.closest('.rpt-resize-handle') || e.target.closest('.rpt-va')) return;
    if (!selectedVisualIds.includes(v.id)) selectVisual(v.id, e.shiftKey);
    if (!reportEditMode) return;
    if (e.target.closest('.rpt-visual-body')) return; // let clicks inside the body (e.g. a slicer) work normally
    wireVisualMove(e, el, v);
  });
  el.addEventListener('contextmenu', e => {
    e.preventDefault();
    if (!selectedVisualIds.includes(v.id)) selectVisual(v.id);
    openVisualContextMenu(v.id, null, e.clientX, e.clientY);
  });

  return el;
}

// Every pointer delta below is in SCREEN pixels while the visual's own
// coordinates are in CANVAS pixels. At any zoom but 100% those are different
// units — dragging at 50% moved a visual twice as far as the pointer — so
// each delta is divided by the scale before it is applied.
function lmZoomScale() {
  return (typeof lmCanvasZoom === 'number' && lmCanvasZoom > 0) ? lmCanvasZoom : 1;
}

// Grid on means snap on, at the grid's own 20px. Holding Alt while dragging
// places freely, the usual escape hatch in design tools.
const LM_SNAP_PX = 20;
function lmSnap(n, ev) {
  const on = typeof lmCanvasGrid === 'undefined' || lmCanvasGrid;
  if (!on || (ev && ev.altKey)) return n;
  return Math.round(n / LM_SNAP_PX) * LM_SNAP_PX;
}

function wireVisualMove(e, el, v) {
  e.preventDefault();
  const startX = e.clientX, startY = e.clientY;
  const z = lmZoomScale();
  // Every selected visual moves together, so dragging one of a multi-select
  // keeps the group's relative layout intact.
  const moving = (selectedVisualIds.includes(v.id) ? selectedVisualIds : [v.id]).map(findVisual).filter(Boolean);
  const origins = moving.map(m => ({ v: m, x: m.x, y: m.y }));
  // Visuals stay on the page, as in Power BI. A visual already past the
  // edge (from before a page-size change) is not pulled back by the drag.
  const bounds = typeof rptPageBounds === 'function' ? rptPageBounds(currentPage()) : { w: Infinity, h: Infinity };
  const maxX = o => Math.max(o.x, bounds.w - o.v.w), maxY = o => Math.max(o.y, bounds.h - o.v.h);
  const move = ev => {
    const dx = (ev.clientX - startX) / z, dy = (ev.clientY - startY) / z;
    // Snap the dragged visual and carry the rest of a multi-select by the
    // same amount, so a group keeps its shape instead of each one rounding.
    const lead = origins.find(o => o.v.id === v.id) || origins[0];
    const sdx = lmSnap(lead.x + dx, ev) - lead.x, sdy = lmSnap(lead.y + dy, ev) - lead.y;
    origins.forEach(o => {
      o.v.x = Math.max(0, Math.min(maxX(o), o.x + sdx));
      o.v.y = Math.max(0, Math.min(maxY(o), o.y + sdy));
      const domEl = document.querySelector('.rpt-visual[data-id="' + o.v.id + '"]');
      if (domEl) { domEl.style.left = o.v.x + 'px'; domEl.style.top = o.v.y + 'px'; }
    });
  };
  const up = () => {
    window.removeEventListener('mousemove', move);
    window.removeEventListener('mouseup', up);
  };
  window.addEventListener('mousemove', move);
  window.addEventListener('mouseup', up);
}

function wireVisualResize(handle, el, v) {
  handle.addEventListener('mousedown', e => {
    e.preventDefault(); e.stopPropagation();
    const startX = e.clientX, startY = e.clientY, startW = v.w, startH = v.h;
    const z = lmZoomScale();
    const b = typeof rptPageBounds === 'function' ? rptPageBounds(currentPage()) : { w: Infinity, h: Infinity };
    const capW = Math.max(startW, b.w - v.x), capH = Math.max(startH, b.h - v.y);
    const move = ev => {
      // Snap the far edge, not the size, so a resized visual ends on a line.
      // It stops at the page edge.
      v.w = Math.min(capW, Math.max(160, lmSnap(v.x + startW + (ev.clientX - startX) / z, ev) - v.x));
      v.h = Math.min(capH, Math.max(120, lmSnap(v.y + startH + (ev.clientY - startY) / z, ev) - v.y));
      el.style.width = v.w + 'px'; el.style.height = v.h + 'px';
    };
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      computeAllVisibleVisuals();
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  });
}

// Rubber-band select: mousedown on empty canvas draws a selection rect;
// any visual it intersects on mouseup gets selected.
function initCanvasRubberBand() {
  const wrap = document.getElementById('reportCanvas');
  if (!wrap) return;
  wrap.addEventListener('mousedown', e => {
    if (e.target !== wrap || !reportEditMode) return;
    const startX = e.offsetX, startY = e.offsetY;
    const box = document.createElement('div');
    box.className = 'rpt-rubber-band';
    wrap.appendChild(box);
    const move = ev => {
      const x = Math.min(startX, ev.offsetX ?? startX), y = Math.min(startY, ev.offsetY ?? startY);
      const w = Math.abs((ev.offsetX ?? startX) - startX), h = Math.abs((ev.offsetY ?? startY) - startY);
      box.style.left = x + 'px'; box.style.top = y + 'px'; box.style.width = w + 'px'; box.style.height = h + 'px';
    };
    const up = ev => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      // Read the band in the canvas's own units — the same units the box was
      // drawn in and the same units the visuals are positioned in. Its
      // bounding rect is in screen pixels and disagrees with both at any zoom
      // other than 100%.
      const bLeft = parseFloat(box.style.left) || 0;
      const bTop = parseFloat(box.style.top) || 0;
      const bW = parseFloat(box.style.width) || 0;
      const bH = parseFloat(box.style.height) || 0;
      box.remove();
      const page = currentPage();
      if (page && (bW > 4 || bH > 4)) {
        const bRight = bLeft + bW, bBottom = bTop + bH;
        const sel = page.visuals.filter(v => {
          const left = v.x, top = v.y, right = v.x + v.w, bottom = v.y + v.h;
          return left < bRight && right > bLeft && top < bBottom && bottom > bTop;
        }).map(v => v.id);
        selectedVisualIds = sel;
      } else {
        selectedVisualIds = [];
      }
      renderReportCanvas();
      renderPropertiesPanel();
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  });
}

// ── Context menu (right-click a visual) ─────────────────────────────────
function initReportCanvasKeyboard() {
  document.addEventListener('keydown', e => {
    const wrap = document.getElementById('pivotViewWrap');
    if (!wrap || wrap.style.display === 'none') return;
    const tag = (document.activeElement && document.activeElement.tagName) || '';
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
    if (!selectedVisualIds.length && e.key !== 'Escape') return;

    if (e.key === 'Escape') { selectedVisualIds = []; renderReportCanvas(); renderPropertiesPanel(); }
    else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteSelectedVisuals(); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') { e.preventDefault(); duplicateSelectedVisuals(); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') { e.preventDefault(); copySelectedVisuals(); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') { e.preventDefault(); pasteVisuals(); }
    else if (e.key === ']') { selectedVisualIds.forEach(bringForward); renderReportCanvas(); }
    else if (e.key === '[') { selectedVisualIds.forEach(sendBackward); renderReportCanvas(); }
  });
}
document.addEventListener('DOMContentLoaded', initReportCanvasKeyboard);

function openVisualContextMenu(id, anchorEl, clientX, clientY) {
  closeAnyOpenMenu();
  const v = findVisual(id);
  if (!v) return;
  const menu = document.createElement('div');
  menu.className = 'rpt-context-menu';
  if (!anchorEl) { menu.style.left = clientX + 'px'; menu.style.top = clientY + 'px'; }
  const items = [
    ['Edit', () => selectVisual(id)],
    ['Duplicate', () => { selectedVisualIds = [id]; duplicateSelectedVisuals(); }],
    ['Copy', () => { selectedVisualIds = [id]; copySelectedVisuals(); }],
    // Focus, Show data, Sort and Export are buttons on the visual's header
    // now (report-visual-actions.js); "Explore" here only ever ran Focus.
    ['Drill Down', () => drillDownVisual(id)],
    ['Drill Through', () => drillThroughVisual(id)],
    ['Delete', () => { selectedVisualIds = [id]; deleteSelectedVisuals(); }],
  ];
  items.forEach(([label, fn]) => {
    const item = document.createElement('div');
    item.className = 'rpt-context-item' + (label === 'Delete' ? ' danger' : '');
    item.textContent = label;
    item.addEventListener('click', () => { fn(); closeAnyOpenMenu(); });
    menu.appendChild(item);
  });
  document.body.appendChild(menu);
  armOutsideClose(menu, anchorEl);
}

// "Focus" / "Explore" — expands one visual to fill the canvas temporarily;
// clicking again (via the same toggle) restores it. Simpler than a real
// modal-based explore view, but genuinely shows the visual full-size,
// not a fake state.
// Focus and Show data live in report-visual-actions.js.

// A genuine "next level of detail" drill down, not a fake menu item: adds
// the next dimension not already in the visual's row well — the same
// accumulate-rather-than-replace principle the Pivot Builder's drill down
// uses, scoped here to one visual's own wells instead of a single global
// zones object.
function drillDownVisual(id) {
  const v = findVisual(id);
  if (!v) return;
  if (!('rows' in v)) { showToast('This visual type has no row field to drill into'); return; }
  const meta = availableTables.find(t => t.key === v.tableKey);
  const dims = meta ? meta.dimensions : [];
  const next = dims.find(d => !v.rows.includes(d));
  if (!next) { showToast('No further fields to drill into on this table'); return; }
  v.rows.push(next);
  renderOneVisual(v);
  if (selectedVisualIds.includes(id)) renderPropertiesPanel();
  showToast(`Drilled into "${next}"`);
}

// Drill through reuses the exact same underlying-rows overlay Show Data
// uses — the distinction from Show Data is conceptual (you'd reach this
// after drilling into a specific point), not a different mechanism; both
// honestly show real filtered rows rather than fabricating a separate view.
function drillThroughVisual(id) {
  showVisualData(id);
}

// Generic version of viz-pane.js's showDrillThrough — that one is tightly
// coupled to the old pivot's drillPath state; this one just shows whatever
// rows it's handed, reusing the same .dt-overlay styling.
// opts.tabs: [{ label, rows, total?, note? }] shows a tab per row set (Show
// data uses it for "Shown in the visual" / "Underlying rows").
function showRowsOverlay(rows, title, opts) {
  const tabs = (opts && opts.tabs && opts.tabs.length) ? opts.tabs : [{ label: 'Underlying rows', rows }];
  const overlay = document.createElement('div');
  overlay.className = 'dt-overlay';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-label', (title || 'Data') + ', data');
  const panel = document.createElement('div');
  panel.className = 'dt-panel';

  const head = document.createElement('div');
  head.className = 'dt-head';
  head.innerHTML = `<div><div class="dt-title">${tabs.length > 1 ? 'Data' : escHtml(tabs[0].label)}</div><div class="dt-sub">${escHtml(title || '')}</div></div>`;
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'dt-close';
  close.setAttribute('aria-label', 'Close');
  close.textContent = '\u00d7';
  head.appendChild(close);

  const tabBar = document.createElement('div');
  tabBar.className = 'dt-tabs';
  tabBar.setAttribute('role', 'tablist');
  if (tabs.length < 2) tabBar.hidden = true;
  const body = document.createElement('div');
  body.className = 'dt-body';
  const foot = document.createElement('div');
  foot.className = 'dt-foot';
  const stat = document.createElement('span');
  stat.className = 'dt-stat';
  foot.appendChild(stat);

  const show = i => {
    const t = tabs[i];
    tabBar.querySelectorAll('button').forEach((b, k) => { b.classList.toggle('active', k === i); b.setAttribute('aria-selected', k === i ? 'true' : 'false'); });
    const list = t.rows || [];
    if (t.note) body.innerHTML = `<div class="no-saved" style="padding:24px;text-align:center;">${escHtml(t.note)}</div>`;
    else if (!list.length) body.innerHTML = '<div class="no-saved" style="padding:24px;text-align:center;">No rows.</div>';
    else {
      const cols = Object.keys(list[0]);
      let html = '<div class="pivot-scroll"><table><thead><tr>' + cols.map(c => `<th>${escHtml(c)}</th>`).join('') + '</tr></thead><tbody>';
      list.forEach(r => {
        html += '<tr>' + cols.map(c => {
          const v = r[c];
          const isNum = typeof v === 'number';
          return `<td class="${isNum ? 'num-cell' : ''}">${v == null ? '\u2014' : escHtml(isNum ? fmt(v) : String(v))}</td>`;
        }).join('') + '</tr>';
      });
      body.innerHTML = html + '</tbody></table></div>';
    }
    const total = t.total != null ? t.total : list.length;
    stat.textContent = `${total.toLocaleString()} row${total === 1 ? '' : 's'}` + (total > list.length ? `, first ${list.length.toLocaleString()} shown` : '');
  };
  tabs.forEach((t, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('role', 'tab');
    b.textContent = t.label;
    b.addEventListener('click', () => show(i));
    tabBar.appendChild(b);
  });

  const dismiss = () => { overlay.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = e => { if (e.key === 'Escape') { e.stopPropagation(); dismiss(); } };
  close.addEventListener('click', dismiss);
  document.addEventListener('keydown', onKey);
  panel.appendChild(head); panel.appendChild(tabBar); panel.appendChild(body); panel.appendChild(foot);
  overlay.appendChild(panel);
  overlay.addEventListener('click', e => { if (e.target === overlay) dismiss(); });
  document.body.appendChild(overlay);
  show(0);
  close.focus();
}

// ── Compute + render each visual on the current page ────────────────────
function computeAllVisibleVisuals() {
  const page = currentPage();
  if (!page) return;
  page.visuals.forEach(v => renderOneVisual(v));
}

const UNAVAILABLE_VISUAL_REASONS = {
  default: 'This visual type is not available in this version. Pick another type in the Visualizations pane.',
};

// A visual whose related-table join duplicated rows (resolveModelRows'
// `fanout`) has inflated sums and counts. Say so in its header, with which
// relationship did it and what to do, rather than show a wrong total
// quietly. Cleared at the start of every render, so it goes away once the
// model is fixed.
function rptMarkFanout(v, fanout) {
  const head = document.querySelector(`.rpt-visual[data-id="${CSS.escape(String(v.id))}"] .rpt-visual-head`);
  if (!head) return;
  const old = head.querySelector('.rpt-visual-warn');
  if (old) old.remove();
  if (!fanout || !fanout.length) return;
  const name = k => (typeof mdlName === 'function' ? mdlName(k) : k);
  const lines = fanout.map(f => `${name(f.from)} to ${name(f.to)}: ${f.before.toLocaleString()} rows became ${f.after.toLocaleString()}`);
  const tip = 'Some rows were counted more than once, so sums and counts here are too high.\n'
    + lines.join('\n')
    + '\nA key on the second table repeats (a many-to-many relationship). Check the relationship in Model, or join through a table with one row per key.';
  const el = document.createElement('span');
  el.className = 'rpt-visual-warn';
  el.setAttribute('role', 'status');
  el.title = tip;
  el.setAttribute('aria-label', tip.replace(/\n/g, ' '));
  el.innerHTML = (typeof icon === 'function' ? icon('alert-triangle', { size: 12 }) : '') + '<span>Totals may be inflated</span>';
  const title = head.querySelector('.rpt-visual-title');
  if (title && title.nextSibling) head.insertBefore(el, title.nextSibling); else head.appendChild(el);
}

function renderOneVisual(v) {
  const holder = document.getElementById('rptVisualBody-' + v.id);
  if (!holder) return;
  rptMarkFanout(v, null);

  if (!IMPLEMENTED_VISUAL_TYPES.has(v.type)) {
    // Reached only by a visual saved with a type this version cannot draw
    // (the picker greys those out). Say why and what to do, not how the
    // code is organised; the old note read "renderer not built yet in this
    // phase".
    holder.innerHTML = `<div class="rpt-not-implemented">
      <div class="rpt-ni-label">${escHtml((VISUAL_TYPES.find(t => t.id === v.type) || {}).label || v.type)}</div>
      <div class="rpt-ni-note">${escHtml(UNAVAILABLE_VISUAL_REASONS[v.type] || UNAVAILABLE_VISUAL_REASONS.default)}</div>
    </div>`;
    return;
  }

  if (v.type === 'slicer') { renderSlicerVisual(holder, v); return; }
  // In drill mode a chart draws one level of its categories at a time.
  const view = typeof vaDrillView === 'function' ? vaDrillView(v) : v;

  // ── Server-side aggregation, when it can't change the answer ──────────
  // The volume spike measured this same render path shipping 254 MB to the
  // browser to produce a 276-cell grid, and crashing outright above ~2M
  // rows. When the source is a real SQL table and nothing about the visual
  // needs raw rows, ask the database to GROUP BY instead and render the few
  // hundred rows it returns. serverAggregateSync decides; anything it won't
  // take falls straight through to the existing in-browser engine below,
  // unchanged.
  // The server-aggregated branch below renders through a shallow copy of the
  // visual (its value fields are rewritten for that render). Object-valued
  // state has to already exist on the real visual so the copy shares the same
  // objects — otherwise a matrix would create its expand/collapse state on the
  // throwaway copy and forget it on every repaint.
  if (v.type === 'matrix' && typeof matrixOpts === 'function') { matrixOpts(v); matrixExpandedMap(v); }

  // The pushdown serialises value lists only. An Advanced or Top-N filter
  // cannot be expressed that way, so sending the query anyway would return
  // rows that quietly ignore the condition. Fall through to the in-browser
  // engine, which applies every mode.
  // A visual that spans related tables cannot be pushed down either: the
  // aggregate endpoint takes one table name, and sending it the fact table
  // alone would GROUP BY a dimension column that is not in it.
  const spansTables = typeof visualIsMultiTable === 'function' && visualIsMultiTable(v);
  const pushdownSafe = !spansTables
    && (typeof reportHasAdvancedFilters !== 'function' || !reportHasAdvancedFilters(v));

  const agg = pushdownSafe ? serverAggregateSync({
    table: v.tableKey || currentTable,
    rowKeys: view.rows, colKeys: v.cols, measures: v.values,
    filters: mergedFiltersFor(v),
  }, () => renderOneVisual(v)) : { status: 'skip' };

  if (agg.status === 'pending') {
    holder.innerHTML = '<div class="loading" style="padding:16px;justify-content:center;">'
      + '<div class="spinner"></div> Aggregating in SQL…</div>';
    return;
  }
  if (agg.status === 'truncated') {
    holder.innerHTML = '<div class="no-saved" role="status" style="padding:18px;text-align:center;color:var(--warning);">'
      + 'This visual has more than ' + Number(agg.limit).toLocaleString() + ' groups. '
      + 'Add a filter or remove a high-cardinality field to see complete results.</div>';
    return;
  }
  if (agg.status === 'ready') {
    // The filters were part of the query, so they are not re-applied here.
    // The value fields are the rewritten ones (an average arrives as a
    // sum/count ratio), which is why they replace v.values for this render.
    // The rewritten fields are SQL aliases, so any per-visual rename has to
    // travel separately or it would be lost on exactly the large tables where
    // the pushdown is worth having.
    renderVisualFromRows(holder, {
      ...view, values: agg.fields, preFiltered: true, _aliases: valueAliasMap(v),
    }, agg.rows);
    return;
  }

  // A measure the model no longer has evaluates to nothing, which a card
  // printed as 0: a wrong number that looks like a real one. Say which
  // measure is missing instead, as Power BI does.
  const lostMeasures = (v.values || []).filter(f => f && f.agg === 'measure'
    && typeof measures !== 'undefined' && !measures.some(m => m.id === f.measureId));
  if (lostMeasures.length) {
    holder.innerHTML = '<div class="no-saved rpt-missing-measure" role="status" style="padding:16px;text-align:center;color:var(--warning);">'
      + 'This visual uses ' + (lostMeasures.length === 1 ? 'the measure ' : 'the measures ')
      + lostMeasures.map(f => '<strong>' + escHtml(f.name) + '</strong>').join(', ')
      + ', which ' + (lostMeasures.length === 1 ? 'is' : 'are') + ' not in the model. '
      + 'Create ' + (lostMeasures.length === 1 ? 'it' : 'them') + ' again in the Model tab, or remove '
      + (lostMeasures.length === 1 ? 'it' : 'them') + ' from Values.</div>';
    return;
  }

  const source = tileSourceRows(v);
  if (source.unrelated) {
    holder.innerHTML = '<div class="no-saved" style="padding:16px;text-align:center;">'
      + 'This visual uses fields from <strong>' + escHtml(shortTableName(source.missing)) + '</strong>, '
      + 'which has no relationship to the others. Add one in the Model tab.</div>';
    return;
  }
  if (!source.ready) {
    holder.innerHTML = '<div class="loading" style="padding:16px;justify-content:center;">'
      + '<div class="spinner"></div> ' + (visualIsMultiTable(v) ? 'Combining related tables…' : 'Loading…') + '</div>';
    return;
  }
  let filteredRows = source.rows;
  filteredRows = applyReportScopedFilters(filteredRows, v);

  renderVisualFromRows(holder, view, filteredRows);
  rptMarkFanout(v, source.fanout);
}

// Everything from "we have the rows" onwards, shared by both engines so a
// visual looks and behaves identically whichever one produced its numbers.
function renderVisualFromRows(holder, v, filteredRows) {

  // Matrix builds its own row/column hierarchy from the raw rows rather
  // than the flat {labels, datasets} shape a chart needs, so it branches
  // before computeTileChartData — but after every filter has been applied,
  // so report/page/visual filters and slicers affect it like anything else.
  if (v.type === 'matrix') { renderMatrixVisual(holder, v, filteredRows); return; }

  const chartData = computeTileChartData(v, filteredRows);
  if (!chartData) {
    // Say which field is missing, with a button to add it.
    if (typeof rbaEmptyVisualHtml === 'function') { holder.innerHTML = rbaEmptyVisualHtml(v); rbaWireEmptyVisual(holder, v); }
    else holder.innerHTML = '<div class="no-saved" style="padding:16px;text-align:center;">Add fields to the wells on the right.</div>';
    return;
  }
  applyValueAliases(v, chartData);
  applyVisualSort(v, chartData);   // before overlays, so they follow the sorted order
  applyAnalyticsOverlays(v, chartData);
  // What is on screen, kept for Export to Excel. Recorded here because this
  // is the one point both engines (SQL pushdown and in-browser) pass through,
  // so the export can never disagree with the visual it came from.
  (window.reportVisualData = window.reportVisualData || {})[v.id] = {
    labels: chartData.labels.slice(), datasets: chartData.datasets.map(d => ({ label: d.label, data: d.data.slice() })),
  };

  const def = chartTypeDef(v.type === 'card' ? 'kpi' : v.type);
  if (v.type === 'table') {
    // Rows cross-filter the page, like chart bars (report-visual-actions.js).
    const interact = typeof vaInteract === 'function' ? vaInteract(v, chartData) : null;
    renderTileTable(holder, v, chartData, interact ? { interact } : undefined);
    appendReportTableTotal(holder, v, chartData);
    return;
  }
  if (v.type === 'kpi' || v.type === 'card') {
    holder.innerHTML = '';
    const labels = v.type === 'card' ? chartData.labels.slice(0, 1) : chartData.labels;
    const datasets = v.type === 'card' ? chartData.datasets.map(d => ({ ...d, data: d.data.slice(0, 1) })) : chartData.datasets;
    renderKpiCardsWith(holder, labels, datasets, v.viz);
    if (v.type === 'card') fitCardValue(holder);
    return;
  }
  if (v.type === 'map' && typeof rptRenderMap === 'function') { rptRenderMap(holder, v, chartData); return; }
  const cv = document.createElement('canvas');
  holder.innerHTML = '';
  holder.appendChild(cv);
  const saved = vizConfig;
  vizConfig = v.viz;
  try {
    /* Size the chart to the tile it sits in. The chart engine draws at a
       fixed height (Format > Style > Height, 340px by default), which is
       right for the Pivot Builder but wrong on a canvas where the person has
       already sized the tile: a 320px-tall donut tile clipped the bottom of
       the ring and its whole legend, and the trend line ran off the bottom
       of its panel. The tile is the height the person asked for. */
    const fit = reportChartFitHeight(holder);
    // _interact makes bars, points and slices clickable (cross-filter,
    // drill); a copy, so it is never saved into the visual's settings.
    const interact = typeof vaInteract === 'function' ? vaInteract(v, chartData) : null;
    const draw = h => renderThemedChart(cv, v.type, chartData.labels, chartData.datasets,
      () => reportChartInstances[v.id], inst => { reportChartInstances[v.id] = inst; },
      { ...v.viz, ...(h ? { style: { ...(v.viz.style || {}), height: h } } : {}), ...(interact ? { _interact: interact } : {}) });
    draw(fit);
    // A legend under the plot takes room the first pass could not know about.
    if (fit) {
      const host = holder.querySelector('.bk-host');
      const over = host ? host.scrollHeight - fit : 0;
      if (over > 2) draw(Math.max(120, fit - over));
    }
  } catch (e) {
    holder.innerHTML = `<div class="no-saved" style="padding:16px;text-align:center;color:var(--danger);">Couldn't render (${escHtml(e.message)}).</div>`;
  } finally {
    vizConfig = saved;
  }
}

// A card's value must fit its card. The full number in the visual's own
// format ran past the right edge of a narrow card (91,09,67,51,673). Shrink
// the text first, down to a floor that is still readable; only if the full
// number cannot fit even then, show the compact form (91.1B). The exact
// figure stays in the tooltip either way. Re-runs whenever the visual is
// rendered, which includes after it is resized.
const CARD_VALUE_MIN_PX = 14;
function fitCardValue(holder) {
  const el = holder.querySelector('.kpi-value');
  if (!el) return;
  const cs = getComputedStyle(holder);
  const avail = holder.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0) - 4;
  if (avail <= 0) return; // not laid out yet (hidden page)
  el.style.whiteSpace = 'nowrap';
  el.style.fontSize = '';
  let size = parseFloat(getComputedStyle(el).fontSize) || 32;
  while (el.scrollWidth > avail && size > CARD_VALUE_MIN_PX) {
    size -= 1;
    el.style.fontSize = size + 'px';
  }
  if (el.scrollWidth > avail && el.dataset.compact) {
    el.textContent = el.dataset.compact;
    el.classList.add('kpi-value-compact');
  }
}

// A Total row under a report table, the way every BI table shows one by
// default. Only for measures where adding up the rows IS the total — a sum or
// a count. The total of an average is not the sum of the averages, so those
// cells are left empty rather than showing a wrong figure. Column-split
// tables keep no total: their datasets are cross-products of fields.
function appendReportTableTotal(holder, v, chartData) {
  const table = holder.querySelector('table.dash-tile-table');
  if (!table || (v.cols && v.cols.length) || chartData.labels.length < 2) return;
  const additive = (v.values || []).map(f => f && (f.agg === 'sum' || f.agg === 'count') && !f.isMeasure && !f.measure);
  if (!additive.some(Boolean)) return;
  let html = '<tfoot><tr class="total-row"><td class="row-key">Total</td>';
  chartData.datasets.forEach((d, i) => {
    let cell = '';
    if (additive[i]) {
      const sum = d.data.reduce((a, x) => a + (Number.isFinite(Number(x)) ? Number(x) : 0), 0);
      const saved = vizConfig; vizConfig = v.viz;
      try { cell = vizFormatNumber(sum); } finally { vizConfig = saved; }
    }
    html += `<td class="num-cell">${escHtml(cell)}</td>`;
  });
  table.insertAdjacentHTML('beforeend', html + '</tr></tfoot>');
}

// The drawable height inside a visual's body, or 0 when it cannot be measured
// yet (a hidden page, or a body that has not been laid out), in which case the
// chart keeps its configured height rather than collapsing to nothing.
function reportChartFitHeight(holder) {
  const h = holder.clientHeight;
  if (!h) return 0;
  const cs = getComputedStyle(holder);
  const pad = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
  return Math.max(120, Math.floor(h - pad - 2));
}

// ── Per-visual field renames ─────────────────────────────────────────────
// "Rename for this visual" in a Values well sets an alias. It is applied to
// the finished dataset labels rather than to the value fields themselves,
// because those names are also the keys the aggregation reads — renaming
// them at source would break the lookup, not the caption.
function valueAliasMap(v) {
  const out = {};
  (v.values || []).forEach(x => { if (x.alias) out[x.name] = x.alias; });
  return out;
}

function applyValueAliases(v, chartData) {
  const alias = v._aliases || valueAliasMap(v);
  const names = Object.keys(alias);
  if (!names.length) return;
  chartData.datasets.forEach(d => {
    if (!d.label) return;
    names.forEach(name => {
      // A dataset is labelled either "<field>" or "<legend value> — <field>",
      // so the alias replaces the field half and leaves the legend alone.
      if (d.label === name) d.label = alias[name];
      else if (d.label.endsWith(' — ' + name)) {
        d.label = d.label.slice(0, d.label.length - name.length) + alias[name];
      }
    });
  });
}

// Report/Page/Visual filters + any active slicer, applied in that order —
// each one narrows further. Report-level reuses the existing reportFilters
// global via applyAllFilters (same mechanism the old Pivot Builder used);
// Page and Visual are new, narrower scopes on top of it.
function applyReportScopedFilters(rows, v) {
  let out = applyAllFilters(rows, v.filters);
  const page = currentPage();
  if (page && page.pageFilters) {
    Object.entries(page.pageFilters).forEach(([field, values]) => {
      if (values && values.size) out = out.filter(r => values.has(String(r[field])));
    });
  }
  // Advanced and Top-N filters, in the same widest-to-narrowest order. Basic
  // value lists were handled above by the Set-based path they have always
  // used; only the two new modes come through here.
  if (typeof applyAdvancedFilterMap === 'function') {
    // Numeric-vs-text decides which comparison a condition runs, so read it
    // from the visual's OWN table. Falling back to the globally current
    // table would compare a number as a string the moment a visual points
    // somewhere else.
    const owner = v.tableKey && typeof availableTables !== 'undefined'
      ? (availableTables || []).find(t => t.key === v.tableKey) : null;
    const numericNames = owner ? (owner.numeric || []) : ((fields && fields.numeric) || []);
    out = applyAdvancedFilterMap(out, typeof reportAdvFilters !== 'undefined' ? reportAdvFilters : null, reportFilters, numericNames);
    if (page) out = applyAdvancedFilterMap(out, page.advFilters, page.pageFilters, numericNames);
    out = applyAdvancedFilterMap(out, v.advFilters, v.filters, numericNames);
  }
  if (reportSlicerSelection.field && reportSlicerSelection.values.size) {
    out = out.filter(r => reportSlicerSelection.values.has(String(r[reportSlicerSelection.field])));
  }
  // Cross-filter from a clicked chart, and this visual's drill path.
  if (typeof applyInteractionFilters === 'function') out = applyInteractionFilters(out, v);
  return out;
}

// The same four filter scopes as applyReportScopedFilters, but as data
// rather than as a filtering pass — this is what gets sent to SQL Server so
// a pushed-down query narrows exactly as the in-browser engine would.
// Kept next to applyReportScopedFilters deliberately: if one gains a scope,
// the other has to, or the two engines stop agreeing.
function mergedFiltersFor(v) {
  const out = {};
  const add = (field, values) => {
    if (!values || !values.size) return;
    out[field] = out[field] ? out[field].filter(x => values.has(x)) : [...values];
  };
  Object.entries(reportFilters || {}).forEach(([f, vals]) => add(f, vals));
  Object.entries(v.filters || {}).forEach(([f, vals]) => add(f, vals));
  const page = currentPage();
  if (page && page.pageFilters) Object.entries(page.pageFilters).forEach(([f, vals]) => add(f, vals));
  if (reportSlicerSelection.field) add(reportSlicerSelection.field, reportSlicerSelection.values);
  // Same cross-filter and drill path as the in-browser engine.
  return typeof addInteractionFilters === 'function' ? addInteractionFilters(v, out) : out;
}

// Real, computed overlays — not decoration. Average/target/reference are
// flat lines at a computed or given value; trend is an actual least-squares
// fit over the first dataset, same math a "trend line" is supposed to mean.
function applyAnalyticsOverlays(v, chartData) {
  if (!v.analytics || !chartData.datasets.length) return;
  const base = chartData.datasets[0].data.filter(n => typeof n === 'number' && !isNaN(n));
  if (!base.length) return;

  if (v.analytics.average) {
    const avg = base.reduce((a, b) => a + b, 0) / base.length;
    chartData.datasets.push({ label: 'Average', data: chartData.labels.map(() => avg), isAnalytics: true });
  }
  if (typeof v.analytics.target === 'number') {
    chartData.datasets.push({ label: 'Target', data: chartData.labels.map(() => v.analytics.target), isAnalytics: true });
  }
  if (typeof v.analytics.referenceLine === 'number') {
    chartData.datasets.push({ label: 'Reference', data: chartData.labels.map(() => v.analytics.referenceLine), isAnalytics: true });
  }
  if (v.analytics.trend && base.length >= 2) {
    const n = base.length;
    const xs = base.map((_, i) => i);
    const meanX = xs.reduce((a, b) => a + b, 0) / n, meanY = base.reduce((a, b) => a + b, 0) / n;
    let num = 0, den = 0;
    for (let i = 0; i < n; i++) { num += (xs[i] - meanX) * (base[i] - meanY); den += (xs[i] - meanX) ** 2; }
    const slope = den ? num / den : 0, intercept = meanY - slope * meanX;
    chartData.datasets.push({ label: 'Trend', data: xs.map(x => slope * x + intercept), isAnalytics: true });
  }
}

// ── Slicers ──────────────────────────────────────────────────────────────
// A slicer is a real report-scoped filter control, not a placeholder — it
// narrows every other visual on the page via applyReportScopedFilters
// above. One active slicer selection per page keeps this simple and
// predictable rather than trying to compose multiple slicers' logic.
let reportSlicerSelection = { field: null, values: new Set() };

function renderSlicerVisual(holder, v) {
  const field = v.slicerConfig && v.slicerConfig.field;
  if (!field) {
    holder.innerHTML = '<div class="no-saved" style="padding:16px;text-align:center;">Pick a field for this slicer in the Build tab.</div>';
    return;
  }
  const source = tileSourceRows(v);
  if (source.unrelated) {
    holder.innerHTML = '<div class="no-saved" style="padding:16px;text-align:center;">'
      + 'This visual uses fields from <strong>' + escHtml(shortTableName(source.missing)) + '</strong>, '
      + 'which has no relationship to the others. Add one in the Model tab.</div>';
    return;
  }
  if (!source.ready) {
    holder.innerHTML = '<div class="loading" style="padding:16px;justify-content:center;">'
      + '<div class="spinner"></div> ' + (visualIsMultiTable(v) ? 'Combining related tables…' : 'Loading…') + '</div>';
    return;
  }
  const distinct = [...new Set(source.rows.map(r => r[field]).filter(x => x !== null && x !== undefined))].sort();
  const mode = (v.slicerConfig && v.slicerConfig.mode) || 'list';

  if (mode === 'dropdown') {
    const active = reportSlicerSelection.field === field && reportSlicerSelection.values.size === 1
      ? [...reportSlicerSelection.values][0] : '';
    holder.innerHTML = `<select class="chart-type-select" style="width:100%;">
      <option value="">All</option>
      ${distinct.map(d => `<option value="${escAttr(String(d))}" ${String(d) === active ? 'selected' : ''}>${escHtml(String(d))}</option>`).join('')}
    </select>`;
    holder.querySelector('select').addEventListener('change', e => {
      applySlicerSelection(field, e.target.value ? [e.target.value] : []);
    });
    return;
  }

  // list / buttons / search all render as a clickable value list, which is
  // the honest, working core of a slicer — dropdown and this list cover the
  // bulk of real slicer usage without inventing a calendar/range widget
  // that has no data type awareness behind it yet.
  let html = '';
  if (mode === 'search') html = '<input type="text" class="field-search" placeholder="Search…" style="margin-bottom:6px;"/>';
  html += '<div class="rpt-slicer-list">';
  distinct.forEach(d => {
    const isActive = reportSlicerSelection.field === field && reportSlicerSelection.values.has(String(d));
    html += `<div class="rpt-slicer-item${isActive ? ' active' : ''}" data-val="${escAttr(String(d))}">${escHtml(String(d))}</div>`;
  });
  html += '</div>';
  holder.innerHTML = html;
  const searchInput = holder.querySelector('.field-search');
  if (searchInput) searchInput.addEventListener('input', () => {
    const q = searchInput.value.toLowerCase();
    holder.querySelectorAll('.rpt-slicer-item').forEach(el => {
      el.style.display = el.textContent.toLowerCase().includes(q) ? '' : 'none';
    });
  });
  holder.querySelectorAll('.rpt-slicer-item').forEach(item => {
    item.addEventListener('click', () => {
      const val = item.dataset.val;
      const current = reportSlicerSelection.field === field ? new Set(reportSlicerSelection.values) : new Set();
      if (current.has(val)) current.delete(val); else current.add(val);
      applySlicerSelection(field, [...current]);
    });
  });
}

function applySlicerSelection(field, values) {
  reportSlicerSelection = { field, values: new Set(values) };
  computeAllVisibleVisuals();
}

function clearSlicerSelection() {
  reportSlicerSelection = { field: null, values: new Set() };
  computeAllVisibleVisuals();
}

// ── Add Visual picker ────────────────────────────────────────────────────
// Clicking "Add visual" used to open a pop-up list of seventeen types before
// anything appeared on the canvas — a decision demanded before there was
// anything to look at. It now drops a Table straight onto the page, which is
// the type that renders usefully with any field you give it, and the always-
// visible gallery in the Visualizations pane retypes it in one click. The
// old signature is kept so any remaining caller still works.
function openAddVisualMenu() {
  addReportVisual();
}

// ── Page Filters ─────────────────────────────────────────────────────────
// Deliberately a separate, simpler implementation from the existing Report
// Filter / Visual Filter modal rather than a third branch retrofitted into
// it — that modal is shared with the old filter-bar.js code path and
// touching it risks breaking a well-tested existing mechanism for a
// filter picker that's genuinely simpler (one field, its distinct values).
function renderPageFilterChips() {
  const host = document.getElementById('rptPageFilterChips');
  if (!host) return;
  const page = currentPage();
  host.innerHTML = '';
  if (!page) return;
  Object.entries(page.pageFilters).forEach(([field, values]) => {
    if (!values || !values.size) return;
    const chip = document.createElement('span');
    chip.className = 'rfilter-chip';
    chip.innerHTML = `<span class="chip-field">${escHtml(field)}</span><span class="chip-vals">${[...values].join(', ')}</span><span class="chip-remove">\u00d7</span>`;
    chip.querySelector('.chip-remove').addEventListener('click', e => {
      e.stopPropagation();
      delete page.pageFilters[field];
      renderPageFilterChips();
      computeAllVisibleVisuals();
    });
    host.appendChild(chip);
  });
}

function openPageFilterPicker(anchorEl) {
  closeAnyOpenMenu();
  const page = currentPage();
  if (!page) return;
  const menu = document.createElement('div');
  menu.className = 'rpt-context-menu';
  const rect = anchorEl.getBoundingClientRect();
  menu.style.left = rect.left + 'px'; menu.style.top = rect.bottom + 4 + 'px';
  const allFields = [...fields.dimensions, ...fields.numeric];
  allFields.forEach(f => {
    const item = document.createElement('div');
    item.className = 'rpt-context-item';
    item.textContent = f;
    item.addEventListener('click', () => { closeAnyOpenMenu(); openPageFilterValuePicker(f); });
    menu.appendChild(item);
  });
  document.body.appendChild(menu);
  armOutsideClose(menu, anchorEl);
}

function openPageFilterValuePicker(field) {
  const page = currentPage();
  if (!page || !rawData.length) return;
  const distinct = [...new Set(rawData.map(r => r[field]).filter(x => x != null))].sort();
  const menu = document.createElement('div');
  menu.className = 'rpt-context-menu rpt-filter-value-menu';
  const btn = document.getElementById('rptAddPageFilterBtn');
  const rect = btn.getBoundingClientRect();
  menu.style.left = rect.left + 'px'; menu.style.top = rect.bottom + 4 + 'px';
  const current = new Set(page.pageFilters[field] || []);
  distinct.forEach(d => {
    const item = document.createElement('label');
    item.className = 'rpt-context-item';
    item.style.display = 'flex'; item.style.gap = '6px';
    item.innerHTML = `<input type="checkbox" ${current.has(String(d)) ? 'checked' : ''}/> ${escHtml(String(d))}`;
    item.querySelector('input').addEventListener('change', e => {
      if (e.target.checked) current.add(String(d)); else current.delete(String(d));
      page.pageFilters[field] = current;
      renderPageFilterChips();
      computeAllVisibleVisuals();
    });
    menu.appendChild(item);
  });
  document.body.appendChild(menu);
  armOutsideClose(menu, btn);
}

// ── Edit / Preview ───────────────────────────────────────────────────────
function setReportMode(mode) {
  reportEditMode = mode === 'edit';
  document.querySelectorAll('.rpt-mode-btn').forEach(b => b.classList.toggle('active', b.dataset.mode === mode));
  document.getElementById('pivotViewWrap').classList.toggle('rpt-preview-mode', !reportEditMode);
  if (!reportEditMode) selectedVisualIds = [];
  renderReportCanvas();
  renderPropertiesPanel();
  // Two controls switch this mode — Edit/View in the page header and Preview
  // in the top bar — and each used to update only its own label, so after
  // using one the other said the opposite of what was on screen.
  const pv = document.getElementById('lmPreviewBtn');
  if (pv && pv.lastChild) {
    pv.classList.toggle('outline', !reportEditMode);
    pv.classList.toggle('ghost', reportEditMode);
    pv.lastChild.textContent = reportEditMode ? ' Preview' : ' Editing';
  }
  if (typeof lmRefreshChrome === 'function') lmRefreshChrome();
}

function exportVisualCSV(id) {
  const v = findVisual(id);
  if (!v) return;
  const source = tileSourceRows(v);
  if (!source.ready || !source.rows.length) { showToast('Nothing to export yet'); return; }
  const cols = Object.keys(source.rows[0]);
  const csv = [cols.join(',')].concat(source.rows.map(r => cols.map(c => JSON.stringify(r[c] ?? '')).join(','))).join('\n');
  const blob = new Blob([csv], { type: 'text/csv' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = (v.title || 'visual').replace(/[^a-z0-9]+/gi, '_') + '.csv';
  a.click();
}
