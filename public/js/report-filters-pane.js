// ── Report Filters pane ────────────────────────────────────────────────────
// The three filter scopes the report already had — visual, page, report —
// were each reachable through a different control: a strip on the visual, a
// bar above the canvas, a modal behind a toolbar button. This pane puts all
// three in one column, in narrowing order, the way the reference does.
//
// The state is NOT new. `reportFilters`, `page.pageFilters` and `v.filters`
// are the same Set-valued maps the existing engine already reads through
// applyAllFilters / applyReportScopedFilters / mergedFiltersFor. What this
// file adds is a second, parallel map per scope holding the filter *mode*,
// so a field can be filtered by a value list (Basic — the old behaviour), by
// a condition (Advanced), or by rank (Top N). Basic is stored in the Set as
// before, so anything already written against these filters keeps working.

let reportAdvFilters = {};       // field -> meta, report scope
const fltOpenCards = new Set();  // scope:field keys whose card is expanded

const FLT_SCOPES = [
  { key: 'visual', title: 'Filters on this visual', hint: 'this visual only', icon: 'bar-chart' },
  { key: 'page',   title: 'Filters on this page',   hint: 'every visual on the page', icon: 'file-text' },
  { key: 'report', title: 'Filters on all pages',   hint: 'the whole report', icon: 'layout-grid' },
];
const fltIcon = (name, size) => (typeof icon === 'function' ? icon(name, { size: size || 13 }) : '');

// Text and numeric fields want genuinely different conditions; offering
// "is greater than" on a fund name is how you get filters nobody trusts.
const FLT_TEXT_OPS = [
  ['is', 'is'], ['isNot', 'is not'],
  ['contains', 'contains'], ['notContains', 'does not contain'],
  ['startsWith', 'starts with'], ['endsWith', 'ends with'],
  ['blank', 'is blank'], ['notBlank', 'is not blank'],
];
const FLT_NUM_OPS = [
  ['eq', 'is'], ['ne', 'is not'],
  ['gt', 'is greater than'], ['gte', 'is greater than or equal to'],
  ['lt', 'is less than'], ['lte', 'is less than or equal to'],
  ['blank', 'is blank'], ['notBlank', 'is not blank'],
];

function fltNewMeta() {
  return { mode: 'basic', conds: [{ op: '', val: '' }, { op: '', val: '' }], join: 'and', n: 10, by: '', dir: 'top' };
}

// ── Scope plumbing ─────────────────────────────────────────────────────────
// Each scope resolves to { values, meta, rows, label }: the Set map the
// engine filters on, the mode map this pane owns, and the rows whose distinct
// values populate a Basic list.
function fltScopeState(scopeKey) {
  const page = typeof currentPage === 'function' ? currentPage() : null;
  const v = (typeof selectedVisualIds !== 'undefined' && selectedVisualIds.length === 1)
    ? findVisual(selectedVisualIds[0]) : null;

  if (scopeKey === 'visual') {
    if (!v) return null;
    if (!v.filters) v.filters = {};
    if (!v.advFilters) v.advFilters = {};
    return { values: v.filters, meta: v.advFilters, visual: v, tableKey: v.tableKey };
  }
  if (scopeKey === 'page') {
    if (!page) return null;
    if (!page.pageFilters) page.pageFilters = {};
    if (!page.advFilters) page.advFilters = {};
    return { values: page.pageFilters, meta: page.advFilters, tableKey: null };
  }
  return { values: reportFilters, meta: reportAdvFilters, tableKey: null };
}

function fltSourceRows(state) {
  if (state && state.tableKey && typeof tileSourceRows === 'function') {
    const s = tileSourceRows({ tableKey: state.tableKey });
    if (s.ready && s.rows.length) return s.rows;
  }
  return typeof rawData !== 'undefined' ? (rawData || []) : [];
}

function fltFieldsFor(state) {
  const table = state && state.tableKey && typeof availableTables !== 'undefined'
    ? (availableTables || []).find(t => t.key === state.tableKey) : null;
  if (table) return { numeric: table.numeric || [], dimensions: table.dimensions || [] };
  return { numeric: (fields && fields.numeric) || [], dimensions: (fields && fields.dimensions) || [] };
}

function fltIsNumeric(state, field) {
  return fltFieldsFor(state).numeric.includes(field);
}

