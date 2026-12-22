#!/usr/bin/env node
/* ===========================================================================
   scripts/benchmark-sql.js — how fast is Lumen BI against YOUR SQL Server?

   Run it on the machine that runs the app. It reads the same .env as the
   server (DB_SERVER, DB_NAME, DB_USER, DB_PASSWORD ...) and never asks for a
   credential. Results go to the console and to benchmark-results.md in the
   current folder (not committed; it names your server).

   What it measures, at 100k / 1M / 10M rows:
     download   what the in-browser engine needs: every row. The app caps a
                download at MAX_RAW_ROWS (50,000 by default), so this shows
                both what is shipped today and what an uncapped download
                would cost (time and JSON size).
     pushdown   the server-side GROUP BY the Report uses when it can (the
                app's own query builder, services/aggregateQuery.js), for
                three typical visuals. Median of 3 runs, plus the first run.

   Usage
     node scripts/benchmark-sql.js --create --yes
         Creates dbo.LumenBench (10M hedge-fund-shaped rows, about 1.3 GB)
         and views dbo.LumenBench_100k / _1m / _10m. Needs CREATE TABLE and
         CREATE VIEW. Takes minutes. Use --rows 1000000 for a smaller run.
     node scripts/benchmark-sql.js
         Runs the benchmark against those views.
     node scripts/benchmark-sql.js --table dbo.YourTable --group Col --measure Col
         Read-only run against a table of yours: downloads at each size
         (TOP n) and the pushdown on the whole table.
     node scripts/benchmark-sql.js --drop --yes
         Drops dbo.LumenBench and its views. Touches nothing else.

   Options
     --download-max N   largest uncapped download to try (default 1,000,000;
                        above that the browser path is known to fail, see
                        docs/volume-spike-findings.md)
     --dry-run          print the SQL it would run, connect to nothing
   =========================================================================== */

const fs = require('fs');
const path = require('path');
const { buildAggregateQuery } = require('../services/aggregateQuery');

const BENCH = 'LumenBench';
const SIZES = [
  { label: '100k', rows: 100000 },
  { label: '1M', rows: 1000000 },
  { label: '10M', rows: 10000000 },
];
const BENCH_COLUMNS = {
  RowNo: 'int', FundID: 'varchar', FundName: 'varchar', Strategy: 'varchar', Manager: 'varchar',
  Sector: 'varchar', Date: 'date', Year: 'int', Quarter: 'char', NAV: 'decimal', AUM: 'decimal', MonthlyReturnPct: 'decimal',
};

function parseArgs(argv) {
  const a = { create: false, drop: false, yes: false, dryRun: false, rows: 10000000, downloadMax: 1000000, table: null, group: null, measure: null };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const next = () => argv[++i];
    if (k === '--create') a.create = true;
    else if (k === '--drop') a.drop = true;
    else if (k === '--yes') a.yes = true;
    else if (k === '--dry-run') a.dryRun = true;
    else if (k === '--rows') a.rows = Math.max(1000, parseInt(next(), 10) || a.rows);
    else if (k === '--download-max') a.downloadMax = Math.max(0, parseInt(next(), 10) || 0);
    else if (k === '--table') a.table = next();
    else if (k === '--group') a.group = next();
    else if (k === '--measure') a.measure = next();
    else if (k === '--help' || k === '-h') a.help = true;
    else throw new Error(`Unknown option ${k}. Try --help.`);
  }
  if (a.create && a.drop) throw new Error('Pick one of --create and --drop.');
  if (a.table && (a.create || a.drop)) throw new Error('--table runs read-only; it cannot be combined with --create or --drop.');
  if (a.table && !/^[A-Za-z_][\w]*(\.[A-Za-z_][\w]*)?$/.test(a.table)) throw new Error('--table must look like dbo.TableName.');
  return a;
}

const q = name => '[' + String(name).replace(/]/g, ']]') + ']';

