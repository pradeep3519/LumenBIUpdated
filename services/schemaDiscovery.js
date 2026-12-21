/* ===========================================================================
   services/schemaDiscovery.js — reads the database's own catalog instead of
   a hand-maintained list of table names, queries, and numeric columns.

   This replaces config/tables.js. Add a table or view in SQL Server and it
   shows up here automatically on the next sync — no code change, no deploy.
   =========================================================================== */

// SQL Server data types that behave as measures (summable, averageable).
// Anything not in this set — including int-typed id/year/code columns — is
// treated as a dimension by default. That default can be overridden per
// column later (see services/metadataStore.js); this is just the starting
// guess, the same role Power BI's "detect data type" step plays.
const NUMERIC_SQL_TYPES = new Set([
  'tinyint', 'smallint', 'int', 'bigint',
  'decimal', 'numeric', 'float', 'real', 'money', 'smallmoney',
]);

function inferKind(sqlType) {
  return NUMERIC_SQL_TYPES.has(String(sqlType || '').toLowerCase()) ? 'numeric' : 'dimension';
}

// Tables/views owned by SQL Server itself, or by this app's own metadata
// store — never offer these as pivotable data.
const EXCLUDED_SCHEMAS = new Set(['sys', 'INFORMATION_SCHEMA']);
const EXCLUDED_OBJECTS = new Set([
  'AppTableMetadata', 'AppColumnMetadata', 'AppRelationshipMetadata',
]);

async function discoverSqlObjects(pool) {
  // information_schema is portable across SQL Server versions and is exactly
  // the same catalog Power BI's own "Get Data > SQL Server" step reads from.
  const result = await pool.request().query(`
    SELECT
      c.TABLE_SCHEMA   AS schemaName,
      c.TABLE_NAME     AS objectName,
      c.COLUMN_NAME    AS columnName,
      c.DATA_TYPE      AS sqlType,
      c.ORDINAL_POSITION AS ordinal,
      CASE WHEN v.TABLE_NAME IS NOT NULL THEN 'view' ELSE 'table' END AS objectType
    FROM INFORMATION_SCHEMA.COLUMNS c
    LEFT JOIN INFORMATION_SCHEMA.VIEWS v
      ON v.TABLE_SCHEMA = c.TABLE_SCHEMA AND v.TABLE_NAME = c.TABLE_NAME
    ORDER BY c.TABLE_SCHEMA, c.TABLE_NAME, c.ORDINAL_POSITION
  `);

  const objects = new Map(); // "schema.object" -> { schemaName, objectName, objectType, columns:[] }
  for (const row of result.recordset) {
    if (EXCLUDED_SCHEMAS.has(row.schemaName) || EXCLUDED_OBJECTS.has(row.objectName)) continue;
    const key = `${row.schemaName}.${row.objectName}`;
    if (!objects.has(key)) {
      objects.set(key, {
        schemaName: row.schemaName,
        objectName: row.objectName,
        objectType: row.objectType,
        columns: [],
      });
    }
    objects.get(key).columns.push({
      name: row.columnName,
      sqlType: row.sqlType,
      ordinal: row.ordinal,
      inferredKind: inferKind(row.sqlType),
    });
  }
  return [...objects.values()];
}

// Foreign keys are the one relationship signal that's actually reliable —
// this is the same "read the real constraints first" step Power BI's
// autodetect does before it falls back to guessing from column names.
async function discoverForeignKeys(pool) {
  const result = await pool.request().query(`
    SELECT
      fk.name                          AS constraintName,
      sch1.name                        AS fromSchema,
      tab1.name                        AS fromTable,
      col1.name                        AS fromColumn,
      sch2.name                        AS toSchema,
      tab2.name                        AS toTable,
      col2.name                        AS toColumn
    FROM sys.foreign_keys fk
    INNER JOIN sys.foreign_key_columns fkc ON fkc.constraint_object_id = fk.object_id
    INNER JOIN sys.tables tab1 ON tab1.object_id = fkc.parent_object_id
    INNER JOIN sys.schemas sch1 ON sch1.schema_id = tab1.schema_id
    INNER JOIN sys.columns col1 ON col1.object_id = tab1.object_id AND col1.column_id = fkc.parent_column_id
    INNER JOIN sys.tables tab2 ON tab2.object_id = fkc.referenced_object_id
    INNER JOIN sys.schemas sch2 ON sch2.schema_id = tab2.schema_id
    INNER JOIN sys.columns col2 ON col2.object_id = tab2.object_id AND col2.column_id = fkc.referenced_column_id
  `);
  return result.recordset.map(r => ({
    name: r.constraintName,
    from: { schema: r.fromSchema, table: r.fromTable, column: r.fromColumn },
    to: { schema: r.toSchema, table: r.toTable, column: r.toColumn },
  }));
}

module.exports = { discoverSqlObjects, discoverForeignKeys, inferKind, NUMERIC_SQL_TYPES };
