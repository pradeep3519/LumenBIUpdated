// ── Report Filter Bar (DOM-built, no inline handlers with embedded data) ────
function renderReportFilterBar() {
  const chips = document.getElementById('rfilterChips');
  chips.innerHTML = '';
  const entries = Object.entries(reportFilters).filter(([,v]) => v.size > 0);
  if (!entries.length) {
    const none = document.createElement('span');
    none.className = 'no-rfilters';
    none.textContent = 'No report filters applied — affects all visuals';
    chips.appendChild(none);
    return;
  }
  entries.forEach(([field, vals]) => {
    const valList = [...vals];
    const display = valList.length <= 3 ? valList.join(', ') : `${valList.slice(0,3).join(', ')} +${valList.length-3} more`;
    const chip = document.createElement('div');
    chip.className = 'rfilter-chip';
    chip.title = valList.join(', ');

    const fieldSpan = document.createElement('span');
    fieldSpan.className = 'chip-field';
    fieldSpan.textContent = field + ':';

    const valSpan = document.createElement('span');
    valSpan.className = 'chip-vals';
    valSpan.textContent = display;

    const rm = document.createElement('span');
    rm.className = 'chip-remove';
    rm.textContent = '×';
    rm.addEventListener('click', e => { e.stopPropagation(); removeReportFilter(field); });

    chip.appendChild(fieldSpan);
    chip.appendChild(valSpan);
    chip.appendChild(rm);
    chip.addEventListener('click', e => { if (e.target !== rm) openFilterModal('report', null, field); });
    chips.appendChild(chip);
  });
}

function removeReportFilter(field) {
  delete reportFilters[field];
  renderReportFilterBar();
  renderReport();
}

// ── Visual Filter Strip (DOM-built) ──────────────────────────────────────────
function buildVisualFilterStrip(vid) {
  const strip = document.createElement('div');
  strip.className = 'visual-filter-strip';

  const label = document.createElement('div');
  label.className = 'vf-label';
  label.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:11px;height:11px;"><polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/></svg> Visual Filters`;
  strip.appendChild(label);

  const vf = visualFilters[vid] || {};
  Object.entries(vf).filter(([,v]) => v.size > 0).forEach(([field, vals]) => {
    const valList = [...vals];
    const display = valList.length <= 2 ? valList.join(', ') : `${valList.slice(0,2).join(', ')} +${valList.length-2}`;
    const chip = document.createElement('div');
    chip.className = 'vfilter-chip';
    chip.title = valList.join(', ');

    const strong = document.createElement('strong');
    strong.textContent = field + ':';
    chip.appendChild(strong);
    chip.appendChild(document.createTextNode(' ' + display));

    const rm = document.createElement('span');
    rm.className = 'chip-remove';
    rm.textContent = '×';
    rm.addEventListener('click', e => { e.stopPropagation(); removeVisualFilter(vid, field); });
    chip.appendChild(rm);

    strip.appendChild(chip);
  });

  const addBtn = document.createElement('button');
  addBtn.className = 'add-vfilter-btn';
  addBtn.textContent = '+ Add';
  addBtn.addEventListener('click', () => openFilterModal('visual', vid));
  strip.appendChild(addBtn);

  return strip;
}

function removeVisualFilter(vid, field) {
  delete visualFilters[vid][field];
  renderReport();
}

// ── Filter Modal ─────────────────────────────────────────────────────────────
function openFilterModal(ctx, vid, existingField) {
  filterModalCtx   = ctx;
  filterModalVid   = vid;
  filterModalField = existingField || null;
  filterModalPending = new Set();

  document.getElementById('filterModalTitle').textContent =
    ctx === 'report' ? 'Report Filter — affects all visuals' : 'Visual Filter — this table only';
  document.getElementById('filterModalDesc').textContent =
    ctx === 'report'
      ? 'Select a field and choose which values to include. All tables on this page will respect this filter.'
      : 'Select a field and values. Only this visual will be filtered; the report filter still applies on top.';

  if (existingField) {
    const current = ctx === 'report'
      ? (reportFilters[existingField] || new Set())
      : ((visualFilters[vid]||{})[existingField] || new Set());
    filterModalPending = new Set(current);
    showFilterStep2();
  } else {
    showFilterStep1();
  }
  document.getElementById('filterModal').style.display = 'flex';
}

