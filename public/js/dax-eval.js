/* ============================================================================
   DAX — evaluation
   ============================================================================
   The formula syntax is the easy half of DAX. This file is the other half:
   evaluation context, which is what makes a measure return a different number
   in every cell of a matrix while never mentioning any of it.

   THE TWO CONTEXTS

   • FILTER CONTEXT — the set of rows currently visible. It arrives from the
     visual (this row's category, this column's year), from slicers and page
     filters, and from CALCULATE. Every aggregation reads it.

   • ROW CONTEXT — a single row, established by an iterator (SUMX and friends)
     and by a calculated column. A bare column reference resolves against it.
     A row context does NOT filter anything by itself, which is the single
     most misunderstood thing about the language.

   Filter context is represented as a map of table -> Set of row indices that
   are still visible. `undefined` for a table means "unfiltered", which is
   different from an empty Set, meaning "filtered down to nothing".

   FILTERS PROPAGATE ALONG RELATIONSHIPS

   Filtering Products to "Bikes" has to reach Sales, or `SUM(Sales[Amount])`
   in a matrix sliced by category returns the same grand total in every row.
   Propagation follows the relationship graph from the ONE side to the MANY
   side by default; the reverse only when a relationship is marked
   bidirectional. That direction rule is the whole reason a star schema
   behaves the way people expect.

   CONTEXT TRANSITION

   Referencing a measure from inside a row context converts that row into a
   filter context. It is why `SUMX(Products, [Total Sales])` gives per-product
   totals rather than the grand total repeated. CALCULATE performs the same
   transition. This is implemented in `applyContextTransition`.

   WHAT IS DELIBERATELY NOT HERE

   Time intelligence (TOTALYTD, SAMEPERIODLASTYEAR, DATEADD) needs a marked
   date table, which this model does not yet have a concept of. Adding those
   functions without one would produce answers that look right and are not.
   ========================================================================== */
