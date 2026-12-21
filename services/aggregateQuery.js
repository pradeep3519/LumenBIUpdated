/* ===========================================================================
   services/aggregateQuery.js — turns a pivot request into a GROUP BY query.

   Why this exists: the volume spike showed the browser downloading 254 MB of
   fact rows to compute a 276-cell grid, and dying outright at 2M rows. The
   database can produce those 276 cells directly. See
   docs/volume-spike-findings.md.

   SECURITY — the part that matters most in this file:

   Table and column names CANNOT be passed as SQL parameters; they have to be
   part of the statement text. That makes them the injection surface. So every
   identifier is checked against the columns metadata discovery actually found
   for that table, and anything not on that list is rejected outright. We never
   escape-and-hope: an unknown column name is an error, not a quoted string.

   Filter VALUES are the opposite case — they go through mssql parameters and
   are never concatenated into the statement.

   Layered with per-user connections (services/userPools.js), this means a
   generated query runs under the requesting person's own SQL login, so their
   table permissions apply to the aggregation itself rather than only to raw
   reads.
   =========================================================================== */

const metadataStore = require('./metadataStore');

// Aggregations we will emit. A whitelist, not a sanitiser — the value lands
// in the statement text, so it must be one of these exact strings.
const AGGREGATIONS = {
  sum: c => `SUM(${c})`,
  avg: c => `AVG(CAST(${c} AS FLOAT))`,   // avoid integer division truncating
  min: c => `MIN(${c})`,
  max: c => `MAX(${c})`,
  count: () => 'COUNT(*)',
  countdistinct: c => `COUNT(DISTINCT ${c})`,
  // Non-null count for one column. Exists so an average can be pushed down
  // safely: the client asks for SUM and COUNT of the same column and forms
  // the ratio itself, which stays correct when several groups are rolled up
  // into a subtotal. An average of averages would not be.
  countcol: c => `COUNT(${c})`,
};

// Which column types we are willing to match a filter value against.
//
// Filter values arrive as the strings the browser produced with String(row[f]),
// so a pushed-down filter is only safe when SQL Server's own text rendering of
// the column is byte-for-byte the same. That holds for character types, whole
// numbers and bit. It does NOT reliably hold for dates, floats or money, where
// the two sides disagree about format and precision — so those fall back to the
// in-browser engine instead of quietly matching nothing.
const FILTERABLE_CHAR_TYPES = new Set(['char', 'nchar', 'varchar', 'nvarchar', 'text', 'ntext', 'uniqueidentifier']);
const FILTERABLE_CAST_TYPES = new Set(['int', 'bigint', 'smallint', 'tinyint', 'bit']);

function filterPredicate(column, quoted, paramNames) {
  const type = String((column && column.sqlType) || '').toLowerCase();
  if (FILTERABLE_CHAR_TYPES.has(type)) {
    return `${quoted} IN (${paramNames.join(', ')})`;
  }
  if (FILTERABLE_CAST_TYPES.has(type)) {
    // CAST, not a literal, so the value side is still a parameter.
    return `CAST(${quoted} AS NVARCHAR(64)) IN (${paramNames.join(', ')})`;
  }
  throw new Error(
    `Filter on "${column.name}" (${type || 'unknown type'}) can't be matched safely in SQL yet — `
    + 'computing this one in the browser instead.'
  );
}

// SQL Server identifiers are quoted with brackets, so a bracket inside one is
// the escape hazard. We reject rather than escape, because by this point the
// name has already been matched against real schema — a bracket here means
// something is wrong upstream, not that we should be clever.
function quoteIdent(name) {
  if (typeof name !== 'string' || !name.length || name.includes(']')) {
    throw new Error(`Refusing to build SQL with the identifier ${JSON.stringify(name)}.`);
  }
  return `[${name}]`;
}

// dbo.FundPerformance -> [dbo].[FundPerformance]
function quoteTableRef(schemaName, objectName) {
  return `${quoteIdent(schemaName || 'dbo')}.${quoteIdent(objectName)}`;
}

/**
 * Build an aggregate query.
 *
 * @param {object} table  metadata record from metadataStore.getTable()
 * @param {object} spec   { rowKeys, colKeys, measures, filters, limit }
 * @returns {{ sql: string, params: Array<{name,value}>, groupCols: string[], measureCols: string[] }}
 */
