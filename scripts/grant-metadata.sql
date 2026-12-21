-- ===========================================================================
-- Lumen BI / Pivot Reporter: let the app keep its metadata in SQL Server.
--
-- Without this the app still runs. It prints
--     [metadata] Could not set up metadata tables in SQL Server, falling back
--     to local file storage: CREATE TABLE permission denied
-- and stores column overrides, relationships and table settings in
-- data\metadata.json on whichever machine the server happens to be running on.
-- That is fine for one person on one laptop, and wrong the moment a second
-- person needs to see the same model.
--
-- Run this in SSMS against HedgeFundDemo, as a login that owns the database
-- (sa, or your Windows admin). Replace pivotapp if your DB_USER differs.
-- ===========================================================================

USE HedgeFundDemo;
GO

-- The three tables the app creates for itself, all in dbo:
--   AppTableMetadata, AppColumnMetadata, AppRelationshipMetadata.
-- CREATE TABLE is a database-level right; ALTER on the schema is what lets it
-- put the new tables INTO dbo. Both are needed, and neither grants any access
-- to your own data beyond what the login already has.
GRANT CREATE TABLE TO pivotapp;
GRANT ALTER, SELECT, INSERT, UPDATE, DELETE ON SCHEMA::dbo TO pivotapp;
GO

-- Restart the app. The startup line should now read
--     Discovered 6 table(s)/view(s), N foreign-key relationship(s)
-- with no metadata warning above it.

-- ---------------------------------------------------------------------------
-- If you would rather NOT grant CREATE TABLE (reasonable on a shared server),
-- create the three tables yourself as an admin and grant only data rights.
-- The app's ensureSchema() is written as IF NOT EXISTS, so it will find them
-- and carry on.
-- ---------------------------------------------------------------------------
-- CREATE TABLE dbo.AppTableMetadata (
--   TableKey     NVARCHAR(200) NOT NULL PRIMARY KEY,
--   SourceType   NVARCHAR(20)  NOT NULL,
--   SchemaName   NVARCHAR(128) NULL,
--   ObjectName   NVARCHAR(128) NULL,
--   ObjectType   NVARCHAR(20)  NULL,
--   DisplayLabel NVARCHAR(200) NOT NULL,
--   IsEnabled    BIT NOT NULL DEFAULT 1,
--   IsStale      BIT NOT NULL DEFAULT 0,
--   UploadedBy   NVARCHAR(100) NULL,
--   DiscoveredAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
--   LastSeenAt   DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
-- );
-- CREATE TABLE dbo.AppColumnMetadata (
--   TableKey     NVARCHAR(200) NOT NULL,
--   ColumnName   NVARCHAR(200) NOT NULL,
--   SqlType      NVARCHAR(50) NULL,
--   InferredKind NVARCHAR(20) NOT NULL,
--   OverrideKind NVARCHAR(20) NULL,
--   Ordinal      INT NULL,
--   DiscoveredAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
--   PRIMARY KEY (TableKey, ColumnName),
--   CONSTRAINT FK_AppColumnMetadata_Table FOREIGN KEY (TableKey)
--     REFERENCES dbo.AppTableMetadata(TableKey) ON DELETE CASCADE
-- );
-- CREATE TABLE dbo.AppRelationshipMetadata (
--   Id             INT IDENTITY(1,1) PRIMARY KEY,
--   FromTable      NVARCHAR(200) NOT NULL,
--   FromColumn     NVARCHAR(200) NOT NULL,
--   ToTable        NVARCHAR(200) NOT NULL,
--   ToColumn       NVARCHAR(200) NOT NULL,
--   ConstraintName NVARCHAR(200) NULL,
--   Source         NVARCHAR(20) NOT NULL DEFAULT 'discovered'
-- );
-- GRANT SELECT, INSERT, UPDATE, DELETE ON dbo.AppTableMetadata TO pivotapp;
-- GRANT SELECT, INSERT, UPDATE, DELETE ON dbo.AppColumnMetadata TO pivotapp;
-- GRANT SELECT, INSERT, UPDATE, DELETE ON dbo.AppRelationshipMetadata TO pivotapp;
