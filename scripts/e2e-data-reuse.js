/* ===========================================================================
   scripts/e2e-data-reuse.js — U18: opening Data right after start-up shows
   the table start-up already loaded instead of downloading it again, and
   still shows only the source's own columns.

   Env:  PIVOT_URL / PIVOT_BASE, PIVOT_USER, PIVOT_PASS, CHROMIUM_PATH / PW_CHROME
   =========================================================================== */

const { chromium } = require('playwright');
const BASE = process.env.PIVOT_URL || process.env.PIVOT_BASE || 'http://localhost:3111';
const USER = process.env.PIVOT_USER || 'e2etest';
const PASS = process.env.PIVOT_PASS || 'e2etest123';

let fails = 0;
const check = (label, cond, detail) => {
  if (cond) console.log('  ok    ' + label);
  else { fails++; console.log('  FAIL  ' + label + (detail !== undefined ? '\n        ' + JSON.stringify(detail) : '')); }
};

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || process.env.PW_CHROME || undefined });
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => d.dismiss());
  const dataReqs = [];
  page.on('request', r => { if (/\/api\/data\?/.test(r.url())) dataReqs.push(decodeURIComponent(r.url().split('table=')[1] || '')); });

  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await page.fill('#username', USER);
  await page.fill('#password', PASS);
  await Promise.all([page.waitForURL(u => !String(u).includes('login'), { timeout: 20000 }), page.click('button[type=submit]')]);
  await page.waitForFunction(() => typeof rawData !== 'undefined' && rawData.length > 0 && tableCache[currentTable], null, { timeout: 30000 });
  await page.waitForTimeout(800);

  console.log('\nOpening Data after start-up\n');
  const table = await page.evaluate(() => currentTable);
  const before = dataReqs.filter(t => t === table).length;
  await page.evaluate(() => lmGoto('data'));
  await page.waitForFunction(() => dataViewState === 'success', null, { timeout: 15000 });
  await page.waitForTimeout(500);
  check('the table start-up loaded is not downloaded a second time', dataReqs.filter(t => t === table).length === before, { before, after: dataReqs.filter(t => t === table) });
  const shown = await page.evaluate(() => ({ rows: dataViewTableData.rows.length, all: rawData.length, key: dataViewSelectedTable }));
  check('...and the preview has every row of it', shown.key === table && shown.rows === shown.all, shown);

  console.log('\nOnly the source\'s own columns\n');
  const cols = await page.evaluate(table => {
    // A column computed in the browser, as calculated columns are.
    calculatedColumns.push({ id: 'ccol-test', name: 'ZZ_Computed', expression: '1', error: null });
    tableCache[table].rows.forEach(r => { r.ZZ_Computed = 1; });
    dataViewSelectedTable = null;
    return selectDataTable(table).then(() => ({ keys: Object.keys(dataViewTableData.rows[0]), cacheKept: 'ZZ_Computed' in tableCache[table].rows[0] }));
  }, table);
  check('a column computed in the browser is not shown as source data', !cols.keys.includes('ZZ_Computed'), cols.keys);
  check('...and is left in place for the views that use it', cols.cacheKept);
  await page.evaluate(table => { calculatedColumns = calculatedColumns.filter(c => c.id !== 'ccol-test'); tableCache[table].rows.forEach(r => { delete r.ZZ_Computed; }); }, table);

  console.log('\nA table that is not loaded yet\n');
  const other = await page.evaluate(table => (availableTables || []).map(t => t.key).find(k => k !== table && k !== 'all' && !tableCache[k]), table);
  if (other) {
    const n = dataReqs.length;
    await page.evaluate(k => selectDataTable(k), other);
    await page.waitForFunction(() => dataViewState === 'success' || dataViewState === 'no-rows', null, { timeout: 15000 });
    check('a table that is not loaded is still fetched', dataReqs.slice(n).includes(other), dataReqs.slice(n));
  }
  check('no uncaught page errors', errors.length === 0, errors);
  await browser.close();
  console.log(fails ? `\n${fails} FAILURE${fails === 1 ? '' : 'S'}\n` : '\nAll browser checks passed.\n');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