function buildAggregateQuery(table, spec) {
  if (!table || table.sourceType !== 'sql') {
    throw new Error('Server-side aggregation is only available for SQL tables.');
  }

  // The single source of truth for what is a legal identifier here.
  const known = new Set(Object.keys(table.columns || {}));
  const requireKnown = (name, what) => {
    if (!known.has(name)) {
      throw new Error(`Unknown ${what} "${name}" on ${table.tableKey}.`);
    }
    return name;
  };

  const rowKeys = (spec.rowKeys || []).map(c => requireKnown(c, 'column'));
  const colKeys = (spec.colKeys || []).map(c => requireKnown(c, 'column'));
  const measures = (spec.measures || []).map(m => {
    const agg = String(m.agg || 'sum').toLowerCase();
    if (!AGGREGATIONS[agg]) throw new Error(`Unsupported aggregation "${m.agg}".`);
    // COUNT(*) is the one aggregation that doesn't need a column.
    if (agg !== 'count') requireKnown(m.name, 'measure column');
    // The caller may name the output column itself — used when an average is
    // decomposed into SUM and COUNT and both need distinct, predictable names.
    if (m.alias !== undefined && m.alias !== null) {
      if (typeof m.alias !== 'string' || !m.alias.length || m.alias.includes(']')) {
        throw new Error(`Refusing to build SQL with the alias ${JSON.stringify(m.alias)}.`);
      }
      return { name: m.name, agg, alias: m.alias };
    }
    return { name: m.name, agg };
  });

  const groupCols = [...rowKeys, ...colKeys];
  if (!groupCols.length && !measures.length) {
    throw new Error('Nothing to aggregate — provide at least one grouping column or measure.');
  }

  const select = [];
  groupCols.forEach(c => select.push(`${quoteIdent(c)} AS ${quoteIdent(c)}`));

  // Alias collisions are a real risk: SUM(NAV) and AVG(NAV) in the same
  // request both want to be called "NAV". Suffix by aggregation so both
  // survive, and hand the caller the exact aliases back so it never has to
  // guess what a column ended up being named.
  const measureCols = [];
  const takenAliases = new Set(groupCols);
  measures.forEach(m => {
    if (m.alias) {
      if (takenAliases.has(m.alias)) throw new Error(`Duplicate output column "${m.alias}".`);
      takenAliases.add(m.alias);
      measureCols.push(m.alias);
      const e = m.agg === 'count' ? AGGREGATIONS.count() : AGGREGATIONS[m.agg](quoteIdent(m.name));
      select.push(`${e} AS ${quoteIdent(m.alias)}`);
      return;
    }
    // COUNT(*) has no column to name itself after, so give it a stable one
    // rather than letting `undefined` reach the identifier quoter.
    const base = m.agg === 'count' && !m.name ? 'RowCount' : m.name;
    const alias = measures.filter(x => (x.name || (x.agg === 'count' ? 'RowCount' : '')) === base).length > 1
      || groupCols.includes(base)
      ? `${base}__${m.agg}`
      : base;
    measureCols.push(alias);
    const expr = m.agg === 'count' ? AGGREGATIONS.count() : AGGREGATIONS[m.agg](quoteIdent(m.name));
    select.push(`${expr} AS ${quoteIdent(alias)}`);
  });

  const params = [];
  const where = [];
  Object.entries(spec.filters || {}).forEach(([col, values]) => {
    requireKnown(col, 'filter column');
    const list = Array.isArray(values) ? values : [values];
    if (!list.length) return;
    // Values are parameterised — never concatenated.
    const names = list.map(v => {
      const p = 'p' + params.length;
      params.push({ name: p, value: String(v) });
      return '@' + p;
    });
    where.push(filterPredicate(table.columns[col], quoteIdent(col), names));
  });

  const from = quoteTableRef(table.schemaName, table.objectName);

  // TOP guards against a grouping choice that is accidentally near-unique
  // (grouping by a transaction id would return one row per fact row, which
  // is the whole problem again). The caller is told when it bites.
  const limit = Math.min(Math.max(parseInt(spec.limit, 10) || 50000, 1), 200000);

  let sql = `SELECT TOP ${limit} ${select.join(', ')} FROM ${from}`;
  if (where.length) sql += ` WHERE ${where.join(' AND ')}`;
  if (groupCols.length) sql += ` GROUP BY ${groupCols.map(quoteIdent).join(', ')}`;
  if (groupCols.length) sql += ` ORDER BY ${groupCols.map(quoteIdent).join(', ')}`;

  return { sql, params, groupCols, measureCols, limit };
}

// Convenience: resolve the table then build. Kept separate so the builder
// itself stays synchronous and trivially testable without a database.
async function buildForTableKey(tableKey, spec) {
  const table = await metadataStore.getTable(tableKey);
  if (!table) throw new Error(`Unknown table "${tableKey}".`);
  if (!table.isEnabled) throw new Error(`Table "${tableKey}" is disabled.`);
  return { table, ...buildAggregateQuery(table, spec) };
}

module.exports = {
  buildAggregateQuery, buildForTableKey, AGGREGATIONS, quoteIdent,
  FILTERABLE_CHAR_TYPES, FILTERABLE_CAST_TYPES,
};