(function (global) {
  'use strict';

  const Parse = (typeof require === 'function' && typeof module !== 'undefined')
    ? require('./dax-parse.js')
    : global.DaxParse;

  // ── BLANK ─────────────────────────────────────────────────────────────────
  // DAX's BLANK is not null and not zero: it is absorbing in some operations
  // and treated as zero in others. Representing it as its own singleton keeps
  // those rules in one place instead of scattering `== null` checks.
  const BLANK = Object.freeze({ __dax_blank: true });
  const isBlank = v => v === BLANK || v === null || v === undefined || v === '';

  function num(v) {
    if (isBlank(v)) return 0;
    if (typeof v === 'boolean') return v ? 1 : 0;
    if (v instanceof Date) return v.getTime();
    const n = Number(v);
    return isNaN(n) ? 0 : n;
  }
  function isNumeric(v) {
    if (isBlank(v) || typeof v === 'boolean') return false;
    return !isNaN(Number(v));
  }
  function text(v) {
    if (isBlank(v)) return '';
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    return String(v);
  }
  function truthy(v) {
    if (isBlank(v)) return false;
    if (typeof v === 'boolean') return v;
    return num(v) !== 0;
  }

  function daxError(message) {
    const e = new Error(message);
    e.daxRuntime = true;
    return e;
  }

  // ── The model ─────────────────────────────────────────────────────────────
  /**
   * new DaxModel({
   *   tables: { Sales: [ {...}, ... ], Products: [ ... ] },
   *   relationships: [
   *     { fromTable:'Sales', fromColumn:'ProductID',      // the MANY side
   *       toTable:'Products', toColumn:'ProductID',       // the ONE side
   *       bidirectional:false, active:true }
   *   ],
   *   measures: { 'Total Sales': 'SUM(Sales[Amount])' }
   * })
   */
  function DaxModel(spec) {
    this.tables = {};
    Object.keys(spec.tables || {}).forEach(name => {
      this.tables[name] = spec.tables[name] || [];
    });
    this.relationships = (spec.relationships || []).filter(r => r.active !== false);
    this.measures = Object.assign({}, spec.measures || {});
    // Column names known independently of the rows. A table whose data has
    // not been fetched yet still has a schema, and the measure editor must be
    // able to validate a formula against it — otherwise every formula reads
    // as "unknown column" until somebody happens to open that table.
    this.columns = Object.assign({}, spec.columns || {});
    // measure name -> the table it belongs to, so an unqualified column
    // inside it resolves there however deeply it is referenced from.
    this.measureHome = Object.assign({}, spec.measureHome || {});
    this._measureAst = {};
    this._colIndex = {};      // "Table|Column" -> Map(value -> rowIndex[])
    this._evaluating = [];    // measure names on the stack, for cycle detection
  }

  DaxModel.prototype.hasTable = function (name) {
    return Object.prototype.hasOwnProperty.call(this.tables, name)
      || Object.prototype.hasOwnProperty.call(this.columns, name);
  };

  DaxModel.prototype.tableNamed = function (name) {
    if (!Object.prototype.hasOwnProperty.call(this.tables, name)) {
      if (Object.prototype.hasOwnProperty.call(this.columns, name)) return [];
      throw daxError('There is no table called "' + name + '"');
    }
    return this.tables[name];
  };

  // The column names of a table, from the rows when they are loaded and from
  // the declared schema when they are not.
  DaxModel.prototype.columnsOf = function (name) {
    const rows = this.tables[name];
    if (rows && rows.length) return Object.keys(rows[0]);
    return this.columns[name] || [];
  };

  // Finds the table a bare [Column] belongs to. Ambiguity is an error rather
  // than a guess: two tables with an Amount column and a silent pick is how a
  // report ends up confidently wrong.
  DaxModel.prototype.findColumn = function (columnName) {
    const all = new Set(Object.keys(this.tables).concat(Object.keys(this.columns)));
    const hits = [...all].filter(t => this.columnsOf(t).indexOf(columnName) !== -1);
    if (hits.length === 1) return hits[0];
    if (hits.length === 0) return null;
    throw daxError('"' + columnName + '" exists in more than one table (' + hits.join(', ')
      + '). Qualify it, for example ' + hits[0] + '[' + columnName + '].');
  };

  DaxModel.prototype.columnValues = function (table, column) {
    const key = table + '|' + column;
    if (!this._colIndex[key]) {
      const map = new Map();
      this.tableNamed(table).forEach((row, i) => {
        const v = row[column];
        const k = keyOf(v);
        if (!map.has(k)) map.set(k, []);
        map.get(k).push(i);
      });
      this._colIndex[key] = map;
    }
    return this._colIndex[key];
  };

  function keyOf(v) {
    if (isBlank(v)) return 'blank';
    if (v instanceof Date) return 'd:' + v.getTime();
    return typeof v + ':' + String(v);
  }

  // ── Filter context ────────────────────────────────────────────────────────
  function FilterContext(filters) {
    this.filters = filters || {};        // table -> Set<rowIndex> | undefined
  }

  FilterContext.prototype.clone = function () {
    return new FilterContext(Object.assign({}, this.filters));
  };

  FilterContext.prototype.withTable = function (table, rowSet) {
    const next = this.clone();
    next.filters[table] = rowSet;
    return next;
  };

  // Intersecting rather than replacing is what makes filters cumulative: a
  // page filter and a visual filter both apply, they do not compete.
  FilterContext.prototype.intersectTable = function (table, rowSet) {
    const existing = this.filters[table];
    if (!existing) return this.withTable(table, rowSet);
    const merged = new Set();
    rowSet.forEach(i => { if (existing.has(i)) merged.add(i); });
    return this.withTable(table, merged);
  };

  // ── Relationship propagation ──────────────────────────────────────────────
  // The visible rows of a table: its own filter, narrowed by every other
  // filtered table that can reach it through the relationship graph.
  DaxModel.prototype.visibleRows = function (table, fc) {
    const rows = this.tableNamed(table);
    let visible = fc.filters[table] ? new Set(fc.filters[table]) : null;

    Object.keys(fc.filters).forEach(source => {
      if (source === table) return;
      const sourceSet = fc.filters[source];
      if (!sourceSet) return;
      const propagated = this.propagate(source, sourceSet, table);
      if (propagated === null) return;          // no path — cannot narrow
      if (visible === null) visible = propagated;
      else {
        const merged = new Set();
        propagated.forEach(i => { if (visible.has(i)) merged.add(i); });
        visible = merged;
      }
    });

    if (visible === null) return rows.map((_, i) => i);
    return [...visible].sort((a, b) => a - b);
  };

  // Walks the relationship path, carrying a set of row indices from one table
  // to the next by matching key values. Returns null when no usable path
  // exists — which must not be read as "filtered to nothing".
  DaxModel.prototype.propagate = function (fromTable, fromRows, toTable) {
    const path = this.relationshipPath(fromTable, toTable);
    if (!path) return null;

    let currentTable = fromTable;
    let currentRows = fromRows;

    for (const step of path) {
      const rel = step.rel;
      const forward = step.forward;   // true: walking from fromTable to toTable of the relationship
      const srcCol = forward ? rel.fromColumn : rel.toColumn;
      const dstCol = forward ? rel.toColumn : rel.fromColumn;
      const dstTable = forward ? rel.toTable : rel.fromTable;

      const srcRows = this.tableNamed(currentTable);
      const keys = new Set();
      currentRows.forEach(i => { keys.add(keyOf(srcRows[i][srcCol])); });

      const dstIndex = this.columnValues(dstTable, dstCol);
      const next = new Set();
      keys.forEach(k => {
        const hits = dstIndex.get(k);
        if (hits) hits.forEach(i => next.add(i));
      });

      currentTable = dstTable;
      currentRows = next;
    }
    return currentRows;
  };

  // Shortest path, honouring cross-filter direction. A relationship filters
  // from its ONE side (toTable) to its MANY side (fromTable) always, and the
  // other way only when it is marked bidirectional.
  DaxModel.prototype.relationshipPath = function (from, to) {
    if (from === to) return [];
    const cacheKey = from + '>' + to;
    this._pathCache = this._pathCache || {};
    if (Object.prototype.hasOwnProperty.call(this._pathCache, cacheKey)) {
      return this._pathCache[cacheKey];
    }

    const edgesFrom = table => {
      const out = [];
      this.relationships.forEach(rel => {
        // Standing on the ONE side: filters always flow to the MANY side.
        if (rel.toTable === table) out.push({ to: rel.fromTable, rel, forward: false });
        // Standing on the MANY side: only with bidirectional cross-filtering.
        if (rel.fromTable === table && rel.bidirectional) out.push({ to: rel.toTable, rel, forward: true });
      });
      return out;
    };

    const seen = new Set([from]);
    const queue = [[from, []]];
    let result = null;
    while (queue.length) {
      const [node, steps] = queue.shift();
      for (const edge of edgesFrom(node)) {
        if (seen.has(edge.to)) continue;
        const next = steps.concat([edge]);
        if (edge.to === to) { result = next; queue.length = 0; break; }
        seen.add(edge.to);
        queue.push([edge.to, next]);
      }
    }
    this._pathCache[cacheKey] = result;
    return result;
  };

  // ── Evaluation ────────────────────────────────────────────────────────────
  // A row context is uniform whatever produced it:
  //
  //   { table, index, row, owners }
  //
  //   table   the base table this row came from, or null for a derived row
  //   index   its index in that base table, or null when there isn't one
  //           (a row of VALUES() is a distinct value, not one source row)
  //   row     the object to actually read column values out of
  //   owners  column name -> owning table, for derived rows; null means
  //           every column belongs to `table`
  //
  // Carrying `row` on every context is what lets a derived table — VALUES,
  // DISTINCT, a table constructor — be iterated at all. The first attempt
  // tried to special-case those and could not resolve a column reference
  // inside the iterator.
  function Ctx(model, fc, rowContexts) {
    this.model = model;
    this.fc = fc || new FilterContext();
    this.rows = rowContexts || [];      // innermost last
  }
  Ctx.prototype.withRowCtx = function (rc) {
    const next = new Ctx(this.model, this.fc, this.rows.concat([rc]));
    next.homeTable = this.homeTable;
    return next;
  };
  Ctx.prototype.withRow = function (table, index) {
    const rows = this.model.tableNamed(table);
    return this.withRowCtx({ table, index, row: rows[index], owners: null });
  };
  Ctx.prototype.withFilter = function (fc) {
    const next = new Ctx(this.model, fc, this.rows);
    next.homeTable = this.homeTable;
    return next;
  };
  Ctx.prototype.innerRow = function (table) {
    for (let i = this.rows.length - 1; i >= 0; i--) {
      if (!table || this.rows[i].table === table) return this.rows[i];
    }
    return null;
  };
  // The innermost row context that can actually supply this column.
  Ctx.prototype.rowFor = function (table, column) {
    for (let i = this.rows.length - 1; i >= 0; i--) {
      const rc = this.rows[i];
      if (!rc.row || !Object.prototype.hasOwnProperty.call(rc.row, column)) continue;
      const owner = rc.owners ? rc.owners[column] : rc.table;
      if (table && owner && owner !== table) continue;
      if (table && !owner) continue;
      return rc;
    }
    return null;
  };

  DaxModel.prototype.astFor = function (expression) {
    if (!this._astCache) this._astCache = {};
    if (!this._astCache[expression]) this._astCache[expression] = Parse.parse(expression);
    return this._astCache[expression];
  };

  /**
   * Evaluate an expression.
   *   model.evaluate('SUM(Sales[Amount])', { filters: { Products: ['Bikes'] } })
   * `filterSpec.filters` is the friendly form: table -> column -> values, or
   * column -> values when the column name is unambiguous.
   */
  DaxModel.prototype.evaluate = function (expression, options) {
    const opts = options || {};
    const fc = this.buildFilterContext(opts.filters);
    const ctx = new Ctx(this, fc, []);
    ctx.homeTable = opts.homeTable || null;
    const ast = typeof expression === 'string' ? this.astFor(expression) : expression;
    const value = evalNode(ast, ctx);
    return isBlank(value) ? BLANK : value;
  };

  /**
   * A CALCULATED COLUMN: the expression evaluated once per row of `table`,
   * in a ROW CONTEXT and with no filter context.
   *
   * That combination is the whole definition, and both halves matter:
   *
   *   • the row context is why `Sales[Qty] * Sales[Price]` is legal here and
   *     an error in a measure — there is a current row to read;
   *   • the absence of a filter context is why `SUM(Sales[Amount])` inside a
   *     calculated column gives the SAME grand total on every row rather than
   *     something per-row. That surprises people, and it is correct: nothing
   *     has filtered anything. It is also why `Amount / SUM(Sales[Amount])`
   *     is the idiomatic "share of total" calculated column.
   */
  DaxModel.prototype.evaluateColumn = function (table, expression, options) {
    if (!this.hasTable(table)) throw daxError('There is no table called "' + table + '"');
    const rows = this.tableNamed(table);
    const ast = typeof expression === 'string' ? this.astFor(expression) : expression;
    const opts = options || {};
    const base = new Ctx(this, new FilterContext(), []);
    base.homeTable = table;

    const out = new Array(rows.length);
    for (let i = 0; i < rows.length; i++) {
      const ctx = base.withRowCtx({ table, index: i, row: rows[i], owners: null });
      ctx.homeTable = table;
      const v = evalNode(ast, ctx);
      out[i] = isBlank(v) ? null : v;
      if (opts.limit && i + 1 >= opts.limit) { out.length = i + 1; break; }
    }
    return out;
  };

  // Turns the caller's plain description of "what is filtered" into row sets.
  // Accepts { 'Products[Category]': ['Bikes'] } and { Category: ['Bikes'] }.
  DaxModel.prototype.buildFilterContext = function (spec) {
    let fc = new FilterContext();
    if (!spec) return fc;

    Object.keys(spec).forEach(key => {
      let values = spec[key];
      if (values === undefined || values === null) return;
      if (!Array.isArray(values) && !(values instanceof Set)) values = [values];
      const list = [...values];

      let table = null, column = null;
      const m = /^(.+?)\[(.+)\]$/.exec(key);
      if (m) {
        table = m[1];
        if (table[0] === "'" && table[table.length - 1] === "'") {
          table = table.slice(1, -1).replace(/''/g, "'");
        }
        column = m[2];
      }
      else { column = key; table = this.findColumn(column); }
      if (!table || !this.hasTable(table)) return;

      const index = this.columnValues(table, column);
      const set = new Set();
      list.forEach(v => {
        const hits = index.get(keyOf(v));
        if (hits) hits.forEach(i => set.add(i));
        // A filter value the data does not contain narrows to nothing rather
        // than being ignored, which is what makes an empty visual empty.
      });
      fc = fc.intersectTable(table, set);
    });
    return fc;
  };

  // ── Node evaluation ───────────────────────────────────────────────────────
  function evalNode(node, ctx) {
    switch (node.kind) {
      case 'number': return node.value;
      case 'string': return node.value;
      case 'boolean': return node.value;
      case 'negate': return -num(evalNode(node.operand, ctx));
      case 'not': return !truthy(evalNode(node.operand, ctx));
      case 'binary': return evalBinary(node, ctx);
      case 'in': return evalIn(node, ctx);
      case 'ref': return evalRef(node, ctx);
      case 'call': return callFunction(node, ctx);
      case 'tableref': throw daxError('"' + node.table + '" is a table; a value was expected here.');
      case 'set': return node.items.map(i => evalNode(i, ctx));
      default: throw daxError('Cannot evaluate ' + node.kind);
    }
  }

  function evalBinary(node, ctx) {
    const op = node.op;

    if (op === '&&') return truthy(evalNode(node.left, ctx)) && truthy(evalNode(node.right, ctx));
    if (op === '||') return truthy(evalNode(node.left, ctx)) || truthy(evalNode(node.right, ctx));

    const l = evalNode(node.left, ctx);
    const r = evalNode(node.right, ctx);

    if (op === '&') return text(l) + text(r);

    if (op === '=' || op === '<>') {
      const eq = compareEqual(l, r);
      return op === '=' ? eq : !eq;
    }
    if (op === '<' || op === '>' || op === '<=' || op === '>=') {
      const c = compareOrder(l, r);
      if (op === '<') return c < 0;
      if (op === '>') return c > 0;
      if (op === '<=') return c <= 0;
      return c >= 0;
    }

    // Arithmetic. Division is the one that needs care: DAX returns an error
    // for x/0 and BLANK for BLANK/BLANK, which is exactly why DIVIDE exists.
    const a = num(l), b = num(r);
    switch (op) {
      case '+': return a + b;
      case '-': return a - b;
      case '*': return a * b;
      case '/':
        if (b === 0) {
          if (isBlank(l) && isBlank(r)) return BLANK;
          throw daxError('Cannot divide by zero. Use DIVIDE(numerator, denominator, alternate) to handle this.');
        }
        return a / b;
      case '^': return Math.pow(a, b);
      default: throw daxError('Unknown operator ' + op);
    }
  }

  function compareEqual(l, r) {
    if (isBlank(l) && isBlank(r)) return true;
    if (isBlank(l) || isBlank(r)) {
      // BLANK equals zero and empty text in DAX's comparison semantics.
      const other = isBlank(l) ? r : l;
      return other === 0 || other === '' || other === false;
    }
    if (typeof l === 'boolean' || typeof r === 'boolean') return truthy(l) === truthy(r);
    if (isNumeric(l) && isNumeric(r)) return num(l) === num(r);
    return text(l) === text(r);
  }

  function compareOrder(l, r) {
    if (isNumeric(l) && isNumeric(r)) {
      const a = num(l), b = num(r);
      return a < b ? -1 : a > b ? 1 : 0;
    }
    const a = text(l), b = text(r);
    return a < b ? -1 : a > b ? 1 : 0;
  }

  function evalIn(node, ctx) {
    const v = evalNode(node.value, ctx);
    const set = node.set;
    if (set.kind === 'set') {
      return set.items.some(item => compareEqual(v, evalNode(item, ctx)));
    }
    const table = evalTable(set.expr || set, ctx);
    // A single-column table, which is what VALUES and DISTINCT return.
    const col = table.columns[0];
    return table.rows.some(row => compareEqual(v, row[col]));
  }

  // A reference is a column, or a measure, and which one depends on context.
  function evalRef(node, ctx) {
    const model = ctx.model;

    // Unqualified, and the name is a measure: measures win, as in the product.
    if (!node.table && Object.prototype.hasOwnProperty.call(model.measures, node.name)) {
      return evalMeasure(node.name, ctx);
    }

    if (node.table && !model.hasTable(node.table)) {
      throw daxError('There is no table called "' + node.table + '"');
    }

    // Innermost row context that carries this column wins. Walking outwards
    // is what makes a nested iterator work: the inner SUMX over Sales does
    // not hide the outer row of Products.
    const rc = ctx.rowFor(node.table, node.name);
    if (rc) {
      const value = rc.row[node.name];
      return isBlank(value) ? BLANK : value;
    }

    let table = node.table;
    if (!table) {
      // The home table wins over a model-wide search. A measure or calculated
      // column belongs to a table, and an unqualified name in it means that
      // table's column — which is also what makes an otherwise-ambiguous name
      // usable rather than an error.
      if (ctx.homeTable && hasColumn(model, ctx.homeTable, node.name)) table = ctx.homeTable;
      else table = model.findColumn(node.name);
      if (!table) {
        throw daxError('"' + node.name + '" is not a measure, and no table in the model has a column with that name.');
      }
    }
    if (!hasColumn(model, table, node.name)) {
      throw daxError('"' + table + '" has no column called "' + node.name + '".');
    }
    throw daxError('A single value for column "' + table + '[' + node.name + ']" cannot be determined. '
      + 'Wrap it in an aggregation such as SUM or MAX, or use it inside an iterator like SUMX.');
  }

  function hasColumn(model, table, column) {
    return model.columnsOf(table).indexOf(column) !== -1;
  }

  // ── Context transition ────────────────────────────────────────────────────
  // Referencing a measure inside a row context turns that row into a filter.
  // Without this, SUMX(Products, [Total Sales]) repeats the grand total once
  // per product instead of giving each product its own.
  function applyContextTransition(ctx) {
    if (!ctx.rows.length) return ctx.fc;
    let fc = ctx.fc;
    ctx.rows.forEach(rc => {
      // A row of a base table transitions to that single row.
      if (rc.table && rc.index != null) {
        fc = fc.intersectTable(rc.table, new Set([rc.index]));
        return;
      }
      // A row of a derived table — a distinct value out of VALUES, say — has
      // no single source row, so it transitions to every row matching the
      // values it carries. SUMX(VALUES(Products[Category]), [Total Sales])
      // is the common shape, and it has to give a per-category total.
      if (!rc.owners || !rc.row) return;
      Object.keys(rc.row).forEach(col => {
        const owner = rc.owners[col];
        if (!owner || !ctx.model.hasTable(owner)) return;
        const hits = ctx.model.columnValues(owner, col).get(keyOf(rc.row[col]));
        fc = fc.intersectTable(owner, new Set(hits || []));
      });
    });
    return fc;
  }

  function evalMeasure(name, ctx) {
    const model = ctx.model;
    if (model._evaluating.indexOf(name) !== -1) {
      throw daxError('Measure "' + name + '" refers to itself, directly or through '
        + model._evaluating.join(' → ') + '.');
    }
    const fc = applyContextTransition(ctx);
    const inner = new Ctx(model, fc, []);      // a measure never sees a row context
    inner.homeTable = model.measureHome ? (model.measureHome[name] || ctx.homeTable) : ctx.homeTable;
    model._evaluating.push(name);
    try {
      const def = model.measures[name];
      const ast = typeof def === 'string' ? model.astFor(def) : def;
      return evalNode(ast, inner);
    } finally {
      model._evaluating.pop();
    }
  }

  // ── Tables ────────────────────────────────────────────────────────────────
  // A table value is { name, columns, rows, indices } — `indices` keeps the
  // link back to the base table so a row context can still resolve columns
  // that the projection did not carry.
  function makeTable(name, columns, rows, indices, owners) {
    return { name, columns, rows, indices: indices || null, owners: owners || null };
  }

  function baseTable(model, name, fc) {
    const indices = model.visibleRows(name, fc);
    const all = model.tableNamed(name);
    return makeTable(name, all.length ? Object.keys(all[0]) : [], indices.map(i => all[i]), indices);
  }

  function evalTable(node, ctx) {
    if (node.kind === 'tableref') {
      const name = node.table;
      if (!ctx.model.hasTable(name)) throw daxError('There is no table called "' + name + '"');
      return baseTable(ctx.model, name, ctx.fc);
    }
    if (node.kind === 'call') {
      const fn = TABLE_FUNCTIONS[node.name];
      if (fn) return fn(node.args, ctx, node);
      throw daxError(node.name + '() does not return a table.');
    }
    if (node.kind === 'set') {
      const rows = node.items.map(item => ({ Value: evalNode(item, ctx) }));
      return makeTable(null, ['Value'], rows, null);
    }
    throw daxError('A table was expected here.');
  }

  // Iterating a table establishes a row context per row. When the table is
  // still anchored to a base table (FILTER over a real table keeps its
  // indices) the context carries the base row, so RELATED and context
  // transition still work. A derived table carries its own projected row and
  // an ownership map instead.
  function iterate(table, ctx, fn) {
    const out = [];
    table.rows.forEach((row, n) => {
      const rc = {
        table: table.name || null,
        index: table.indices ? table.indices[n] : null,
        row,
        owners: table.owners || null,
      };
      out.push(fn(row, ctx.withRowCtx(rc), n));
    });
    return out;
  }

  // ── Function library ──────────────────────────────────────────────────────
  const FUNCTIONS = {};
  const TABLE_FUNCTIONS = {};

  const argCount = (node, min, max) => {
    const n = node.args.length;
    if (n < min || (max != null && n > max)) {
      throw daxError(node.name + '() takes ' +
        (max == null ? 'at least ' + min : min === max ? min : min + ' to ' + max) +
        ' argument' + (min === 1 && max === 1 ? '' : 's') + ', but got ' + n + '.');
    }
  };

  // ── Aggregators ───────────────────────────────────────────────────────────
  // Each reads the filter context, so the same measure gives a different
  // answer in every cell without saying so.
  function columnValuesInContext(node, ctx, fnName) {
    if (node.kind !== 'ref') {
      throw daxError(fnName + '() takes a single column, for example ' + fnName + '(Sales[Amount]).');
    }
    const model = ctx.model;
    let table = node.table;
    if (!table) {
      const rowCtx = ctx.innerRow(null);
      if (rowCtx && rowCtx.table && hasColumn(model, rowCtx.table, node.name)) table = rowCtx.table;
      else if (ctx.homeTable && hasColumn(model, ctx.homeTable, node.name)) table = ctx.homeTable;
      else table = model.findColumn(node.name);
    }
    if (!table) throw daxError('No table in the model has a column called "' + node.name + '".');
    if (!hasColumn(model, table, node.name)) {
      throw daxError('"' + table + '" has no column called "' + node.name + '".');
    }
    const rows = model.tableNamed(table);
    return model.visibleRows(table, ctx.fc).map(i => rows[i][node.name]);
  }

  const simpleAgg = (name, reduce, opts) => {
    FUNCTIONS[name] = (args, ctx, node) => {
      argCount(node, 1, 1);
      const raw = columnValuesInContext(args[0], ctx, name);
      const values = (opts && opts.keepBlanks) ? raw : raw.filter(v => !isBlank(v));
      if (!values.length) return (opts && opts.emptyValue !== undefined) ? opts.emptyValue : BLANK;
      return reduce(values);
    };
  };

  simpleAgg('SUM', vs => vs.reduce((a, v) => a + num(v), 0), { emptyValue: BLANK });
  simpleAgg('AVERAGE', vs => {
    const n = vs.filter(isNumeric);
    return n.length ? n.reduce((a, v) => a + num(v), 0) / n.length : BLANK;
  });
  simpleAgg('MIN', vs => vs.reduce((a, v) => (compareOrder(v, a) < 0 ? v : a)));
  simpleAgg('MAX', vs => vs.reduce((a, v) => (compareOrder(v, a) > 0 ? v : a)));
  simpleAgg('COUNT', vs => vs.filter(v => !isBlank(v)).length, { emptyValue: BLANK });
  simpleAgg('COUNTA', vs => vs.filter(v => !isBlank(v)).length, { emptyValue: BLANK });
  simpleAgg('DISTINCTCOUNT', vs => new Set(vs.map(keyOf)).size, { emptyValue: BLANK });
  simpleAgg('COUNTBLANK', vs => vs.filter(isBlank).length, { keepBlanks: true, emptyValue: 0 });

  FUNCTIONS.COUNTROWS = (args, ctx, node) => {
    argCount(node, 0, 1);
    if (!args.length) {
      const rowCtx = ctx.innerRow(null);
      if (!rowCtx) throw daxError('COUNTROWS() needs a table argument here.');
      return 1;
    }
    const t = evalTable(args[0], ctx);
    return t.rows.length;
  };

  // ── Iterators ─────────────────────────────────────────────────────────────
  // The reason SUMX exists: it multiplies per row and then sums, which
  // SUM(Qty) * SUM(Price) does not do and is the most common way a naive
  // measure engine gets a wrong number.
  const iterator = (name, finish) => {
    FUNCTIONS[name] = (args, ctx, node) => {
      argCount(node, 2, 2);
      const table = evalTable(args[0], ctx);
      const values = [];
      iterate(table, ctx, (row, inner) => {
        values.push(evalNode(args[1], inner));
      });
      return finish(values);
    };
  };

  iterator('SUMX', vs => {
    const n = vs.filter(v => !isBlank(v));
    return n.length ? n.reduce((a, v) => a + num(v), 0) : BLANK;
  });
  iterator('AVERAGEX', vs => {
    const n = vs.filter(isNumeric);
    return n.length ? n.reduce((a, v) => a + num(v), 0) / n.length : BLANK;
  });
  iterator('MINX', vs => {
    const n = vs.filter(v => !isBlank(v));
    return n.length ? n.reduce((a, v) => (compareOrder(v, a) < 0 ? v : a)) : BLANK;
  });
  iterator('MAXX', vs => {
    const n = vs.filter(v => !isBlank(v));
    return n.length ? n.reduce((a, v) => (compareOrder(v, a) > 0 ? v : a)) : BLANK;
  });
  iterator('COUNTX', vs => {
    const n = vs.filter(v => !isBlank(v));
    return n.length ? n.length : BLANK;
  });
  iterator('CONCATENATEX', vs => vs.filter(v => !isBlank(v)).map(text).join(', '));

  // ── CALCULATE ─────────────────────────────────────────────────────────────
  // The function that matters most. It evaluates its first argument in a
  // filter context modified by the rest, and performs context transition if a
  // row context is in force.
  FUNCTIONS.CALCULATE = (args, ctx, node) => {
    argCount(node, 1, null);
    let fc = applyContextTransition(ctx);
    const base = new Ctx(ctx.model, fc, []);
    base.homeTable = ctx.homeTable;

    for (let i = 1; i < args.length; i++) {
      fc = applyCalculateFilter(args[i], base.withFilter(fc), fc);
    }
    const inner = new Ctx(ctx.model, fc, []);
    inner.homeTable = ctx.homeTable;
    return evalNode(args[0], inner);
  };

  FUNCTIONS.CALCULATETABLE = (args, ctx, node) => {
    argCount(node, 1, null);
    let fc = applyContextTransition(ctx);
    const base = new Ctx(ctx.model, fc, []);
    for (let i = 1; i < args.length; i++) {
      fc = applyCalculateFilter(args[i], base.withFilter(fc), fc);
    }
    return evalTable(args[0], new Ctx(ctx.model, fc, []));
  };
  TABLE_FUNCTIONS.CALCULATETABLE = FUNCTIONS.CALCULATETABLE;

  // A CALCULATE filter argument is one of three things, and they behave
  // differently. Treating them the same is a common source of wrong answers.
  function applyCalculateFilter(arg, ctx, fc) {
    // 1. A remove-filters modifier: ALL / ALLEXCEPT.
    if (arg.kind === 'call' && (arg.name === 'ALL' || arg.name === 'ALLEXCEPT' || arg.name === 'REMOVEFILTERS')) {
      return applyRemoveFilters(arg, ctx, fc);
    }

    // 2. A boolean predicate over one column: Products[Category] = "Bikes".
    //    This REPLACES any existing filter on that column's table for that
    //    column, which is what makes CALCULATE override the visual.
    const simple = asSimplePredicate(arg);
    if (simple) {
      const model = ctx.model;
      let table = simple.table;
      if (!table) table = model.findColumn(simple.column);
      if (!table) throw daxError('No table in the model has a column called "' + simple.column + '".');
      const rows = model.tableNamed(table);
      const keep = new Set();
      rows.forEach((row, i) => {
        const inner = new Ctx(model, fc, [{ table, index: i, row, owners: null }]);
        if (truthy(evalNode(arg, inner))) keep.add(i);
      });
      return fc.withTable(table, keep);
    }

    // 3. A table expression: FILTER(...), VALUES(...), a table reference.
    const t = evalTable(arg, ctx);
    if (t.name && t.indices) return fc.withTable(t.name, new Set(t.indices));

    // A derived one-column table — VALUES(Products[Category]) — filters that
    // column's table to the values it contains. Refusing this would rule out
    // one of the more common CALCULATE idioms.
    if (t.owners && t.columns.length === 1) {
      const col = t.columns[0];
      const owner = t.owners[col];
      if (owner && ctx.model.hasTable(owner)) {
        const index = ctx.model.columnValues(owner, col);
        const keep = new Set();
        t.rows.forEach(r => {
          const hits = index.get(keyOf(r[col]));
          if (hits) hits.forEach(i => keep.add(i));
        });
        return fc.withTable(owner, keep);
      }
    }
    throw daxError('A CALCULATE filter must be a predicate, a model table, or a single column of one.');
  }

  // Recognises a predicate that touches exactly one table's columns, which is
  // the shape CALCULATE's shorthand filters take.
  function asSimplePredicate(node) {
    const refs = [];
    (function walk(n) {
      if (!n || typeof n !== 'object') return;
      if (n.kind === 'ref') refs.push(n);
      if (n.kind === 'call') return;               // an aggregation is not a column predicate
      Object.keys(n).forEach(k => {
        const v = n[k];
        if (Array.isArray(v)) v.forEach(walk);
        else if (v && typeof v === 'object' && v.kind) walk(v);
      });
    })(node);
    if (!refs.length) return null;
    const tables = new Set(refs.map(r => r.table).filter(Boolean));
    if (tables.size > 1) return null;
    return { table: refs[0].table || null, column: refs[0].name };
  }

  function applyRemoveFilters(arg, ctx, fc) {
    const model = ctx.model;
    const args = arg.args;

    if (!args.length) {
      // ALL() with no argument clears everything.
      return new FilterContext();
    }

    if (arg.name === 'ALLEXCEPT') {
      const tableName = args[0].kind === 'tableref' ? args[0].table : null;
      if (!tableName) throw daxError('ALLEXCEPT() takes a table, then the columns to keep filtered.');
      const keepCols = args.slice(1).filter(a => a.kind === 'ref');
      const next = fc.clone();
      // Everything on that table goes, except filters on the named columns —
      // which are reconstructed from the rows still visible.
      const visible = model.visibleRows(tableName, fc);
      delete next.filters[tableName];
      if (keepCols.length) {
        const rows = model.tableNamed(tableName);
        const allowed = keepCols.map(c => new Set(visible.map(i => keyOf(rows[i][c.name]))));
        const keep = new Set();
        rows.forEach((row, i) => {
          if (keepCols.every((c, n) => allowed[n].has(keyOf(row[c.name])))) keep.add(i);
        });
        next.filters[tableName] = keep;
      }
      return next;
    }

    // ALL(Table) or ALL(Table[Column], ...)
    const next = fc.clone();
    args.forEach(a => {
      if (a.kind === 'tableref') { delete next.filters[a.table]; return; }
      if (a.kind === 'ref') {
        const table = a.table || model.findColumn(a.name);
        if (table) delete next.filters[table];
        return;
      }
      throw daxError(arg.name + '() takes tables or columns.');
    });
    return next;
  }

  // ── Table functions ───────────────────────────────────────────────────────
  TABLE_FUNCTIONS.FILTER = (args, ctx, node) => {
    argCount(node, 2, 2);
    const table = evalTable(args[0], ctx);
    const keptRows = [];
    const keptIdx = [];
    iterate(table, ctx, (row, inner, n) => {
      if (truthy(evalNode(args[1], inner))) {
        keptRows.push(row);
        if (table.indices) keptIdx.push(table.indices[n]);
      }
    });
    return makeTable(table.name, table.columns, keptRows, table.indices ? keptIdx : null);
  };

  TABLE_FUNCTIONS.ALL = (args, ctx, node) => {
    if (!args.length) throw daxError('ALL() needs a table or column here.');
    if (args[0].kind === 'tableref') {
      const name = args[0].table;
      const rows = ctx.model.tableNamed(name);
      return makeTable(name, rows.length ? Object.keys(rows[0]) : [], rows, rows.map((_, i) => i));
    }
    // ALL(Table[Column]) is the distinct values, ignoring filters.
    return distinctOf(args, ctx, node, true);
  };
  TABLE_FUNCTIONS.REMOVEFILTERS = TABLE_FUNCTIONS.ALL;

  // ALLEXCEPT was previously reachable only as a CALCULATE filter argument,
  // which meant it was missing from the supported-function list and failed
  // anywhere else. As a table it is the rows of the table with every filter
  // dropped except the ones on the named columns.
  TABLE_FUNCTIONS.ALLEXCEPT = (args, ctx, node) => {
    argCount(node, 2, null);
    if (args[0].kind !== 'tableref') {
      throw daxError('ALLEXCEPT() takes a table, then the columns to keep filtered.');
    }
    const name = args[0].table;
    const fc = applyRemoveFilters(node, ctx, ctx.fc);
    return baseTable(ctx.model, name, fc);
  };

  TABLE_FUNCTIONS.VALUES = (args, ctx, node) => {
    argCount(node, 1, 1);
    if (args[0].kind === 'tableref') return baseTable(ctx.model, args[0].table, ctx.fc);
    return distinctOf(args, ctx, node, false);
  };
  TABLE_FUNCTIONS.DISTINCT = TABLE_FUNCTIONS.VALUES;

  function distinctOf(args, ctx, node, ignoreFilters) {
    const ref = args[0];
    if (ref.kind !== 'ref') throw daxError(node.name + '() takes a table or a single column.');
    const model = ctx.model;
    const table = ref.table || model.findColumn(ref.name);
    if (!table) throw daxError('No table in the model has a column called "' + ref.name + '".');
    const rows = model.tableNamed(table);
    const idx = ignoreFilters ? rows.map((_, i) => i) : model.visibleRows(table, ctx.fc);
    const seen = new Map();
    idx.forEach(i => {
      const k = keyOf(rows[i][ref.name]);
      if (!seen.has(k)) seen.set(k, rows[i][ref.name]);
    });
    const out = [...seen.values()].map(v => { const o = {}; o[ref.name] = v; return o; });
    const owners = {}; owners[ref.name] = table;
    return makeTable(null, [ref.name], out, null, owners);
  }

  TABLE_FUNCTIONS.RELATEDTABLE = (args, ctx, node) => {
    argCount(node, 1, 1);
    if (args[0].kind !== 'tableref') throw daxError('RELATEDTABLE() takes a table.');
    const target = args[0].table;
    const fc = applyContextTransition(ctx);
    return baseTable(ctx.model, target, fc);
  };

  // ── RELATED ───────────────────────────────────────────────────────────────
  // Follows a relationship from the MANY side to the ONE side, in a row
  // context. The direction is the opposite of filter propagation, which is
  // exactly why RELATED and RELATEDTABLE are two different functions.
  FUNCTIONS.RELATED = (args, ctx, node) => {
    argCount(node, 1, 1);
    const ref = args[0];
    if (ref.kind !== 'ref') throw daxError('RELATED() takes a column from a related table.');
    const model = ctx.model;
    const target = ref.table || model.findColumn(ref.name);
    if (!target) throw daxError('No table in the model has a column called "' + ref.name + '".');

    const rowCtx = ctx.innerRow(null);
    if (!rowCtx) throw daxError('RELATED() only works inside a row context, such as inside SUMX or a calculated column.');
    if (rowCtx.table === target) {
      return model.tableNamed(target)[rowCtx.index][ref.name];
    }

    const path = manyToOnePath(model, rowCtx.table, target);
    if (!path) {
      throw daxError('There is no relationship from "' + rowCtx.table + '" to "' + target
        + '" on the many-to-one side. RELATEDTABLE() goes the other way.');
    }
    let table = rowCtx.table;
    let index = rowCtx.index;
    for (const step of path) {
      const row = model.tableNamed(table)[index];
      const key = keyOf(row[step.rel.fromColumn]);
      const hits = model.columnValues(step.rel.toTable, step.rel.toColumn).get(key);
      if (!hits || !hits.length) return BLANK;
      table = step.rel.toTable;
      index = hits[0];
    }
    const value = model.tableNamed(table)[index][ref.name];
    return isBlank(value) ? BLANK : value;
  };

  function manyToOnePath(model, from, to) {
    if (from === to) return [];
    const seen = new Set([from]);
    const queue = [[from, []]];
    while (queue.length) {
      const [node, steps] = queue.shift();
      for (const rel of model.relationships) {
        if (rel.fromTable !== node || seen.has(rel.toTable)) continue;
        const next = steps.concat([{ rel }]);
        if (rel.toTable === to) return next;
        seen.add(rel.toTable);
        queue.push([rel.toTable, next]);
      }
    }
    return null;
  }

  // ── Logic ─────────────────────────────────────────────────────────────────
  FUNCTIONS.IF = (args, ctx, node) => {
    argCount(node, 2, 3);
    if (truthy(evalNode(args[0], ctx))) return evalNode(args[1], ctx);
    return args.length > 2 ? evalNode(args[2], ctx) : BLANK;
  };
  FUNCTIONS.SWITCH = (args, ctx, node) => {
    argCount(node, 3, null);
    const subject = evalNode(args[0], ctx);
    let i = 1;
    for (; i + 1 < args.length; i += 2) {
      if (compareEqual(subject, evalNode(args[i], ctx))) return evalNode(args[i + 1], ctx);
    }
    return i < args.length ? evalNode(args[i], ctx) : BLANK;
  };
  FUNCTIONS.AND = (args, ctx, node) => {
    argCount(node, 2, 2);
    return truthy(evalNode(args[0], ctx)) && truthy(evalNode(args[1], ctx));
  };
  FUNCTIONS.OR = (args, ctx, node) => {
    argCount(node, 2, 2);
    return truthy(evalNode(args[0], ctx)) || truthy(evalNode(args[1], ctx));
  };
  FUNCTIONS.NOT = (args, ctx, node) => { argCount(node, 1, 1); return !truthy(evalNode(args[0], ctx)); };
  FUNCTIONS.ISBLANK = (args, ctx, node) => { argCount(node, 1, 1); return isBlank(evalNode(args[0], ctx)); };
  FUNCTIONS.ISERROR = (args, ctx, node) => {
    argCount(node, 1, 1);
    try { evalNode(args[0], ctx); return false; } catch (e) { return true; }
  };
  FUNCTIONS.IFERROR = (args, ctx, node) => {
    argCount(node, 2, 2);
    try { return evalNode(args[0], ctx); } catch (e) { return evalNode(args[1], ctx); }
  };
  FUNCTIONS.BLANK = (args, ctx, node) => { argCount(node, 0, 0); return BLANK; };
  FUNCTIONS.COALESCE = (args, ctx, node) => {
    argCount(node, 1, null);
    for (const a of args) {
      const v = evalNode(a, ctx);
      if (!isBlank(v)) return v;
    }
    return BLANK;
  };

  // DIVIDE exists precisely so x/0 does not have to be an error.
  FUNCTIONS.DIVIDE = (args, ctx, node) => {
    argCount(node, 2, 3);
    const n = evalNode(args[0], ctx);
    const d = evalNode(args[1], ctx);
    if (num(d) === 0) return args.length > 2 ? evalNode(args[2], ctx) : BLANK;
    return num(n) / num(d);
  };

  // ── Maths ─────────────────────────────────────────────────────────────────
  const math1 = (name, fn) => {
    FUNCTIONS[name] = (args, ctx, node) => {
      argCount(node, 1, 1);
      const v = evalNode(args[0], ctx);
      return isBlank(v) ? BLANK : fn(num(v));
    };
  };
  math1('ABS', Math.abs);
  math1('SQRT', Math.sqrt);
  math1('EXP', Math.exp);
  math1('LN', Math.log);
  math1('INT', Math.trunc);
  math1('SIGN', Math.sign);
  FUNCTIONS.ROUND = (args, ctx, node) => {
    argCount(node, 2, 2);
    const v = num(evalNode(args[0], ctx));
    const d = num(evalNode(args[1], ctx));
    const f = Math.pow(10, d);
    return Math.round(v * f) / f;
  };
  FUNCTIONS.ROUNDUP = (args, ctx, node) => {
    argCount(node, 2, 2);
    const f = Math.pow(10, num(evalNode(args[1], ctx)));
    return Math.ceil(num(evalNode(args[0], ctx)) * f) / f;
  };
  FUNCTIONS.ROUNDDOWN = (args, ctx, node) => {
    argCount(node, 2, 2);
    const f = Math.pow(10, num(evalNode(args[1], ctx)));
    return Math.floor(num(evalNode(args[0], ctx)) * f) / f;
  };
  FUNCTIONS.POWER = (args, ctx, node) => {
    argCount(node, 2, 2);
    return Math.pow(num(evalNode(args[0], ctx)), num(evalNode(args[1], ctx)));
  };
  FUNCTIONS.MOD = (args, ctx, node) => {
    argCount(node, 2, 2);
    const d = num(evalNode(args[1], ctx));
    if (d === 0) throw daxError('MOD() cannot take a divisor of zero.');
    return num(evalNode(args[0], ctx)) % d;
  };
  FUNCTIONS.CEILING = (args, ctx, node) => {
    argCount(node, 1, 2);
    const v = num(evalNode(args[0], ctx));
    const s = args.length > 1 ? num(evalNode(args[1], ctx)) : 1;
    return s === 0 ? 0 : Math.ceil(v / s) * s;
  };
  FUNCTIONS.FLOOR = (args, ctx, node) => {
    argCount(node, 1, 2);
    const v = num(evalNode(args[0], ctx));
    const s = args.length > 1 ? num(evalNode(args[1], ctx)) : 1;
    return s === 0 ? 0 : Math.floor(v / s) * s;
  };

  // ── Text ──────────────────────────────────────────────────────────────────
  FUNCTIONS.CONCATENATE = (args, ctx, node) => {
    argCount(node, 2, 2);
    return text(evalNode(args[0], ctx)) + text(evalNode(args[1], ctx));
  };
  FUNCTIONS.LEN = (args, ctx, node) => { argCount(node, 1, 1); return text(evalNode(args[0], ctx)).length; };
  FUNCTIONS.UPPER = (args, ctx, node) => { argCount(node, 1, 1); return text(evalNode(args[0], ctx)).toUpperCase(); };
  FUNCTIONS.LOWER = (args, ctx, node) => { argCount(node, 1, 1); return text(evalNode(args[0], ctx)).toLowerCase(); };
  FUNCTIONS.TRIM = (args, ctx, node) => { argCount(node, 1, 1); return text(evalNode(args[0], ctx)).trim(); };
  FUNCTIONS.LEFT = (args, ctx, node) => {
    argCount(node, 1, 2);
    const s = text(evalNode(args[0], ctx));
    return s.slice(0, args.length > 1 ? num(evalNode(args[1], ctx)) : 1);
  };
  FUNCTIONS.RIGHT = (args, ctx, node) => {
    argCount(node, 1, 2);
    const s = text(evalNode(args[0], ctx));
    const n = args.length > 1 ? num(evalNode(args[1], ctx)) : 1;
    return n <= 0 ? '' : s.slice(-n);
  };
  FUNCTIONS.MID = (args, ctx, node) => {
    argCount(node, 3, 3);
    const s = text(evalNode(args[0], ctx));
    const start = num(evalNode(args[1], ctx));
    return s.slice(Math.max(0, start - 1), Math.max(0, start - 1) + num(evalNode(args[2], ctx)));
  };
  FUNCTIONS.SUBSTITUTE = (args, ctx, node) => {
    argCount(node, 3, 3);
    return text(evalNode(args[0], ctx)).split(text(evalNode(args[1], ctx)))
      .join(text(evalNode(args[2], ctx)));
  };
  FUNCTIONS.VALUE = (args, ctx, node) => {
    argCount(node, 1, 1);
    const v = evalNode(args[0], ctx);
    return isBlank(v) ? BLANK : num(v);
  };

  // ── Ranking ───────────────────────────────────────────────────────────────
  FUNCTIONS.RANKX = (args, ctx, node) => {
    argCount(node, 2, 4);
    const table = evalTable(args[0], ctx);
    const order = args.length > 3 ? text(evalNode(args[3], ctx)).toUpperCase() : 'DESC';
    const values = [];
    iterate(table, ctx, (row, inner) => {
      values.push(num(evalNode(args[1], inner)));
    });
    const mine = num(evalNode(args[1], ctx));
    const better = values.filter(v => (order === 'ASC' ? v < mine : v > mine)).length;
    return better + 1;
  };

  // ── Dispatch ──────────────────────────────────────────────────────────────
  function callFunction(node, ctx) {
    const fn = FUNCTIONS[node.name];
    if (fn) return fn(node.args, ctx, node);
    if (TABLE_FUNCTIONS[node.name]) {
      throw daxError(node.name + '() returns a table. Wrap it in an aggregation, '
        + 'for example COUNTROWS(' + node.name + '(...)).');
    }
    throw daxError('There is no function called ' + node.name + '(). '
      + 'Supported functions: ' + supportedFunctions().join(', ') + '.');
  }

  function supportedFunctions() {
    return [...new Set(Object.keys(FUNCTIONS).concat(Object.keys(TABLE_FUNCTIONS)))].sort();
  }

  // ── Validation, without evaluating ────────────────────────────────────────
  // Used by the measure editor so a mistake is reported while typing rather
  // than as a broken visual later.
  /**
   * Check a formula without evaluating it.
   *
   *   options.mode      'measure' (default) or 'column'
   *   options.homeTable the table it belongs to
   *
   * The mode is not cosmetic. A bare column reference is an ERROR in a
   * measure — there is no row to read it from, and DAX says so — and is
   * completely normal in a calculated column, where the current row is
   * exactly what it means. Validating both the same way would either reject
   * every valid calculated column or accept measures that cannot run.
   */
  DaxModel.prototype.validate = function (expression, options) {
    const opts = options || {};
    const mode = opts.mode === 'column' ? 'column' : 'measure';
    const home = opts.homeTable || null;

    let ast;
    try { ast = this.astFor(expression); }
    catch (e) { return { valid: false, error: e.message, kind: 'syntax', pos: e.pos }; }

    const info = Parse.collectRefs(ast);
    const unknownFns = [...info.calls].filter(c => !FUNCTIONS[c] && !TABLE_FUNCTIONS[c]);
    if (unknownFns.length) {
      return {
        valid: false, kind: 'function', name: unknownFns[0],
        error: 'Not supported yet: ' + unknownFns.join(', ') + '(). '
          + 'Supported functions: ' + supportedFunctions().join(', ') + '.',
      };
    }

    for (const t of info.tables) {
      if (!this.hasTable(t)) {
        return { valid: false, kind: 'table', name: t,
          error: 'There is no table called "' + t + '".' };
      }
    }

    for (const ref of info.refs) {
      if (ref.table) {
        if (!hasColumn(this, ref.table, ref.name)) {
          return { valid: false, kind: 'column', name: ref.name, table: ref.table,
            error: '"' + ref.table + '" has no column called "' + ref.name + '".' };
        }
        continue;
      }
      if (Object.prototype.hasOwnProperty.call(this.measures, ref.name)) continue;
      if (home && hasColumn(this, home, ref.name)) continue;
      try {
        if (!this.findColumn(ref.name)) {
          return { valid: false, kind: 'column', name: ref.name,
            error: '"' + ref.name + '" is not a measure, and no table has a column with that name.' };
        }
      } catch (e) {
        return { valid: false, kind: 'ambiguous', name: ref.name, error: e.message };
      }
    }

    // A measure has to produce a value from an aggregation. A column
    // reference sitting outside one has no row to read, and the engine will
    // say so at render time — better to say it here, while it can be fixed.
    if (mode === 'measure') {
      const naked = nakedColumnRefs(ast, this);
      if (naked.length) {
        const r = naked[0];
        const shown = (r.table ? r.table : (home || '')) + '[' + r.name + ']';
        return {
          valid: false, kind: 'naked-column', name: r.name, table: r.table || home,
          error: 'A measure needs a single value, and "' + shown + '" is a whole column. '
            + 'Wrap it in an aggregation such as SUM, or use an iterator like SUMX.',
        };
      }
    }

    return { valid: true, mode, tables: [...info.tables], functions: [...info.calls] };
  };

  // Column references that will be evaluated with no row context around them.
  // Walking the tree rather than pattern-matching the text is what makes this
  // correct inside SUMX and FILTER, where a bare reference IS legal.
  function nakedColumnRefs(ast, model) {
    const found = [];
    (function walk(node, inRowContext) {
      if (!node || typeof node !== 'object') return;

      if (node.kind === 'ref') {
        if (inRowContext) return;
        if (!node.table && Object.prototype.hasOwnProperty.call(model.measures, node.name)) return;
        found.push(node);
        return;
      }

      if (node.kind === 'call') {
        const iterates = ITERATORS[node.name];
        node.args.forEach((arg, i) => {
          if (iterates && i >= iterates.rowContextFrom) walk(arg, true);
          else if (AGGREGATORS[node.name] && i === 0) return;   // its column argument is the point
          else walk(arg, inRowContext);
        });
        return;
      }

      Object.keys(node).forEach(k => {
        const v = node[k];
        if (Array.isArray(v)) v.forEach(x => walk(x, inRowContext));
        else if (v && typeof v === 'object' && v.kind) walk(v, inRowContext);
      });
    })(ast, false);
    return found;
  }

  // Which functions establish a row context, and from which argument on.
  const ITERATORS = {
    SUMX: { rowContextFrom: 1 }, AVERAGEX: { rowContextFrom: 1 },
    MINX: { rowContextFrom: 1 }, MAXX: { rowContextFrom: 1 },
    COUNTX: { rowContextFrom: 1 }, CONCATENATEX: { rowContextFrom: 1 },
    RANKX: { rowContextFrom: 1 }, FILTER: { rowContextFrom: 1 },
  };
  // Functions whose first argument is a column and not a value.
  const AGGREGATORS = {
    SUM: 1, AVERAGE: 1, MIN: 1, MAX: 1, COUNT: 1, COUNTA: 1,
    COUNTBLANK: 1, DISTINCTCOUNT: 1, VALUES: 1, DISTINCT: 1,
    ALL: 1, ALLEXCEPT: 1, REMOVEFILTERS: 1, RELATED: 1,
  };

  const api = {
    DaxModel, FilterContext, BLANK, isBlank,
    supportedFunctions,
    ITERATORS, AGGREGATORS,
    FUNCTIONS, TABLE_FUNCTIONS,
    _internals: { evalNode, Ctx, num, text, truthy, compareEqual, compareOrder, keyOf },
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.DaxEval = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