// ── SQL for creating and dropping the benchmark objects ───────────────────
function createSql(rows) {
  const batch = 1000000;
  const steps = [
    `IF OBJECT_ID('dbo.${BENCH}', 'U') IS NOT NULL THROW 50000, 'dbo.${BENCH} already exists. Run with --drop --yes first.', 1;`,
    `CREATE TABLE dbo.${BENCH} (
       RowNo INT NOT NULL PRIMARY KEY, FundID VARCHAR(8) NOT NULL, FundName VARCHAR(40) NOT NULL,
       Strategy VARCHAR(30) NOT NULL, Manager VARCHAR(30) NOT NULL, Sector VARCHAR(20) NOT NULL,
       [Date] DATE NOT NULL, [Year] INT NOT NULL, Quarter CHAR(2) NOT NULL,
       NAV DECIMAL(12,2) NOT NULL, AUM DECIMAL(18,2) NOT NULL, MonthlyReturnPct DECIMAL(9,4) NOT NULL);`,
  ];
  for (let offset = 0; offset < rows; offset += batch) {
    const n = Math.min(batch, rows - offset);
    steps.push(`WITH n AS (
        SELECT TOP (${n}) CAST(ROW_NUMBER() OVER (ORDER BY (SELECT NULL)) + ${offset} AS INT) AS i
        FROM sys.all_objects a CROSS JOIN sys.all_objects b CROSS JOIN sys.all_objects c)
      INSERT dbo.${BENCH} WITH (TABLOCK)
      SELECT i,
        'HF-' + RIGHT('0000' + CAST(i % 400 AS VARCHAR(4)), 4),
        'Fund ' + CAST(i % 400 AS VARCHAR(4)),
        CHOOSE(i % 6 + 1, 'Global Macro', 'Long/Short Equity', 'Event Driven', 'Credit', 'Quantitative', 'Multi-Strategy'),
        CHOOSE(i % 6 + 1, 'A. Kaur', 'B. Silva', 'C. Okafor', 'D. Chen', 'E. Rossi', 'F. Haddad'),
        CHOOSE(i % 6 + 1, 'Financials', 'Technology', 'Energy', 'Healthcare', 'Industrials', 'Utilities'),
        DATEFROMPARTS(1980 + i % 46, i % 12 + 1, 1),
        1980 + i % 46,
        'Q' + CAST((i % 12) / 3 + 1 AS CHAR(1)),
        CAST(100 + (i % 997) * 0.37 AS DECIMAL(12,2)),
        CAST(1000000 + (i % 7919) * 1234.5 AS DECIMAL(18,2)),
        CAST(((i % 201) - 100) / 25.0 AS DECIMAL(9,4))
      FROM n;`);
  }
  SIZES.filter(s => s.rows <= rows).forEach(s => {
    steps.push(`CREATE VIEW dbo.${BENCH}_${s.label.toLowerCase()} AS SELECT * FROM dbo.${BENCH} WHERE RowNo <= ${s.rows};`);
  });
  return steps;
}

function dropSql() {
  return [
    ...SIZES.map(s => `IF OBJECT_ID('dbo.${BENCH}_${s.label.toLowerCase()}', 'V') IS NOT NULL DROP VIEW dbo.${BENCH}_${s.label.toLowerCase()};`),
    `IF OBJECT_ID('dbo.${BENCH}', 'U') IS NOT NULL DROP TABLE dbo.${BENCH};`,
  ];
}

// ── The three visuals the pushdown is timed on ────────────────────────────
function visualSpecs(group, measure, extraGroup) {
  return [
    { name: `SUM(${measure}) by ${group}`, spec: { rowKeys: [group], measures: [{ name: measure, agg: 'sum' }] } },
    extraGroup
      ? { name: `SUM(${measure}) and row count by ${group}, ${extraGroup}`, spec: { rowKeys: [group, extraGroup], measures: [{ name: measure, agg: 'sum' }, { name: measure, agg: 'count' }] } }
      : null,
    // An average is pushed down as SUM and COUNT (never AVG), as the app does.
    { name: `AVG(${measure}) by ${group} (as SUM/COUNT)`, spec: { rowKeys: [group], measures: [{ name: measure, agg: 'sum', alias: 'm_sum' }, { name: measure, agg: 'count', alias: 'm_count' }] } },
  ].filter(Boolean);
}

function tableMeta(schemaName, objectName, columns) {
  return { sourceType: 'sql', tableKey: `sql:${schemaName}.${objectName}`, schemaName, objectName, columns };
}