// A filter is "active" when it actually narrows anything. An empty Basic set
// narrows nothing (applyAllFilters treats size 0 as a no-op), so a field
// dropped here but not yet configured must not read as an applied filter.
function fltIsActive(values, meta, field) {
  const m = meta[field];
  if (!m || m.mode === 'basic') return !!(values[field] && values[field].size);
  if (m.mode === 'advanced') return m.conds.some(c => c.op && (c.val !== '' || c.op === 'blank' || c.op === 'notBlank'));
  if (m.mode === 'topn') return !!(m.n > 0 && m.by);
  return false;
}

function fltSummary(state, field) {
  const m = state.meta[field];
  if (!m || m.mode === 'basic') {
    const vals = state.values[field];
    if (!vals || !vals.size) return 'All';
    const list = [...vals];
    return list.length <= 3 ? list.join(', ') : `${list.slice(0, 2).join(', ')} and ${list.length - 2} more`;
  }
  if (m.mode === 'advanced') {
    const ops = (fltIsNumeric(state, field) ? FLT_NUM_OPS : FLT_TEXT_OPS);
    const say = c => {
      const label = (ops.find(o => o[0] === c.op) || [null, c.op])[1];
      return c.op === 'blank' || c.op === 'notBlank' ? label : `${label} ${c.val}`;
    };
    const parts = m.conds.filter(c => c.op).map(say);
    return parts.length ? parts.join(` ${m.join} `) : 'All';
  }
  if (m.mode === 'topn') return m.by ? `${m.dir === 'top' ? 'Top' : 'Bottom'} ${m.n} by ${m.by}` : 'All';
  return 'All';
}

// ── Render ─────────────────────────────────────────────────────────────────
function renderFiltersPane() {
  const host = document.getElementById('fltScopes');
  if (!host) return;
  const q = ((document.getElementById('fltSearch') || {}).value || '').toLowerCase();
  host.innerHTML = '';

  FLT_SCOPES.forEach(scope => {
    const state = fltScopeState(scope.key);
    const section = document.createElement('div');
    section.className = 'flt-scope';

    const allNames = state ? [...new Set([...Object.keys(state.values), ...Object.keys(state.meta)])] : [];
    const activeN = state ? allNames.filter(f => fltIsActive(state.values, state.meta, f)).length : 0;
    const head = document.createElement('div');
    head.className = 'flt-scope-head';
    head.title = 'Applies to ' + scope.hint;
    // The first span is the title on its own (tests and screen readers read it).
    head.innerHTML = `<span>${escHtml(scope.title)}</span>`
      + (activeN ? `<span class="fs-count" title="${activeN} narrowing">${activeN}</span>` : '')
      + `<span class="fs-hint">${escHtml(scope.hint)}</span>`;
    head.insertAdjacentHTML('beforeend', `<i class="fs-icon" aria-hidden="true">${fltIcon(scope.icon)}</i>`);  // shown first by CSS order
    section.appendChild(head);

    if (!state) {
      const note = document.createElement('div');
      note.className = 'flt-dropzone flt-dropzone-off';
      note.textContent = scope.key === 'visual'
        ? 'Select one visual to filter just that visual'
        : 'No page open';
      section.appendChild(note);
      host.appendChild(section);
      return;
    }

    const fieldNames = allNames
      .filter(f => !q || f.toLowerCase().includes(q))
      .sort();

    fieldNames.forEach(field => section.appendChild(fltCardEl(scope, state, field)));

    const drop = document.createElement('div');
    drop.className = 'flt-dropzone';
    drop.setAttribute('role', 'button');
    drop.tabIndex = 0;
    drop.innerHTML = `${fltIcon('plus', 12)}<span>Add a field</span><span class="fd-or">or drop one here</span>`;
    drop.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fltOpenFieldPicker(scope.key, drop); } });
    drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('over'));
    drop.addEventListener('drop', e => {
      e.preventDefault();
      drop.classList.remove('over');
      let payload;
      try { payload = JSON.parse(e.dataTransfer.getData('text/plain')); } catch (err) { return; }
      if (!payload || !payload.field) return;
      fltAddField(scope.key, payload.field);
    });
    // Dragging is not the only way in — a click picker guarantees the same
    // result where HTML5 drag events are unreliable.
    drop.addEventListener('click', () => fltOpenFieldPicker(scope.key, drop));
    drop.style.cursor = 'pointer';
    section.appendChild(drop);

    host.appendChild(section);
  });
  if (typeof lmUpdateRailFilterCount === 'function') lmUpdateRailFilterCount();
}

