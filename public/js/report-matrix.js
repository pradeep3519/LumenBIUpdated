// ── Matrix visual (Report canvas) ──────────────────────────────────────────
// Closes the "matrix is pickable but not rendered" gap called out in
// docs/implementation-plan.md §1 (Phase 2).
//
// A matrix is a pivot table with an expandable row hierarchy and a nested
// column hierarchy. This deliberately reuses the existing pivot engine
// (cellValueFor / computeValue / measures via evaluateMeasure) rather than
// introducing a second aggregation path, so a Matrix and the Pivot Builder
// can never disagree about a number.
//
// Behaviour modelled on Power BI:
//   - Row fields form a hierarchy; a parent row shows its own aggregate
//     (the subtotal) and expands in place to reveal its children.
//   - Column fields form nested header levels; each leaf spans one column
//     per value field.
//   - "Total" column group and a Grand Total row, both toggleable.
//   - Stepped layout (one indented header column, the default) or tabular
//     layout (one column per row field).
//
//   - Column subtotals (2026-12-29): with two or more column fields, a
//     "<member> Total" column group after each outer member's children,
//     at every outer level, as Power BI's "Column subtotals" switch does.

const MATRIX_DEFAULTS = {
  stepped: true,        // indented single row-header column vs one column per field
  rowSubtotals: true,   // show a parent's aggregate while it is expanded
  colTotal: true,       // trailing "Total" column group
  grandTotal: true,     // bottom Grand Total row
  // Off for a matrix saved before this existed, so its layout does not
  // change on its own. New matrices are created with it on (report-canvas.js).
  colSubtotals: false,  // a total column group after each outer column member
};

// Fills in missing options IN PLACE. It must not build a fresh object:
// the server-aggregated path renders through a shallow copy of the visual,
// which shares this object with the real one. Replacing it would give the
// copy its own options, and every toolbar toggle would be forgotten on the
// next repaint.
function matrixOpts(v) {
  if (!v.matrix || typeof v.matrix !== 'object') v.matrix = {};
  Object.keys(MATRIX_DEFAULTS).forEach(k => {
    if (v.matrix[k] === undefined) v.matrix[k] = MATRIX_DEFAULTS[k];
  });
  return v.matrix;
}

function matrixExpandedMap(v) {
  if (!v.matrixState || typeof v.matrixState !== 'object') v.matrixState = { expanded: {} };
  if (!v.matrixState.expanded) v.matrixState.expanded = {};
  return v.matrixState.expanded;
}

