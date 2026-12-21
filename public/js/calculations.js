// ── Calculations View ─────────────────────────────────────────────────────
let selectedFormula = null;
let calcInputs = {};

function renderCalcFieldList() {
  renderFieldsTree('calcFieldList', 'calcFieldSearch', f => f);
}

function renderFormulaPicker() {
  const container = document.getElementById('formulaPicker');
  container.innerHTML = '';
  const byCat = CalcEngine.getFormulasByCategory();
  Object.entries(byCat).forEach(([cat, formulas]) => {
    const catDiv = document.createElement('div');
    catDiv.className = 'formula-category';
    const h4 = document.createElement('h4');
    h4.textContent = cat;
    catDiv.appendChild(h4);
    const listDiv = document.createElement('div');
    listDiv.className = 'formula-list';
    formulas.forEach(f => {
      const card = document.createElement('div');
      card.className = 'formula-card' + (selectedFormula && selectedFormula.id === f.id ? ' selected' : '');
      const nameDiv = document.createElement('div');
      nameDiv.className = 'fc-name';
      nameDiv.textContent = f.name;
      const descDiv = document.createElement('div');
      descDiv.className = 'fc-desc';
      descDiv.textContent = f.description;
      card.appendChild(nameDiv);
      card.appendChild(descDiv);
      card.addEventListener('click', () => selectFormula(f.id));
      listDiv.appendChild(card);
    });
    catDiv.appendChild(listDiv);
    container.appendChild(catDiv);
  });
}

function selectFormula(id) {
  selectedFormula = CalcEngine.getFormula(id);
  calcInputs = {};
  renderFormulaPicker();
  renderFormulaParams();
}

// Same as renderFormulaParams but leaves the results panel alone -- used when
// returning to the tab, where wiping the result would be exactly the bug.
function renderFormulaParamsPreservingResult() {
  const wrap = document.getElementById('formulaParams');
  if (!selectedFormula) { wrap.style.display = 'none'; return; }
  wrap.style.display = '';
  document.getElementById('formulaTitle').textContent = selectedFormula.name;
  document.getElementById('formulaDesc').textContent = selectedFormula.description;
  const slots = document.getElementById('paramSlots');
  slots.innerHTML = '';
  selectedFormula.params.forEach(p => slots.appendChild(buildParamSlot(p)));
  if (selectedFormula.requiresGroupBy) slots.appendChild(buildGroupBySlot());
}

function renderFormulaParams() {
  const wrap = document.getElementById('formulaParams');
  if (!selectedFormula) { wrap.style.display = 'none'; return; }
  wrap.style.display = '';
  document.getElementById('formulaTitle').textContent = selectedFormula.name;
  document.getElementById('formulaDesc').textContent = selectedFormula.description;
  const slots = document.getElementById('paramSlots');
  slots.innerHTML = '';
  selectedFormula.params.forEach(p => slots.appendChild(buildParamSlot(p)));
  if (selectedFormula.requiresGroupBy) slots.appendChild(buildGroupBySlot());
  document.getElementById('calcResults').innerHTML = '';
  document.getElementById('saveCalcRow').style.display = 'none';
}

