// ── Report Builder ────────────────────────────────────────────────────────
// Deliberately different from the Pivot Builder: rows are labels the user
// TYPES, not values auto-generated from a dimension. Each label is matched
// against the dimension columns to scope that row's data; a label that
// matches nothing (e.g. "Total") evaluates across all rows.
let rbColumns = [];  // [{ id, kind:'field', column, agg } | { id, kind:'calc', calcId }]
let rbColSeq = 1;
// Rows are either a label you typed, or a dimension that expands into one row
// per value. A typed row can override any column with its own calculation --
// that is what makes each row behave like its own small table while still
// rendering inside one combined grid.
let rbRows = [];     // [{ id, kind:'manual', label, overrides, cfgOpen } | { id, kind:'dimension', dimension, collapsed }]
let rbRowSeq = 1;

function renderRbFieldList() {
  renderFieldsTree('rbFieldList', 'rbFieldSearch', f => ({ kind: 'field', name: f.name, type: f.type }));
}

function renderRbColumns() {
  const zone = document.getElementById('rbColZone');
  if (!zone) return;
  zone.innerHTML = '';
  if (!rbColumns.length) {
    const hint = document.createElement('span');
    hint.style.cssText = 'font-size:12px;color:var(--muted);';
    hint.textContent = 'Drop numeric fields or saved calculations here';
    zone.appendChild(hint);
    return;
  }
  rbColumns.forEach(col => {
    const pill = document.createElement('div');
    pill.className = 'rb-col-pill' + (col.kind === 'calc' ? ' is-calc' : '');
    if (col.kind === 'field') {
      const label = document.createElement('span');
      label.textContent = col.column;
      pill.appendChild(label);
      const sel = document.createElement('select');
      ['sum','avg','min','max','count','median','product'].forEach(a => {
        const o = document.createElement('option');
        o.value = a; o.textContent = a.toUpperCase();
        if (col.agg === a) o.selected = true;
        sel.appendChild(o);
      });
      sel.addEventListener('change', () => { col.agg = sel.value; renderRbPreview(); });
      pill.appendChild(sel);
    } else {
      const calc = savedCalcs.find(c => c.id === col.calcId);
      const label = document.createElement('span');
      label.textContent = calc ? calc.name : '(deleted calculation)';
      pill.appendChild(label);
    }
    const rm = document.createElement('span');
    rm.className = 'remove';
    rm.textContent = '\u00d7';
    rm.addEventListener('click', () => {
      rbColumns = rbColumns.filter(c => c.id !== col.id);
      rbRows.forEach(r => { if (r.overrides) delete r.overrides[col.id]; });
      renderRbColumns(); renderRbRows(); renderRbPreview();
    });
    pill.appendChild(rm);
    zone.appendChild(pill);
  });
}

function rbColumnLabel(col) {
  if (col.kind === 'field') return `${col.agg.toUpperCase()}(${col.column})`;
  const calc = savedCalcs.find(c => c.id === col.calcId);
  return calc ? calc.name : '(deleted)';
}

function buildRowConfigPanel(row) {
  const panel = document.createElement('div');
  panel.className = 'rb-row-cfg';
  const title = document.createElement('div');
  title.className = 'rb-row-cfg-title';
  title.textContent = `Calculations just for "${row.label || 'this row'}"`;
  panel.appendChild(title);

  if (!rbColumns.length) {
    const none = document.createElement('div');
    none.className = 'no-saved';
    none.textContent = 'Add a value column first.';
    panel.appendChild(none);
    return panel;
  }

  rbColumns.forEach(col => {
    const line = document.createElement('div');
    line.className = 'rb-cfg-line';
    const lbl = document.createElement('label');
    lbl.textContent = rbColumnLabel(col);
    lbl.title = rbColumnLabel(col);
    const sel = document.createElement('select');

    const defOpt = document.createElement('option');
    defOpt.value = '';
    defOpt.textContent = 'Default (same as column)';
    sel.appendChild(defOpt);

    savedCalcs.forEach(c => {
      const o = document.createElement('option');
      o.value = c.id;
      o.textContent = c.name;
      sel.appendChild(o);
    });

    const currentOverride = (row.overrides && row.overrides[col.id]) || '';
    sel.value = currentOverride;
    if (currentOverride) sel.classList.add('overridden');

    sel.addEventListener('change', () => {
      if (!row.overrides) row.overrides = {};
      if (sel.value) { row.overrides[col.id] = sel.value; sel.classList.add('overridden'); }
      else { delete row.overrides[col.id]; sel.classList.remove('overridden'); }
      renderRbRows();
      renderRbPreview();
    });

    line.appendChild(lbl);
    line.appendChild(sel);
    panel.appendChild(line);
  });
  return panel;
}

