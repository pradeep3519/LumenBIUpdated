/* ===========================================================================
   services/metadata/sqlBackend.js — persists discovered/edited metadata into
   the same SQL Server database the app already reports on, in two small
   tables it creates for itself the first time it runs. No manual migration
   script to run — ensureSchema() is idempotent and safe to call every boot.
   =========================================================================== */

let pool = null;

async function ensureSchema(p) {
  pool = p;
  await pool.request().query(`
    IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'AppTableMetadata')
    CREATE TABLE dbo.AppTableMetadata (
      TableKey     NVARCHAR(200) NOT NULL PRIMARY KEY,
      SourceType   NVARCHAR(20)  NOT NULL,
      SchemaName   NVARCHAR(128) NULL,
      ObjectName   NVARCHAR(128) NULL,
      ObjectType   NVARCHAR(20)  NULL,
      DisplayLabel NVARCHAR(200) NOT NULL,
      IsEnabled    BIT NOT NULL DEFAULT 1,
      IsStale      BIT NOT NULL DEFAULT 0,
      UploadedBy   NVARCHAR(100) NULL,
      DiscoveredAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
      LastSeenAt   DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
    );
  `);
  await pool.request().query(`
    IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'AppColumnMetadata')
    CREATE TABLE dbo.AppColumnMetadata (
      TableKey     NVARCHAR(200) NOT NULL,
      ColumnName   NVARCHAR(200) NOT NULL,
      SqlType      NVARCHAR(50) NULL,
      InferredKind NVARCHAR(20) NOT NULL,
      OverrideKind NVARCHAR(20) NULL,
      Ordinal      INT NULL,
      DiscoveredAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
      PRIMARY KEY (TableKey, ColumnName),
      CONSTRAINT FK_AppColumnMetadata_Table FOREIGN KEY (TableKey)
        REFERENCES dbo.AppTableMetadata(TableKey) ON DELETE CASCADE
    );
  `);
  await pool.request().query(`
    IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'AppRelationshipMetadata')
    CREATE TABLE dbo.AppRelationshipMetadata (
      Id           INT IDENTITY(1,1) PRIMARY KEY,
      FromTable    NVARCHAR(200) NOT NULL,
      FromColumn   NVARCHAR(200) NOT NULL,
      ToTable      NVARCHAR(200) NOT NULL,
      ToColumn     NVARCHAR(200) NOT NULL,
      ConstraintName NVARCHAR(200) NULL,
      Source       NVARCHAR(20) NOT NULL DEFAULT 'discovered'
    );
  `);
}

async function init(p) {
  await ensureSchema(p);
  return true;
}

async function upsertTable(meta) {
  const r = pool.request();
  r.input('tableKey', meta.tableKey);
  r.input('sourceType', meta.sourceType);
  r.input('schemaName', meta.schemaName || null);
  r.input('objectName', meta.objectName || null);
  r.input('objectType', meta.objectType || null);
  r.input('displayLabel', meta.displayLabel);
  r.input('uploadedBy', meta.uploadedBy || null);
  await r.query(`
    MERGE dbo.AppTableMetadata AS target
    USING (SELECT @tableKey AS TableKey) AS src
    ON target.TableKey = src.TableKey
    WHEN MATCHED THEN UPDATE SET LastSeenAt = SYSUTCDATETIME(), IsStale = 0,
      ObjectType = @objectType
    WHEN NOT MATCHED THEN INSERT (TableKey, SourceType, SchemaName, ObjectName, ObjectType, DisplayLabel, UploadedBy)
      VALUES (@tableKey, @sourceType, @schemaName, @objectName, @objectType, @displayLabel, @uploadedBy);
  `);
}

async function upsertColumns(tableKey, columns) {
  for (const col of columns) {
    const r = pool.request();
    r.input('tableKey', tableKey);
    r.input('name', col.name);
    r.input('sqlType', col.sqlType || null);
    r.input('inferredKind', col.inferredKind);
    r.input('ordinal', col.ordinal || 0);
    await r.query(`
      MERGE dbo.AppColumnMetadata AS target
      USING (SELECT @tableKey AS TableKey, @name AS ColumnName) AS src
      ON target.TableKey = src.TableKey AND target.ColumnName = src.ColumnName
      WHEN MATCHED THEN UPDATE SET SqlType = @sqlType, InferredKind = @inferredKind, Ordinal = @ordinal
      WHEN NOT MATCHED THEN INSERT (TableKey, ColumnName, SqlType, InferredKind, Ordinal)
        VALUES (@tableKey, @name, @sqlType, @inferredKind, @ordinal);
    `);
  }
}