function buildParamSlot(p) {
  const div = document.createElement('div');
  div.className = 'param-slot';
  const label = document.createElement('label');
  label.textContent = p.label + (p.required ? ' *' : '');
  div.appendChild(label);

  const isGroupbyType = p.type === 'groupby';
  const current = calcInputs[p.name];
  const currentLabel = isGroupbyType ? current : (current ? current.column : null);

  const dz = document.createElement('div');
  dz.className = 'param-dropzone' + (currentLabel ? ' filled' : '');
  dz.textContent = currentLabel || (isGroupbyType ? 'Drop a column here (used to order/group, e.g. Month)' : 'Drop a numeric column here');
  dz.addEventListener('dragover', e => { e.preventDefault(); dz.classList.add('over'); });
  dz.addEventListener('dragleave', () => dz.classList.remove('over'));
  dz.addEventListener('drop', e => {
    e.preventDefault();
    dz.classList.remove('over');
    if (!dragField) return;
    if (isGroupbyType) {
      calcInputs[p.name] = dragField.name;
    } else {
      if (dragField.type !== 'num') { showToast('ℹ️ This slot needs a numeric column'); return; }
      calcInputs[p.name] = { column: dragField.name, agg: (p.allowedAggregations && p.allowedAggregations[0]) || 'sum' };
    }
    dragField = null;
    renderFormulaParams();
  });
  div.appendChild(dz);

  if (!isGroupbyType && current && p.allowedAggregations && p.allowedAggregations.length > 1) {
    const aggRow = document.createElement('div');
    aggRow.className = 'param-agg-row';
    const select = document.createElement('select');
    p.allowedAggregations.forEach(a => {
      const opt = document.createElement('option');
      opt.value = a;
      opt.textContent = a.toUpperCase();
      if (current.agg === a) opt.selected = true;
      select.appendChild(opt);
    });
    select.addEventListener('change', () => { calcInputs[p.name].agg = select.value; });
    aggRow.appendChild(select);
    div.appendChild(aggRow);
  }
  return div;
}

function buildGroupBySlot() {
  const div = document.createElement('div');
  div.className = 'param-slot';
  const label = document.createElement('label');
  label.textContent = 'Break By (dimension) *';
  div.appendChild(label);
  const dz = document.createElement('div');
  dz.className = 'param-dropzone' + (calcInputs.groupBy ? ' filled' : '');
  dz.textContent = calcInputs.groupBy || 'Drop a dimension column here (e.g. Month, Region) — creates the multiple data points needed to fit a line';
  dz.addEventListener('dragover', e => { e.preventDefault(); dz.classList.add('over'); });
  dz.addEventListener('dragleave', () => dz.classList.remove('over'));
  dz.addEventListener('drop', e => {
    e.preventDefault();
    dz.classList.remove('over');
    if (!dragField) return;
    if (dragField.type !== 'dim') { showToast('ℹ️ Break By needs a dimension column'); return; }
    calcInputs.groupBy = dragField.name;
    dragField = null;
    renderFormulaParams();
  });
  div.appendChild(dz);
  return div;
}

function runCalculation() {
  if (!selectedFormula) return;
  const filtered = applyAllFilters(rawData, {}); // respects report-level filters from the Pivot Builder view
  const result = CalcEngine.execute(selectedFormula, calcInputs, filtered);
  lastCalcResult = result;
  renderCalcResult(result);
  // Only offer saving when the formula yields a single reusable number —
  // row-table formulas (Running Total etc.) can't become one report cell.
  const reusable = !result.error && (selectedFormula.hasScalarValue || typeof result.slope === 'number');
  document.getElementById('saveCalcRow').style.display = reusable ? '' : 'none';
}

function buildCalcChartData(result) {
  if (result.points && result.points.length) {
    const hasPredicted = result.points[0].predicted !== undefined;
    const datasets = [{ label: 'Data points', data: result.points.map(pt => ({ x: pt.x, y: pt.y })), pointRadius: 6 }];
    if (hasPredicted) {
      const sorted = [...result.points].sort((a, b) => a.x - b.x);
      datasets.push({ label: 'Fitted line', data: sorted.map(pt => ({ x: pt.x, y: pt.predicted })), showLine: true, pointRadius: 0 });
    }
    return { type: 'scatter', labels: [], datasets };
  }
  if (result.rows && result.rows.length) {
    const cols = Object.keys(result.rows[0]).filter(c => c !== 'sortKey' && typeof result.rows[0][c] === 'number');
    const labels = result.rows.map(r => String(r.sortKey));
    const datasets = cols.map(c => ({ label: c, data: result.rows.map(r => r[c]) }));
    return { type: 'line', labels, datasets };
  }
  return null;
}

