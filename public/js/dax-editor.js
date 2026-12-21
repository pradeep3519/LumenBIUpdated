/* ============================================================================
   DAX formula editor — suggestions while typing, Tab to accept
   ============================================================================
   Power BI's formula bar does three things while you type, and all three are
   what make DAX writable by someone who does not have the function list
   memorised:

     1. it suggests what can go here, filtered by what you have typed;
     2. Tab completes the highlighted suggestion;
     3. once you are inside a call, it shows that function's parameters.

   The suggestions are CONTEXT AWARE, and that is the part worth getting
   right. A list of every function and every column, offered everywhere, is
   barely better than no list at all. What the editor offers depends on where
   the caret is:

     `SUMX(`          — the first argument is a table, so tables first
     `SUM(`           — a column, so columns first
     `Sales[`         — that table's columns only
     `[`              — measures, and the columns of the table in scope
     `CALCULATE(x, `  — a filter, so columns and the filter functions

   Deciding that means knowing which function call the caret sits inside and
   which argument it is on, which is a small scan back through the text
   counting brackets and commas while ignoring anything inside quotes.

   The editor attaches to a plain <textarea>. No third-party editor, no build
   step: this app has neither, and a suggestion popup over a textarea is not
   worth acquiring either.
   ========================================================================== */

// ── Reading the caret's surroundings ───────────────────────────────────────

// Scan backwards from the caret, tracking bracket depth, to find the call the
// caret is inside and which argument it is on. Quotes are skipped as a unit,
// because a bracket inside a text value is not a bracket.
function daxCallContext(text, caret) {
  let depth = 0;
  let argIndex = 0;
  let i = caret - 1;
  let inString = false;

  // Work out, in one pass, whether the caret is inside a string at all.
  let quoteCount = 0;
  for (let k = 0; k < caret; k++) if (text[k] === '"') quoteCount++;
  inString = quoteCount % 2 === 1;
  if (inString) return { inString: true };

  while (i >= 0) {
    const ch = text[i];

    if (ch === '"') {                       // skip a whole text value
      i--;
      while (i >= 0 && text[i] !== '"') i--;
      i--;
      continue;
    }
    if (ch === ')' || ch === ']' || ch === '}') { depth++; i--; continue; }
    if (ch === '(' || ch === '[' || ch === '{') {
      if (depth === 0) {
        if (ch === '(') {
          // Walk back over the function name.
          let j = i - 1;
          while (j >= 0 && /\s/.test(text[j])) j--;
          let end = j + 1;
          while (j >= 0 && /[A-Za-z0-9_]/.test(text[j])) j--;
          const name = text.slice(j + 1, end).toUpperCase();
          if (name) return { fn: name, argIndex, open: i };
          return { fn: null, argIndex, open: i };
        }
        return { bracket: ch, open: i, argIndex };
      }
      depth--;
      i--;
      continue;
    }
    if (ch === ',' && depth === 0) { argIndex++; i--; continue; }
    i--;
  }
  return { fn: null, argIndex: 0, top: true };
}

// The word the caret is in the middle of — what the suggestions filter on.
function daxCurrentToken(text, caret) {
  // Inside an unclosed bracket, the token is everything since the bracket,
  // so a column name with spaces still filters as one thing.
  let i = caret - 1;
  let bracketStart = -1;
  while (i >= 0) {
    const ch = text[i];
    if (ch === ']' || ch === '\n') break;
    if (ch === '[') { bracketStart = i; break; }
    i--;
  }
  if (bracketStart !== -1) {
    return { text: text.slice(bracketStart + 1, caret), start: bracketStart + 1, inBracket: true };
  }

  // Inside an unclosed single quote — a table name being typed.
  let q = -1;
  let count = 0;
  for (let k = 0; k < caret; k++) {
    if (text[k] === "'") { count++; q = k; }
  }
  if (count % 2 === 1) {
    return { text: text.slice(q + 1, caret), start: q + 1, inQuote: true };
  }

  let j = caret;
  while (j > 0 && /[A-Za-z0-9_]/.test(text[j - 1])) j--;
  return { text: text.slice(j, caret), start: j, inBracket: false };
}

