// ── Data Sources admin panel ────────────────────────────────────────────
// Lets an admin see exactly what was auto-discovered, fix a misclassified
// column (e.g. a year column detected as numeric), rename/hide a table, and
// re-run discovery after adding a table or view in SQL Server. Only visible
// to admins — everyone else still benefits from the discovery, they just
// don't get to change it.

let metaTables = [];

async function openMetaModal() {
  document.getElementById('metaModal').style.display = 'flex';
  await loadMetaTables();
}

function closeMetaModal() {
  document.getElementById('metaModal').style.display = 'none';
}

async function loadMetaTables() {
  const host = document.getElementById('metaTableList');
  host.innerHTML = '<div class="loading" style="padding:30px;"><div class="spinner"></div> Loading…</div>';
  try {
    const res = await fetch('/api/metadata/tables');
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || 'Could not load metadata.');
    metaTables = json.tables;
    renderMetaTables();
  } catch (e) {
    host.innerHTML = `<div class="empty-state" style="padding:30px;color:var(--danger);">${escHtml(e.message)}</div>`;
  }
}

function sourceIcon(source) {
  // Icons, not emoji: these sit inline in a table next to text and have to
  // take the row's colour and size like any other glyph in it.
  if (source === 'sql') return icon('database');
  if (source === 'upload') return icon('file-text');
  return icon('beaker');
}

function renderMetaTables() {
  const host = document.getElementById('metaTableList');
  host.innerHTML = '';
  if (!metaTables.length) {
    host.innerHTML = '<div class="empty-state" style="padding:30px;">No tables discovered yet.</div>';
    return;
  }
  metaTables.forEach(table => {
    const card = document.createElement('div');
    card.style.cssText = 'background:var(--surface2);border-radius:8px;padding:12px 14px;margin-bottom:10px;' + (table.stale ? 'opacity:.55;' : '');

    const header = document.createElement('div');
    header.style.cssText = 'display:flex;align-items:center;gap:8px;margin-bottom:6px;';
    header.innerHTML = `
      <span>${sourceIcon(table.source)}</span>
      <strong style="flex:1;">${escHtml(table.label)}</strong>
      <span style="font-size:10px;color:var(--muted);">${escHtml(table.key)}</span>
      ${table.stale ? '<span style="font-size:10px;color:var(--danger);">no longer in SQL Server</span>' : ''}
    `;
    card.appendChild(header);

    const desc = document.createElement('div');
    desc.style.cssText = 'font-size:11px;color:var(--muted);margin-bottom:8px;';
    desc.textContent = table.description || '';
    card.appendChild(desc);

    const toggleRow = document.createElement('label');
    toggleRow.style.cssText = 'display:flex;align-items:center;gap:6px;font-size:12px;margin-bottom:8px;cursor:pointer;';
    toggleRow.innerHTML = `<input type="checkbox" ${table.isEnabled ? 'checked' : ''}/> Show in table picker`;
    toggleRow.querySelector('input').addEventListener('change', e => setTableEnabled(table.key, e.target.checked));
    card.appendChild(toggleRow);

    const colGrid = document.createElement('div');
    colGrid.style.cssText = 'display:grid;grid-template-columns:1fr auto;gap:4px 10px;font-size:12px;';
    table.columns.forEach(col => {
      const nameEl = document.createElement('div');
      nameEl.textContent = col.name + (col.sqlType ? ` (${col.sqlType})` : '');
      nameEl.style.color = 'var(--text)';
      const kindEl = document.createElement('select');
      kindEl.style.cssText = 'background:var(--surface);border:1px solid var(--border);border-radius:5px;color:var(--text);font-size:11px;padding:2px 6px;';
      const effective = col.overrideKind || col.inferredKind;
      ['numeric', 'dimension'].forEach(kind => {
        const opt = document.createElement('option');
        opt.value = kind;
        opt.textContent = kind === 'numeric' ? 'Numeric' : 'Dimension';
        if (kind === effective) opt.selected = true;
        kindEl.appendChild(opt);
      });
      if (col.overrideKind) nameEl.title = `Overridden — auto-detected as ${col.inferredKind}`;
      kindEl.addEventListener('change', () => {
        const kind = kindEl.value === col.inferredKind ? null : kindEl.value; // clear override if it matches the default again
        setColumnOverride(table.key, col.name, kind);
      });
      colGrid.appendChild(nameEl);
      colGrid.appendChild(kindEl);
    });
    card.appendChild(colGrid);

    host.appendChild(card);
  });
}

async function setColumnOverride(tableKey, columnName, kind) {
  try {
    const res = await fetch(`/api/metadata/columns/${encodeURIComponent(tableKey)}/${encodeURIComponent(columnName)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind }),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error);
    showToast(`${columnName} updated`, 'ok');
    await loadMetaTables();
    await refreshData(); // pick up the new classification if this table is currently loaded
  } catch (e) {
    showToast(e.message, 'error');
    await loadMetaTables();
  }
}

async function setTableEnabled(tableKey, isEnabled) {
  try {
    const res = await fetch(`/api/metadata/tables/${encodeURIComponent(tableKey)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ isEnabled }),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error);
    await loadTableList();
  } catch (e) {
    showToast(e.message, 'error');
    await loadMetaTables();
  }
}

async function syncMetadata() {
  const btn = document.getElementById('metaSyncBtn');
  btn.disabled = true;
  const original = btn.textContent;
  btn.textContent = 'Syncing…';
  try {
    const res = await fetch('/api/metadata/sync', { method: 'POST' });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error);
    showToast(`Found ${json.tableCount} table(s), ${json.relationshipCount} relationship(s)`, 'ok');
    await loadMetaTables();
    await loadTableList();
  } catch (e) {
    showToast(e.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = original;
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const syncBtn = document.getElementById('metaSyncBtn');
  if (syncBtn) syncBtn.addEventListener('click', syncMetadata);
  const dsBtn = document.getElementById('dataSourcesBtn');
  if (dsBtn) dsBtn.addEventListener('click', openMetaModal);
});