function fltCardEl(scope, state, field) {
  const key = scope.key + ':' + field;
  const open = fltOpenCards.has(key);
  const active = fltIsActive(state.values, state.meta, field);
  const mode = (state.meta[field] && state.meta[field].mode) || 'basic';

  const card = document.createElement('div');
  card.className = 'flt-card' + (open ? ' open' : '') + (active ? ' active' : '');

  // Head: field, and what it keeps in a sentence ("is Credit"), so a closed
  // card still says what it does. Clear empties it; remove takes it off.
  const head = document.createElement('div');
  head.className = 'flt-card-head';
  head.setAttribute('role', 'button');
  head.tabIndex = 0;
  head.setAttribute('aria-expanded', String(open));
  const say = fltSummary(state, field);
  const verb = mode === 'topn' ? '' : (mode === 'advanced' ? '' : 'is ');
  head.innerHTML = `<span class="fc-caret" aria-hidden="true">${fltIcon('chevron-down', 13)}</span>`
    + `<span class="fc-text"><span class="fc-name">${escHtml(field)}</span>`
    + `<span class="fc-say">${active ? escHtml(verb + say) : 'is (All)'}</span></span>`
    + (active ? `<button type="button" class="fc-btn fc-clear" title="Clear: show everything again" aria-label="Clear ${escAttr(field)}">${fltIcon('eraser', 13) || 'Clear'}</button>` : '')
    + `<button type="button" class="fc-btn fc-remove" title="Remove this filter" aria-label="Remove ${escAttr(field)}">${fltIcon('x', 13)}</button>`;
  const toggle = () => {
    if (open) fltOpenCards.delete(key); else fltOpenCards.add(key);
    renderFiltersPane();
    const again = document.querySelector(`#fltScopes .flt-card[data-key="${CSS.escape(key)}"] .flt-card-head`);
    if (again) again.focus();
  };
  head.addEventListener('click', e => {
    if (e.target.closest('.fc-remove')) { e.stopPropagation(); fltRemoveField(scope.key, field); return; }
    if (e.target.closest('.fc-clear')) { e.stopPropagation(); fltClearField(scope.key, field); return; }
    toggle();
  });
  head.addEventListener('keydown', e => {
    if (e.target !== head) return;
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); }
    if (e.key === 'Delete') { e.preventDefault(); fltRemoveField(scope.key, field); }
  });
  card.dataset.key = key;
  card.appendChild(head);

  // Kept for anything reading the summary text on its own.
  const summary = document.createElement('div');
  summary.className = 'flt-card-summary';
  summary.textContent = say;
  card.appendChild(summary);

  const body = document.createElement('div');
  body.className = 'flt-card-body';
  if (open) fltRenderCardBody(body, scope, state, field);
  card.appendChild(body);

  return card;
}

// Clear keeps the card (and its mode) and drops what it was narrowing to.
function fltClearField(scopeKey, field) {
  const state = fltScopeState(scopeKey);
  if (!state) return;
  const m = state.meta[field];
  if (!m || m.mode === 'basic') state.values[field] = new Set();
  else if (m.mode === 'advanced') m.conds = m.conds.map(c => ({ op: '', val: '' }));
  else if (m.mode === 'topn') m.by = '';
  fltApply(scopeKey);
}

function fltRenderCardBody(body, scope, state, field) {
  if (!state.meta[field]) state.meta[field] = fltNewMeta();
  const meta = state.meta[field];
  const numeric = fltIsNumeric(state, field);

  // Filter type as a segmented control: three choices, all in view.
  const seg = document.createElement('div');
  seg.className = 'flt-mode';
  seg.setAttribute('role', 'radiogroup');
  seg.setAttribute('aria-label', 'Filter type');
  [['basic', 'Basic'], ['advanced', 'Advanced'], ['topn', 'Top N']].forEach(([v2, label]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.dataset.mode = v2;
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-checked', String(meta.mode === v2));
    b.className = meta.mode === v2 ? 'on' : '';
    b.addEventListener('click', () => {
      if (meta.mode === v2) return;
      meta.mode = v2;
      // Switching mode must not leave a stale value list narrowing in secret.
      if (meta.mode !== 'basic') delete state.values[field];
      else if (!state.values[field]) state.values[field] = new Set();
      fltApply(scope.key);
    });
    seg.appendChild(b);
  });
  body.appendChild(seg);

  if (meta.mode === 'basic') fltRenderBasic(body, scope, state, field);
  else if (meta.mode === 'advanced') fltRenderAdvanced(body, scope, state, field, numeric);
  else fltRenderTopN(body, scope, state, field);
}