// The table a bare `[` should resolve columns against: whatever table name
// sits immediately before it, or the one already used in the formula.
function daxTableInScope(text, caret) {
  const before = text.slice(0, caret);
  const quoted = /'((?:[^']|'')*)'\s*\[?$/.exec(before);
  if (quoted) return quoted[1].replace(/''/g, "'");
  const bare = /([A-Za-z_][A-Za-z0-9_]*)\s*\[$/.exec(before);
  if (bare) return bare[1];
  // Nothing adjacent: fall back to the first table the formula mentions, so
  // `SUM(Sales[Amount]) + [` offers Sales' columns rather than everything.
  const mentioned = /'((?:[^']|'')*)'\s*\[|([A-Za-z_][A-Za-z0-9_]*)\s*\[/.exec(before);
  if (mentioned) return (mentioned[1] || mentioned[2] || '').replace(/''/g, "'");
  return null;
}

// ── Building the suggestion list ───────────────────────────────────────────
function daxSuggestions(text, caret, options) {
  const model = typeof getDaxModel === 'function' ? getDaxModel() : null;
  if (!model) return { items: [], token: daxCurrentToken(text, caret) };
  const opts = options || {};
  // The table this formula belongs to — its columns are the likeliest thing
  // to want, so they come first wherever columns are offered at all.
  let home = opts.homeTable || null;
  if (home && !model.hasTable(home) && typeof daxTableNames === 'function') {
    home = daxTableNames().byKey[home] || null;
  }

  const token = daxCurrentToken(text, caret);
  const ctx = daxCallContext(text, caret);
  if (ctx.inString) return { items: [], token };

  const q = (token.text || '').toLowerCase();
  const items = [];

  const addFunctions = (rank) => {
    (typeof DaxFunctions !== 'undefined' ? DaxFunctions.list : []).forEach(f => {
      items.push({
        kind: 'function', label: f.name, insert: f.name + '(',
        detail: f.name + f.args, desc: f.desc, group: f.group, rank,
      });
    });
  };
  const addTables = (rank) => {
    Object.keys(model.tables).concat(Object.keys(model.columns)).forEach(t => {
      if (items.some(i => i.kind === 'table' && i.label === t)) return;
      const n = (model.tables[t] || []).length;
      items.push({
        kind: 'table', label: t,
        insert: daxQuoteTable(t),
        detail: n ? n.toLocaleString() + ' rows' : 'not loaded yet',
        desc: 'Table', rank,
      });
    });
  };
  const addColumns = (rank, onlyTable) => {
    let tables = onlyTable ? [onlyTable]
      : [...new Set(Object.keys(model.tables).concat(Object.keys(model.columns)))];
    // The home table's columns sort ahead of everything else's.
    if (!onlyTable && home) tables = tables.slice().sort((a, b) =>
      (b === home ? 1 : 0) - (a === home ? 1 : 0));
    tables.forEach((t, ti) => {
      if (!model.hasTable(t)) return;
      model.columnsOf(t).forEach(c => {
        items.push({
          kind: 'column', label: c,
          insert: onlyTable ? c : daxQuoteTable(t) + '[' + c + ']',
          detail: t, desc: 'Column',
          rank: (!onlyTable && home && t !== home) ? rank + 0.5 : rank,
          closeBracket: !!onlyTable,
        });
      });
    });
  };
  const addMeasures = (rank) => {
    Object.keys(model.measures).forEach(m => {
      items.push({
        kind: 'measure', label: m, insert: '[' + m + ']',
        detail: String(model.measures[m]).slice(0, 60),
        desc: 'Measure', rank, wholeBracket: true,
      });
    });
  };

  // ── What belongs here ────────────────────────────────────────────────────
  if (token.inBracket) {
    // `Table[` — that table's columns only, which is the whole point of
    // qualifying it. A bare `[` is a measure or a column of the table in
    // scope, and measures come first because that is what `[` usually means.
    const scope = daxTableInScope(text, token.start - 1);
    let resolved = scope && model.hasTable(scope) ? scope : null;
    if (!resolved && home) resolved = home;
    const qualified = /[)\]A-Za-z0-9_']\s*$/.test(text.slice(0, token.start - 1));
    if (resolved && qualified) {
      model.columnsOf(resolved).forEach(c => {
        items.push({ kind: 'column', label: c, insert: c, detail: resolved,
          desc: 'Column', rank: 0, closeBracket: true });
      });
    } else {
      // In a calculated column a bare [Column] is the current row's value and
      // is the normal thing to write, so columns lead. In a measure it is
      // usually a measure reference.
      const columnsFirst = opts.mode === 'column';
      addMeasures(columnsFirst ? 1 : 0);
      if (resolved) {
        model.columnsOf(resolved).forEach(c => {
          items.push({ kind: 'column', label: c, insert: c, detail: resolved,
            desc: 'Column', rank: columnsFirst ? 0 : 1, closeBracket: true });
        });
      }
    }
  } else if (token.inQuote) {
    Object.keys(model.tables).concat(Object.keys(model.columns)).forEach(t => {
      if (items.some(i => i.label === t)) return;
      items.push({ kind: 'table', label: t, insert: t.replace(/'/g, "''"),
        detail: 'Table', desc: 'Table', rank: 0, closeQuote: true });
    });
  } else if (typeof DaxFunctions !== 'undefined'
             && ctx.fn && DaxFunctions.expectsTableAt(ctx.fn, ctx.argIndex)) {
    // A table is expected: tables and the functions that return one.
    addTables(0);
    (DaxFunctions.list || []).forEach(f => {
      if (f.returns !== 'table') return;
      items.push({ kind: 'function', label: f.name, insert: f.name + '(',
        detail: f.name + f.args, desc: f.desc, group: f.group, rank: 1 });
    });
    addColumns(2);
    addFunctions(3);
  } else if (ctx.fn) {
    // Inside a call, but not in a table position: columns and measures first,
    // then everything else.
    addColumns(0);
    addMeasures(0);
    addFunctions(1);
    addTables(2);
  } else {
    // Top level. A measure usually starts with a function.
    addFunctions(0);
    addMeasures(1);
    addColumns(2);
    addTables(3);
  }

  // ── Filter and order ─────────────────────────────────────────────────────
  const scored = [];
  items.forEach(item => {
    if (!q) { scored.push({ item, score: item.rank * 100 }); return; }
    const label = item.label.toLowerCase();
    const at = label.indexOf(q);
    if (at === 0) scored.push({ item, score: item.rank * 100 });
    else if (at > 0) scored.push({ item, score: item.rank * 100 + 10 + at });
    else if (daxFuzzy(label, q)) scored.push({ item, score: item.rank * 100 + 50 });
  });

  scored.sort((a, b) => (a.score - b.score) || a.item.label.localeCompare(b.item.label));
  return { items: scored.slice(0, 60).map(s => s.item), token, ctx };
}

