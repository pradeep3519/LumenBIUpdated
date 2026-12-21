/* ===========================================================================
   scripts/e2e-boot-race.js — an older data load must never overwrite a newer
   one.

   boot() is called from start-up, the table picker, refresh and report
   loading, and the calls can overlap. Until 2026-12-21 whichever response
   arrived LAST won, so a slow, older load could leave currentTable naming
   one table while rawData held another's rows (the intermittent e2e-matrix
   failure). This forces the bad ordering on purpose: the first table's data
   response is held back until after the second has loaded.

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
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => d.dismiss());

  console.log('\nOverlapping data loads\n');
  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await page.fill('#username', USER);
  await page.fill('#password', PASS);
  await Promise.all([page.waitForURL(u => !String(u).includes('login'), { timeout: 20000 }), page.click('button[type=submit]')]);
  await page.waitForFunction(() => typeof rawData !== 'undefined' && rawData.length > 0, null, { timeout: 30000 });
  await page.waitForTimeout(1500); // let start-up settle

  const SLOW = 'sample:Funds';
  const FAST = 'sample:Transactions';
  let released = null;
  const held = new Promise(r => { released = r; });
  let slowRequested = null;
  const slowInFlight = new Promise(r => { slowRequested = r; });
  await page.route(url => url.pathname === '/api/data' && url.searchParams.get('table') === SLOW, async route => {
    slowRequested();
    await held;
    await route.continue();
  });

  // Start a load and wait until its data request is actually in flight (boot
  // reads currentTable only after fetching the table list), then switch
  // table and load again. The first response is still being held.
  await page.evaluate(slow => { currentTable = slow; boot(); }, SLOW);
  await slowInFlight;
  await page.evaluate(fast => { currentTable = fast; window.__fastBoot = boot(); }, FAST);
  await page.evaluate(() => window.__fastBoot);
  const fastCols = await page.evaluate(() => Object.keys(rawData[0] || {}).sort().join(','));
  released();                             // now let the older response land
  await page.waitForTimeout(1500);

  const after = await page.evaluate(async fast => {
    const f = await (await fetch('/api/fields?table=' + encodeURIComponent(fast))).json();
    return {
      currentTable,
      cols: Object.keys(rawData[0] || {}).sort().join(','),
      expected: [...f.numeric, ...f.dimensions].sort().join(','),
    };
  }, FAST);
  check('the newer load set the table and its rows', fastCols === after.expected, { fastCols, expected: after.expected });
  check('the table picker still names the newer table', after.currentTable === FAST, after.currentTable);
  check('the older response, arriving last, did not overwrite the rows', after.cols === after.expected, after);
  check('no uncaught page errors', errors.length === 0, errors);

  await browser.close();
  console.log(fails ? `\n${fails} FAILURE${fails === 1 ? '' : 'S'}\n` : '\nAll browser checks passed.\n');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
