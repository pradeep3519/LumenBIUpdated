// ── Canvas elements and the remaining slicer modes ────────────────────────
// Three things the reference's report canvas has that this app's did not:
// a text box, an image and a shape — page furniture that carries no data —
// plus the two slicer modes (numeric range, date range) that the earlier
// phase listed as "falls back to list/dropdown".
//
// This file extends the existing registries in place rather than forking
// them, so the Add Visual menu, the Build gallery, the properties panel,
// selection, resize, z-order, save and undo all pick these up for free.

(function extendVisualRegistry() {
  if (typeof VISUAL_TYPES === 'undefined') return;
  const add = (id, label) => {
    if (!VISUAL_TYPES.some(t => t.id === id)) VISUAL_TYPES.push({ id, label });
    if (typeof IMPLEMENTED_VISUAL_TYPES !== 'undefined') IMPLEMENTED_VISUAL_TYPES.add(id);
  };
  add('textbox', 'Text box');
  add('image', 'Image');
  add('shape', 'Shape');

  // Wells: none of the three take fields, so the well layout is empty and
  // the Build panel stops offering drop targets that would do nothing.
  if (typeof WELL_LAYOUTS !== 'undefined') {
    WELL_LAYOUTS.textbox = [];
    WELL_LAYOUTS.image = [];
    WELL_LAYOUTS.shape = [];
  }
})();

const LM_STATIC_TYPES = new Set(['textbox', 'image', 'shape']);

// Defaults live on the visual, so they are part of collectWorkspaceSnapshot()
// and therefore save, load and undo without any extra plumbing.
function lmEnsureElementConfig(v) {
  if (v.type === 'textbox' && !v.textConfig) {
    v.textConfig = { text: 'Double-click to edit', size: 15, weight: 600, align: 'left', color: 'var(--text)' };
  }
  if (v.type === 'image' && !v.imageConfig) v.imageConfig = { dataUrl: null, fit: 'contain', alt: '' };
  if (v.type === 'shape' && !v.shapeConfig) v.shapeConfig = { shape: 'rectangle', fill: 'var(--accent)', opacity: 0.14, border: true };
}

function lmRenderTextbox(holder, v) {
  const c = v.textConfig;
  holder.innerHTML = `<div class="lm-el-text" contenteditable="false" spellcheck="false"
    style="width:100%;height:100%;padding:10px 12px;overflow:auto;outline:none;
           font-size:${Number(c.size)}px;font-weight:${Number(c.weight)};text-align:${c.align};
           color:${c.color};line-height:1.45;cursor:text;">${escHtml(c.text)}</div>`;
  const el = holder.firstElementChild;
  el.addEventListener('dblclick', () => {
    el.contentEditable = 'true';
    el.focus();
    document.execCommand && document.getSelection().selectAllChildren(el);
  });
  el.addEventListener('blur', () => {
    el.contentEditable = 'false';
    c.text = el.innerText;
  });
  // Typing inside the box must not reach the canvas's delete/arrow handlers.
  el.addEventListener('keydown', e => e.stopPropagation());
}

function lmRenderImage(holder, v) {
  const c = v.imageConfig;
  if (!c.dataUrl) {
    holder.innerHTML = `<div class="lm-el-drop" style="width:100%;height:100%;display:flex;flex-direction:column;
      align-items:center;justify-content:center;gap:8px;color:var(--muted);font-size:12.5px;text-align:center;padding:12px;">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" style="width:26px;height:26px;">
        <rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>
      <span>Drop an image here, or click to choose one.<br/>It is stored inside the report, not uploaded.</span>
    </div>`;
    const pick = () => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'image/*';
      input.addEventListener('change', () => {
        const f = input.files && input.files[0];
        if (!f) return;
        // A report is saved as JSON, so the image has to travel inside it.
        // Anything much over a megabyte would bloat every save, so say so
        // rather than silently producing a report that will not save.
        if (f.size > 1.5 * 1024 * 1024) {
          showToast('That image is over 1.5 MB — reports embed images, so pick a smaller one', 'warn');
          return;
        }
        const r = new FileReader();
        r.onload = () => { c.dataUrl = r.result; c.alt = f.name; renderOneVisual(v); };
        r.readAsDataURL(f);
      });
      input.click();
    };
    holder.firstElementChild.addEventListener('click', pick);
    holder.firstElementChild.addEventListener('dragover', e => { e.preventDefault(); });
    holder.firstElementChild.addEventListener('drop', e => {
      e.preventDefault();
      const f = e.dataTransfer.files && e.dataTransfer.files[0];
      if (!f || !/^image\//.test(f.type)) return;
      const r = new FileReader();
      r.onload = () => { c.dataUrl = r.result; c.alt = f.name; renderOneVisual(v); };
      r.readAsDataURL(f);
    });
    return;
  }
  holder.innerHTML = `<img src="${escAttr(c.dataUrl)}" alt="${escAttr(c.alt || '')}"
    style="width:100%;height:100%;object-fit:${c.fit};display:block;"/>`;
}