function renderRbRows() {
  const list = document.getElementById('rbRowList');
  if (!list) return;
  list.innerHTML = '';
  if (!rbRows.length) {
    const none = document.createElement('div');
    none.className = 'no-saved';
    none.textContent = 'No rows yet \u2014 drop a dimension above, or click "Add Row" to type one.';
    list.appendChild(none);
    return;
  }

  rbRows.forEach(row => {
    const wrap = document.createElement('div');

    if (row.kind === 'dimension') {
      const item = document.createElement('div');
      item.className = 'rb-row-item is-dim';
      const toggle = document.createElement('span');
      toggle.className = 'rb-dim-toggle';
      toggle.textContent = row.collapsed ? '\u25b6' : '\u25bc';
      toggle.addEventListener('click', () => { row.collapsed = !row.collapsed; renderRbRows(); renderRbPreview(); });
      const label = document.createElement('div');
      label.className = 'rb-dim-label';
      const nameSpan = document.createElement('span');
      nameSpan.textContent = row.dimension;
      const countSpan = document.createElement('span');
      countSpan.className = 'rb-dim-count';
      const distinct = new Set(rawData.map(r => String(r[row.dimension])));
      countSpan.textContent = `${distinct.size} values`;
      label.appendChild(toggle);
      label.appendChild(nameSpan);
      label.appendChild(countSpan);
      const del = document.createElement('span');
      del.className = 'rb-row-del';
      del.textContent = '\u00d7';
      del.addEventListener('click', () => { rbRows = rbRows.filter(r => r.id !== row.id); renderRbRows(); renderRbPreview(); });
      item.appendChild(label);
      item.appendChild(del);
      wrap.appendChild(item);
    } else {
      const item = document.createElement('div');
      item.className = 'rb-row-item';
      const input = document.createElement('input');
      input.type = 'text';
      input.value = row.label;
      input.placeholder = 'Row label (e.g. North, or Total)';
      input.addEventListener('input', () => { row.label = input.value; renderRbPreview(); });

      const cfgBtn = document.createElement('span');
      cfgBtn.className = 'rb-row-cfg-btn';
      const overrideCount = row.overrides ? Object.keys(row.overrides).length : 0;
      if (overrideCount) cfgBtn.classList.add('has-overrides');
      cfgBtn.textContent = overrideCount ? `\u2699 ${overrideCount}` : '\u2699';
      cfgBtn.title = 'Set calculations just for this row';
      cfgBtn.addEventListener('click', () => { row.cfgOpen = !row.cfgOpen; renderRbRows(); });

      const del = document.createElement('span');
      del.className = 'rb-row-del';
      del.textContent = '\u00d7';
      del.addEventListener('click', () => { rbRows = rbRows.filter(r => r.id !== row.id); renderRbRows(); renderRbPreview(); });

      item.appendChild(input);
      item.appendChild(cfgBtn);
      item.appendChild(del);
      wrap.appendChild(item);
      if (row.cfgOpen) wrap.appendChild(buildRowConfigPanel(row));
    }
    list.appendChild(wrap);
  });
}

// Scope a typed row label to its matching data.
//
// The distinction that matters: is this label a real dimension value, or a
// custom heading? We check against the FULL dataset, not the filtered one --
// otherwise a row like "South" would silently fall back to showing every
// region's data the moment a filter excluded South, which is worse than
// showing nothing. A label that matches no dimension anywhere (e.g. "Total")
// is a custom heading and legitimately spans all currently-visible data.
function rbScopeDataForRow(label, baseData) {
  const trimmed = String(label).trim();
  if (!trimmed) return { data: baseData, matched: false };
  let matchedDim = null;
  for (const dim of fields.dimensions) {
    if (rawData.some(r => String(r[dim]) === trimmed)) { matchedDim = dim; break; }
  }
  if (!matchedDim) return { data: baseData, matched: false };
  return { data: baseData.filter(r => String(r[matchedDim]) === trimmed), matched: true, dimension: matchedDim };
}

function rbEvalSavedCalc(calc, rowData) {
  if (!calc) return null;
  const formula = CalcEngine.getFormula(calc.formulaId);
  if (!formula) return null;
  const result = CalcEngine.execute(formula, calc.inputs, rowData);
  if (result.error) return { error: result.error };
  if (typeof result.value === 'number') return result.value;
  if (typeof result.slope === 'number') return result.slope;
  return null;
}