async function markStale(seenTableKeys) {
  const seen = seenTableKeys.length ? seenTableKeys : ['__none__'];
  const r = pool.request();
  seen.forEach((k, i) => r.input('k' + i, k));
  const inList = seen.map((_, i) => '@k' + i).join(',');
  await r.query(`
    UPDATE dbo.AppTableMetadata SET IsStale = CASE WHEN TableKey IN (${inList}) THEN 0 ELSE 1 END
    WHERE SourceType = 'sql';
  `);
}

async function rowsToTables(recordset) {
  const tables = {};
  recordset.forEach(row => {
    tables[row.TableKey] = {
      tableKey: row.TableKey, sourceType: row.SourceType,
      schemaName: row.SchemaName, objectName: row.ObjectName, objectType: row.ObjectType,
      displayLabel: row.DisplayLabel, isEnabled: !!row.IsEnabled, stale: !!row.IsStale,
      uploadedBy: row.UploadedBy, discoveredAt: row.DiscoveredAt, lastSeenAt: row.LastSeenAt,
      columns: {},
    };
  });
  return tables;
}

async function listTables() {
  const tableRows = (await pool.request().query('SELECT * FROM dbo.AppTableMetadata')).recordset;
  const tables = await rowsToTables(tableRows);
  const colRows = (await pool.request().query('SELECT * FROM dbo.AppColumnMetadata')).recordset;
  colRows.forEach(c => {
    if (!tables[c.TableKey]) return;
    tables[c.TableKey].columns[c.ColumnName] = {
      name: c.ColumnName, sqlType: c.SqlType, inferredKind: c.InferredKind,
      overrideKind: c.OverrideKind, ordinal: c.Ordinal,
    };
  });
  return Object.values(tables);
}

async function getTable(tableKey) {
  const all = await listTables();
  return all.find(t => t.tableKey === tableKey) || null;
}

async function setColumnOverride(tableKey, columnName, kind) {
  const r = pool.request();
  r.input('tableKey', tableKey);
  r.input('name', columnName);
  r.input('kind', kind || null);
  const result = await r.query(`
    UPDATE dbo.AppColumnMetadata SET OverrideKind = @kind
    WHERE TableKey = @tableKey AND ColumnName = @name;
    SELECT @@ROWCOUNT AS affected;
  `);
  if (!result.recordset[0].affected) throw new Error(`Unknown column "${columnName}" on "${tableKey}".`);
}

async function setTableMeta(tableKey, patch) {
  const r = pool.request();
  r.input('tableKey', tableKey);
  r.input('isEnabled', typeof patch.isEnabled === 'boolean' ? patch.isEnabled : null);
  r.input('displayLabel', typeof patch.displayLabel === 'string' ? patch.displayLabel : null);
  await r.query(`
    UPDATE dbo.AppTableMetadata SET
      IsEnabled = COALESCE(@isEnabled, IsEnabled),
      DisplayLabel = COALESCE(@displayLabel, DisplayLabel)
    WHERE TableKey = @tableKey;
  `);
  return getTable(tableKey);
}

async function removeTable(tableKey) {
  const r = pool.request();
  r.input('tableKey', tableKey);
  await r.query('DELETE FROM dbo.AppTableMetadata WHERE TableKey = @tableKey;');
}

async function listRelationships() {
  const result = await pool.request().query('SELECT * FROM dbo.AppRelationshipMetadata');
  return result.recordset.map(r => ({
    id: r.Id, from: { table: r.FromTable, column: r.FromColumn },
    to: { table: r.ToTable, column: r.ToColumn }, name: r.ConstraintName, source: r.Source,
  }));
}

async function replaceDiscoveredRelationships(rels) {
  await pool.request().query(`DELETE FROM dbo.AppRelationshipMetadata WHERE Source = 'discovered';`);
  for (const rel of rels) {
    const r = pool.request();
    r.input('fromTable', rel.from.table);
    r.input('fromColumn', rel.from.column);
    r.input('toTable', rel.to.table);
    r.input('toColumn', rel.to.column);
    r.input('name', rel.name || null);
    await r.query(`
      INSERT INTO dbo.AppRelationshipMetadata (FromTable, FromColumn, ToTable, ToColumn, ConstraintName, Source)
      VALUES (@fromTable, @fromColumn, @toTable, @toColumn, @name, 'discovered');
    `);
  }
}

module.exports = {
  init, upsertTable, upsertColumns, markStale, listTables, getTable,
  setColumnOverride, setTableMeta, removeTable, listRelationships, replaceDiscoveredRelationships,
};
