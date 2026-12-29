// ── Report authoring panes: Fields, Visualizations ─────────────────────────
// Filters live in report-filters-pane.js; this file owns the other two panes
// of the right rail plus the field wells inside the Visualizations pane.
//
// The field metadata is the same metadata the table picker uses
// (availableTables: name + numeric/dimension split), plus the existing
// `measures` and `calculatedColumns` arrays. No new source, no extra fetch —
// the pane never needs rows, only names.

// ── Fields pane ────────────────────────────────────────────────────────────
// A collapsible tree, one node per table, with a checkbox per field. The
// checkbox is the fast path the reference trained everyone on: tick a field
// and it lands in the sensible well of the selected visual; untick and it
// leaves. Dragging still works for putting a field in a *specific* well.

const rptCollapsedTables = new Set();   // table keys the user has folded shut

function renderReportFieldsPanel() {
  const host = document.getElementById('rptFieldsTree');
  if (!host) return;
  const searchEl = document.getElementById('rptFieldSearch');
  const q = ((searchEl && searchEl.value) || '').toLowerCase();
  host.innerHTML = '';

  const v = selectedVisualIds.length === 1 ? findVisual(selectedVisualIds[0]) : null;
  const inUse = fieldsInUse(v);
  const visualTable = v ? v.tableKey : null;

  // Every table the selected visual reads from goes to the top — plural now
  // that a visual can span related tables. With a SQL source and sample data
  // both listed, this pane can hold a dozen tables, and the ones actually in
  // use were as likely as not below the fold.
  const relatedToVisual = new Set(
    (v && typeof visualTables === 'function') ? visualTables(v) : (visualTable ? [visualTable] : []));
  const rank = t => (t.key === visualTable ? 2 : (relatedToVisual.has(t.key) ? 1 : 0));
  const ordered = (availableTables || []).slice().sort((a, b) => rank(b) - rank(a));

  ordered.forEach(t => {
    const numeric = t.numeric || [];
    const cols = [...numeric, ...(t.dimensions || [])].filter(c => c.toLowerCase().includes(q));
    const hiers = rptTableHierarchies(t.key, q);
    if (!cols.length && !hiers.length) return;
    host.appendChild(tableNodeEl({
      key: t.key, label: t.label, cols, hierarchies: hiers,
      isNumeric: c => numeric.includes(c),
      isMeasure: false, tableKey: t.key, inUse, visualTable, visual: v, q,
      active: relatedToVisual.has(t.key),
      isBase: t.key === visualTable,
    }));
  });

  if (typeof calculatedColumns !== 'undefined' && calculatedColumns.length) {
    const names = calculatedColumns.map(c => c.name).filter(n => n.toLowerCase().includes(q));
    if (names.length) host.appendChild(tableNodeEl({
      key: '__calc', label: 'Calculated columns', cols: names,
      isNumeric: () => true, isMeasure: false, tableKey: currentTable,
      modelLevel: true, inUse, visualTable, visual: v, q,
    }));
  }
  if (typeof measures !== 'undefined' && measures.length) {
    const names = measures.map(m => m.name).filter(n => n.toLowerCase().includes(q));
    if (names.length) host.appendChild(tableNodeEl({
      key: '__measures', label: 'Measures', cols: names,
      isNumeric: () => true, isMeasure: true, tableKey: currentTable,
      modelLevel: true, inUse, visualTable, visual: v, q,
    }));
  }

  if (!host.children.length) {
    host.innerHTML = '<div class="no-saved" style="padding:12px;font-size:11px;">No fields match.</div>';
  }
}

// What a field is, for its icon: a measure, a number, a date, or text.
// Dates are recognised from the values (Explore's own rule), never guessed
// from a number. Cached per table and field.
const rptFieldKindCache = {};
function rptFieldKind(field, tableKey, isNumeric, isMeasure) {
  if (isMeasure) return 'measure';
  if (isNumeric) return 'number';
  const k = (tableKey || '') + '|' + field;
  if (k in rptFieldKindCache) return rptFieldKindCache[k];
  let kind = 'text';
  const t = typeof tableCache !== 'undefined' && tableCache[tableKey];
  const rows = (t && t.rows) || (tableKey === currentTable ? rawData : []);
  const sample = (rows || []).slice(0, 40).map(r => r && r[field]).filter(x => x != null && x !== '');
  if (sample.length && typeof exploreLooksLikeDate === 'function' && sample.every(x => exploreLooksLikeDate(x))) kind = 'date';
  return (rptFieldKindCache[k] = kind);
}
const RPT_KIND_ICON = { measure: 'sigma', number: 'sigma', date: 'calendar', text: 'type' };
const RPT_KIND_LABEL = { measure: 'Measure', number: 'Number', date: 'Date', text: 'Text' };
function rptKindIconHtml(kind) {
  return typeof icon === 'function' ? icon(RPT_KIND_ICON[kind] || 'type', { size: 13 }) : '';
}

// ── Hierarchies (defined in Model) ──────────────────────────────────────
// Listed under their table, as in Power BI. Dragging or ticking one adds
// every level that still exists in the table, top first; anything that
// reads a single field (the Filters pane, say) gets the top level.
function rptTableHierarchies(tableKey, q) {
  if (typeof modelHierarchies === 'undefined') return [];
  const t = (availableTables || []).find(x => x.key === tableKey);
  const have = t ? new Set([...(t.numeric || []), ...(t.dimensions || [])]) : null;
  return modelHierarchies
    .filter(h => h.table === tableKey)
    .map(h => ({ id: h.id, name: h.name, levels: (h.columns || []).filter(c => !have || have.has(c)) }))
    .filter(h => h.levels.length)
    .filter(h => !q || h.name.toLowerCase().includes(q) || h.levels.some(c => c.toLowerCase().includes(q)));
}