function lmRenderShape(holder, v) {
  const c = v.shapeConfig;
  const common = `width:100%;height:100%;background:color-mix(in oklab, ${c.fill} ${Math.round(c.opacity * 100)}%, transparent);`
    + (c.border ? `border:1.5px solid ${c.fill};` : '');
  const radius = c.shape === 'ellipse' ? '50%' : c.shape === 'rounded' ? '10px' : '2px';
  if (c.shape === 'line') {
    holder.innerHTML = `<div style="width:100%;height:100%;display:flex;align-items:center;">
      <div style="width:100%;height:2px;background:${c.fill};"></div></div>`;
    return;
  }
  holder.innerHTML = `<div style="${common}border-radius:${radius};"></div>`;
}

// ── Hook into the canvas's renderer ──────────────────────────────────────
// renderOneVisual is a plain function declaration in report-canvas-ui.js, so
// reassigning window.renderOneVisual here replaces it for every later call
// site, and the original is kept for everything that is not one of ours.
(function hookRenderer() {
  const original = window.renderOneVisual;
  if (typeof original !== 'function') return;
  window.renderOneVisual = function (v) {
    if (!v || !LM_STATIC_TYPES.has(v.type)) return original.apply(this, arguments);
    const holder = document.getElementById('rptVisualBody-' + v.id);
    if (!holder) return;
    lmEnsureElementConfig(v);
    if (v.type === 'textbox') return lmRenderTextbox(holder, v);
    if (v.type === 'image') return lmRenderImage(holder, v);
    return lmRenderShape(holder, v);
  };
})();

// ── Slicer: range and date modes ─────────────────────────────────────────
// A range is not a set of values, so the slicer selection carries an optional
// numeric/date bound and the row filter honours it. Everything else about
// slicers is unchanged.
(function hookSlicer() {
  const original = window.renderSlicerVisual;
  if (typeof original !== 'function') return;

  window.renderSlicerVisual = function (holder, v) {
    const mode = (v.slicerConfig && v.slicerConfig.mode) || 'list';
    if (mode !== 'range' && mode !== 'date' && mode !== 'buttons') return original.apply(this, arguments);

    const field = v.slicerConfig && v.slicerConfig.field;
    if (!field) return original.apply(this, arguments);
    const source = typeof tileSourceRows === 'function' ? tileSourceRows(v) : { ready: true, rows: rawData };
    if (!source.ready) {
      holder.innerHTML = '<div class="loading" style="padding:16px;justify-content:center;"><div class="spinner"></div> Loading…</div>';
      return;
    }

    if (mode === 'buttons') {
      const distinct = [...new Set(source.rows.map(r => r[field]).filter(x => x !== null && x !== undefined))].sort();
      const sel = reportSlicerSelection.field === field ? reportSlicerSelection.values : new Set();
      holder.innerHTML = `<div style="display:flex;flex-wrap:wrap;gap:5px;padding:8px;">${distinct.map(d =>
        `<button class="lm-slicer-btn${sel.has(String(d)) ? ' on' : ''}" data-val="${escAttr(String(d))}">${escHtml(String(d))}</button>`).join('')}</div>`;
      holder.querySelectorAll('[data-val]').forEach(b => b.addEventListener('click', () => {
        const cur = reportSlicerSelection.field === field ? new Set(reportSlicerSelection.values) : new Set();
        if (cur.has(b.dataset.val)) cur.delete(b.dataset.val); else cur.add(b.dataset.val);
        applySlicerSelection(field, [...cur]);
      }));
      return;
    }

    const isDate = mode === 'date';
    const raw = source.rows.map(r => r[field]).filter(x => x !== null && x !== undefined && x !== '');
    const nums = isDate
      ? raw.map(x => new Date(x).getTime()).filter(n => !isNaN(n))
      : raw.map(Number).filter(n => !isNaN(n));

    if (!nums.length) {
      holder.innerHTML = `<div class="no-saved" style="padding:14px;text-align:center;">
        ${escHtml(field)} has no ${isDate ? 'dates' : 'numbers'} to make a range from. Pick another field or another mode.</div>`;
      return;
    }
    const lo = Math.min(...nums), hi = Math.max(...nums);
    const cur = (reportSlicerSelection.field === field && reportSlicerSelection.range) || { from: lo, to: hi };
    const toInput = n => (isDate ? new Date(n).toISOString().slice(0, 10) : String(Math.round(n * 100) / 100));

    holder.innerHTML = `<div style="padding:10px;display:flex;flex-direction:column;gap:8px;">
      <div style="display:flex;align-items:center;gap:8px;">
        <input class="field-search" type="${isDate ? 'date' : 'number'}" id="lmRangeFrom-${v.id}" value="${escAttr(toInput(cur.from))}" style="flex:1;min-width:0;"/>
        <span style="color:var(--muted);">–</span>
        <input class="field-search" type="${isDate ? 'date' : 'number'}" id="lmRangeTo-${v.id}" value="${escAttr(toInput(cur.to))}" style="flex:1;min-width:0;"/>
      </div>
      <div style="font-size:11px;color:var(--muted);">Full range ${escHtml(toInput(lo))} to ${escHtml(toInput(hi))} · ${nums.length.toLocaleString()} rows</div>
      <button class="lm-btn outline" data-clear style="align-self:flex-start;">Clear</button>
    </div>`;

    const read = id => {
      const el = document.getElementById(id);
      if (!el || !el.value) return null;
      return isDate ? new Date(el.value).getTime() : Number(el.value);
    };
    const apply = () => {
      const from = read('lmRangeFrom-' + v.id), to = read('lmRangeTo-' + v.id);
      if (from === null || to === null || isNaN(from) || isNaN(to)) return;
      reportSlicerSelection = { field, values: new Set(), range: { from, to, isDate } };
      computeAllVisibleVisuals();
      if (typeof renderPageFilterChips === 'function') renderPageFilterChips();
    };
    holder.querySelectorAll('input').forEach(i => i.addEventListener('change', apply));
    holder.querySelector('[data-clear]').addEventListener('click', () => {
      clearSlicerSelection();
      renderOneVisual(v);
    });
  };
})();

