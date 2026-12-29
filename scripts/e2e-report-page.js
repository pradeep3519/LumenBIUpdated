/* ===========================================================================
   scripts/e2e-report-page.js — the report page is a fixed white sheet,
   centred on grey, as in Power BI.

   Checks: a new page is 1280x720, drawn at exactly that size times the zoom
   and centred; Auto and Fit to page fit the sheet; visuals cannot be dragged
   or resized off it; View > Page size changes it and it is saved; a page
   saved before sizes existed keeps every visual where it was.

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
const near = (a, b, tol = 2) => Math.abs(a - b) <= tol;

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || process.env.PW_CHROME || undefined });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  let answer = null;
  page.on('dialog', d => { if (d.type() === 'prompt' && answer !== null) { d.accept(answer); answer = null; } else d.accept(); });

  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await page.fill('#username', USER);
  await page.fill('#password', PASS);
  await Promise.all([page.waitForURL(u => !String(u).includes('login'), { timeout: 20000 }), page.click('button[type=submit]')]);
  await page.waitForFunction(() => typeof rawData !== 'undefined' && rawData.length > 0, null, { timeout: 30000 });
  // Pinned: these checks are about the page beside a docked pane, and the
  // floating one would cover the visuals they drag (e2e-report-rail.js
  // covers floating).
  await page.evaluate(() => { localStorage.removeItem('lmZoomPref'); lmGoto('report'); lmSetRailPinned(true); lmSetRailCollapsed(false); newReport({ quiet: true }); lmSetZoomMode('auto'); renderReportCanvas(); });
  await page.waitForTimeout(700);

  const geom = () => page.evaluate(() => {
    const c = document.getElementById('reportCanvas').getBoundingClientRect();
    const w = document.querySelector('#pivotViewWrap .rpt-canvas-wrap').getBoundingClientRect();
    return { c: { x: c.left, y: c.top, w: c.width, h: c.height }, wrap: { x: w.left, y: w.top, w: w.width, h: w.height },
      zoom: lmCanvasZoom, mode: lmZoomMode, size: currentPage().size, sheet: rptPageSize(currentPage()),
      bg: getComputedStyle(document.getElementById('reportCanvas')).backgroundColor,
      wrapBg: getComputedStyle(document.querySelector('#pivotViewWrap .rpt-canvas-wrap')).backgroundColor };
  });

  console.log('\nA new page\n');
  let g = await geom();
  check('is 1280 x 720 (16:9)', g.size && g.size.w === 1280 && g.size.h === 720, g.size);
  check('is drawn at its size times the zoom', near(g.c.w, 1280 * g.zoom) && near(g.c.h, 720 * g.zoom), g);
  check('Auto fits the width beside the panels, up to 100%', g.zoom <= 1 && g.c.w <= g.wrap.w - 40, g);
  check('is centred left to right', near(g.c.x - g.wrap.x, g.wrap.x + g.wrap.w - (g.c.x + g.c.w), 12), g);
  check('is a white sheet on a grey surround', g.bg !== g.wrapBg && /255, 255, 255|oklch\(1 0 0\)/.test(g.bg), [g.bg, g.wrapBg]);

  await page.evaluate(() => lmSetZoomMode('fitPage'));
  await page.waitForTimeout(300);
  g = await geom();
  check('Fit to page shows the whole sheet', g.c.h <= g.wrap.h && g.c.w <= g.wrap.w, g);
  await page.evaluate(() => lmSetZoom(1, 'manual'));
  await page.waitForTimeout(300);
  g = await geom();
  check('at 100% the sheet is exactly 1280 x 720 on screen', near(g.c.w, 1280) && near(g.c.h, 720), g.c);
  await page.evaluate(() => lmSetZoomMode('auto'));

  console.log('\nVisuals stay on the page\n');
  await page.evaluate(() => { addReportVisual('card'); const v = currentPage().visuals[0]; v.x = 100; v.y = 100; renderReportCanvas(); });
  await page.waitForTimeout(500);
  const vid = await page.evaluate(() => currentPage().visuals[0].id);
  const head = page.locator(`.rpt-visual[data-id="${vid}"] .rpt-visual-head`);
  const hb = await head.boundingBox();
  await page.mouse.move(hb.x + 20, hb.y + hb.height / 2);
  await page.mouse.down();
  await page.mouse.move(hb.x + 3000, hb.y + 3000, { steps: 6 });
  await page.mouse.up();
  let v = await page.evaluate(() => { const v = currentPage().visuals[0]; return { x: v.x, y: v.y, w: v.w, h: v.h }; });
  check('dragging past the corner stops at the page edge', v.x + v.w <= 1280 && v.y + v.h <= 720 && v.x + v.w >= 1240 && v.y + v.h >= 680, v);
  await page.evaluate(() => { const v = currentPage().visuals[0]; v.x = 900; v.y = 400; renderReportCanvas(); });
  await page.waitForTimeout(400);
  const handle = page.locator(`.rpt-visual[data-id="${vid}"] .rpt-resize-handle`);
  await page.locator(`.rpt-visual[data-id="${vid}"]`).hover();
  const rb = await handle.boundingBox();
  await page.mouse.move(rb.x + rb.width / 2, rb.y + rb.height / 2);
  await page.mouse.down();
  await page.mouse.move(rb.x + 2000, rb.y + 2000, { steps: 6 });
  await page.mouse.up();
  v = await page.evaluate(() => { const v = currentPage().visuals[0]; return { x: v.x, y: v.y, w: v.w, h: v.h }; });
  check('resizing stops at the page edge', v.x + v.w <= 1280 && v.y + v.h <= 720, v);
  g = await geom();
  check('...and the page stays 1280 x 720', g.sheet.w === 1280 && g.sheet.h === 720, g.sheet);

  console.log('\nPage size\n');
  await page.click('#lmRibbon-report .lm-rtab[data-lm-tab="View"]');
  const btn = page.locator('#lmRibbon-report .lm-rbig:has-text("Page size")');
  check('View has a Page size button', await btn.count() === 1);
  await btn.click();
  await page.waitForSelector('.lm-popup');
  const opts = await page.$$eval('.lm-popup button', bs => bs.map(b => b.textContent.trim()));
  check('it offers 16:9, 4:3, Letter and a custom size', ['16:9', '4:3', 'Letter', 'Custom'].every(k => opts.some(o => o.includes(k))), opts);
  check('...with the current size ticked', opts.some(o => o.startsWith('\u2713') && o.includes('16:9')), opts);
  await page.click('.lm-popup button:has-text("4:3")');
  await page.waitForTimeout(400);
  g = await geom();
  check('choosing 4:3 makes the page 960 x 720', g.size.w === 960 && g.size.h === 720, g.size);
  check('...drawn at the sheet size (grown to show the visual past 960)', near(g.c.w / g.c.h, g.sheet.w / g.sheet.h, 0.02), { c: g.c, sheet: g.sheet });
  check('...and the visual that sat past 960 is still shown (sheet grows)', g.sheet.w >= 960, g.sheet);
  await page.evaluate(() => { const v = currentPage().visuals[0]; v.x = 40; v.y = 40; });
  answer = '1000 x 1500';
  await btn.click();
  await page.click('.lm-popup button:has-text("Custom")');
  await page.waitForTimeout(400);
  g = await geom();
  check('a custom size is accepted', g.size.w === 1000 && g.size.h === 1500, g.size);
  const saved = await page.evaluate(() => JSON.parse(JSON.stringify(collectWorkspaceSnapshot().reportPages[0].size)));
  check('the size is saved with the report', saved && saved.w === 1000 && saved.h === 1500, saved);
  await page.evaluate(() => setReportPageSize(1280, 720));

  console.log('\nA page saved before sizes existed\n');
  const legacy = await page.evaluate(() => {
    const p = currentPage();
    delete p.size;
    p.visuals = [];
    addReportVisual('card'); addReportVisual('table');
    Object.assign(p.visuals[0], { x: 30, y: 30 });
    Object.assign(p.visuals[1], { x: 1300, y: 760, w: 400, h: 300 });
    renderReportCanvas(); lmReapplyZoom();
    return { sheet: rptPageSize(p), a: [p.visuals[0].x, p.visuals[0].y], b: [p.visuals[1].x, p.visuals[1].y], hasSize: 'size' in p };
  });
  check('keeps every visual where it was', legacy.a.join() === '30,30' && legacy.b.join() === '1300,760', legacy);
  check('gets a sheet big enough to show them all', legacy.sheet.w >= 1700 && legacy.sheet.h >= 1060, legacy.sheet);
  check('...without a size being written into it', !legacy.hasSize, legacy);
  check('...and a new page in it is 16:9', await page.evaluate(() => { addReportPage(); const s = currentPage().size; return s.w === 1280 && s.h === 720; }));

  console.log('\nOther views\n');
  await page.evaluate(() => { markWorkspaceSaved(); setReportMode('view'); });
  await page.waitForTimeout(400);
  g = await geom();
  check('View mode shows the same centred sheet', near(g.c.w / g.c.h, 1280 / 720, 0.02) && g.c.w <= g.wrap.w, g.c);
  await page.evaluate(() => setReportMode('edit'));

  check('no uncaught page errors', errors.length === 0, errors);
  await page.evaluate(() => { markWorkspaceSaved(); newReport({ quiet: true }); lmSetRailPinned(false); });
  await browser.close();
  console.log(fails ? `\n${fails} FAILURE${fails > 1 ? 'S' : ''}` : '\nAll browser checks passed.');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