// The single-field payloads a drop stands for: one per hierarchy level, or
// just the field itself.
function rptPayloadFields(payload) {
  if (!payload) return [];
  if (Array.isArray(payload.hierarchy) && payload.hierarchy.length) {
    return payload.hierarchy.map(f => ({ field: f, isMeasure: false, table: payload.table }));
  }
  return payload.field ? [payload] : [];
}

function hierarchyRowEl(h, opts) {
  const v = opts.visual;
  const used = h.levels.filter(c => fieldTicked(opts.inUse, c, opts.tableKey, opts.visualTable, false, v));
  const row = document.createElement('div');
  row.className = 'pbi-field-row pbi-hier-row' + (used.length === h.levels.length ? ' checked' : '');
  row.draggable = true;
  row.dataset.hierarchy = h.id;
  row.title = h.name + ': ' + h.levels.join(' > ');

  const box = document.createElement('input');
  box.type = 'checkbox';
  box.checked = used.length === h.levels.length;
  box.indeterminate = used.length > 0 && used.length < h.levels.length;
  box.title = 'Add every level to (or remove them from) the selected visual';
  box.addEventListener('click', e => e.stopPropagation());
  box.addEventListener('change', () => {
    const sel = selectedVisualIds.length === 1 ? findVisual(selectedVisualIds[0]) : null;
    if (!sel) { box.checked = false; showToast('Select a visual first, or add one from the Visualizations pane.', 'info'); return; }
    if (box.checked) {
      h.levels.forEach(c => {
        if (!fieldsInUse(sel).has(c)) addFieldToVisualDefaultWell(sel, { field: c, isMeasure: false, table: opts.tableKey });
      });
    } else {
      h.levels.forEach(c => removeFieldFromVisual(sel, c));
    }
    renderReportCanvas(); renderPropertiesPanel(); renderReportFieldsPanel();
  });

  const ic = document.createElement('span');
  ic.className = 'fr-icon';
  ic.innerHTML = icon('hierarchy', { size: 12 });
  const name = document.createElement('span');
  name.className = 'fr-name';
  name.innerHTML = escHtml(h.name) + `<span class="fr-sub">${escHtml(h.levels.join(' > '))}</span>`;

  row.appendChild(box); row.appendChild(ic); row.appendChild(name);
  row.addEventListener('dragstart', e => {
    const payload = { field: h.levels[0], isMeasure: false, table: opts.tableKey, hierarchy: h.levels.slice(), hierarchyName: h.name };
    e.dataTransfer.setData('text/plain', JSON.stringify(payload));
    if (typeof rbaStartDrag === 'function') rbaStartDrag({ field: h.name, isMeasure: false, table: opts.tableKey, numeric: false });
  });
  return row;
}

// Every field name the selected visual already references, so the tree can
// show ticks that mean something rather than always-empty boxes.
function fieldsInUse(v) {
  const set = new Set();
  if (!v) return set;
  (v.rows || []).forEach(f => set.add(f));
  (v.cols || []).forEach(f => set.add(f));
  (v.values || []).forEach(x => set.add(x.name));
  (v.drillthrough || []).forEach(f => set.add(f));
  if (v.type === 'slicer' && v.slicerConfig && v.slicerConfig.field) set.add(v.slicerConfig.field);
  return set;
}

// A tick belongs to the field the visual is ACTUALLY using, which means the
// one in the visual's own table. Matching on the bare name put a tick on
// FundName in three different tables at once, implying the visual was reading
// from all of them — it can only read from one.
function fieldTicked(inUse, name, tableKey, visualTableKey, isMeasure, v) {
  if (!inUse.has(name)) return false;
  // Measures and calculated columns are model-level, not table-level.
  if (isMeasure || tableKey == null) return true;
  // A visual can now legitimately read from several related tables, so the
  // tick belongs wherever the field was actually taken from.
  if (v && typeof tableOwningField === 'function') return tableOwningField(name, v) === tableKey;
  return tableKey === visualTableKey;
}