// The row filter has to know about a range selection. tileSourceRows and
// mergedFiltersFor already narrow by reportSlicerSelection.values; this adds
// the range branch to the one place rows are actually filtered.
(function hookSlicerFilter() {
  const original = window.applySlicerSelection;
  if (typeof original === 'function') {
    window.applySlicerSelection = function (field, values) {
      // A value selection always replaces any range on the same slicer.
      reportSlicerSelection = { field, values: new Set(values), range: null };
      computeAllVisibleVisuals();
      if (typeof renderPageFilterChips === 'function') renderPageFilterChips();
    };
  }
  const originalClear = window.clearSlicerSelection;
  if (typeof originalClear === 'function') {
    window.clearSlicerSelection = function () {
      reportSlicerSelection = { field: null, values: new Set(), range: null };
      computeAllVisibleVisuals();
    };
  }
})();

// Range filtering itself: applied by wrapping the canvas's row source so
// there is exactly one place a slicer narrows rows, whichever mode it is in.
(function hookRowSource() {
  const original = window.tileSourceRows;
  if (typeof original !== 'function') return;
  window.tileSourceRows = function (v) {
    const out = original.apply(this, arguments);
    const sel = (typeof reportSlicerSelection !== 'undefined') ? reportSlicerSelection : null;
    if (!out || !out.ready || !sel || !sel.range || !sel.field) return out;
    const { from, to, isDate } = sel.range;
    const num = x => (isDate ? new Date(x).getTime() : Number(x));
    return Object.assign({}, out, {
      rows: out.rows.filter(r => {
        const n = num(r[sel.field]);
        return !isNaN(n) && n >= from && n <= to;
      }),
    });
  };
})();

