/* ===========================================================================
   scripts/e2e-dashboard.js — Dashboard tiles fit where they are put.

   - A chart is drawn at the height of its tile, not the engine's fixed
     340px default: in a 300px tile the bottom of every chart, axis labels
     included, used to be cut off.
   - Add visual places each new tile inside the visible canvas, in the first
     free spot. Three across at fixed 500px steps used to put the third at
     x=1030, past the edge on a 1440px screen.
   - The table tile uses Report's table styling (rows only, no cell grid).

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
  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await page.fill('#username', USER);
  await page.fill('#password', PASS);
  await Promise.all([page.waitForURL(u => !String(u).includes('login'), { timeout: 20000 }), page.click('button[type=submit]')]);
  await page.waitForFunction(() => typeof rawData !== 'undefined' && rawData.length > 0, null, { timeout: 30000 });
  await page.evaluate(() => { lmGoto('dashboard'); dashTiles.length = 0; renderDashboard(); });
  await page.waitForTimeout(500);

  console.log('\nNew tiles land on screen\n');
  // Add tiles the way the button does, then fill their wells.
  await page.evaluate(() => {
    const dims = (fields.dimensions || []).slice(0, 2), m = (fields.numeric || []).find(n => !/^year$/i.test(n));
    ['bar', 'bar', 'table'].forEach((type, i) => {
      addDashTile();
      const t = dashTiles[dashTiles.length - 1];
      t.rows = [dims[i % dims.length]]; t.values = [{ name: m, agg: 'sum' }]; t.chartType = type;
    });
    renderDashboard();
  });
  await page.waitForTimeout(1200);
  const place = await page.evaluate(() => {
    const view = document.getElementById('dashCanvas').parentElement.getBoundingClientRect();
    return dashTiles.map(t => {
      const r = document.querySelector(`.dash-tile[data-tile-id="${t.id}"]`).getBoundingClientRect();
      return { id: t.id, inside: r.left >= view.left - 1 && r.right <= view.right + 1, x: t.x, y: t.y, w: t.w };
    });
  });
  check('every new tile is inside the visible canvas', place.every(p => p.inside), place);
  const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + 300 && b.y < a.y + 300;
  check('...and no two overlap', !place.some((a, i) => place.some((b, j) => j > i && overlap(a, b))), place);
  check('two fit side by side on a 1440px screen', place[0].y === place[1].y && place[1].x > place[0].x, place);

  console.log('\nCharts fit their tiles\n');
  const fit = await page.evaluate(() => [...document.querySelectorAll('.dash-tile')].map(t => {
    const b = t.querySelector('.dash-tile-body'), host = b.querySelector('.bk-host');
    return { body: b.clientHeight, scroll: b.scrollHeight, chart: host ? host.offsetHeight : null };
  }));
  const charts = fit.filter(f => f.chart !== null);
  check('there are charts to measure', charts.length >= 2, fit);
  check('no chart is taller than its tile', charts.every(f => f.scroll <= f.body + 2), fit);
  check('...nor drawn at the fixed 340px default', charts.every(f => f.chart < 340), fit);
  // New tiles carry the engine's default height (340) in their settings;
  // the fitted height must not replace it there, or it would be saved.
  const saved = await page.evaluate(() => {
    const dflt = ((newTileSpec().viz || {}).style || {}).height;
    return { dflt, heights: dashTiles.map(t => ((t.viz || {}).style || {}).height) };
  });
  check('the fitted height is not saved into the tile\'s settings', saved.heights.every(h => h === saved.dflt), saved);

  console.log('\nTable tile\n');
  const tbl = await page.evaluate(() => {
    const td = document.querySelector('.dash-tile .dash-tile-table tbody td');
    const cs = td && getComputedStyle(td);
    return cs ? { left: cs.borderLeftWidth, bottom: cs.borderBottomWidth } : null;
  });
  check('the table has row rules only, as in Report', tbl && tbl.left === '0px' && tbl.bottom !== '0px', tbl);

  check('no uncaught page errors', errors.length === 0, errors);
  await browser.close();
  console.log(fails ? `\n${fails} FAILURE${fails === 1 ? '' : 'S'}\n` : '\nAll browser checks passed.\n');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
