/* ===========================================================================
   scripts/e2e-report-bookmarks.js — bookmarks capture filters, survive a
   save and reload, can be removed, and start empty in a new report (S4 in
   docs/AUDIT.md section 6b).

   Before 2026-12-21 bookmarks were a page variable (gone on reload, never
   saved with the report), and they copied filter state through JSON, which
   turns each Set of filter values into {}. So a bookmark captured no
   filters, and applying one made the filter code throw.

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

async function signIn(page) {
  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await page.fill('#username', USER);
  await page.fill('#password', PASS);
  await Promise.all([page.waitForURL(u => !String(u).includes('login'), { timeout: 20000 }), page.click('button[type=submit]')]);
  await page.waitForFunction(() => typeof rawData !== 'undefined' && rawData.length > 0, null, { timeout: 30000 });
  await page.waitForTimeout(1500);
}

let cleanup = async () => {};

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || process.env.PW_CHROME || undefined });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  let nextName = null;
  let acceptConfirm = false;
  const confirms = [];
  page.on('dialog', d => {
    if (d.type() === 'prompt' && nextName) return d.accept(nextName);
    if (d.type() === 'confirm') { confirms.push(d.message()); return acceptConfirm ? d.accept() : d.dismiss(); }
    return d.dismiss();
  });

  console.log('\nBookmarks\n');
  await signIn(page);
  await selectTableAndWait(page, 'sample:FundPerformance');

  // A report with one table visual, so a filter shows up as fewer rows.
  const vid = await page.evaluate(() => {
    lmGoto('report');
    newReport({ quiet: true });
    addReportVisual('table');
    const v = currentPage().visuals[0];
    Object.assign(v, { x: 20, y: 20, w: 600, h: 400, rows: ['FundName'], cols: [], values: [{ name: 'NAV', agg: 'sum' }] });
    renderReportCanvas();
    return v.id;
  });
  const rowsShown = () => page.evaluate(id => {
    const body = document.getElementById('rptVisualBody-' + id);
    return body ? body.querySelectorAll('tbody tr').length : -1;
  }, vid);
  await page.waitForTimeout(500);
  const allRows = await rowsShown();

  // Filter to one strategy and bookmark it.
  await page.evaluate(() => { reportFilters = { Strategy: new Set(['Credit']) }; renderAllViews(); });
  await page.waitForTimeout(500);
  const creditRows = await rowsShown();
  nextName = 'Credit only';
  await page.evaluate(() => lmAddBookmark());
  nextName = 'Everything';
  await page.evaluate(() => { reportFilters = {}; renderAllViews(); lmAddBookmark(); });
  await page.waitForTimeout(400);
  check('the filter narrows the table (so the test means something)', creditRows > 0 && creditRows < allRows, { allRows, creditRows });

  const stored = await page.evaluate(() => lmBookmarks.map(b => ({ name: b.name, f: b.reportFilters })));
  check('a bookmark captures the filter values', stored[0] && JSON.stringify(stored[0].f) === JSON.stringify({ Strategy: ['Credit'] }), stored);

  await page.evaluate(() => lmApplyBookmark(0));
  await page.waitForTimeout(500);
  check('applying it restores the filter, without errors', (await rowsShown()) === creditRows && errors.length === 0, { rows: await rowsShown(), creditRows, errors });

  // Save, reload the page, open the report again.
  const reportId = await page.evaluate(async () => {
    document.getElementById('reportNameInput').value = 'Bookmark test ' + Date.now();
    await saveReport();
    return currentReportId;
  });
  check('the report saved', !!reportId, reportId);
  // Delete it however this test ends: a saved report left behind is opened
  // at start-up by every later browser test.
  cleanup = async () => {
    try { await page.evaluate(async id => { await fetch('/api/reports/' + id, { method: 'DELETE' }); }, reportId); } catch (e) { /* page gone */ }
  };
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => typeof rawData !== 'undefined' && rawData.length > 0, null, { timeout: 30000 });
  await page.waitForTimeout(1500);
  await page.evaluate(async id => { await loadReport(id); lmGoto('report'); }, reportId);
  await page.waitForTimeout(800);
  const reloaded = await page.evaluate(() => lmBookmarks.map(b => b.name));
  check('bookmarks come back with the saved report', JSON.stringify(reloaded) === JSON.stringify(['Credit only', 'Everything']), reloaded);
  await page.evaluate(() => lmApplyBookmark(0));
  await page.waitForTimeout(500);
  check('...and still apply after the reload', (await rowsShown()) === creditRows, { rows: await rowsShown(), creditRows });

  // Remove one through the menu's remove button.
  await page.evaluate(() => lmBookmarksMenu());
  await page.waitForTimeout(200);
  const removable = await page.locator('.lm-popup .lm-popup-remove').count();
  check('each bookmark in the menu has a remove button', removable === 2, removable);
  await page.locator('.lm-popup .lm-popup-remove').first().click();
  await page.waitForTimeout(200);
  const left = await page.evaluate(() => lmBookmarks.map(b => b.name));
  check('removing one leaves the other', JSON.stringify(left) === JSON.stringify(['Everything']), left);

  // Removing a bookmark is an unsaved change, so a new report asks first.
  // Then it starts without the old report's bookmarks.
  acceptConfirm = true;
  const before = confirms.length;
  await page.evaluate(() => newReport({ quiet: true }));
  check('removing a bookmark counts as unsaved: Create report asks first', confirms.length === before + 1, confirms.slice(before));
  check('a new report has no bookmarks', (await page.evaluate(() => lmBookmarks.length)) === 0);
  check('no uncaught page errors', errors.length === 0, errors);

  await cleanup();
  await browser.close();
  console.log(fails ? `\n${fails} FAILURE${fails === 1 ? '' : 'S'}\n` : '\nAll browser checks passed.\n');
  process.exit(fails ? 1 : 0);
})().catch(async e => { console.error(e); await cleanup(); process.exit(1); });