// ── Timing helpers ────────────────────────────────────────────────────────
const now = () => Number(process.hrtime.bigint() / 1000000n);
const median = xs => { const s = xs.slice().sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
const fmtMs = ms => ms == null ? '-' : ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`;
const fmtBytes = b => b == null ? '-' : b < 1048576 ? `${(b / 1024).toFixed(0)} KB` : `${(b / 1048576).toFixed(1)} MB`;
const fmtRows = n => Number(n).toLocaleString('en-US');

// Streams rows so a large download is measured without holding it all.
// The byte count is the JSON the app would send for those rows.
function timedDownload(pool, sqlText) {
  return new Promise((resolve, reject) => {
    const req = pool.request();
    req.stream = true;
    let rows = 0, bytes = 2;
    const t0 = now();
    req.on('row', r => { rows++; bytes += JSON.stringify(r).length + 1; });
    req.on('error', reject);
    req.on('done', () => resolve({ rows, bytes, ms: now() - t0 }));
    req.query(sqlText);
  });
}

async function timedQuery(pool, built) {
  const req = pool.request();
  built.params.forEach(p => req.input(p.name, p.value));
  const t0 = now();
  const res = await req.query(built.sql);
  return { ms: now() - t0, rows: (res.recordset || []).length };
}

// ── Runs ──────────────────────────────────────────────────────────────────
async function runSteps(pool, steps, log) {
  for (let i = 0; i < steps.length; i++) {
    const t0 = now();
    await pool.request().query(steps[i]);
    log(`  step ${i + 1}/${steps.length} done in ${fmtMs(now() - t0)}`);
  }
}

async function benchTarget(pool, { label, rows, schemaName, objectName, columns, group, measure, extraGroup, cap, downloadMax, topN }, log) {
  const from = `${q(schemaName)}.${q(objectName)}`;
  const top = n => topN ? `SELECT TOP (${n}) * FROM ${from}` : `SELECT TOP (${n}) * FROM ${from}`;
  const out = { label, rows, downloads: [], pushdown: [] };
  log(`\n${label} (${fmtRows(rows)} rows)`);

  const shipped = await timedDownload(pool, top(Math.min(cap, rows)));
  out.downloads.push({ what: `shipped today (cap ${fmtRows(cap)})`, ...shipped });
  log(`  download, as shipped today: ${fmtRows(shipped.rows)} rows, ${fmtBytes(shipped.bytes)}, ${fmtMs(shipped.ms)}`);
  if (rows > cap) {
    if (rows <= downloadMax) {
      const full = await timedDownload(pool, top(rows));
      out.downloads.push({ what: 'uncapped', ...full });
      log(`  download, uncapped: ${fmtRows(full.rows)} rows, ${fmtBytes(full.bytes)}, ${fmtMs(full.ms)}`);
    } else {
      out.downloads.push({ what: 'uncapped', skipped: `above --download-max ${fmtRows(downloadMax)}` });
      log('  download, uncapped: skipped (above --download-max)');
    }
  }

  if (!topN) {
    const meta = tableMeta(schemaName, objectName, columns);
    for (const v of visualSpecs(group, measure, extraGroup)) {
      const built = buildAggregateQuery(meta, v.spec);
      const runs = [];
      let groups = 0;
      for (let k = 0; k < 4; k++) { const r = await timedQuery(pool, built); runs.push(r.ms); groups = r.rows; }
      const res = { visual: v.name, first: runs[0], median: median(runs.slice(1)), groups };
      out.pushdown.push(res);
      log(`  pushdown, ${v.name}: ${groups} groups, first ${fmtMs(res.first)}, median ${fmtMs(res.median)}`);
    }
  }
  return out;
}

function markdown(results, info) {
  const lines = [
    '# Lumen BI SQL Server benchmark', '',
    `Run ${info.when} against ${info.server} / ${info.database}${info.table ? `, table ${info.table}` : ', dbo.LumenBench'}.`,
    `The app caps a download at MAX_RAW_ROWS = ${fmtRows(info.cap)} rows.`, '',
    '## Download (what the in-browser engine needs)', '',
    '| Rows | Download | Rows sent | JSON size | Time |', '|---|---|---|---|---|',
  ];
  results.forEach(r => r.downloads.forEach(d => lines.push(
    `| ${r.label} | ${d.what} | ${d.skipped ? '-' : fmtRows(d.rows)} | ${d.skipped ? '-' : fmtBytes(d.bytes)} | ${d.skipped ? d.skipped : fmtMs(d.ms)} |`)));
  if (results.some(r => r.pushdown.length)) {
    lines.push('', '## Pushdown (server-side GROUP BY, the app\'s own query builder)', '',
      '| Rows | Visual | Groups | First run | Median of 3 |', '|---|---|---|---|---|');
    results.forEach(r => r.pushdown.forEach(p => lines.push(`| ${r.label} | ${p.visual} | ${p.groups} | ${fmtMs(p.first)} | ${fmtMs(p.median)} |`)));
  }
  lines.push('', 'Times are measured from this machine, so they include the network between it and the server.', '');
  return lines.join('\n');
}

async function main(argv, deps) {
  const d = Object.assign({ log: s => console.log(s), write: (f, c) => fs.writeFileSync(f, c) }, deps || {});
  const a = parseArgs(argv);
  if (a.help) { d.log(fs.readFileSync(__filename, 'utf8').split('*/')[0]); return { help: true }; }

  if ((a.create || a.drop) && !a.yes && !a.dryRun) {
    const what = a.create
      ? `create dbo.${BENCH} with ${fmtRows(a.rows)} rows (about ${(a.rows * 125 / 1e9).toFixed(1)} GB) and its views`
      : `drop dbo.${BENCH} and its views`;
    d.log(`This will ${what} in your database. Run again with --yes to go ahead.`);
    return { refused: true };
  }

  const steps = a.create ? createSql(a.rows) : a.drop ? dropSql() : null;
  if (a.dryRun) {
    if (steps) steps.forEach(s => d.log(s + '\n'));
    else d.log('Benchmark queries are built at run time from the table\'s columns; nothing to print without a connection.');
    return { dryRun: true, steps };
  }

  const { env } = d.env || require('../config/env');
  const db = d.db || require('../config/db');
  const problems = db.checkConfig ? db.checkConfig() : [];
  if (!env.db.database) problems.push('DB_NAME is not set in .env.');
  if (problems.length) { problems.forEach(p => d.log('Config: ' + p)); return { error: 'config' }; }
  const pool = await db.getPool();
  const cap = Math.max(1, parseInt(process.env.MAX_RAW_ROWS || '50000', 10));

  if (steps) {
    d.log(a.create ? `Creating dbo.${BENCH} (${fmtRows(a.rows)} rows)...` : `Dropping dbo.${BENCH} and its views...`);
    await runSteps(pool, steps, d.log);
    d.log('Done.');
    return { ran: steps.length };
  }

  const results = [];
  if (a.table) {
    const [schemaName, objectName] = a.table.includes('.') ? a.table.split('.') : ['dbo', a.table];
    const cols = await pool.request()
      .input('s', schemaName).input('t', objectName)
      .query('SELECT COLUMN_NAME, DATA_TYPE FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @s AND TABLE_NAME = @t');
    const columns = {};
    (cols.recordset || []).forEach(c => { columns[c.COLUMN_NAME] = { type: c.DATA_TYPE }; });
    if (!Object.keys(columns).length) throw new Error(`Cannot see ${a.table}, or it has no columns.`);
    const numericTypes = /int|decimal|numeric|money|float|real/i;
    const group = a.group || Object.keys(columns).find(c => /char|text/i.test(columns[c].type));
    const measure = a.measure || Object.keys(columns).find(c => numericTypes.test(columns[c].type) && !/id$/i.test(c));
    if (!group || !columns[group]) throw new Error(`Pick a grouping column with --group (one of: ${Object.keys(columns).join(', ')}).`);
    if (!measure || !columns[measure]) throw new Error(`Pick a numeric column with --measure (one of: ${Object.keys(columns).join(', ')}).`);
    const total = (await pool.request().query(`SELECT COUNT_BIG(*) AS n FROM ${q(schemaName)}.${q(objectName)}`)).recordset[0].n;
    for (const s of SIZES) {
      if (s.rows > Number(total)) break;
      results.push(await benchTarget(pool, { label: s.label, rows: s.rows, schemaName, objectName, columns, cap, downloadMax: a.downloadMax, topN: true }, d.log));
    }
    results.push(await benchTarget(pool, { label: `whole table`, rows: Number(total), schemaName, objectName, columns, group, measure, cap, downloadMax: 0 }, d.log));
  } else {
    const columns = {};
    Object.entries(BENCH_COLUMNS).forEach(([k, t]) => { columns[k] = { type: t }; });
    const have = (await pool.request().query(`SELECT name FROM sys.views WHERE name LIKE '${BENCH}[_]%'`)).recordset.map(r => r.name.toLowerCase());
    const todo = SIZES.filter(s => have.includes(`${BENCH}_${s.label}`.toLowerCase()));
    if (!todo.length) { d.log(`No dbo.${BENCH} views found. Create them first: node scripts/benchmark-sql.js --create --yes`); return { error: 'no-bench' }; }
    for (const s of todo) {
      results.push(await benchTarget(pool, { label: s.label, rows: s.rows, schemaName: 'dbo', objectName: `${BENCH}_${s.label.toLowerCase()}`,
        columns, group: 'Strategy', measure: 'AUM', extraGroup: 'Year', cap, downloadMax: a.downloadMax }, d.log));
    }
  }

  const md = markdown(results, { when: new Date().toISOString().slice(0, 16).replace('T', ' '), server: env.db.server, database: env.db.database, table: a.table, cap });
  const file = path.resolve('benchmark-results.md');
  d.write(file, md);
  d.log(`\nWrote ${file}`);
  return { results };
}

if (require.main === module) {
  main(process.argv.slice(2))
    .then(r => process.exit(r && r.error ? 1 : 0))
    .catch(e => { console.error('Benchmark failed: ' + (e && e.message ? e.message : e)); process.exit(1); });
}

module.exports = { main, parseArgs, createSql, dropSql, visualSpecs, markdown, tableMeta };