function fltRenderBasic(body, scope, state, field) {
  if (!state.values[field]) state.values[field] = new Set();
  const current = state.values[field];
  const rows = fltSourceRows(state);
  const distinct = [...new Set(rows.map(r => r[field]).filter(x => x != null && x !== ''))]
    .map(String).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

  if (!distinct.length) {
    body.insertAdjacentHTML('beforeend',
      '<div style="font-size:11px;color:var(--muted);">No values loaded for this field yet.</div>');
    return;
  }

  const search = document.createElement('input');
  search.className = 'pbi-search flt-value-search';
  search.type = 'search';
  search.placeholder = 'Search ' + distinct.length.toLocaleString() + ' value' + (distinct.length === 1 ? '' : 's');
  body.appendChild(search);

  const list = document.createElement('div');
  list.className = 'flt-values';
  body.appendChild(list);

  const paint = () => {
    const q = search.value.toLowerCase();
    const shown = distinct.filter(d => !q || d.toLowerCase().includes(q));
    list.innerHTML = '';

    const all = document.createElement('label');
    all.className = 'flt-value-row';
    const allBox = document.createElement('input');
    allBox.type = 'checkbox';
    allBox.checked = shown.length > 0 && shown.every(d => current.has(d));
    allBox.addEventListener('change', () => {
      if (allBox.checked) shown.forEach(d => current.add(d));
      else shown.forEach(d => current.delete(d));
      paint();            // repaint the list only — the search text survives
      fltRefreshData();
    });
    all.appendChild(allBox);
    all.appendChild(Object.assign(document.createElement('span'), {
      textContent: 'Select all', style: 'font-weight:600;',
    }));
    list.appendChild(all);

    // Long value lists are the common case on real tables; rendering all of
    // them locks the pane for a second, so cap and say so honestly.
    const CAP = 500;
    shown.slice(0, CAP).forEach(d => {
      const row = document.createElement('label');
      row.className = 'flt-value-row';
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = current.has(d);
      box.addEventListener('change', () => {
        if (box.checked) current.add(d); else current.delete(d);
        allBox.checked = shown.length > 0 && shown.every(x => current.has(x));
        fltRefreshData();
      });
      row.appendChild(box);
      row.appendChild(Object.assign(document.createElement('span'), { textContent: d, title: d }));
      list.appendChild(row);
    });
    if (shown.length > CAP) {
      list.insertAdjacentHTML('beforeend',
        `<div style="font-size:10px;color:var(--muted);padding:4px 3px;">Showing ${CAP} of ${shown.length} — search to narrow.</div>`);
    }
  };
  search.addEventListener('input', paint);
  paint();
}

function fltRenderAdvanced(body, scope, state, field, numeric) {
  const meta = state.meta[field];
  const ops = numeric ? FLT_NUM_OPS : FLT_TEXT_OPS;

  const condRow = (idx) => {
    const wrap = document.createElement('div');
    wrap.className = 'flt-adv-row';
    const sel = document.createElement('select');
    const blank = document.createElement('option');
    blank.value = ''; blank.textContent = '—';
    sel.appendChild(blank);
    ops.forEach(([v2, label]) => {
      const o = document.createElement('option');
      o.value = v2; o.textContent = label; o.selected = meta.conds[idx].op === v2;
      sel.appendChild(o);
    });
    const input = document.createElement('input');
    input.type = numeric ? 'number' : 'text';
    input.placeholder = 'Value';
    input.value = meta.conds[idx].val;
    const syncDisabled = () => {
      const op = meta.conds[idx].op;
      input.disabled = op === 'blank' || op === 'notBlank' || !op;
    };
    sel.addEventListener('change', () => { meta.conds[idx].op = sel.value; syncDisabled(); fltRefreshData(); });
    input.addEventListener('input', () => { meta.conds[idx].val = input.value; fltRefreshDataSoon(); });
    syncDisabled();
    wrap.appendChild(sel);
    wrap.appendChild(input);
    return wrap;
  };

  body.appendChild(condRow(0));

  const join = document.createElement('div');
  join.className = 'flt-adv-join';
  ['and', 'or'].forEach(j => {
    const label = document.createElement('label');
    label.style.cssText = 'display:flex;gap:3px;align-items:center;cursor:pointer;';
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'fltjoin-' + scope.key + '-' + field;
    radio.checked = meta.join === j;
    radio.addEventListener('change', () => { meta.join = j; fltRefreshData(); });
    label.appendChild(radio);
    label.appendChild(document.createTextNode(j.toUpperCase()));
    join.appendChild(label);
  });
  body.appendChild(join);
  body.appendChild(condRow(1));
}