function tableNodeEl(opts) {
  const node = document.createElement('div');
  node.className = 'pbi-table-node';
  // The key is stable; the label is whatever the data source calls itself.
  node.dataset.key = opts.key;

  // A search narrows to what matched, so folding it shut would hide the
  // answer the user just asked for — expand everything while searching.
  const open = opts.q ? true : !rptCollapsedTables.has(opts.key);

  const head = document.createElement('div');
  head.className = 'pbi-table-head' + (open ? ' open' : '') + (opts.active ? ' active' : '');
  head.title = opts.active ? opts.label + ' — the table this visual reads from' : opts.label;
  head.innerHTML = `<span class="tn-caret">${typeof icon === 'function' ? icon('chevron-down', { size: 13 }) : ''}</span>`
    + `<span class="tn-icon">${typeof icon === 'function' ? icon(opts.isMeasure ? 'sigma' : 'table', { size: 13 }) : ''}</span>`
    + `<span class="tn-name">${escHtml(opts.label)}</span>`
    + `<span class="tn-count">${opts.cols.length + (opts.hierarchies ? opts.hierarchies.length : 0)}</span>`;
  head.addEventListener('click', () => {
    if (rptCollapsedTables.has(opts.key)) rptCollapsedTables.delete(opts.key);
    else rptCollapsedTables.add(opts.key);
    renderReportFieldsPanel();
  });
  node.appendChild(head);

  if (!open) return node;

  opts.cols.forEach(c => {
    const ticked = fieldTicked(
      opts.inUse, c,
      opts.modelLevel ? null : opts.tableKey,
      opts.visualTable, opts.isMeasure, opts.visual);

    const row = document.createElement('div');
    row.className = 'pbi-field-row' + (ticked ? ' checked' : '');
    row.draggable = true;
    row.dataset.field = c;

    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = ticked;
    box.title = 'Add to (or remove from) the selected visual';
    box.addEventListener('click', e => e.stopPropagation());
    box.addEventListener('change', () => {
      const v = selectedVisualIds.length === 1 ? findVisual(selectedVisualIds[0]) : null;
      if (!v) {
        box.checked = false;
        showToast('Select a visual first, or add one from the Visualizations pane.');
        return;
      }
      if (box.checked) {
        addFieldToVisualDefaultWell(v, { field: c, isMeasure: opts.isMeasure, table: opts.tableKey });
      } else {
        removeFieldFromVisual(v, c);
      }
      renderReportCanvas();
      renderPropertiesPanel();
      renderReportFieldsPanel();
    });

    const icon = document.createElement('span');
    const kind = rptFieldKind(c, opts.tableKey, opts.isNumeric(c), opts.isMeasure);
    icon.className = 'fr-icon fr-' + kind;
    icon.dataset.kind = kind;
    icon.title = RPT_KIND_LABEL[kind];
    icon.innerHTML = rptKindIconHtml(kind);

    const name = document.createElement('span');
    name.className = 'fr-name';
    name.textContent = c;
    name.title = c;

    row.appendChild(box);
    row.appendChild(icon);
    row.appendChild(name);

    row.addEventListener('dragstart', e => {
      e.dataTransfer.setData('text/plain', JSON.stringify({
        field: c, isMeasure: !!opts.isMeasure, table: opts.tableKey,
      }));
      // The payload is unreadable until the drop; drag feedback needs it now.
      if (typeof rbaStartDrag === 'function') rbaStartDrag({ field: c, isMeasure: !!opts.isMeasure, table: opts.tableKey, numeric: !!opts.isNumeric(c) });
    });
    node.appendChild(row);
  });
  (opts.hierarchies || []).forEach(h => node.appendChild(hierarchyRowEl(h, opts)));

  return node;
}

// Ticking a field off has to clear it from wherever it landed, including a
// slicer's single field slot — otherwise the tick and the visual disagree.
function removeFieldFromVisual(v, field) {
  v.rows = (v.rows || []).filter(f => f !== field);
  v.cols = (v.cols || []).filter(f => f !== field);
  v.values = (v.values || []).filter(x => x.name !== field);
  v.drillthrough = (v.drillthrough || []).filter(f => f !== field);
  if (v.type === 'slicer' && v.slicerConfig && v.slicerConfig.field === field) v.slicerConfig.field = null;
}

// ── Visualizations pane ────────────────────────────────────────────────────
let reportPropsTab = 'build';

const RPT_MODE_LABELS = {
  build: 'Build visual',
  format: 'Format visual',
  analytics: 'Add further analyses',
  interactions: 'Edit interactions',
};

function switchReportPropsTab(tab) {
  reportPropsTab = tab;
  document.querySelectorAll('#rptVizMode button').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  if (typeof lmSyncToolStrip === 'function') lmSyncToolStrip();
  renderPropertiesPanel();
}

// The mode buttons now live in the icon strip (#rptToolStrip), which
// lumen-shell.js wires: a click there opens the pane as well as switching.
function wireVizModeTabs() {}

// The gallery is the only visual picker now. It sits above the wells and is
// live whether or not something is selected: with a selection it retypes that
// visual, without one it creates a new visual of the type clicked. That is
// what replaced the pop-up menu — the picker is always on screen, so there is
// nothing to pop up.
function reportGalleryTypes() {
  const seen = new Set();
  const out = [];
  const push = (id, name, icon, group) => {
    if (seen.has(id)) return;
    seen.add(id);
    out.push({ id, name, icon, group: group || 'Comparison' });
  };
  // ALL_TYPES is the shared registry, so anything the chart engine adds or
  // re-points appears here with no edit. The pushes below are the visuals
  // that belong to this canvas alone and have never been in it.
  (typeof ALL_TYPES !== 'undefined' ? ALL_TYPES : []).forEach(t => push(t.id, t.name, t.icon, t.group));
  push('matrix', 'Matrix', 'M3 4h18v16H3zM3 9h18M3 14h18M9 4v16M15 4v16', 'Detail');
  push('card', 'Card', 'M4 6h16v12H4zM7 10h6M7 14h10', 'Single value');
  push('slicer', 'Slicer', 'M4 5h16M7 9h10M10 13h4M11 17h2', 'Detail');
  // Still no renderer, and honestly labelled as such: a choropleth needs
  // geographic boundaries this model does not have.
  push('map', 'Map', 'M9 4L3 7v13l6-3 6 3 6-3V4l-6 3zM9 4v13M15 7v13', 'Flow');
  return out;
}

// The visuals the compact gallery shows, most reached-for first.
const RPT_COMMON_VISUALS = ['table', 'matrix', 'card', 'column', 'bar', 'stackedColumn', 'line',
  'area', 'pie', 'donut', 'scatter', 'combo', 'slicer', 'treemap'];