function renderCalcResult(result) {
  const el = document.getElementById('calcResults');
  if (result.error) {
    el.innerHTML = `<div class="calc-error">${icon('alert-triangle')} ${escHtml(result.error)}</div>`;
    return;
  }
  let html = '';
  if (result.equation) {
    html += `<div class="calc-result-scalar" style="font-size:22px;">${escHtml(result.equation)}</div>`;
    html += `<div class="calc-result-label">R² = ${result.r2.toFixed(4)} · based on ${result.n} data points · ${escHtml(result.label || '')}</div>`;
  } else if (typeof result.value === 'number') {
    html += `<div class="calc-result-scalar">${fmtPrecise(result.value)}</div><div class="calc-result-label">${escHtml(result.label || '')}</div>`;
  }
  const chartData = buildCalcChartData(result);
  if (chartData) {
    html += `<div class="calc-chart-container"><canvas id="calcChartCanvas"></canvas></div>`;
  }
  if (result.points && result.points.length) {
    const hasPredicted = result.points[0].predicted !== undefined;
    html += `<table style="margin-top:14px;"><thead><tr><th>Group</th><th>X</th><th>Y</th>${hasPredicted ? '<th>Predicted Y</th>' : ''}</tr></thead><tbody>`;
    result.points.forEach(pt => {
      html += `<tr><td class="row-key">${escHtml(pt.label)}</td><td class="num-cell">${fmt(pt.x)}</td><td class="num-cell">${fmt(pt.y)}</td>${hasPredicted ? `<td class="num-cell">${fmt(pt.predicted)}</td>` : ''}</tr>`;
    });
    html += `</tbody></table>`;
  }
  if (result.rows && result.rows.length) {
    const cols = Object.keys(result.rows[0]);
    html += `<table style="margin-top:14px;"><thead><tr>${cols.map(c => `<th>${escHtml(c)}</th>`).join('')}</tr></thead><tbody>`;
    result.rows.forEach(row => {
      html += `<tr>${cols.map(c => {
        const v = row[c];
        const isNum = typeof v === 'number';
        return `<td class="${isNum ? 'num-cell' : 'row-key'}">${v == null ? '—' : (isNum ? fmt(v) : escHtml(v))}</td>`;
      }).join('')}</tr>`;
    });
    html += `</tbody></table>`;
  }
  el.innerHTML = html || '<div class="calc-error">No result to display.</div>';

  if (chartData) {
    const canvas = document.getElementById('calcChartCanvas');
    renderThemedChart(
      canvas, chartData.type, chartData.labels, chartData.datasets,
      () => calcChartInstance, inst => { calcChartInstance = inst; }
    );
  }
}

document.querySelectorAll('.view-tab').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.view-tab').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    const view = btn.dataset.view;
    if (typeof updateWorkspaceTitle === 'function') updateWorkspaceTitle(view);
    document.getElementById('pivotViewWrap').style.display = view === 'pivot' ? '' : 'none';
    document.getElementById('calcViewWrap').style.display = view === 'calc' ? '' : 'none';
    document.getElementById('reportViewWrap').style.display = view === 'report' ? '' : 'none';
    const qw = document.getElementById('queryViewWrap');
    if (qw) qw.style.display = view === 'query' ? '' : 'none';
    const dw = document.getElementById('dashViewWrap');
    if (dw) dw.style.display = view === 'dash' ? '' : 'none';
    const mw = document.getElementById('modelViewWrap');
    if (mw) mw.style.display = view === 'model' ? '' : 'none';
    const dvw = document.getElementById('dataViewWrap');
    if (dvw) dvw.style.display = view === 'data' ? '' : 'none';
    if (view === 'dash') { renderDashboard(); renderDashSide(); if (typeof renderDashCrossFilterChip === 'function') renderDashCrossFilterChip(); }
    if (view === 'model') { renderModel(); }
    if (view === 'data' && typeof renderDataView === 'function') { renderDataView(); }
    if (view === 'pivot') {
      if (typeof initReportCanvas === 'function') {
        initReportCanvas();
        if (typeof renderReportFieldsPanel === 'function') renderReportFieldsPanel();
        if (typeof renderPageFilterChips === 'function') renderPageFilterChips();
        if (typeof initCanvasRubberBand === 'function') initCanvasRubberBand();
      }
    } else if (view === 'calc') {
      renderCalcFieldList();
      if (selectedFormula) renderFormulaParamsPreservingResult();
      if (lastCalcResult) renderCalcResult(lastCalcResult);
      if (typeof renderTransformWorkspace === 'function') renderTransformWorkspace();
    } else if (view === 'report') {
      renderRbFieldList(); renderRbColumns(); renderRbRows(); renderRbPreview();
    }
  });
});
// ── Saved Calculations ────────────────────────────────────────────────────
// A saved calculation stores the FORMULA + ITS INPUTS, not the computed number.
// That means it recalculates live whenever data refreshes or filters change —
// same behaviour as a Power BI measure, rather than a frozen snapshot.
let savedCalcs = [];
let savedCalcSeq = 1;
let lastCalcResult = null;