function showFilterStep1() {
  document.getElementById('filterStep1').style.display = '';
  document.getElementById('filterStep2').style.display = 'none';
  document.getElementById('filterApplyBtn').style.display = 'none';
  const picker = document.getElementById('filterFieldPicker');
  picker.innerHTML = '';
  fields.dimensions.forEach(f => {
    const div = document.createElement('div');
    div.className = 'fpick-item' + (filterModalField === f ? ' selected' : '');
    div.textContent = f;
    div.addEventListener('click', () => {
      filterModalField = f;
      const existing = filterModalCtx === 'report'
        ? (reportFilters[f] || new Set())
        : ((visualFilters[filterModalVid]||{})[f] || new Set());
      filterModalPending = new Set(existing);
      showFilterStep2();
    });
    picker.appendChild(div);
  });
}

function showFilterStep2() {
  document.getElementById('filterStep1').style.display = 'none';
  document.getElementById('filterStep2').style.display = '';
  document.getElementById('filterApplyBtn').style.display = '';
  document.getElementById('filterStep2Title').textContent = `Values for: ${filterModalField}`;
  const search = document.getElementById('filterValSearch');
  search.value = '';
  search.oninput = renderFilterValues;
  renderFilterValues();
}

function backToStep1() { showFilterStep1(); }

// Fully DOM-based value list — this is the actual fix for the "Select All" bug
function renderFilterValues() {
  const search = document.getElementById('filterValSearch').value.toLowerCase();
  const allVals = [...new Set(rawData.map(r => String(r[filterModalField])))].sort();
  const filtered = search ? allVals.filter(v => v.toLowerCase().includes(search)) : allVals;
  const list = document.getElementById('filterValueList');
  list.innerHTML = '';

  if (!filtered.length) {
    const empty = document.createElement('div');
    empty.style.cssText = 'font-size:12px;color:var(--muted);padding:8px;';
    empty.textContent = 'No matching values';
    list.appendChild(empty);
    return;
  }

  const allChecked = filtered.every(v => filterModalPending.has(v));
  // Native <label> wrapping a checkbox: clicking anywhere in the label (text,
  // padding, or the box itself) toggles the checkbox using the browser's own
  // built-in behavior — no custom click-forwarding logic needed at all.
  const saRow = document.createElement('label');
  saRow.className = 'select-all-row';
  const saCheckbox = document.createElement('input');
  saCheckbox.type = 'checkbox';
  saCheckbox.checked = allChecked;
  saCheckbox.addEventListener('change', () => {
    filtered.forEach(v => { if (saCheckbox.checked) filterModalPending.add(v); else filterModalPending.delete(v); });
    renderFilterValues();
  });
  const saLabel = document.createElement('span');
  saLabel.textContent = `Select all (${filtered.length})`;
  saRow.appendChild(saCheckbox);
  saRow.appendChild(saLabel);
  list.appendChild(saRow);

  filtered.forEach(v => {
    const row = document.createElement('label');
    row.className = 'fval-item';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = filterModalPending.has(v);
    cb.addEventListener('change', () => {
      if (cb.checked) filterModalPending.add(v); else filterModalPending.delete(v);
    });
    const span = document.createElement('span');
    span.textContent = v;
    row.appendChild(cb);
    row.appendChild(span);
    list.appendChild(row);
  });
}

function applyFilter() {
  if (!filterModalField) return;
  if (filterModalCtx === 'report') {
    if (filterModalPending.size === 0) delete reportFilters[filterModalField];
    else reportFilters[filterModalField] = new Set(filterModalPending);
    renderReportFilterBar();
  } else {
    if (!visualFilters[filterModalVid]) visualFilters[filterModalVid] = {};
    if (filterModalPending.size === 0) delete visualFilters[filterModalVid][filterModalField];
    else visualFilters[filterModalVid][filterModalField] = new Set(filterModalPending);
  }
  closeFilterModal();
  renderReport();
}

function closeFilterModal() { document.getElementById('filterModal').style.display = 'none'; }