function renderReportVizGallery() {
  const host = document.getElementById('rptVizGallery');
  if (!host) return;
  const v = selectedVisualIds.length === 1 ? findVisual(selectedVisualIds[0]) : null;
  // As in Power BI, the type gallery belongs to Build. With nothing
  // selected it stays, since that is how a new visual is added.
  const hide = reportPropsTab !== 'build' && selectedVisualIds.length > 0;
  host.hidden = hide;
  const nameRow = document.getElementById('rptVizGalleryName');
  if (nameRow) nameRow.hidden = hide;
  const types = reportGalleryTypes();

  /* Grouped by what the chart is FOR. Twenty-six unlabelled icons in one grid
     is a lookup table you hover your way through; "I want to compare things"
     narrows it to a row. The order runs most-reached-for first. */
  const order = (typeof BK_GROUP_ORDER !== 'undefined' && BK_GROUP_ORDER)
    || ['Comparison', 'Trend', 'Part to whole', 'Distribution', 'Flow', 'Single value', 'Detail'];
  const byGroup = new Map();
  types.forEach(t => {
    const k = t.group || 'Comparison';
    if (!byGroup.has(k)) byGroup.set(k, []);
    byGroup.get(k).push(t);
  });
  const groups = order.filter(g => byGroup.has(g))
    .concat([...byGroup.keys()].filter(g => order.indexOf(g) === -1));

  // Compact by default: the visuals people reach for, plus the selected
  // visual's own type if it is not one of them. "All visuals" opens the
  // grouped gallery; the choice is remembered.
  const chipHtml = t => {
    const implemented = IMPLEMENTED_VISUAL_TYPES.has(t.id);
    return `<div class="viz-chip ${v && t.id === v.type ? 'active' : ''} ${implemented ? '' : 'unimplemented'}"
        title="${escAttr(t.name)}${implemented ? '' : ' \u2014 no renderer: this one needs data the model does not have'}"
        data-report-viz-type="${escAttr(t.id)}" role="button" tabindex="0" aria-label="${escAttr(t.name)}">
        <svg viewBox="0 0 24 24"><path d="${t.icon}"></path></svg>
      </div>`;
  };
  let expanded = false;
  try { expanded = localStorage.getItem('rptGalleryAll') === '1'; } catch (e) { /* private mode */ }
  const toggleHtml = `<div class="rpt-gallery-more"><span>${expanded ? 'All visuals' : 'Common visuals'}</span>`
    + `<button type="button" id="rptGalleryToggle" class="${expanded ? 'open' : ''}" aria-expanded="${expanded}">`
    + `${expanded ? 'Fewer' : 'All visuals (' + types.length + ')'}${typeof icon === 'function' ? icon('chevron-down') : ''}</button></div>`;
  if (!expanded) {
    const common = RPT_COMMON_VISUALS.map(id => types.find(t => t.id === id)).filter(Boolean);
    if (v && !common.some(t => t.id === v.type)) {
      const own = types.find(t => t.id === v.type);
      if (own) common.push(own);
    }
    host.innerHTML = toggleHtml + `<div class="viz-gallery-row">${common.map(chipHtml).join('')}</div>`;
  } else host.innerHTML = toggleHtml + groups.map(g => {
    const chips = byGroup.get(g).map(t => {
      const implemented = IMPLEMENTED_VISUAL_TYPES.has(t.id);
      return `<div class="viz-chip ${v && t.id === v.type ? 'active' : ''} ${implemented ? '' : 'unimplemented'}"
        title="${escAttr(t.name)}${implemented ? '' : ' \u2014 no renderer: this one needs data the model does not have'}"
        data-report-viz-type="${escAttr(t.id)}">
        <svg viewBox="0 0 24 24"><path d="${t.icon}"></path></svg>
      </div>`;
    }).join('');
    return `<div class="viz-gallery-head">${escHtml(g)}</div><div class="viz-gallery-row">${chips}</div>`;
  }).join('');

  const nameEl = document.getElementById('rptVizGalleryName');
  if (nameEl) {
    nameEl.textContent = v
      ? ((types.find(t => t.id === v.type) || {}).name || v.type)
      : 'Click a visual type to add it';
  }

  const tog = host.querySelector('#rptGalleryToggle');
  if (tog) tog.addEventListener('click', () => {
    try { localStorage.setItem('rptGalleryAll', expanded ? '0' : '1'); } catch (e) { /* private mode */ }
    renderReportVizGallery();
  });
  host.querySelectorAll('[data-report-viz-type]').forEach(chip => {
    chip.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); chip.click(); } });
    chip.addEventListener('click', () => {
      const nextType = chip.dataset.reportVizType;
      const sel = selectedVisualIds.length === 1 ? findVisual(selectedVisualIds[0]) : null;
      if (!sel) { addReportVisual(nextType); return; }
      if (nextType === sel.type) return;
      sel.type = nextType;
      if (!sel.slicerConfig) sel.slicerConfig = { field: null, mode: 'list' };
      sel.z = nextZIndex();
      renderReportCanvas();
      renderPropertiesPanel();
    });
  });
}

function renderPropertiesPanel() {
  renderReportVizGallery();
  const body = document.getElementById('rptPropsBody');
  if (typeof renderFiltersPane === 'function') renderFiltersPane();
  // The Fields tree shows a tick per field the selected visual uses, so it
  // has to repaint whenever the selection changes. Scroll position is put
  // back, or a long table list would jump to the top on every click.
  const tree = document.getElementById('rptFieldsTree');
  if (tree) {
    const top = tree.scrollTop;
    renderReportFieldsPanel();
    tree.scrollTop = top;
  }
  if (!body) return;
  const v = selectedVisualIds.length === 1 ? findVisual(selectedVisualIds[0]) : null;

  if (!selectedVisualIds.length) {
    // With nothing selected, the pane edits the report itself.
    body.innerHTML = '<div class="no-saved" style="padding:10px 2px;font-size:11px;">'
      + 'Nothing selected. Pick a visual type above to add one, or click a visual on the canvas to edit it.</div>'
      + `<div class="rpt-props-section rpt-theme-section">
           <div class="rpt-props-label">Report theme</div>
           <div class="pbi-well-label"><span>Report font</span></div>
           ${reportFontSelectHtml('rptReportFont', reportTheme.font, 'Designed fonts (default)')}
           <div class="rpt-props-hint">Every visual in this report uses it, for everyone who opens the report. A visual can choose its own in Format.</div>
         </div>`;
    const sel = document.getElementById('rptReportFont');
    if (sel) sel.addEventListener('change', () => {
      sel.style.fontFamily = sel.value ? lmFontStack(sel.value) : '';
      setReportFont(sel.value);
    });
    return;
  }
  if (selectedVisualIds.length > 1) { renderMultiSelectProps(body); return; }
  if (!v) { body.innerHTML = ''; return; }

  if (reportPropsTab === 'build') { renderBuildTab(body, v); if (typeof rbaRenderSuggestions === 'function') rbaRenderSuggestions(body, v); }
  else if (reportPropsTab === 'format') renderFormatTab(body, v);
  else if (reportPropsTab === 'analytics') renderAnalyticsTab(body, v);
  else if (reportPropsTab === 'interactions') renderInteractionsTab(body, v);
}