function rbComputeCell(col, rowData, overrideCalcId) {
  // No rows in scope means no value. Without this, SUM would report 0, which
  // reads as a real measurement rather than "nothing here".
  if (!rowData.length) return null;
  if (overrideCalcId) return rbEvalSavedCalc(savedCalcs.find(c => c.id === overrideCalcId), rowData);
  if (col.kind === 'field') {
    const v = CalcEngine.aggregate(rowData.map(r => r[col.column]), col.agg);
    return isNaN(v) ? null : v;
  }
  return rbEvalSavedCalc(savedCalcs.find(c => c.id === col.calcId), rowData);
}

// Flattens the configured rows into what actually gets drawn: typed rows pass
// through, dimension rows become a clickable group header plus (when expanded)
// one indented row per distinct value found in the currently-visible data.
function rbBuildRenderRows(baseData) {
  const out = [];
  rbRows.forEach(row => {
    if (row.kind === 'manual') {
      if (!row.label.trim()) return;
      const scope = rbScopeDataForRow(row.label, baseData);
      out.push({ label: row.label, data: scope.data, overrides: row.overrides || {}, indent: 0 });
    } else {
      const values = [...new Set(baseData.map(r => String(r[row.dimension])))].sort();
      out.push({ label: row.dimension, data: baseData, overrides: {}, indent: 0, isGroup: true, rowId: row.id, collapsed: !!row.collapsed, childCount: values.length });
      if (!row.collapsed) {
        values.forEach(v => {
          out.push({ label: v, data: baseData.filter(r => String(r[row.dimension]) === v), overrides: {}, indent: 1 });
        });
      }
    }
  });
  return out;
}

function renderRbPreview() {
  const el = document.getElementById('rbPreview');
  if (!el) return;
  const note = document.getElementById('rbFilterNote');
  const activeFilters = Object.entries(reportFilters).filter(([, v]) => v.size > 0);
  if (note) {
    note.textContent = activeFilters.length
      ? `Respecting ${activeFilters.length} report filter${activeFilters.length > 1 ? 's' : ''} from the Pivot Builder`
      : 'No report filters active';
  }

  const baseData = applyAllFilters(rawData, {});
  const renderRows = rbBuildRenderRows(baseData);

  if (!rbColumns.length || !renderRows.length) {
    el.innerHTML = `<div class="empty-state" style="padding:40px 20px;"><div class="big-icon">${icon('clipboard-list')}</div><h3>Nothing to preview yet</h3><p>Add at least one value column and one row.</p></div>`;
    return;
  }

  let html = `<div class="pivot-scroll"><table id="rbTable"><thead><tr><th class="row-header">Row</th>`;
  rbColumns.forEach(col => { html += `<th>${escHtml(rbColumnLabel(col))}</th>`; });
  html += `</tr></thead><tbody>`;

  renderRows.forEach(rr => {
    const rowAttrs = rr.isGroup ? ` class="rb-group-row" data-rowid="${escAttr(rr.rowId)}"` : '';
    html += `<tr${rowAttrs}>`;
    const indent = rr.indent ? '<span class="rb-indent"></span>' : '';
    const caret = rr.isGroup ? (rr.collapsed ? '\u25b6 ' : '\u25bc ') : '';
    const groupMeta = rr.isGroup ? ` <span style="font-weight:400;font-size:10px;color:var(--muted);">(${rr.childCount} values)</span>` : '';
    html += `<td class="row-key">${indent}${caret}${escHtml(rr.label)}${groupMeta}</td>`;
    rbColumns.forEach(col => {
      const overrideId = rr.overrides[col.id];
      const val = rbComputeCell(col, rr.data, overrideId);
      const cls = 'num-cell' + (overrideId ? ' rb-cell-override' : '');
      if (val === null || val === undefined) {
        html += `<td class="num-cell" style="color:var(--muted);">\u2014</td>`;
      } else if (typeof val === 'object' && val.error) {
        html += `<td class="num-cell" style="color:var(--warning);font-size:11px;" title="${escAttr(val.error)}">n/a</td>`;
      } else {
        const usePrecise = overrideId || col.kind === 'calc';
        html += `<td class="${cls}">${escHtml(usePrecise ? fmtPrecise(val) : fmt(val))}</td>`;
      }
    });
    html += `</tr>`;
  });
  html += `</tbody></table></div>`;
  el.innerHTML = html;

  el.querySelectorAll('tr.rb-group-row').forEach(tr => {
    tr.addEventListener('click', () => {
      const row = rbRows.find(r => r.id === tr.dataset.rowid);
      if (row) { row.collapsed = !row.collapsed; renderRbRows(); renderRbPreview(); }
    });
  });
}

