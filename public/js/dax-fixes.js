/* ============================================================================
   DAX corrections and rewrites
   ============================================================================
   Two different jobs, and it is worth being clear which is which.

   CORRECTIONS fix a formula that does not work. A misspelled column, a table
   that needs quoting, a bare column where a measure needs a value. Each one
   is a concrete replacement expression, not advice — the editor offers a
   button that applies it.

   REWRITES change a formula that already works into a better one. Qualifying
   an unqualified column so it cannot be misread later; DIVIDE instead of `/`
   so a zero denominator stops being an error; SUMX instead of SUM × SUM,
   which is not a style preference but a different and usually correct number.

   Every suggestion carries the replacement text. Nothing here says "consider
   using X" and leaves the person to work out how — if it cannot produce the
   corrected expression, it does not offer the suggestion.
   ========================================================================== */

// ── Distance, for "did you mean" ───────────────────────────────────────────
// Ordinary Levenshtein, capped: past a third of the word's length the nearest
// match is not a typo and offering it is noise.
function daxDistance(a, b) {
  a = String(a).toLowerCase();
  b = String(b).toLowerCase();
  if (a === b) return 0;
  const m = a.length, n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = new Array(n + 1);
  let cur = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    cur[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(cur[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    const t = prev; prev = cur; cur = t;
  }
  return prev[n];
}

function daxNearest(word, candidates, limit) {
  const max = Math.max(2, Math.ceil(String(word).length / 3) + 1);
  return candidates
    .map(c => ({ c, d: daxDistance(word, typeof c === 'string' ? c : c.name) }))
    .filter(x => x.d <= max)
    .sort((a, b) => a.d - b.d)
    .slice(0, limit || 3)
    .map(x => x.c);
}

// Callers hand over an app table KEY ("sample:Holdings"); the model works in
// table NAMES ("Holdings (quarterly positions)"). Same translation the rest
// of the bridge does, kept here so a suggestion never quotes a key.
function daxHomeTableName(model, home) {
  if (!home) return null;
  if (model && typeof model.hasTable === 'function' && model.hasTable(home)) return home;
  const names = typeof daxTableNames === 'function' ? daxTableNames() : null;
  return (names && names.byKey && names.byKey[home]) || home;
}

// Every column in the model, with the table it belongs to.
function daxAllColumns(model) {
  const out = [];
  const names = new Set(Object.keys(model.tables).concat(Object.keys(model.columns)));
  names.forEach(t => model.columnsOf(t).forEach(c => out.push({ table: t, name: c })));
  return out;
}

// ── Corrections ────────────────────────────────────────────────────────────
/**
 * Suggestions for an expression that failed validation.
 * Returns [{ label, expression, why }] — `expression` is the whole corrected
 * formula, ready to replace what is in the box.
 */
function daxCorrections(expression, result, options) {
  const model = typeof getDaxModel === 'function' ? getDaxModel() : null;
  if (!model || !result || result.valid) return [];
  const opts = options || {};
  const home = daxHomeTableName(model, opts.homeTable);
  const out = [];

  const replaceRef = (from, to) =>
    expression.replace(new RegExp(daxEscapeRegex(from), 'g'), to);

  // ── A column that does not exist ────────────────────────────────────────
  if (result.kind === 'column' && result.name) {
    const all = daxAllColumns(model);
    // Same name in a different table is the most likely mistake, and is not
    // a spelling error at all — offer it first.
    const elsewhere = all.filter(c => c.name === result.name && c.table !== result.table);
    elsewhere.forEach(c => {
      const wrong = (result.table ? daxQuoteTable(result.table) : '') + '[' + result.name + ']';
      const right = daxQuoteTable(c.table) + '[' + c.name + ']';
      out.push({
        label: 'Use ' + right,
        expression: replaceRef(wrong, right),
        why: '"' + result.name + '" is a column of ' + c.table + ', not '
          + (result.table || 'that table') + '.',
      });
    });

    const pool = result.table
      ? all.filter(c => c.table === result.table)
      : all;
    daxNearest(result.name, pool.map(c => c.name), 3).forEach(name => {
      if (name === result.name) return;
      const owner = pool.find(c => c.name === name);
      const wrong = (result.table ? daxQuoteTable(result.table) : '') + '[' + result.name + ']';
      const right = daxQuoteTable(owner.table) + '[' + name + ']';
      if (out.some(o => o.expression === replaceRef(wrong, right))) return;
      out.push({
        label: 'Did you mean ' + right + '?',
        expression: replaceRef(wrong, right),
        why: 'Closest column name in ' + owner.table + '.',
      });
    });
  }

  // ── A table that does not exist ─────────────────────────────────────────
  if (result.kind === 'table' && result.name) {
    const tables = [...new Set(Object.keys(model.tables).concat(Object.keys(model.columns)))];
    daxNearest(result.name, tables, 3).forEach(t => {
      out.push({
        label: 'Did you mean ' + daxQuoteTable(t) + '?',
        expression: replaceRef(result.name, daxQuoteTable(t)),
        why: 'Closest table name in the model.',
      });
    });
  }

  // ── A name that exists in more than one table ───────────────────────────
  if (result.kind === 'ambiguous' && result.name) {
    daxAllColumns(model)
      .filter(c => c.name === result.name)
      .forEach(c => {
        out.push({
          label: 'Use ' + daxQuoteTable(c.table) + '[' + c.name + ']',
          expression: replaceRef('[' + result.name + ']',
            daxQuoteTable(c.table) + '[' + c.name + ']'),
          why: 'Says which table it comes from, so it cannot be misread.',
        });
      });
  }

  // ── A whole column where a measure needs one value ──────────────────────
  if (result.kind === 'naked-column' && result.name) {
    const table = result.table || home;
    const ref = (table ? daxQuoteTable(table) : '') + '[' + result.name + ']';
    const bare = '[' + result.name + ']';
    const present = expression.indexOf(ref) !== -1 ? ref : bare;
    const numeric = daxColumnIsNumeric(model, table, result.name);
    const aggs = numeric ? ['SUM', 'AVERAGE', 'MAX', 'MIN'] : ['MAX', 'COUNT', 'DISTINCTCOUNT'];
    aggs.forEach(fn => {
      out.push({
        label: fn + '(' + ref + ')',
        expression: expression.replace(present, fn + '(' + ref + ')'),
        why: 'A measure has to produce one value.',
      });
    });
    if (table) {
      out.push({
        label: 'Make this a calculated column instead',
        action: 'switch-to-column',
        why: 'A column reference on its own is exactly what a calculated column is for — '
          + 'it has a current row to read.',
      });
    }
  }

  // ── A function that is not supported ────────────────────────────────────
  if (result.kind === 'function' && result.name) {
    const supported = typeof DaxEval !== 'undefined' ? DaxEval.supportedFunctions() : [];
    daxNearest(result.name, supported, 3).forEach(fn => {
      out.push({
        label: 'Did you mean ' + fn + '()?',
        expression: replaceRef(result.name + '(', fn + '('),
        why: 'Closest supported function.',
      });
    });
    const note = DAX_UNSUPPORTED_NOTES[result.name];
    if (note) out.push({ label: note.label, why: note.why, expression: note.rewrite
      ? note.rewrite(expression) : undefined });
  }

  // ── A table name that needs quoting ─────────────────────────────────────
  if (result.kind === 'syntax') {
    const quoted = daxQuoteBareTableNames(expression, model);
    if (quoted && quoted !== expression) {
      out.push({
        label: 'Quote the table name',
        expression: quoted,
        why: 'A table name with spaces or brackets has to be in single quotes.',
      });
    }
  }

  return out;
}

// Functions people reach for that this engine does not have, with an honest
// explanation rather than a near-miss suggestion.
const DAX_UNSUPPORTED_NOTES = {
  TOTALYTD: { label: 'Time intelligence is not available yet',
    why: 'TOTALYTD needs a table marked as the date table, which this model does not have yet.' },
  SAMEPERIODLASTYEAR: { label: 'Time intelligence is not available yet',
    why: 'This needs a marked date table, which this model does not have yet.' },
  DATEADD: { label: 'Time intelligence is not available yet',
    why: 'This needs a marked date table, which this model does not have yet.' },
  DATESYTD: { label: 'Time intelligence is not available yet',
    why: 'This needs a marked date table, which this model does not have yet.' },
  EARLIER: { label: 'EARLIER is not supported',
    why: 'Nested row contexts are not implemented. A variable would be the modern way to write this, and VAR is not supported yet either.' },
  ALLSELECTED: { label: 'ALLSELECTED is not supported',
    why: 'It needs the distinction between the visual filter context and the outer one, which this engine does not track separately. ALL removes filters outright and is often what was meant.' },
};

function daxColumnIsNumeric(model, table, column) {
  if (!table || !model.hasTable(table)) return true;
  const rows = model.tables[table] || [];
  for (let i = 0; i < Math.min(rows.length, 50); i++) {
    const v = rows[i][column];
    if (v === null || v === undefined || v === '') continue;
    return typeof v === 'number' || (!isNaN(Number(v)) && String(v).trim() !== '');
  }
  return true;
}

function daxEscapeRegex(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// An unquoted table name that needs quotes is the single most common parse
// failure in this app, because every table here is a display name.
function daxQuoteBareTableNames(expression, model) {
  const names = [...new Set(Object.keys(model.tables).concat(Object.keys(model.columns)))]
    .filter(n => !/^[A-Za-z_][A-Za-z0-9_]*$/.test(n))
    .sort((a, b) => b.length - a.length);       // longest first, or a prefix wins
  let out = expression;
  names.forEach(n => {
    if (out.indexOf("'" + n + "'") !== -1) return;   // already quoted
    if (out.indexOf(n) === -1) return;
    out = out.split(n).join(daxQuoteTable(n));
  });
  return out;
}

// ── Rewrites for a formula that already works ──────────────────────────────
/**
 * Improvements, not corrections. Returns [{ label, expression, why }].
 */
function daxRewrites(expression, options) {
  const model = typeof getDaxModel === 'function' ? getDaxModel() : null;
  if (!model || typeof DaxParse === 'undefined') return [];
  const opts = options || {};
  const home = daxHomeTableName(model, opts.homeTable);

  let ast;
  try { ast = DaxParse.parse(expression); } catch (e) { return []; }
  const out = [];

  // ── SUM(a) * SUM(b) → SUMX(T, a * b) ────────────────────────────────────
  // Not a style preference. The two are different numbers, and the second is
  // almost always the one that was meant: quantity times price, summed per
  // row, is not the sum of quantities times the sum of prices.
  const sumProduct = daxFindSumTimesSum(ast);
  if (sumProduct) {
    const t = daxQuoteTable(sumProduct.table);
    const a = t + '[' + sumProduct.left + ']';
    const b = t + '[' + sumProduct.right + ']';
    const replacement = 'SUMX(' + t + ', ' + a + ' * ' + b + ')';
    const original = daxSliceSource(expression, sumProduct);
    if (original) {
      out.push({
        label: 'Use SUMX to multiply per row',
        expression: expression.replace(original, replacement),
        why: 'SUM(a) × SUM(b) multiplies the totals. SUMX multiplies each row and then adds up — '
          + 'a different, and usually the intended, number.',
        important: true,
      });
    }
  }

  // ── x / y → DIVIDE(x, y) ────────────────────────────────────────────────
  if (ast.kind === 'binary' && ast.op === '/') {
    const l = daxSourceOf(expression, ast.left);
    const r = daxSourceOf(expression, ast.right);
    if (l && r) {
      out.push({
        label: 'Use DIVIDE',
        expression: 'DIVIDE(' + l + ', ' + r + ')',
        why: 'Plain division raises an error when the denominator is zero. DIVIDE returns blank instead.',
      });
    }
  }

  // ── Qualify an unqualified column ───────────────────────────────────────
  const info = DaxParse.collectRefs(ast);
  const unqualified = info.refs.filter(r =>
    !r.table && !Object.prototype.hasOwnProperty.call(model.measures, r.name));
  if (unqualified.length) {
    let next = expression;
    let changed = 0;
    unqualified.forEach(r => {
      let table = null;
      if (home && model.columnsOf(home).indexOf(r.name) !== -1) table = home;
      else { try { table = model.findColumn(r.name); } catch (e) { table = null; } }
      if (!table) return;
      next = next.split('[' + r.name + ']').join(daxQuoteTable(table) + '[' + r.name + ']');
      changed++;
    });
    if (changed && next !== expression) {
      out.push({
        label: changed === 1 ? 'Say which table the column is from' : 'Say which table each column is from',
        expression: next,
        why: 'An unqualified name breaks the day somebody adds a column with the same name to another table.',
      });
    }
  }

  return out;
}

// SUM(T[a]) * SUM(T[b]) where both columns are on the SAME table — the only
// case where rewriting to SUMX is unambiguously right.
function daxFindSumTimesSum(ast) {
  let found = null;
  (function walk(node) {
    if (found || !node || typeof node !== 'object') return;
    if (node.kind === 'binary' && node.op === '*') {
      const l = daxSimpleSum(node.left);
      const r = daxSimpleSum(node.right);
      if (l && r && l.table && l.table === r.table) {
        found = { table: l.table, left: l.column, right: r.column, node };
        return;
      }
    }
    Object.keys(node).forEach(k => {
      const v = node[k];
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === 'object' && v.kind) walk(v);
    });
  })(ast);
  return found;
}

function daxSimpleSum(node) {
  if (!node || node.kind !== 'call' || node.name !== 'SUM') return null;
  const arg = node.args && node.args[0];
  if (!arg || arg.kind !== 'ref' || !arg.table) return null;
  return { table: arg.table, column: arg.name };
}

// The parser does not record source spans, so the source text for a node is
// recovered by re-printing it. Printing is exact for the shapes these
// rewrites touch, and returns null for anything it cannot reproduce — which
// means a rewrite is skipped rather than corrupting the formula.
function daxSourceOf(expression, node) {
  const printed = daxPrint(node);
  if (printed && expression.indexOf(printed) !== -1) return printed;
  return printed;
}

function daxSliceSource(expression, found) {
  const printed = daxPrint(found.node);
  return printed && expression.indexOf(printed) !== -1 ? printed : null;
}

function daxPrint(node) {
  if (!node) return null;
  switch (node.kind) {
    case 'number': return String(node.value);
    case 'string': return '"' + String(node.value).replace(/"/g, '""') + '"';
    case 'boolean': return node.value ? 'TRUE()' : 'FALSE()';
    case 'ref': return (node.table ? daxQuoteTable(node.table) : '') + '[' + node.name + ']';
    case 'tableref': return daxQuoteTable(node.table);
    case 'negate': { const o = daxPrint(node.operand); return o == null ? null : '-' + o; }
    case 'not': { const o = daxPrint(node.operand); return o == null ? null : 'NOT ' + o; }
    case 'binary': {
      const l = daxPrint(node.left), r = daxPrint(node.right);
      if (l == null || r == null) return null;
      return l + ' ' + node.op + ' ' + r;
    }
    case 'call': {
      const args = (node.args || []).map(daxPrint);
      if (args.some(a => a == null)) return null;
      return node.name + '(' + args.join(', ') + ')';
    }
    default: return null;
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { daxDistance, daxNearest, daxPrint };
}