function renderMultiSelectProps(body) {
  body.innerHTML = `<div class="rpt-props-section">
    <div class="rpt-props-label">${selectedVisualIds.length} visuals selected</div>
    <div class="rpt-align-grid">
      <button class="btn btn-ghost btn-sm" onclick="alignSelectedVisuals('left')">Align left</button>
      <button class="btn btn-ghost btn-sm" onclick="alignSelectedVisuals('centerH')">Align center</button>
      <button class="btn btn-ghost btn-sm" onclick="alignSelectedVisuals('right')">Align right</button>
      <button class="btn btn-ghost btn-sm" onclick="alignSelectedVisuals('top')">Align top</button>
      <button class="btn btn-ghost btn-sm" onclick="alignSelectedVisuals('centerV')">Align middle</button>
      <button class="btn btn-ghost btn-sm" onclick="alignSelectedVisuals('bottom')">Align bottom</button>
      <button class="btn btn-ghost btn-sm" onclick="distributeSelectedVisuals('horizontal')">Distribute H</button>
      <button class="btn btn-ghost btn-sm" onclick="distributeSelectedVisuals('vertical')">Distribute V</button>
    </div>
    <button class="btn btn-ghost btn-sm" style="width:100%;margin-top:8px;" onclick="duplicateSelectedVisuals()">Duplicate all</button>
    <button class="btn btn-ghost btn-sm" style="width:100%;margin-top:6px;color:var(--danger);" onclick="deleteSelectedVisuals()">Delete all</button>
  </div>`;
}

// ── Build tab: title, source table, field wells ────────────────────────────
function renderBuildTab(body, v) {
  let html = `
    <div class="pbi-well-label" style="margin-top:2px;"><span>Visual title</span></div>
    <input type="text" class="pbi-search" id="rptVisualTitleInput" value="${escAttr(v.title || '')}"/>
  `;

  if (v.type === 'slicer') {
    const f = slicerFieldsFor(v);
    html += `
      <div class="pbi-well-label"><span>Field</span></div>
      <select class="flt-type-select" id="rptSlicerField">
        <option value="">Choose a field…</option>
        ${f.map(name => `<option value="${escAttr(name)}" ${v.slicerConfig.field === name ? 'selected' : ''}>${escHtml(name)}</option>`).join('')}
      </select>
      <div class="pbi-well-label"><span>Mode</span></div>
      <select class="flt-type-select" id="rptSlicerMode">
        ${['list', 'dropdown', 'search', 'buttons', 'range', 'date'].map(m =>
          `<option value="${m}" ${v.slicerConfig.mode === m ? 'selected' : ''}>${m}</option>`).join('')}
      </select>`;
    body.innerHTML = html;
    wireTitleInput(v);
    document.getElementById('rptSlicerField').addEventListener('change', e => {
      v.slicerConfig.field = e.target.value;
      renderOneVisual(v); renderReportFieldsPanel();
    });
    document.getElementById('rptSlicerMode').addEventListener('change', e => {
      v.slicerConfig.mode = e.target.value; renderOneVisual(v);
    });
    return;
  }

  html += `
    <div class="pbi-well-label"><span>Table</span></div>
    <select class="flt-type-select" id="rptVisualTable">
      ${(availableTables || []).map(t =>
        `<option value="${escAttr(t.key)}" ${v.tableKey === t.key ? 'selected' : ''}>${escHtml(t.label)}</option>`).join('')}
    </select>
  `;

  wellsFor(v.type).forEach(well => {
    html += `
      <div class="pbi-well-label"><span>${escHtml(well.label)}</span></div>
      <div class="pbi-well" data-well="${well.key}" data-visual="${v.id}" id="rptWell-${well.key}-${v.id}"></div>`;
  });

  // Drill through is a real Power BI well and a real capability here: the
  // fields listed become the columns a drill-through export/inspection shows
  // for the clicked point, rather than the whole raw table.
  html += `
    <div class="pbi-well-label" style="margin-top:4px;"><span>Drill through</span></div>
    <div class="pbi-well" data-well="drillthrough" data-visual="${v.id}" id="rptWell-drillthrough-${v.id}"></div>
    <div style="font-size:10px;color:var(--muted);margin:-4px 0 10px;">Columns shown when you drill into a data point.</div>
  `;

  body.innerHTML = html;
  wireTitleInput(v);

  const tableSelect = document.getElementById('rptVisualTable');
  if (tableSelect) {
    tableSelect.addEventListener('change', e => {
      v.tableKey = e.target.value;
      renderOneVisual(v);
      renderReportFieldsPanel();
    });
  }

  const allWells = wellsFor(v.type).concat([{ key: 'drillthrough', label: 'Drill through' }]);
  allWells.forEach(well => {
    renderWellItems(v, well.key);
    const zone = document.getElementById(`rptWell-${well.key}-${v.id}`);
    if (!zone) return;

    // Clicking the well's own empty space opens the field picker. This
    // replaces the little + that used to sit on the label: same capability,
    // a target you can actually hit, and nothing extra on screen.
    zone.addEventListener('click', e => {
      if (e.target.closest('.pbi-well-item')) return;   // the item's own menu
      openWellFieldPicker(v, well, zone);
    });
    zone.addEventListener('dragover', e => { e.preventDefault(); zone.classList.add('over'); });
    zone.addEventListener('dragleave', () => zone.classList.remove('over'));
    zone.addEventListener('drop', e => {
      e.preventDefault();
      zone.classList.remove('over');
      let payload;
      try { payload = JSON.parse(e.dataTransfer.getData('text/plain')); } catch (err) { return; }
      if (!payload || !payload.field) return;
      // A field dragged out of another well moves rather than duplicates.
      if (payload.fromWell && payload.fromVisual === v.id) removeFromWell(v, payload.fromWell, payload.field);
      // A hierarchy adds each of its levels; any already in the visual stay put.
      let added = false;
      rptPayloadFields(payload).forEach(one => {
        if (payload.hierarchy && fieldsInUse(v).has(one.field)) return;
        if (addFieldToSpecificWell(v, well, one)) added = true;
      });
      if (added) {
        renderPropertiesPanel();
        renderOneVisual(v);
        renderReportFieldsPanel();
      }
    });
  });
}