function saveCurrentCalculation() {
  const nameInput = document.getElementById('saveCalcName');
  const name = nameInput.value.trim();
  if (!selectedFormula) return;
  if (!name) { showToast('Give the calculation a name first'); return; }
  if (savedCalcs.some(c => c.name.toLowerCase() === name.toLowerCase())) {
    showToast('A calculation with that name already exists'); return;
  }
  savedCalcs.push({
    id: 'calc-' + (savedCalcSeq++),
    name,
    formulaId: selectedFormula.id,
    inputs: JSON.parse(JSON.stringify(calcInputs))
  });
  nameInput.value = '';
  renderSavedCalcLists();
  renderRbRows();
  showToast('Saved — now available in Report Builder', 'ok');
}

function deleteSavedCalc(id) {
  savedCalcs = savedCalcs.filter(c => c.id !== id);
  rbColumns = rbColumns.filter(c => !(c.kind === 'calc' && c.calcId === id));
  // Also clear any per-row overrides that pointed at it, or those rows would
  // silently keep referencing a calculation that no longer exists.
  rbRows.forEach(r => {
    if (!r.overrides) return;
    Object.keys(r.overrides).forEach(colId => { if (r.overrides[colId] === id) delete r.overrides[colId]; });
  });
  renderSavedCalcLists();
  renderRbColumns();
  renderRbRows();
  renderRbPreview();
}

function buildSavedCalcItem(calc, draggable) {
  const formula = CalcEngine.getFormula(calc.formulaId);
  const item = document.createElement('div');
  item.className = 'saved-calc-item';
  item.draggable = !!draggable;

  const nameWrap = document.createElement('div');
  nameWrap.style.cssText = 'flex:1;min-width:0;';
  const nameEl = document.createElement('div');
  nameEl.className = 'saved-calc-name';
  nameEl.textContent = calc.name;
  const metaEl = document.createElement('div');
  metaEl.className = 'saved-calc-meta';
  metaEl.textContent = formula ? formula.name : calc.formulaId;
  nameWrap.appendChild(nameEl);
  nameWrap.appendChild(metaEl);
  item.appendChild(nameWrap);

  const del = document.createElement('span');
  del.className = 'saved-calc-del';
  del.textContent = '×';
  del.addEventListener('click', e => { e.stopPropagation(); deleteSavedCalc(calc.id); });
  item.appendChild(del);

  if (draggable) {
    item.addEventListener('dragstart', () => { dragField = { kind: 'calc', calcId: calc.id, name: calc.name }; item.classList.add('dragging'); });
    item.addEventListener('dragend', () => item.classList.remove('dragging'));
  }
  return item;
}

function renderSavedCalcLists() {
  [['calcSavedList', false], ['rbSavedCalcList', true]].forEach(([elId, draggable]) => {
    const el = document.getElementById(elId);
    if (!el) return;
    el.innerHTML = '';
    if (!savedCalcs.length) {
      const none = document.createElement('div');
      none.className = 'no-saved';
      none.textContent = draggable ? 'None yet — save one from the Calculations tab.' : 'None saved yet.';
      el.appendChild(none);
      return;
    }
    savedCalcs.forEach(c => el.appendChild(buildSavedCalcItem(c, draggable)));
  });
}

