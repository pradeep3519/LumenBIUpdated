// ── Apply filters to data ───────────────────────────────────────────────────
function applyAllFilters(data, extraFilters) {
  // Guard against a failed load leaving rawData undefined -- without this, a
  // backend error surfaces as an unreadable "cannot read properties of
  // undefined" instead of the actual reason.
  let out = (data || []).filter(row =>
    Object.entries(reportFilters).every(([f, vals]) => vals.size === 0 || vals.has(String(row[f])))
  );
  if (extraFilters) {
    out = out.filter(row =>
      Object.entries(extraFilters).every(([f, vals]) => vals.size === 0 || vals.has(String(row[f])))
    );
  }
  return out;
}

// ── Field List ──────────────────────────────────────────────────────────────
// All three sidebars share this. `makeDragPayload` differs per view because the
// Report Builder needs to distinguish a field drag from a saved-calculation drag.
function renderFieldListInto(listId, searchId, makeDragPayload, includeDimensions) {
  const list = document.getElementById(listId);
  if (!list) return;
  const searchEl = searchId ? document.getElementById(searchId) : null;
  const term = searchEl ? searchEl.value.trim().toLowerCase() : '';
  const all = [
    ...(includeDimensions === false ? [] : fields.dimensions.map(f => ({ name: f, type: 'dim' }))),
    ...fields.numeric.map(f => ({ name: f, type: 'num' })),
  ];
  const shown = term ? all.filter(f => f.name.toLowerCase().includes(term)) : all;
  list.innerHTML = '';
  if (!shown.length) {
    const none = document.createElement('div');
    none.className = 'no-field-match';
    none.textContent = term ? `No field matches "${term}"` : 'No fields';
    list.appendChild(none);
    return;
  }
  shown.forEach(f => {
    const div = document.createElement('div');
    div.className = 'field-pill';
    div.draggable = true;
    const typeSpan = document.createElement('span');
    typeSpan.className = `field-type ${f.type}`;
    typeSpan.textContent = f.type === 'num' ? '∑' : 'A';
    const nameSpan = document.createElement('span');
    nameSpan.className = 'field-name';
    nameSpan.textContent = f.name;
    div.appendChild(typeSpan);
    div.appendChild(nameSpan);
    div.addEventListener('dragstart', () => { dragField = makeDragPayload(f); div.classList.add('dragging'); });
    div.addEventListener('dragend',   () => div.classList.remove('dragging'));
    list.appendChild(div);
  });
}

function renderFieldList() {
  renderFieldsTree('fieldList', 'fieldSearch', f => f);
  const c = document.getElementById('fieldCount');
  if (c) c.textContent = `${fields.dimensions.length + fields.numeric.length}`;
}

// ── Drag & Drop ─────────────────────────────────────────────────────────────
function onDragOver(e, zone) { e.preventDefault(); document.getElementById(`zone-${zone}`).classList.add('over'); }
function onDragLeave(e) { e.currentTarget.classList.remove('over'); }
function onDrop(e, zone) {
  e.preventDefault();
  document.getElementById(`zone-${zone}`).classList.remove('over');
  if (!dragField) return;
  if (zone === 'values' && dragField.type === 'dim') { showToast('ℹ️ Only numeric fields go in Values'); return; }
  if (zone !== 'values' && dragField.type === 'num') { showToast('ℹ️ Numeric fields belong in Values'); return; }
  const already = Object.values(zones).some(z => z.some(i => (i.name||i) === dragField.name));
  if (already) { showToast('Field already added'); return; }
  if (zone === 'values') zones.values.push({ name: dragField.name, agg: 'sum' });
  else zones[zone].push(dragField.name);
  dragField = null;
  renderZonePills();
  renderVizWells();
  renderReport();
}

// ── Zone Pills ───────────────────────────────────────────────────────────────
function renderZonePills() {
  // pills-rows/columns/values belonged to the old Report sidebar's drop
  // zones (now the report-canvas.js field wells instead). Guarded since
  // this runs after every boot(), for every workspace, via renderAllViews.
  ['rows','columns','values'].forEach(zone => {
    const c = document.getElementById(`pills-${zone}`);
    if (!c) return;
    c.innerHTML = '';
    zones[zone].forEach((item, i) => {
      const name = zone === 'values' ? item.name : item;
      const agg  = zone === 'values' ? item.agg  : null;
      const div  = document.createElement('div');
      div.className = 'zone-pill' + (zone === 'values' ? ' value-pill' : '');
      const nameSpan = document.createElement('span');
      nameSpan.textContent = name;
      div.appendChild(nameSpan);
      if (agg) {
        const badge = document.createElement('span');
        badge.className = 'agg-badge';
        badge.textContent = AGGREGATIONS.find(a=>a.key===agg)?.label || agg;
        div.appendChild(badge);
      }
      const rm = document.createElement('span');
      rm.className = 'remove';
      rm.textContent = '×';
      rm.addEventListener('click', ev => { ev.stopPropagation(); removeFromZone(zone, i); });
      div.appendChild(rm);
      if (zone === 'values') div.addEventListener('click', () => openAggModal(i));
      c.appendChild(div);
    });
  });
}

function removeFromZone(zone, idx) { zones[zone].splice(idx,1); renderZonePills(); renderVizWells(); renderReport(); }
function resetAll() { zones={rows:[],columns:[],values:[]}; sortState={col:null,dir:'asc'}; visualFilters.main={}; renderZonePills(); renderReport(); }