function wireTitleInput(v) {
  const el = document.getElementById('rptVisualTitleInput');
  if (el) el.addEventListener('input', e => { v.title = e.target.value; renderReportCanvas(); });
}

function slicerFieldsFor(v) {
  const t = (availableTables || []).find(x => x.key === v.tableKey);
  return t ? [...(t.numeric || []), ...(t.dimensions || [])] : [...fields.numeric, ...fields.dimensions];
}

function removeFromWell(v, wellKey, field) {
  if (wellKey === 'values') {
    const i = v.values.findIndex(x => x.name === field);
    if (i > -1) v.values.splice(i, 1);
  } else if (Array.isArray(v[wellKey])) {
    v[wellKey] = v[wellKey].filter(f => f !== field);
  }
}

// ── Well items ─────────────────────────────────────────────────────────────
// Each entry is a row carrying the field, its aggregation, and a menu, and is
// itself draggable so fields can be moved between wells or reordered — the
// order of a well is the order of series/levels, so it has to be editable.
const AGG_LABELS = {
  sum: 'Sum', avg: 'Average', min: 'Minimum', max: 'Maximum',
  count: 'Count', distinct: 'Count (distinct)', measure: 'Measure',
  latest: 'Latest',
};

function renderWellItems(v, wellKey) {
  const host = document.getElementById('rptWell-' + wellKey + '-' + v.id);
  if (!host) return;
  host.innerHTML = '';

  if (wellKey === 'drillthrough' && !v.drillthrough) v.drillthrough = [];
  const isValues = wellKey === 'values';
  const items = isValues ? (v.values || []) : (v[wellKey] || []);

  if (!items.length) {
    host.insertAdjacentHTML('beforeend', `<div class="pbi-well-empty">${typeof icon === 'function' ? icon('plus', { size: 12 }) : ''}<span>Add a field</span><span class="pwe-or">or drag one here</span></div>`);
    return;
  }

  items.forEach((item, i) => {
    const name = isValues ? item.name : item;
    const row = document.createElement('div');
    const isMeasure = isValues && item.agg === 'measure';
    const ownTable = (typeof tableOwningField === 'function' && tableOwningField(name, v)) || v.tableKey;
    const ownMeta = (availableTables || []).find(t => t.key === ownTable);
    const kind = isMeasure ? 'measure' : (isValues ? 'number'
      : rptFieldKind(name, ownTable, !!(ownMeta && (ownMeta.numeric || []).includes(name)), false));
    row.className = 'pbi-well-item wi-' + kind;
    row.draggable = true;

    const agg = isValues ? (AGG_LABELS[item.agg] || item.agg) : '';
    const shown = (isValues && item.alias) ? item.alias : name;
    const aggEditable = isValues && item.agg !== 'measure';
    const ic = (n, o) => (typeof icon === 'function' ? icon(n, o) : '');
    row.innerHTML = `<span class="wi-grip" aria-hidden="true"></span>`
      + `<span class="wi-kind" title="${RPT_KIND_LABEL[kind]}">${rptKindIconHtml(kind)}</span>`
      + `<span class="wi-name" title="${escAttr(isValues && item.alias ? item.alias + ' (' + name + ')' : name)}">${escHtml(shown)}</span>`
      + (agg ? `<button class="wi-agg${aggEditable ? ' editable' : ''}"${aggEditable
          ? ' title="Change how this field is summarized"' : ' title="A measure brings its own formula" disabled'}>`
          + `${escHtml(agg)}${aggEditable ? '<span class="wi-agg-caret">' + ic('chevron-down', { size: 11 }) + '</span>' : ''}</button>`
        : '')
      + `<button type="button" class="wi-menu" title="More options" aria-label="More options for ${escAttr(shown)}">${ic('more', { size: 14 })}</button>`;

    row.addEventListener('dragstart', e => {
      row.classList.add('dragging');
      e.dataTransfer.setData('text/plain', JSON.stringify({
        field: name, isMeasure: isValues && item.agg === 'measure',
        table: v.tableKey, fromWell: wellKey, fromVisual: v.id,
      }));
    });
    row.addEventListener('dragend', () => row.classList.remove('dragging'));
    row.querySelector('.wi-menu').addEventListener('click', e => {
      e.stopPropagation();
      openWellItemMenu(v, wellKey, i, e.currentTarget);
    });
    const aggBtn = row.querySelector('.wi-agg.editable');
    if (aggBtn) aggBtn.addEventListener('click', e => {
      e.stopPropagation();
      openAggMenu(v, i, e.currentTarget);
    });
    host.appendChild(row);
  });
}