function fltRenderTopN(body, scope, state, field) {
  const meta = state.meta[field];
  const numericFields = fltFieldsFor(state).numeric;

  const row = document.createElement('div');
  row.className = 'flt-adv-row';

  const dir = document.createElement('select');
  [['top', 'Top'], ['bottom', 'Bottom']].forEach(([v2, label]) => {
    const o = document.createElement('option');
    o.value = v2; o.textContent = label; o.selected = meta.dir === v2;
    dir.appendChild(o);
  });
  dir.addEventListener('change', () => { meta.dir = dir.value; fltRefreshData(); });

  const n = document.createElement('input');
  n.type = 'number'; n.min = '1'; n.value = meta.n;
  n.addEventListener('input', () => { meta.n = Number(n.value) || 0; fltRefreshDataSoon(); });

  row.appendChild(dir);
  row.appendChild(n);
  body.appendChild(row);

  body.insertAdjacentHTML('beforeend',
    '<div style="font-size:10px;color:var(--muted);margin-bottom:4px;">By value</div>');

  const by = document.createElement('select');
  by.className = 'flt-type-select';
  const blank = document.createElement('option');
  blank.value = ''; blank.textContent = 'Choose a numeric field…';
  by.appendChild(blank);
  numericFields.forEach(f => {
    const o = document.createElement('option');
    o.value = f; o.textContent = f; o.selected = meta.by === f;
    by.appendChild(o);
  });
  by.addEventListener('change', () => { meta.by = by.value; fltRefreshData(); });
  body.appendChild(by);

  body.insertAdjacentHTML('beforeend',
    `<div style="font-size:10px;color:var(--muted);margin-top:5px;">Ranks each distinct <strong>${escHtml(field)}</strong> `
    + 'by the summed value above, then keeps that many.</div>');
}

// ── Mutation ───────────────────────────────────────────────────────────────
function fltAddField(scopeKey, field) {
  const state = fltScopeState(scopeKey);
  if (!state) return;
  if (!state.values[field]) state.values[field] = new Set();
  if (!state.meta[field]) state.meta[field] = fltNewMeta();
  fltOpenCards.add(scopeKey + ':' + field);
  fltApply(scopeKey);
}

function fltRemoveField(scopeKey, field) {
  const state = fltScopeState(scopeKey);
  if (!state) return;
  delete state.values[field];
  delete state.meta[field];
  fltOpenCards.delete(scopeKey + ':' + field);
  fltApply(scopeKey);
}

function fltClearAllFilters() {
  FLT_SCOPES.forEach(s => {
    const state = fltScopeState(s.key);
    if (!state) return;
    Object.keys(state.values).forEach(f => delete state.values[f]);
    Object.keys(state.meta).forEach(f => delete state.meta[f]);
  });
  fltOpenCards.clear();
  fltApply('report');
}

// Two redraw paths, and the difference matters.
//
// fltRefreshData recomputes the canvas and the legacy chips but leaves the
// pane's own DOM alone. Every edit made INSIDE an open card goes through it,
// because rebuilding the pane on each keystroke would blow away the input the
// user is typing into — and on each tick would reset the value search and its
// scroll position half way down a list of four hundred funds.
//
// fltApply additionally rebuilds the pane, and is for edits that change what
// the pane should show: adding or removing a filter, or switching its mode.
let fltRefreshTimer = null;

function fltRefreshData() {
  if (typeof lmUpdateRailFilterCount === 'function') lmUpdateRailFilterCount();
  if (typeof renderReportFilterBar === 'function' && document.getElementById('rfilterChips')) renderReportFilterBar();
  if (typeof renderPageFilterChips === 'function') renderPageFilterChips();
  if (typeof computeAllVisibleVisuals === 'function') computeAllVisibleVisuals();
  else if (typeof renderReportCanvas === 'function') renderReportCanvas();
}

// Typing "1200" into a condition is four edits; recomputing every visual on
// each of them is three wasted passes over the data.
function fltRefreshDataSoon() {
  clearTimeout(fltRefreshTimer);
  fltRefreshTimer = setTimeout(fltRefreshData, 250);
}

function fltApply() {
  renderFiltersPane();
  fltRefreshData();
}