// ── Properties for the three element types ───────────────────────────────
// The generic Build panel offers a table and field wells, which none of
// these have. Give them their own controls instead of an empty pane.
(function hookBuildTab() {
  const original = window.renderBuildTab;
  if (typeof original !== 'function') return;
  window.renderBuildTab = function (body, v) {
    if (!v || !LM_STATIC_TYPES.has(v.type)) return original.apply(this, arguments);
    lmEnsureElementConfig(v);
    const label = t => `<div class="rpt-props-label">${t}</div>`;
    let html = `<div class="rpt-props-section">${label('Visual title')}
      <input type="text" class="field-search" id="rptVisualTitleInput" value="${escAttr(v.title || '')}" style="width:100%;"/></div>`;

    if (v.type === 'textbox') {
      const c = v.textConfig;
      html += `<div class="rpt-props-section">${label('Text')}
        <textarea class="field-search" id="lmTxt" style="width:100%;min-height:88px;resize:vertical;">${escHtml(c.text)}</textarea>
        ${label('Size')}<input type="range" id="lmTxtSize" min="10" max="48" value="${Number(c.size)}" style="width:100%;"/>
        ${label('Weight')}<select class="chart-type-select" id="lmTxtWeight" style="width:100%;">
          ${[400, 500, 600, 700].map(w => `<option value="${w}" ${Number(c.weight) === w ? 'selected' : ''}>${w}</option>`).join('')}</select>
        ${label('Align')}<select class="chart-type-select" id="lmTxtAlign" style="width:100%;">
          ${['left', 'center', 'right'].map(a => `<option value="${a}" ${c.align === a ? 'selected' : ''}>${a}</option>`).join('')}</select>
      </div>`;
    } else if (v.type === 'image') {
      const c = v.imageConfig;
      html += `<div class="rpt-props-section">${label('Image')}
        <div style="font-size:11.5px;color:var(--muted);line-height:1.5;margin-bottom:8px;">
          ${c.dataUrl ? escHtml(c.alt || 'embedded image') : 'None yet — drop a file on the visual, or click it to choose one.'}
          Images are embedded in the saved report, so keep them under about 1.5 MB.
        </div>
        ${label('Fit')}<select class="chart-type-select" id="lmImgFit" style="width:100%;">
          ${['contain', 'cover', 'fill'].map(f => `<option value="${f}" ${c.fit === f ? 'selected' : ''}>${f}</option>`).join('')}</select>
        ${c.dataUrl ? '<button class="lm-btn outline" id="lmImgClear" style="margin-top:8px;">Remove image</button>' : ''}
      </div>`;
    } else {
      const c = v.shapeConfig;
      html += `<div class="rpt-props-section">${label('Shape')}
        <select class="chart-type-select" id="lmShapeKind" style="width:100%;">
          ${['rectangle', 'rounded', 'ellipse', 'line'].map(k => `<option value="${k}" ${c.shape === k ? 'selected' : ''}>${k}</option>`).join('')}</select>
        ${label('Colour')}<select class="chart-type-select" id="lmShapeFill" style="width:100%;">
          ${[['var(--accent)', 'Primary'], ['var(--chart-2)', 'Cyan'], ['var(--measure)', 'Amber'],
             ['var(--success)', 'Green'], ['var(--danger)', 'Red'], ['var(--muted)', 'Grey']]
            .map(([val, n]) => `<option value="${val}" ${c.fill === val ? 'selected' : ''}>${n}</option>`).join('')}</select>
        ${label('Fill opacity')}<input type="range" id="lmShapeOpacity" min="0" max="100" value="${Math.round(c.opacity * 100)}" style="width:100%;"/>
        <label style="display:flex;align-items:center;gap:7px;font-size:12px;margin-top:8px;">
          <input type="checkbox" id="lmShapeBorder" ${c.border ? 'checked' : ''}/> Outline</label>
      </div>`;
    }
    body.innerHTML = html;

    const on = (id, ev, fn) => { const el = document.getElementById(id); if (el) el.addEventListener(ev, fn); };
    on('rptVisualTitleInput', 'input', e => { v.title = e.target.value; renderReportCanvas(); });
    on('lmTxt', 'input', e => { v.textConfig.text = e.target.value; renderOneVisual(v); });
    on('lmTxtSize', 'input', e => { v.textConfig.size = Number(e.target.value); renderOneVisual(v); });
    on('lmTxtWeight', 'change', e => { v.textConfig.weight = Number(e.target.value); renderOneVisual(v); });
    on('lmTxtAlign', 'change', e => { v.textConfig.align = e.target.value; renderOneVisual(v); });
    on('lmImgFit', 'change', e => { v.imageConfig.fit = e.target.value; renderOneVisual(v); });
    on('lmImgClear', 'click', () => { v.imageConfig.dataUrl = null; renderOneVisual(v); renderPropertiesPanel(); });
    on('lmShapeKind', 'change', e => { v.shapeConfig.shape = e.target.value; renderOneVisual(v); });
    on('lmShapeFill', 'change', e => { v.shapeConfig.fill = e.target.value; renderOneVisual(v); });
    on('lmShapeOpacity', 'input', e => { v.shapeConfig.opacity = Number(e.target.value) / 100; renderOneVisual(v); });
    on('lmShapeBorder', 'change', e => { v.shapeConfig.border = e.target.checked; renderOneVisual(v); });
  };
})();
