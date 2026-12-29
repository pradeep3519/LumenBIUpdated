/* ===========================================================================
   scripts/e2e-canvas-autofit.js — the report page re-fits when panes open
   and close, instead of being cut off behind them (owner screenshot,
   2026-12-22: visuals ran under the Visualizations pane with a scrollbar).

   Auto (the default zoom) shrinks the page to the width available, never
   past 100%, and keeps doing so. A zoom the person picks is remembered.

   Env:  PIVOT_URL / PIVOT_BASE, PIVOT_USER, PIVOT_PASS, CHROMIUM_PATH / PW_CHROME
   =========================================================================== */

const { chromium } = require('playwright');
const { selectTableAndWait } = require('./e2e-table');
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
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  let acceptNext = false;
  page.on('dialog', d => { if (acceptNext) { acceptNext = false; d.accept(); } else d.dismiss(); });

  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => { localStorage.removeItem('lmZoomPref'); localStorage.removeItem('lmRail'); });
  await page.fill('#username', USER);
  await page.fill('#password', PASS);
  await Promise.all([page.waitForURL(u => !String(u).includes('login'), { timeout: 20000 }), page.click('button[type=submit]')]);
  await page.waitForFunction(() => typeof rawData !== 'undefined' && rawData.length > 0, null, { timeout: 30000 });
  await selectTableAndWait(page, 'sample:FundPerformance');

  // A page as wide as the one in the screenshot (visuals out to ~1280px).
  await page.evaluate(() => {
    lmGoto('report'); newReport({ quiet: true });
    const mk = (type, o) => { addReportVisual(type); Object.assign(currentPage().visuals.at(-1), o); };
    mk('card', { x: 16, y: 16, w: 300, h: 150, rows: [], cols: [], values: [{ name: 'AUM', agg: 'sum' }] });
    mk('line', { x: 332, y: 16, w: 932, h: 240, rows: ['Date'], cols: [], values: [{ name: 'AUM', agg: 'sum' }] });
    mk('bar', { x: 332, y: 272, w: 932, h: 228, rows: ['FundName'], cols: [], values: [{ name: 'AUM', agg: 'sum' }] });
    selectedVisualIds = []; renderReportCanvas();
  });
  await page.waitForTimeout(900);

  const st = () => page.evaluate(() => {
    const wrap = document.querySelector('#pivotViewWrap .rpt-canvas-wrap');
    const right = Math.max(...[...document.querySelectorAll('#reportCanvas > .rpt-visual')].map(v => v.getBoundingClientRect().right));
    return { mode: lmZoomMode, zoom: +lmCanvasZoom.toFixed(3), overflowX: wrap.scrollWidth - wrap.clientWidth, wrapRight: Math.round(wrap.getBoundingClientRect().right), visRight: Math.round(right) };
  });

  console.log('\nAuto is the default\n');
  let s = await st();
  check('the default zoom is Auto', s.mode === 'auto', s.mode);
  check('a page wider than the canvas area is shrunk to fit it', s.zoom < 1 && s.overflowX <= 1, s);
  check('...so no visual is cut off behind the pane', s.visRight <= s.wrapRight, s);
  const withRail = s.zoom;

  console.log('\nOpening and closing panes\n');
  // The tools pane floats over the canvas by default (2026-12-29), so opening
  // or closing it must not move the page at all.
  await page.click('#railCollapseBtn');
  await page.waitForTimeout(500);
  s = await st();
  check('closing the floating pane leaves the page where it is', Math.abs(s.zoom - withRail) < 0.005, { before: withRail, s });
  await page.click('#rptToolStrip .lm-tool[data-tool="build"]');
  await page.waitForTimeout(500);
  check('...and so does opening it', Math.abs((await st()).zoom - withRail) < 0.005);
  // Pinned, it docks beside the canvas, so the page refits around it.
  await page.click('#railPinBtn');
  await page.waitForTimeout(600);
  s = await st();
  const pinnedZoom = s.zoom;
  check('pinning it shrinks the page to fit beside it, nothing hidden behind it', s.zoom < withRail && s.visRight <= s.wrapRight && s.overflowX <= 1, s);
  await page.click('#railCollapseBtn');
  await page.waitForTimeout(600);
  s = await st();
  check('closing a pinned pane gives the page the room back (it grows)', s.zoom > pinnedZoom && s.overflowX <= 1, { pinnedZoom, s });
  await page.click('#rptToolStrip .lm-tool[data-tool="build"]');
  await page.waitForTimeout(600);
  s = await st();
  check('opening it again shrinks the page to fit, nothing hidden behind it', Math.abs(s.zoom - pinnedZoom) < 0.01 && s.visRight <= s.wrapRight, s);
  await page.click('#railPinBtn');            // back to floating for the checks below
  await page.waitForTimeout(600);
  await page.evaluate(() => { if (typeof lmToggleSidebar === 'function') lmToggleSidebar(); });
  await page.waitForTimeout(600);
  s = await st();
  check('collapsing the left sidebar re-fits too', s.zoom > withRail && s.overflowX <= 1, s);
  await page.evaluate(() => { if (typeof lmToggleSidebar === 'function') lmToggleSidebar(); });
  await page.waitForTimeout(600);

  console.log('\nA wide window\n');
  // The page is 1280 wide; with room to spare Auto stops at 100%.
  await page.setViewportSize({ width: 2200, height: 1000 });
  await page.waitForTimeout(700);
  s = await st();
  check('Auto never enlarges past 100%', s.zoom === 1, s.zoom);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForTimeout(700);

  console.log('\nThe person\u2019s choice\n');
  await page.evaluate(() => { lmSetZoom(0.75, 'manual'); markWorkspaceSaved(); });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => typeof lmZoomMode !== 'undefined', null, { timeout: 20000 });
  check('a chosen zoom is remembered after a reload', await page.evaluate(() => lmZoomMode === 'manual' && Math.abs(lmCanvasZoom - 0.75) < 0.001));
  await page.evaluate(() => lmSetZoomMode('auto'));
  check('...and Auto can be picked again', await page.evaluate(() => JSON.parse(localStorage.getItem('lmZoomPref')).mode === 'auto'));

  check('no uncaught page errors', errors.length === 0, errors);
  await page.evaluate(() => localStorage.removeItem('lmZoomPref'));
  await browser.close();
  console.log(fails ? `\n${fails} FAILURE${fails === 1 ? '' : 'S'}\n` : '\nAll browser checks passed.\n');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