// Sort members the way a person expects: numerically when both sides are
// numbers, otherwise by locale. Blank/null members sort last under a
// consistent label rather than rendering as "undefined".
const MATRIX_BLANK = '(blank)';
function matrixMemberLabel(raw) {
  if (raw === null || raw === undefined || raw === '') return MATRIX_BLANK;
  return String(raw);
}
function matrixCompareMembers(a, b) {
  if (a === MATRIX_BLANK) return b === MATRIX_BLANK ? 0 : 1;
  if (b === MATRIX_BLANK) return -1;
  const an = Number(a), bn = Number(b);
  if (!isNaN(an) && !isNaN(bn) && a.trim() !== '' && b.trim() !== '') return an - bn;
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

// Build a nested tree of row (or column) members. Each node keeps the rows
// underneath it so any aggregation — including custom measures, which need
// the raw rows — works at every level, not just the leaves.
function buildMatrixTree(data, keys) {
  const root = { label: '', field: null, depth: -1, key: '', path: [], rows: data, children: [] };
  (function split(node, depth) {
    if (depth >= keys.length) return;
    const field = keys[depth];
    const buckets = new Map();
    for (let i = 0; i < node.rows.length; i++) {
      const row = node.rows[i];
      const label = matrixMemberLabel(row[field]);
      let bucket = buckets.get(label);
      if (!bucket) buckets.set(label, bucket = []);
      bucket.push(row);
    }
    node.children = Array.from(buckets.keys()).sort(matrixCompareMembers).map(label => {
      const child = {
        label, field, depth,
        key: node.key + PIVOT_KEY_SEP + label,
        path: node.path.concat([label]),
        rows: buckets.get(label),
        children: [],
      };
      split(child, depth + 1);
      return child;
    });
  })(root, 0);
  return root;
}

function matrixLeaves(node, out) {
  out = out || [];
  if (!node.children.length) { if (node.depth >= 0) out.push(node); return out; }
  node.children.forEach(c => matrixLeaves(c, out));
  return out;
}

// Nodes at a given depth, left to right — one row of the column header.
function matrixNodesAtDepth(root, depth) {
  const out = [];
  (function walk(node) {
    if (node.depth === depth) { out.push(node); return; }
    node.children.forEach(walk);
  })(root);
  return out;
}

function matrixLeafCount(node) {
  if (!node.children.length) return 1;
  return node.children.reduce((a, c) => a + matrixLeafCount(c), 0);
}

// Flatten the row tree into the rows that are actually on screen, honouring
// each node's expand/collapse state.
function matrixVisibleRows(root, expanded) {
  const out = [];
  (function walk(node, depth) {
    node.children.forEach(child => {
      const hasKids = child.children.length > 0;
      const isOpen = hasKids && !!expanded[child.key];
      out.push({ node: child, depth, hasKids, isOpen });
      if (isOpen) walk(child, depth + 1);
    });
  })(root, 0);
  return out;
}

function matrixSetAllExpanded(v, root, open) {
  const expanded = matrixExpandedMap(v);
  (function walk(node) {
    node.children.forEach(child => {
      if (child.children.length) {
        if (open) expanded[child.key] = true; else delete expanded[child.key];
        walk(child);
      }
    });
  })(root);
}

// Group a node's rows by column-leaf key once, so a row of N columns costs
// one pass over that node's rows rather than N filters over the whole table.
// Called with a prefix of the column fields for subtotal columns; each
// prefix length is grouped and cached separately.
function matrixRowsByColKey(node, colKeys) {
  if (!colKeys.length) return null;
  if (!node._matrixByCol) node._matrixByCol = {};
  if (node._matrixByCol[colKeys.length]) return node._matrixByCol[colKeys.length];
  const map = new Map();
  for (let i = 0; i < node.rows.length; i++) {
    const row = node.rows[i];
    let k = '';
    for (let j = 0; j < colKeys.length; j++) k += matrixMemberLabel(row[colKeys[j]]) + PIVOT_KEY_SEP;
    let bucket = map.get(k);
    if (!bucket) map.set(k, bucket = []);
    bucket.push(row);
  }
  node._matrixByCol[colKeys.length] = map;
  return map;
}

// The columns in on-screen order: every leaf, and, when column subtotals
// are on, a subtotal slot after the children of each outer member.
function matrixColSlots(colRoot, withSubtotals) {
  const out = [];
  (function walk(node) {
    node.children.forEach(child => {
      if (!child.children.length) { out.push({ node: child, subtotal: false }); return; }
      walk(child);
      if (withSubtotals) out.push({ node: child, subtotal: true });
    });
  })(colRoot);
  return out;
}

// How many slots a column member's header spans: its leaves, plus the
// subtotal slots of the outer members inside it (not its own, which has a
// header of its own beside it).
function matrixSlotSpan(node, withSubtotals) {
  if (!node.children.length) return 1;
  return node.children.reduce((a, c) => a + matrixSlotSpan(c, withSubtotals)
    + (withSubtotals && c.children.length ? 1 : 0), 0);
}

// The key a column leaf uses to find its bucket in matrixRowsByColKey —
// member labels in order, each followed by the separator.
function matrixColLookupKey(leaf) {
  let k = '';
  for (let i = 0; i < leaf.path.length; i++) k += leaf.path[i] + PIVOT_KEY_SEP;
  return k;
}

function matrixValueLabel(vf) {
  // label/aggLabel are set when a value field has been rewritten for
  // server-side aggregation: `name` is then a SQL alias, and the header
  // should still read "NAV (Avg)" rather than "NAV__ratio_n (ratio)".
  if (vf.aggLabel) return `${vf.label || vf.name} (${vf.aggLabel})`;
  const agg = (typeof AGGREGATIONS !== 'undefined' && AGGREGATIONS.find(a => a.key === vf.agg));
  if (vf.agg === 'measure') return vf.name;
  return `${vf.name} (${agg ? agg.label : vf.agg})`;
}

// ── Renderer ─────────────────────────────────────────────────────────────
// Called from renderOneVisual (report-canvas-ui.js) with the already
// filtered rows, so report/page/visual filters and slicers all apply.
function renderMatrixVisual(holder, v, data) {
  const opts = matrixOpts(v);
  const rowKeys = (v.rows || []).map(f => (typeof f === 'string' ? f : f.name));
  const colKeys = (v.cols || []).map(f => (typeof f === 'string' ? f : f.name));
  const valFields = v.values || [];

  if (!rowKeys.length || !valFields.length) {
    holder.innerHTML = '<div class="no-saved" style="padding:16px;text-align:center;">'
      + 'A matrix needs at least one field in Rows and one in Values.</div>';
    return;
  }
  if (!data || !data.length) {
    holder.innerHTML = '<div class="no-saved" style="padding:16px;text-align:center;">No rows match the current filters.</div>';
    return;
  }

  const rowRoot = buildMatrixTree(data, rowKeys);
  const colRoot = colKeys.length ? buildMatrixTree(data, colKeys) : null;
  const colSubs = !!(opts.colSubtotals && colKeys.length > 1);
  const colSlots = colRoot ? matrixColSlots(colRoot, colSubs) : [];
  const expanded = matrixExpandedMap(v);
  const visible = matrixVisibleRows(rowRoot, expanded);

  // Denominators for "% of total" / "% of column" aggregations, computed
  // once against the same filtered data the cells use.
  const grandVals = {};
  valFields.forEach(vf => { grandVals[vf.name] = data.map(r => r[vf.name]); });
  // Keyed by column node, leaf or outer member: a subtotal column's
  // "% of column" is a share of that member's own total.
  const colAllVals = new Map();
  colSlots.forEach(({ node: col }) => {
    const per = {};
    valFields.forEach(vf => { per[vf.name] = col.rows.map(r => r[vf.name]); });
    colAllVals.set(col.key, per);
  });

  const savedViz = vizConfig;
  vizConfig = v.viz;
  const num = x => {
    try { return vizFormatNumber(x); }
    catch (e) { return typeof fmt === 'function' ? fmt(x) : String(x); }
  };

  try {
    const spanPerLeaf = valFields.length;
    const headerCols = opts.stepped ? 1 : rowKeys.length;

    let html = '<div class="mtx-wrap"><div class="mtx-toolbar">'
      + `<button type="button" class="mtx-btn" data-mtx-act="expandAll">Expand all</button>`
      + `<button type="button" class="mtx-btn" data-mtx-act="collapseAll">Collapse all</button>`
      + `<span class="mtx-sep"></span>`
      + `<label class="mtx-toggle"><input type="checkbox" data-mtx-opt="stepped" ${opts.stepped ? 'checked' : ''}/> Stepped</label>`
      + `<label class="mtx-toggle"><input type="checkbox" data-mtx-opt="rowSubtotals" ${opts.rowSubtotals ? 'checked' : ''}/> Row subtotals</label>`
      + (colKeys.length > 1 ? `<label class="mtx-toggle"><input type="checkbox" data-mtx-opt="colSubtotals" ${opts.colSubtotals ? 'checked' : ''}/> Column subtotals</label>` : '')
      + (colKeys.length ? `<label class="mtx-toggle"><input type="checkbox" data-mtx-opt="colTotal" ${opts.colTotal ? 'checked' : ''}/> Total column</label>` : '')
      + `<label class="mtx-toggle"><input type="checkbox" data-mtx-opt="grandTotal" ${opts.grandTotal ? 'checked' : ''}/> Grand total</label>`
      + '</div><div class="pivot-scroll mtx-scroll"><table class="mtx-table"><thead>';

    // ── Column header levels ──
    if (colKeys.length) {
      for (let d = 0; d < colKeys.length; d++) {
        html += '<tr>';
        if (d === 0) {
          html += `<th class="row-header mtx-corner" colspan="${headerCols}" rowspan="${colKeys.length + 1}">`
            + escHtml(rowKeys.join(' / ')) + '</th>';
        }
        // Members at this level, left to right. An outer member's subtotal
        // header sits beside it in the same row and spans down to the
        // value-field row, as in Power BI, so the columns under every
        // header line up with the slots in matrixColSlots.
        (function emit(node) {
          node.children.forEach(child => {
            if (child.depth === d) {
              html += `<th class="mtx-colhdr" colspan="${matrixSlotSpan(child, colSubs) * spanPerLeaf}">${escHtml(child.label)}</th>`;
              if (colSubs && child.children.length) {
                html += `<th class="mtx-colhdr mtx-sub-col" colspan="${spanPerLeaf}" rowspan="${colKeys.length - d}">${escHtml(child.label)} Total</th>`;
              }
              return;
            }
            emit(child);
          });
        })(colRoot);
        if (d === 0 && opts.colTotal) {
          html += `<th class="mtx-colhdr mtx-total-col" colspan="${spanPerLeaf}" rowspan="${colKeys.length}">Total</th>`;
        }
        html += '</tr>';
      }
      // Value-field row underneath the member levels.
      html += '<tr>';
      colSlots.forEach(slot => {
        valFields.forEach(vf => { html += `<th class="mtx-valhdr${slot.subtotal ? ' mtx-sub-col' : ''}">${escHtml(matrixValueLabel(vf))}</th>`; });
      });
      if (opts.colTotal) {
        valFields.forEach(vf => { html += `<th class="mtx-valhdr mtx-total-col">${escHtml(matrixValueLabel(vf))}</th>`; });
      }
      html += '</tr>';
    } else {
      html += '<tr>';
      if (opts.stepped) {
        html += `<th class="row-header mtx-corner">${escHtml(rowKeys.join(' / '))}</th>`;
      } else {
        rowKeys.forEach(k => { html += `<th class="row-header mtx-corner">${escHtml(k)}</th>`; });
      }
      valFields.forEach(vf => { html += `<th class="mtx-valhdr">${escHtml(matrixValueLabel(vf))}</th>`; });
      html += '</tr>';
    }
    html += '</thead><tbody>';

    // ── Body ──
    // A node's `path` is the labels down the row hierarchy, and a column
    // leaf's `path` is the same down the columns — so zipping each against
    // its key list gives the cell's filter context, which is what a DAX
    // measure needs. A subtotal row has a SHORTER path and therefore fewer
    // filters, which is precisely the context a subtotal should compute in.
    // The visual's column lineage — field -> app table key, recorded when each
    // field was dropped. This is the report canvas's equivalent of the
    // qualified column reference Power BI keeps in a visual well, and it is
    // what stops a filter on "Strategy" being ambiguous to the DAX engine when
    // several tables carry a column of that name. Resolved once per render.
    const fieldTables = typeof daxLineageHints === 'function' ? daxLineageHints(v) : {};

    const cellFiltersFor = (node, leaf) => {
      const out = {};
      (node.path || []).forEach((label, i) => { if (rowKeys[i]) out[rowKeys[i]] = label; });
      if (leaf) (leaf.path || []).forEach((label, i) => { if (colKeys[i]) out[colKeys[i]] = label; });
      return out;
    };

    const cellsFor = (node, blank) => {
      let out = '';
      if (colKeys.length) {
        // A subtotal slot looks up the rows matching its member's path, a
        // prefix of the column fields; its filter context is that shorter
        // path, the same way a row subtotal's is.
        colSlots.forEach(({ node: col, subtotal }) => {
          const byCol = matrixRowsByColKey(node, colKeys.slice(0, col.depth + 1));
          const subset = byCol.get(matrixColLookupKey(col)) || EMPTY_ROWS;
          const cls = 'num-cell' + (subtotal ? ' mtx-sub-col' : '');
          valFields.forEach(vf => {
            if (blank) { out += `<td class="${cls} mtx-blank"></td>`; return; }
            const denom = vf.agg === 'pctcol'
              ? (colAllVals.get(col.key) || {})[vf.name] || EMPTY_ROWS
              : grandVals[vf.name];
            out += `<td class="${cls}">${subset.length ? escHtml(num(cellValueFor(vf, subset, denom, cellFiltersFor(node, col), fieldTables))) : '—'}</td>`;
          });
        });
        if (opts.colTotal) {
          valFields.forEach(vf => {
            if (blank) { out += '<td class="num-cell mtx-total-col mtx-blank"></td>'; return; }
            out += `<td class="num-cell mtx-total-col">${escHtml(num(cellValueFor(vf, node.rows, grandVals[vf.name], cellFiltersFor(node, null), fieldTables)))}</td>`;
          });
        }
      } else {
        valFields.forEach(vf => {
          if (blank) { out += '<td class="num-cell mtx-blank"></td>'; return; }
          out += `<td class="num-cell">${escHtml(num(cellValueFor(vf, node.rows, grandVals[vf.name], cellFiltersFor(node, null), fieldTables)))}</td>`;
        });
      }
      return out;
    };

    visible.forEach(({ node, depth, hasKids, isOpen }) => {
      // An expanded parent shows its own aggregate unless row subtotals are
      // turned off — matching Power BI's "Row subtotals" switch.
      const blankCells = hasKids && isOpen && !opts.rowSubtotals;
      const chevron = hasKids
        ? `<span class="mtx-chev">${isOpen ? '▾' : '▸'}</span>`
        : '<span class="mtx-chev mtx-chev-leaf"></span>';
      const rowClass = 'mtx-row' + (hasKids ? ' mtx-parent' : '') + (isOpen ? ' mtx-open' : '');

      html += `<tr class="${rowClass}" data-mtx-key="${escAttr(encodeURIComponent(node.key))}"${hasKids ? ' data-mtx-toggle="1"' : ''}>`;
      if (opts.stepped) {
        html += `<td class="row-key mtx-header-cell" style="padding-left:${13 + depth * 18}px;">`
          + chevron + escHtml(node.label) + '</td>';
      } else {
        for (let i = 0; i < rowKeys.length; i++) {
          if (i < depth) html += '<td class="row-key mtx-header-cell mtx-carry"></td>';
          else if (i === depth) html += `<td class="row-key mtx-header-cell">${chevron}${escHtml(node.label)}</td>`;
          else html += '<td class="row-key mtx-header-cell"></td>';
        }
      }
      html += cellsFor(node, blankCells) + '</tr>';
    });

    if (opts.grandTotal) {
      html += '<tr class="total-row mtx-grand">';
      if (opts.stepped) html += '<td class="row-key">Grand Total</td>';
      else rowKeys.forEach((_, i) => { html += `<td class="row-key">${i === 0 ? 'Grand Total' : ''}</td>`; });
      html += cellsFor(rowRoot, false) + '</tr>';
    }

    html += '</tbody></table></div>';
    const rowCount = visible.length;
    // When the rows arrived pre-grouped from SQL, "source rows" would be a
    // lie — they are groups, and the fact rows never left the server.
    const sourceNote = v.preFiltered
      ? `${data.length.toLocaleString()} group${data.length === 1 ? '' : 's'} from SQL`
      : `${data.length.toLocaleString()} source row${data.length === 1 ? '' : 's'}`;
    html += `<div class="mtx-foot">${rowCount.toLocaleString()} row${rowCount === 1 ? '' : 's'} shown`
      + ` · ${sourceNote}</div></div>`;

    holder.innerHTML = html;
  } finally {
    vizConfig = savedViz;
  }

  // ── Interaction ──
  // Re-render through the visual as the page holds it, not through `v`.
  // In the server-aggregated path `v` is a short-lived view object with
  // rewritten value fields (an average arrives as a sum/count ratio).
  // Re-rendering *that* would ask the server to aggregate a ratio, which it
  // rightly refuses, and the visual would fall back to raw rows it can no
  // longer read. findVisual gives us the real one.
  const rerender = () => renderOneVisual((typeof findVisual === 'function' && findVisual(v.id)) || v);

  const table = holder.querySelector('.mtx-table');
  if (table) {
    table.addEventListener('click', e => {
      const tr = e.target.closest('tr[data-mtx-toggle]');
      if (!tr) return;
      e.stopPropagation();
      const key = decodeURIComponent(tr.getAttribute('data-mtx-key'));
      const map = matrixExpandedMap(v);
      if (map[key]) delete map[key]; else map[key] = true;
      rerender();
    });
  }
  holder.querySelectorAll('[data-mtx-act]').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      matrixSetAllExpanded(v, rowRoot, btn.getAttribute('data-mtx-act') === 'expandAll');
      rerender();
    });
  });
  holder.querySelectorAll('[data-mtx-opt]').forEach(input => {
    input.addEventListener('click', e => e.stopPropagation());
    input.addEventListener('change', e => {
      matrixOpts(v)[input.getAttribute('data-mtx-opt')] = input.checked;
      rerender();
    });
  });
}