// Subsequence match, so "cnt" finds COUNTROWS. Cheap, and the exact and
// prefix matches are already ranked above it.
function daxFuzzy(label, q) {
  let i = 0;
  for (let k = 0; k < label.length && i < q.length; k++) {
    if (label[k] === q[i]) i++;
  }
  return i === q.length;
}

// ── The editor ─────────────────────────────────────────────────────────────
function DaxEditor(textarea, options) {
  this.el = textarea;
  this.options = options || {};
  // 'measure' or 'column'. The difference is not cosmetic: a bare column
  // reference is an error in a measure and normal in a calculated column.
  this.mode = this.options.mode || 'measure';
  this.homeTable = this.options.homeTable || null;
  this.items = [];
  this.active = -1;
  this.open = false;
  this.build();
  this.wire();
}

DaxEditor.prototype.build = function () {
  const wrap = document.createElement('div');
  wrap.className = 'dax-editor';
  this.el.parentNode.insertBefore(wrap, this.el);
  wrap.appendChild(this.el);
  this.el.classList.add('dax-input');
  this.el.setAttribute('spellcheck', 'false');
  this.el.setAttribute('autocomplete', 'off');

  this.popup = document.createElement('div');
  this.popup.className = 'dax-suggest';
  this.popup.style.display = 'none';
  wrap.appendChild(this.popup);

  this.hint = document.createElement('div');
  this.hint.className = 'dax-hint';
  this.hint.style.display = 'none';
  wrap.appendChild(this.hint);

  this.status = document.createElement('div');
  this.status.className = 'dax-status';
  wrap.appendChild(this.status);

  // Corrections when it is wrong, rewrites when it is right. Each is a
  // button that applies a concrete replacement — nothing here says
  // "consider using X" and leaves you to work out how.
  this.fixes = document.createElement('div');
  this.fixes.className = 'dax-fixes';
  this.fixes.style.display = 'none';
  wrap.appendChild(this.fixes);

  this.wrap = wrap;
};