// Aggregations only — no rename, no reorder, no remove to mis-click past.
// Wide rows, a tick on the current one, and anchored to the badge so the
// pointer barely has to move.
function openAggMenu(v, index, anchorEl) {
  closeAnyOpenMenu();
  const item = v.values[index];
  if (!item) return;

  const menu = document.createElement('div');
  menu.className = 'rpt-context-menu lm-agg-menu';
  const rect = anchorEl.getBoundingClientRect();
  menu.style.left = Math.min(rect.left, window.innerWidth - 180) + 'px';
  // Wells near the bottom of a tall pane would otherwise open a menu that
  // runs off the window and cannot be scrolled to.
  if (rect.bottom > window.innerHeight - 240) menu.style.bottom = (window.innerHeight - rect.top + 4) + 'px';
  else menu.style.top = (rect.bottom + 4) + 'px';

  menu.insertAdjacentHTML('beforeend',
    `<div class="lm-agg-menu-head">Summarize ${escHtml(item.name)} by</div>`);

  // "Latest" needs a date to go by; it is offered on values that carry one
  // (an Explore answer opened as a report sets it).
  ['sum', 'avg', 'min', 'max', 'count', 'distinct'].concat(item.dateField ? ['latest'] : []).forEach(a => {
    const el = document.createElement('div');
    el.className = 'rpt-context-item lm-agg-item' + (item.agg === a ? ' checked' : '');
    el.innerHTML = `<span class="agg-tick">${item.agg === a ? '✓' : ''}</span>`
      + `<span>${escHtml(AGG_LABELS[a])}</span>`;
    el.addEventListener('click', () => {
      item.agg = a;
      closeAnyOpenMenu();
      renderPropertiesPanel();
      renderOneVisual(v);
    });
    menu.appendChild(el);
  });

  document.body.appendChild(menu);
  armOutsideClose(menu, anchorEl);
}

function openWellItemMenu(v, wellKey, index, anchorEl) {
  closeAnyOpenMenu();
  const isValues = wellKey === 'values';
  const item = isValues ? v.values[index] : v[wellKey][index];
  const name = isValues ? item.name : item;

  const menu = document.createElement('div');
  menu.className = 'rpt-context-menu';
  const rect = anchorEl.getBoundingClientRect();
  menu.style.left = Math.min(rect.left - 150, window.innerWidth - 190) + 'px';
  menu.style.top = rect.bottom + 4 + 'px';

  const entries = [];

  // Rename is offered on Values only, and deliberately. A value's name is
  // what the legend, the table header and the KPI caption print, so renaming
  // it changes something you can see. A dimension's name is not printed
  // anywhere by these renderers — the axis shows its VALUES — so the same
  // menu item on a dimension would be a control that does nothing.
  if (isValues) {
    entries.push([item.alias ? 'Rename (now: ' + item.alias + ')' : 'Rename for this visual', () => {
      const next = prompt('Show this field as', item.alias || name);
      if (next == null) return;
      item.alias = next.trim() || undefined;
      renderPropertiesPanel(); renderOneVisual(v);
    }]);
  }

  if (index > 0) entries.push(['Move up', () => { moveWellItem(v, wellKey, index, -1); }]);
  const len = isValues ? v.values.length : v[wellKey].length;
  if (index < len - 1) entries.push(['Move down', () => { moveWellItem(v, wellKey, index, 1); }]);

  entries.push(['Remove field', () => {
    removeFromWell(v, wellKey, name);
    renderPropertiesPanel(); renderOneVisual(v); renderReportFieldsPanel();
  }]);

  entries.forEach(([label, fn]) => {
    const el = document.createElement('div');
    if (!fn) {
      el.style.cssText = 'font-size:10px;color:var(--muted);padding:4px 10px;';
      el.textContent = label === '— —' ? '' : label.replace(/—/g, '').trim();
      if (label === '— —') el.style.cssText = 'border-top:1px solid var(--border);margin:3px 0;';
    } else {
      el.className = 'rpt-context-item' + (label === 'Remove field' ? ' danger' : '');
      el.textContent = label;
      el.addEventListener('click', () => { fn(); closeAnyOpenMenu(); });
    }
    menu.appendChild(el);
  });

  document.body.appendChild(menu);
  armOutsideClose(menu, anchorEl);
}

function moveWellItem(v, wellKey, index, dir) {
  const arr = wellKey === 'values' ? v.values : v[wellKey];
  const target = index + dir;
  if (target < 0 || target >= arr.length) return;
  const [x] = arr.splice(index, 1);
  arr.splice(target, 0, x);
  renderPropertiesPanel();
  renderOneVisual(v);
}

// A click-based alternative to dragging a field onto a well. Drag-and-drop
// across browsers/environments is genuinely inconsistent — this guarantees
// the same result (a field added to a specific well) without depending on
// native HTML5 drag events working at all.
function openWellFieldPicker(v, well, anchorEl) {
  const table = (availableTables || []).find(t => t.key === v.tableKey);
  const numeric = table ? (table.numeric || []) : fields.numeric;
  const dims = table ? (table.dimensions || []) : fields.dimensions;
  const measureNames = (typeof measures !== 'undefined' ? measures : []).map(m => m.name);
  const used = new Set(well.key === 'values' ? v.values.map(x => x.name) : (v[well.key] || []));
  const add = (name, isMeasure) => {
    if (addFieldToSpecificWell(v, well, { field: name, isMeasure, table: v.tableKey })) {
      renderPropertiesPanel(); renderOneVisual(v); renderReportFieldsPanel();
    }
  };
  openFieldPicker(anchorEl, {
    title: 'Add to ' + (well.label || well.key),
    groups: [
      { title: 'Numbers', items: numeric.map(name => ({ name, kind: 'num', used: used.has(name) })) },
      { title: 'Categories', items: dims.map(name => ({ name, kind: 'text', used: used.has(name) })) },
      { title: 'Measures', items: measureNames.map(name => ({ name, kind: 'measure', used: used.has(name), measure: true })) },
    ],
    onPick: it => add(it.name, !!it.measure),
  });
}