function rbExportExcel() {
  const t = document.getElementById('rbTable');
  if (!t) { showToast('Nothing to export yet'); return; }
  const wb = XLSX.utils.table_to_book(t, { sheet: 'Report' });
  XLSX.writeFile(wb, `custom_report_${Date.now()}.xlsx`);
  showToast('Excel downloaded', 'ok');
}

function rbExportPDF() {
  const t = document.getElementById('rbTable');
  if (!t) { showToast('Nothing to export yet'); return; }
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  doc.setFontSize(13); doc.text('Custom Report', 14, 14);
  doc.setFontSize(8); doc.setTextColor(120);
  doc.text(`Generated: ${new Date().toLocaleString()}`, 14, 20);
  doc.autoTable({ html: '#rbTable', startY: 26, styles: { fontSize: 8, cellPadding: 2.5 }, headStyles: { fillColor: [30,32,53], textColor: [120,127,154] }, alternateRowStyles: { fillColor: [26,29,39] } });
  doc.save(`custom_report_${Date.now()}.pdf`);
  showToast('PDF downloaded', 'ok');
}

(function wireReportBuilder() {
  const zone = document.getElementById('rbColZone');
  zone.addEventListener('dragover', e => { e.preventDefault(); zone.classList.add('over'); });
  zone.addEventListener('dragleave', () => zone.classList.remove('over'));
  zone.addEventListener('drop', e => {
    e.preventDefault();
    zone.classList.remove('over');
    if (!dragField) return;
    if (dragField.kind === 'calc') {
      if (rbColumns.some(c => c.kind === 'calc' && c.calcId === dragField.calcId)) { showToast('Already added'); dragField = null; return; }
      rbColumns.push({ id: 'col-' + (rbColSeq++), kind: 'calc', calcId: dragField.calcId });
    } else if (dragField.type === 'num') {
      if (rbColumns.some(c => c.kind === 'field' && c.column === dragField.name)) { showToast('Already added'); dragField = null; return; }
      rbColumns.push({ id: 'col-' + (rbColSeq++), kind: 'field', column: dragField.name, agg: 'sum' });
    } else {
      showToast('\u2139\ufe0f Value columns take numeric fields or saved calculations \u2014 drop dimensions into Rows');
      dragField = null; return;
    }
    dragField = null;
    renderRbColumns(); renderRbRows(); renderRbPreview();
  });

  const dimZone = document.getElementById('rbDimZone');
  dimZone.addEventListener('dragover', e => { e.preventDefault(); dimZone.classList.add('over'); });
  dimZone.addEventListener('dragleave', () => dimZone.classList.remove('over'));
  dimZone.addEventListener('drop', e => {
    e.preventDefault();
    dimZone.classList.remove('over');
    if (!dragField) return;
    if (dragField.type !== 'dim') {
      showToast('\u2139\ufe0f Only dimension columns can expand into rows');
      dragField = null; return;
    }
    if (rbRows.some(r => r.kind === 'dimension' && r.dimension === dragField.name)) {
      showToast('That dimension is already expanded'); dragField = null; return;
    }
    rbRows.push({ id: 'row-' + (rbRowSeq++), kind: 'dimension', dimension: dragField.name, collapsed: false });
    dragField = null;
    renderRbRows(); renderRbPreview();
  });

  document.getElementById('rbAddRowBtn').addEventListener('click', () => {
    rbRows.push({ id: 'row-' + (rbRowSeq++), kind: 'manual', label: '', overrides: {}, cfgOpen: false });
    renderRbRows();
  });
  document.getElementById('rbExcelBtn').addEventListener('click', rbExportExcel);
  document.getElementById('rbPdfBtn').addEventListener('click', rbExportPDF);
  document.getElementById('saveCalcBtn').addEventListener('click', saveCurrentCalculation);
})();

document.querySelectorAll('.view-mode-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.view-mode-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    pivotViewMode = btn.dataset.mode;
    const showViz = pivotViewMode !== 'table';
    // Both belong to the old single-result Pivot Builder chrome, which the
    // Report workspace no longer renders. Guarded so this handler cannot
    // throw if it is ever reached without them.
    const toggle = document.getElementById('vizPaneToggle');
    const pane = document.getElementById('vizPane');
    if (toggle) toggle.style.display = showViz ? '' : 'none';
    if (pane) pane.style.display = showViz ? '' : 'none';
    renderReport();
  });
});