DaxEditor.prototype.wire = function () {
  const el = this.el;

  el.addEventListener('input', () => { this.refresh(); this.check(); });
  el.addEventListener('click', () => this.refresh());
  el.addEventListener('blur', () => setTimeout(() => this.close(), 150));

  el.addEventListener('keydown', e => {
    if (this.open) {
      // Tab and Enter accept; Power BI accepts on both and so does this.
      if (e.key === 'Tab' || e.key === 'Enter') {
        e.preventDefault();
        this.accept();
        return;
      }
      if (e.key === 'ArrowDown') { e.preventDefault(); this.move(1); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); this.move(-1); return; }
      if (e.key === 'Escape') { e.preventDefault(); this.close(); return; }
    } else if (e.key === ' ' && e.ctrlKey) {
      // Ctrl+Space asks for the list, the way every editor does.
      e.preventDefault();
      this.refresh(true);
      return;
    }

    // A closing bracket typed over an auto-inserted one just steps past it.
    if (e.key === ')' && el.value[el.selectionStart] === ')') {
      e.preventDefault();
      el.selectionStart = el.selectionEnd = el.selectionStart + 1;
      this.refresh();
    }
  });
};

DaxEditor.prototype.refresh = function (force) {
  const text = this.el.value;
  const caret = this.el.selectionStart;
  const result = daxSuggestions(text, caret, { homeTable: this.homeTable, mode: this.mode });

  this.token = result.token;
  this.ctx = result.ctx;
  this.renderHint(result.ctx);

  // With nothing typed, only show the list when it was asked for — otherwise
  // a popup covers the field the moment it is focused.
  const typed = (result.token.text || '').length > 0;
  if (!result.items.length || (!typed && !force)) { this.close(); return; }

  this.items = result.items;
  this.active = 0;
  this.render();
};

DaxEditor.prototype.render = function () {
  const kindIcon = { function: 'ƒ', column: '▦', measure: '∑', table: '⊞' };
  this.popup.innerHTML = this.items.map((it, i) => `
    <div class="dax-item${i === this.active ? ' active' : ''}" data-i="${i}">
      <span class="dax-kind dax-kind-${it.kind}">${kindIcon[it.kind] || '•'}</span>
      <span class="dax-label">${escHtml(it.label)}</span>
      <span class="dax-detail">${escHtml(it.detail || '')}</span>
    </div>`).join('');

  this.popup.querySelectorAll('.dax-item').forEach(row => {
    row.addEventListener('mousedown', e => {
      e.preventDefault();
      this.active = Number(row.dataset.i);
      this.accept();
    });
  });

  this.popup.style.display = '';
  this.open = true;
  this.showDescription();
};

DaxEditor.prototype.showDescription = function () {
  const it = this.items[this.active];
  if (!it) return;
  let desc = this.popup.querySelector('.dax-desc');
  if (!desc) {
    desc = document.createElement('div');
    desc.className = 'dax-desc';
    this.popup.appendChild(desc);
  }
  desc.innerHTML = '<strong>' + escHtml(it.detail || it.label) + '</strong>'
    + (it.desc && it.desc !== 'Column' && it.desc !== 'Table' && it.desc !== 'Measure'
      ? '<br>' + escHtml(it.desc) : '');
  this.popup.appendChild(desc);
};