// Shared by the click picker and the drop handler — same table-switch guard,
// same routing into rows/cols/values/drillthrough.
function addFieldToSpecificWell(v, well, payload) {
  if (well.key === 'drillthrough') {
    v.drillthrough = v.drillthrough || [];
    if (!v.drillthrough.includes(payload.field)) v.drillthrough.push(payload.field);
    return true;
  }
  const wellsInUse = wellsFor(v.type).some(w => (w.key === 'values' ? v.values.length : (v[w.key] || []).length) > 0);
  const before = v.tableKey;
  if (!acceptFieldTable(v, payload.table, wellsInUse)) return false;
  if (v.tableKey !== before) {
    const sel = document.getElementById('rptVisualTable');
    if (sel) sel.value = v.tableKey;
  }
  if (well.key === 'values') {
    if (v.values.some(x => x.name === payload.field)) return false;
    v.values.push({
      name: payload.field,
      agg: payload.isMeasure ? 'measure' : 'sum',
      measureId: payload.isMeasure ? (measures.find(m => m.name === payload.field) || {}).id : undefined,
    });
  } else if (!v[well.key].includes(payload.field)) {
    v[well.key].push(payload.field);
  } else return false;
  if (!payload.isMeasure) noteFieldTable(v, payload.field, payload.table);
  return true;
}

// Kept for callers that predate the well-item rows.
function renderWellPills(v, wellKey) { renderWellItems(v, wellKey); }

// ── Format / Analytics / Interactions ──────────────────────────────────────
// renderFormatTab lives in report-format-pane.js (loaded after this file).

// A switch row: name, a line on what it does, and the switch itself. Used by
// Analytics and Interactions so they read like Format's cards rather than a
// column of bare checkboxes. The checkbox stays (visually hidden) as the
// real control, so labels, keyboard and tests all work through it.
function rptSwitchRow(id, title, hint, checked) {
  return `<label class="rpt-switch-row" for="${id}">
      <span class="rsr-text"><span class="rsr-title">${escHtml(title)}</span>${hint ? `<span class="rsr-hint">${escHtml(hint)}</span>` : ''}</span>
      <input type="checkbox" class="rsr-input" id="${id}" ${checked ? 'checked' : ''}/>
      <span class="fmt-toggle rsr-switch" aria-hidden="true"></span>
    </label>`;
}

function renderAnalyticsTab(body, v) {
  const num = (id, label, hint, val) => `<div class="rpt-num-row">
      <label for="${id}"><span class="rsr-title">${escHtml(label)}</span><span class="rsr-hint">${escHtml(hint)}</span></label>
      <input type="number" class="rpt-num-input" id="${id}" value="${val != null ? val : ''}" placeholder="None"/>
    </div>`;
  body.innerHTML = `<div class="rpt-card-list">
    <section class="rpt-acard">
      <div class="rpt-acard-head">Lines from the data</div>
      ${rptSwitchRow('rptAnAvg', 'Average line', 'A line at the mean of each series', v.analytics.average)}
      ${rptSwitchRow('rptAnTrend', 'Trend line', 'The straight-line fit through each series', v.analytics.trend)}
    </section>
    <section class="rpt-acard">
      <div class="rpt-acard-head">Lines you set</div>
      ${num('rptAnTarget', 'Target', 'Drawn as a dashed goal line', v.analytics.target)}
      ${num('rptAnRef', 'Reference line', 'Any fixed value to compare against', v.analytics.referenceLine)}
    </section>
  </div>`;
  document.getElementById('rptAnAvg').addEventListener('change', e => { v.analytics.average = e.target.checked; renderOneVisual(v); });
  document.getElementById('rptAnTrend').addEventListener('change', e => { v.analytics.trend = e.target.checked; renderOneVisual(v); });
  document.getElementById('rptAnTarget').addEventListener('input', e => { v.analytics.target = e.target.value === '' ? null : Number(e.target.value); renderOneVisual(v); });
  document.getElementById('rptAnRef').addEventListener('input', e => { v.analytics.referenceLine = e.target.value === '' ? null : Number(e.target.value); renderOneVisual(v); });
}

function renderInteractionsTab(body, v) {
  body.innerHTML = `<div class="rpt-card-list">
    <section class="rpt-acard">
      <div class="rpt-acard-head">When someone clicks this visual</div>
      ${rptSwitchRow('rptIntCross', 'Filter the other visuals', 'Clicking a bar, point or slice narrows the rest of the page to it', v.interactions.crossFilter !== false)}
      ${rptSwitchRow('rptIntDrill', 'Offer Drill down', 'With two or more category fields, step through them one level at a time', v.interactions.drillDown !== false)}
    </section>
    <div class="rpt-props-hint">Readers can click to filter in the report viewer too. Esc, or the chip in the page bar, clears it.</div>
  </div>`;
  document.getElementById('rptIntCross').addEventListener('change', e => {
    v.interactions.crossFilter = e.target.checked;
    if (!e.target.checked && typeof reportCrossFilter !== 'undefined' && reportCrossFilter && reportCrossFilter.sourceId === v.id) clearCrossFilter();
    else renderOneVisual(v);
  });
  document.getElementById('rptIntDrill').addEventListener('change', e => {
    v.interactions.drillDown = e.target.checked;
    if (!e.target.checked && typeof rptDrill !== 'undefined') delete rptDrill[v.id];
    if (typeof vaAfterDrill === 'function') vaAfterDrill(v); else renderOneVisual(v);
  });
}