function fltOpenFieldPicker(scopeKey, anchorEl) {
  const state = fltScopeState(scopeKey);
  if (!state) return;
  const f = fltFieldsFor(state);
  const inUse = new Set([...Object.keys(state.values), ...Object.keys(state.meta)]);
  const scope = FLT_SCOPES.find(x => x.key === scopeKey);
  openFieldPicker(anchorEl, {
    title: scope ? 'Add a filter: ' + scope.hint : 'Add a filter',
    groups: [
      { title: 'Categories', items: f.dimensions.map(name => ({ name, kind: 'text', used: inUse.has(name) })) },
      { title: 'Numbers', items: f.numeric.map(name => ({ name, kind: 'num', used: inUse.has(name) })) },
    ],
    onPick: it => fltAddField(scopeKey, it.name),
  });
}

// ── Application to rows ────────────────────────────────────────────────────
// Basic filtering still runs through the existing Set-based path. Only the
// two new modes are handled here, and only for fields whose meta says so —
// which is why an untouched report behaves exactly as it did.
function fltAdvancedActiveIn(meta, values) {
  return Object.keys(meta || {}).some(f => {
    const m = meta[f];
    return m && m.mode !== 'basic' && fltIsActive(values || {}, meta, f);
  });
}

// True when ANY scope touching this visual uses a mode the SQL pushdown
// cannot express. The pushdown serialises value lists only, so letting it run
// with an Advanced filter set would return rows that ignore the condition —
// silently wrong numbers, which is worse than a slower render.
function reportHasAdvancedFilters(v) {
  const page = typeof currentPage === 'function' ? currentPage() : null;
  if (fltAdvancedActiveIn(reportAdvFilters, reportFilters)) return true;
  if (page && fltAdvancedActiveIn(page.advFilters, page.pageFilters)) return true;
  if (v && fltAdvancedActiveIn(v.advFilters, v.filters)) return true;
  return false;
}

function fltMatchCond(raw, cond, numeric) {
  const isBlank = raw == null || raw === '';
  if (cond.op === 'blank') return isBlank;
  if (cond.op === 'notBlank') return !isBlank;
  if (cond.val === '' || cond.val == null) return true;

  if (numeric) {
    const a = Number(raw), b = Number(cond.val);
    if (isNaN(a) || isNaN(b)) return false;
    switch (cond.op) {
      case 'eq': return a === b;
      case 'ne': return a !== b;
      case 'gt': return a > b;
      case 'gte': return a >= b;
      case 'lt': return a < b;
      case 'lte': return a <= b;
      default: return true;
    }
  }
  const s = String(raw ?? '').toLowerCase();
  const t = String(cond.val).toLowerCase();
  switch (cond.op) {
    case 'is': return s === t;
    case 'isNot': return s !== t;
    case 'contains': return s.includes(t);
    case 'notContains': return !s.includes(t);
    case 'startsWith': return s.startsWith(t);
    case 'endsWith': return s.endsWith(t);
    default: return true;
  }
}

function applyAdvancedFilterMap(rows, meta, values, numericNames) {
  if (!meta) return rows;
  let out = rows;
  Object.keys(meta).forEach(field => {
    const m = meta[field];
    if (!m || m.mode === 'basic' || !fltIsActive(values || {}, meta, field)) return;
    const numeric = (numericNames || []).includes(field);

    if (m.mode === 'advanced') {
      const conds = m.conds.filter(c => c.op);
      if (!conds.length) return;
      out = out.filter(r => {
        const results = conds.map(c => fltMatchCond(r[field], c, numeric));
        return m.join === 'or' ? results.some(Boolean) : results.every(Boolean);
      });
      return;
    }

    if (m.mode === 'topn') {
      const totals = new Map();
      out.forEach(r => {
        const k = String(r[field]);
        const n = Number(r[m.by]);
        totals.set(k, (totals.get(k) || 0) + (isNaN(n) ? 0 : n));
      });
      const ranked = [...totals.entries()].sort((a, b) => m.dir === 'top' ? b[1] - a[1] : a[1] - b[1]);
      const keep = new Set(ranked.slice(0, Math.max(1, m.n)).map(e => e[0]));
      out = out.filter(r => keep.has(String(r[field])));
    }
  });
  return out;
}

function wireFiltersPane() {
  const search = document.getElementById('fltSearch');
  if (search) search.addEventListener('input', renderFiltersPane);
  const clear = document.getElementById('fltClearAllBtn');
  if (clear) clear.addEventListener('click', fltClearAllFilters);
}