DaxEditor.prototype.move = function (dir) {
  if (!this.items.length) return;
  this.active = (this.active + dir + this.items.length) % this.items.length;
  const rows = this.popup.querySelectorAll('.dax-item');
  rows.forEach((r, i) => r.classList.toggle('active', i === this.active));
  const row = rows[this.active];
  if (row && row.scrollIntoView) row.scrollIntoView({ block: 'nearest' });
  this.showDescription();
};

DaxEditor.prototype.accept = function () {
  const it = this.items[this.active];
  if (!it) { this.close(); return; }

  const el = this.el;
  const text = el.value;
  const start = this.token.start;
  const end = el.selectionStart;

  let insert = it.insert;
  let caretOffset = insert.length;

  if (it.closeBracket) {
    // Completing a column inside `Table[` — close the bracket and step past.
    const already = text[end] === ']';
    if (!already) insert += ']';
    caretOffset = insert.length;
  } else if (it.closeQuote) {
    const already = text[end] === "'";
    insert += already ? '' : "'[";
    caretOffset = insert.length;
  } else if (it.kind === 'function') {
    // An opening bracket is inserted with its partner, and the caret lands
    // between them — the same as every editor that does this well.
    insert = it.label + '(';
    caretOffset = insert.length;
    insert += ')';
  }

  el.value = text.slice(0, start) + insert + text.slice(end);
  const pos = start + caretOffset;
  el.selectionStart = el.selectionEnd = pos;

  this.close();
  el.focus();
  this.check();
  // A function's parameters are what you want to see immediately after
  // completing it, so the hint is recomputed rather than waiting for a key.
  this.renderHint(daxCallContext(el.value, pos));
};

DaxEditor.prototype.close = function () {
  this.popup.style.display = 'none';
  this.open = false;
};

// The parameter hint: which function the caret is inside, with the argument
// being typed picked out.
DaxEditor.prototype.renderHint = function (ctx) {
  if (!ctx || !ctx.fn || typeof DaxFunctions === 'undefined') {
    this.hint.style.display = 'none';
    return;
  }
  const f = DaxFunctions.byName[ctx.fn];
  if (!f) { this.hint.style.display = 'none'; return; }

  // Split the signature on top-level commas so the current one can be marked.
  const inner = f.args.replace(/^\(|\)$/g, '');
  const parts = [];
  let depth = 0, buf = '';
  for (const ch of inner) {
    if (ch === '<' || ch === '[') depth++;
    if (ch === '>' || ch === ']') depth--;
    if (ch === ',' && depth === 0) { parts.push(buf); buf = ''; continue; }
    buf += ch;
  }
  if (buf.trim()) parts.push(buf);

  const marked = parts.map((p, i) =>
    i === ctx.argIndex ? '<b>' + escHtml(p.trim()) + '</b>' : escHtml(p.trim())).join(', ');

  this.hint.innerHTML = '<span class="dax-hint-fn">' + escHtml(f.name) + '</span>('
    + marked + ')<span class="dax-hint-desc">' + escHtml(f.desc) + '</span>';
  this.hint.style.display = '';
};

// ── Live checking ──────────────────────────────────────────────────────────
// The formula is validated as it is typed, which is the difference between
// finding a mistake now and finding it as a broken visual later. It is
// debounced, because validating on every keystroke of a long formula is
// wasted work.
DaxEditor.prototype.check = function () {
  clearTimeout(this._checkTimer);
  this._checkTimer = setTimeout(() => this.checkNow(), 300);
};

DaxEditor.prototype.setContext = function (mode, homeTable) {
  if (mode) this.mode = mode;
  if (homeTable !== undefined) this.homeTable = homeTable;
  this.checkNow();
};

