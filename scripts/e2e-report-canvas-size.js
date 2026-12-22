/* ===========================================================================
   scripts/e2e-report-canvas-size.js

   The report canvas must fill the space it is given, whatever changed that
   space. Until 2026-12-21 it was only re-measured on a window resize, so at
   1024px it stayed 265px wide (measured while the side panes still took the
   room) beside a block of empty grey, and collapsing the sidebar left a gap
   too.

   Since 2026-12-22 the canvas is a fixed page (1280x720 by default), so
   "fills its space" means: in Auto the page uses the width it is given, up
   to 100%, and is never wider than it. At a fixed zoom it is centred.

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

// How much of the container's width the canvas covers, and whether there is
// a block of empty space beside it.
const measure = page => page.evaluate(() => {
  const wrap = document.querySelector('#pivotViewWrap .rpt-canvas-wrap');
  const sizer = document.getElementById('reportCanvasSizer');
  return { wrap: wrap.clientWidth, sizer: Math.round(sizer.getBoundingClientRect().width), zoom: lmCanvasZoom };
});
// The wrapper keeps a 24px gutter each side (plus 4px for a scrollbar).
const fills = m => m.sizer <= m.wrap && (m.zoom >= 0.999 || m.sizer >= m.wrap - 48 - 8);
// Centred: equal gaps left and right.
const centred = page => page.evaluate(() => {
  const w = document.querySelector('#pivotViewWrap .rpt-canvas-wrap').getBoundingClientRect();
  const c = document.getElementById('reportCanvasSizer').getBoundingClientRect();
  return Math.abs((c.left - w.left) - (w.right - c.right)) <= 12;
});

async function openReport(browser, width) {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => d.dismiss());
  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await page.fill('#username', USER);
  await page.fill('#password', PASS);
  await Promise.all([page.waitForURL(u => !String(u).includes('login'), { timeout: 20000 }), page.click('button[type=submit]')]);
  await page.waitForFunction(() => typeof rawData !== 'undefined' && rawData.length > 0, null, { timeout: 30000 });
  await page.evaluate(() => lmGoto('report'));
  await page.waitForTimeout(400);
  return { page, errors };
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || process.env.PW_CHROME || undefined });
  console.log('\nThe report page fits its space\n');

  const narrow = await openReport(browser, 1024);
  let m = await measure(narrow.page);
  check('at 1024px (panes become drawers) the canvas fills the width', fills(m), m);

  // Opening and closing the panes drawer must not leave it short either.
  // The drawer toggle specifically: the alignment toolbar's buttons share
  // the panel-toggle-btn class.
  const opened = await narrow.page.evaluate(async () => {
    const t = document.querySelector('#pivotViewWrap .panel-toggle-btn[data-for=".pbi-rail"]');
    t.click();
    await new Promise(r => setTimeout(r, 300));
    const wasOpen = document.getElementById('pbiRail').classList.contains('open');
    t.click();
    return wasOpen;
  });
  check('the panes drawer opens from its toggle', opened);
  await narrow.page.waitForTimeout(300);
  m = await measure(narrow.page);
  check('...and still does after opening and closing the drawer', fills(m), m);

  // Re-measuring must settle, not loop. Count applies over a quiet second.
  const applies = await narrow.page.evaluate(async () => {
    let n = 0;
    const orig = window.lmApplyCanvasZoom;
    window.lmApplyCanvasZoom = function () { n++; return orig.apply(this, arguments); };
    await new Promise(r => setTimeout(r, 1000));
    window.lmApplyCanvasZoom = orig;
    return n;
  });
  check('re-measuring settles instead of looping', applies <= 1, `applies in 1s idle: ${applies}`);
  check('no uncaught page errors at 1024px', narrow.errors.length === 0, narrow.errors);
  await narrow.page.close();

  const wide = await openReport(browser, 1440);
  m = await measure(wide.page);
  check('at 1440px the canvas fills the space between the panes', fills(m), m);
  const before = m.wrap;
  await wide.page.evaluate(() => lmToggleSidebar());
  await wide.page.waitForTimeout(500);
  m = await measure(wide.page);
  check('collapsing the sidebar gives the canvas the freed width', m.wrap > before && fills(m), { before, after: m });
  await wide.page.evaluate(() => lmToggleSidebar());
  await wide.page.waitForTimeout(500);

  // A window resize still works, both ways.
  await wide.page.setViewportSize({ width: 1100, height: 900 });
  await wide.page.waitForTimeout(500);
  m = await measure(wide.page);
  check('resizing the window down to 1100px refits', fills(m), m);
  await wide.page.setViewportSize({ width: 1440, height: 900 });
  await wide.page.waitForTimeout(500);
  m = await measure(wide.page);
  check('...and back up to 1440px', fills(m), m);

  // A fixed zoom keeps its meaning: at 50% the page is half size, centred,
  // not stretched to cover the view.
  await wide.page.evaluate(() => lmSetZoom(0.5, 'manual'));
  await wide.page.waitForTimeout(200);
  m = await measure(wide.page);
  check('at 50% zoom the page is half size and centred', m.zoom === 0.5 && m.sizer <= m.wrap && await centred(wide.page), m);
  await wide.page.evaluate(() => lmSetZoom(1, 'manual'));
  check('no uncaught page errors at 1440px', wide.errors.length === 0, wide.errors);

  await browser.close();
  console.log(fails ? `\n${fails} FAILURE${fails === 1 ? '' : 'S'}\n` : '\nAll browser checks passed.\n');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