DaxEditor.prototype.checkNow = function () {
  const expr = this.el.value.trim();
  if (!expr) {
    this.status.textContent = '';
    this.status.className = 'dax-status';
    this.renderFixes([]);
    return;
  }
  if (typeof daxValidate !== 'function') return;

  const opts = { mode: this.mode, homeTable: this.homeTable };
  const r = daxValidate(expr, opts);
  this.lastResult = r;

  if (r.valid) {
    this.status.textContent = 'Looks right';
    this.status.className = 'dax-status ok';
    this.renderFixes(typeof daxRewrites === 'function' ? daxRewrites(expr, opts) : [], 'rewrite');
  } else {
    this.status.textContent = r.error;
    this.status.className = 'dax-status bad';
    this.renderFixes(typeof daxCorrections === 'function' ? daxCorrections(expr, r, opts) : [], 'fix');
  }
  if (this.options.onValidity) this.options.onValidity(r);
};

DaxEditor.prototype.renderFixes = function (list, kind) {
  const items = (list || []).slice(0, 5);
  if (!items.length) { this.fixes.style.display = 'none'; this.fixes.innerHTML = ''; return; }

  this.fixes.innerHTML = '<div class="dax-fixes-head">'
    + (kind === 'rewrite' ? 'You could also write it as' : 'Fix it')
    + '</div>' + items.map((f, i) => `
      <button type="button" class="dax-fix${f.important ? ' important' : ''}"
              data-i="${i}"${f.expression ? '' : ' disabled'}>
        <span class="dax-fix-label">${escHtml(f.label)}</span>
        <span class="dax-fix-why">${escHtml(f.why || '')}</span>
      </button>`).join('');

  this.fixes.querySelectorAll('.dax-fix').forEach(btn => {
    btn.addEventListener('click', e => {
      e.preventDefault();
      const f = items[Number(btn.dataset.i)];
      if (f.action && this.options.onAction) { this.options.onAction(f.action, f); return; }
      if (!f.expression) return;
      this.el.value = f.expression;
      this.el.selectionStart = this.el.selectionEnd = f.expression.length;
      this.el.focus();
      this.checkNow();
    });
  });
  this.fixes.style.display = '';
};

// ── Attaching ──────────────────────────────────────────────────────────────
let daxMeasureEditor = null;

function attachDaxEditor(el, options) {
  if (!el || el._daxEditor) return el && el._daxEditor;
  const ed = new DaxEditor(el, options);
  el._daxEditor = ed;
  return ed;
}

function initDaxMeasureEditor() {
  const input = document.getElementById('measureExprInput');
  if (!input || input._daxEditor) return;
  const homeSel = document.getElementById('measureHomeTable');
  // A measure belongs to a table, exactly as a calculated column does. It is
  // what an unqualified [Column] inside the formula resolves against, and what
  // the suggestion list offers first — so the editor has to follow the picker.
  daxMeasureEditor = attachDaxEditor(input, {
    mode: 'measure',
    homeTable: homeSel ? homeSel.value : null,
    onAction: (action) => {
      // "A bare column is what a calculated column is for" is only useful if
      // the button actually takes you there with the formula already in it.
      if (action !== 'switch-to-column') return;
      if (typeof moveMeasureToCalculatedColumn === 'function') {
        moveMeasureToCalculatedColumn(input.value, homeSel ? homeSel.value : null);
      }
    },
  });
  if (homeSel) {
    homeSel.addEventListener('change', () => syncDaxMeasureHome());
  }
}

// Called by the measure dialog whenever it sets the picker itself — opening,
// resetting, or loading a measure for editing. A `value = ...` fires no
// change event, so without this the editor would keep the previous table.
function syncDaxMeasureHome() {
  const homeSel = document.getElementById('measureHomeTable');
  if (!daxMeasureEditor || !homeSel) return;
  daxMeasureEditor.setContext('measure', homeSel.value);
}

if (typeof window !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initDaxMeasureEditor);
  } else {
    initDaxMeasureEditor();
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { daxCallContext, daxCurrentToken, daxTableInScope, daxFuzzy };
}
