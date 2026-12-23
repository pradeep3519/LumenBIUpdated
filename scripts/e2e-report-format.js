/* ===========================================================================
   scripts/e2e-report-format.js — the Report's Format tab, Power BI layout.

   Checks: the type gallery shows on Build only (and when nothing is
   selected); Visual | General sub-tabs; every section the type supports;
   header switches change the setting and the visual; search filters across
   both sub-tabs; General edits title, font and size, kept on the page.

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
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => d.accept());

  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await page.fill('#username', USER);
  await page.fill('#password', PASS);
  await Promise.all([page.waitForURL(u => !String(u).includes('login'), { timeout: 20000 }), page.click('button[type=submit]')]);
  await page.waitForFunction(() => typeof rawData !== 'undefined' && rawData.length > 0, null, { timeout: 30000 });
  await page.evaluate(() => {
    lmGoto('report'); newReport({ quiet: true }); rbaAddStarterPage();
    const bar = currentPage().visuals.find(v => v.type === 'bar' || v.type === 'column') || currentPage().visuals[1];
    window.__bar = bar.id;
    selectedVisualIds = [bar.id]; renderReportCanvas(); renderPropertiesPanel();
  });
  await page.waitForTimeout(800);
  const vis = () => page.evaluate(() => { const v = findVisual(window.__bar); return { w: v.w, h: v.h, x: v.x, y: v.y, title: v.title, font: v.font || '', legend: getCfgFrom(v.viz, 'legend.show') }; });
  const galleryShown = () => page.evaluate(() => !document.getElementById('rptVizGallery').hidden && document.getElementById('rptVizGallery').offsetHeight > 0);
  const cardNames = () => page.$$eval('#rfpCards .rfp-card .rfp-name', els => els.map(e => e.textContent));

  console.log('\nThe gallery belongs to Build\n');
  check('Build shows the type gallery', await galleryShown());
  await page.click('#rptVizMode button[data-tab="format"]');
  await page.waitForTimeout(300);
  check('Format hides it', !(await galleryShown()));
  await page.click('#rptVizMode button[data-tab="analytics"]');
  check('Analytics hides it', !(await galleryShown()));
  await page.evaluate(() => { selectedVisualIds = []; renderReportCanvas(); renderPropertiesPanel(); });
  check('with nothing selected it shows on any tab (it is how a visual is added)', await galleryShown());
  await page.evaluate(() => { selectedVisualIds = [window.__bar]; renderReportCanvas(); });
  await page.click('#rptVizMode button[data-tab="format"]');
  await page.waitForTimeout(300);

  console.log('\nVisual\n');
  let names = await cardNames();
  check('the Visual sub-tab is open first', await page.$eval('.rfp-sub .active', b => b.textContent) === 'Visual');
  check('it offers every section of the type, not just the basic four', ['Chart title', 'Legend', 'Data labels', 'Tooltip', 'X axis', 'Y axis', 'Colours'].every(n => names.includes(n)), names);
  check('cards start closed', await page.$$eval('#rfpCards .rfp-card.open', e => e.length) === 0);
  await page.click('.rfp-card[data-rfp-card="v:X axis"] .rfp-head');
  check('clicking a card opens it', await page.$$eval('.rfp-card[data-rfp-card="v:X axis"] .fmt-row', e => e.length) >= 2);
  await page.keyboard.press('Enter');
  check('Enter on its header closes it again', await page.$$eval('.rfp-card[data-rfp-card="v:X axis"].open', e => e.length) === 0);
  const legendBefore = (await vis()).legend;
  const legendsOnChart = () => page.evaluate(() => document.querySelectorAll(`.rpt-visual[data-id="${window.__bar}"] .bk-legend, .rpt-visual[data-id="${window.__bar}"] [class*="legend"]`).length);
  const shownBefore = await legendsOnChart();
  await page.click('.rfp-card[data-rfp-card="v:Legend"] .rfp-switch');
  await page.waitForTimeout(400);
  const after = await vis();
  check('the Legend header switch changes the setting', after.legend === !legendBefore, [legendBefore, after.legend]);
  check('...and the chart', (await legendsOnChart()) !== shownBefore, [shownBefore, await legendsOnChart()]);
  check('...and the card shows it is off', await page.$$eval('.rfp-card[data-rfp-card="v:Legend"].off', e => e.length) === (after.legend ? 0 : 1));
  check('...without opening the card', await page.$$eval('.rfp-card[data-rfp-card="v:Legend"].open', e => e.length) === 0);
  await page.click('.rfp-card[data-rfp-card="v:Legend"] .rfp-switch');
  await page.click('#rfpToggleAll');
  check('Expand all opens every card', await page.$$eval('#rfpCards .rfp-card:not(.open)', e => e.length) === 0);
  await page.click('#rfpToggleAll');

  console.log('\nSearch\n');
  await page.fill('#rfpSearch', 'axis');
  names = await cardNames();
  check('"axis" finds the two axes', names.includes('X axis') && names.includes('Y axis') && !names.includes('Legend'), names);
  check('...open, so the settings are in view', await page.$$eval('#rfpCards .rfp-card:not(.open)', e => e.length) === 0);
  await page.fill('#rfpSearch', 'width');
  names = await cardNames();
  check('search covers General too ("width" finds Size and position)', names.includes('Size and position'), names);
  await page.fill('#rfpSearch', 'zzqq');
  check('no match says so', /No format setting matches/.test(await page.textContent('#rfpCards')));
  await page.fill('#rfpSearch', '');

  console.log('\nGeneral\n');
  await page.click('[data-rfp-sub="general"]');
  names = await cardNames();
  check('General has Title, Font, Size and position', ['Title', 'Font', 'Size and position'].every(n => names.includes(n)), names);
  await page.click('.rfp-card[data-rfp-card="g:title"] .rfp-head');
  await page.fill('.rfp-card[data-rfp-card="g:title"] input', 'Assets by fund');
  await page.waitForTimeout(300);
  check('the title changes the visual header', (await vis()).title === 'Assets by fund' &&
    /Assets by fund/.test(await page.textContent(`.rpt-visual[data-id="${await page.evaluate(() => window.__bar)}"] .rpt-visual-title`)));
  await page.click('.rfp-card[data-rfp-card="g:font"] .rfp-head');
  const fontVal = await page.$eval('#rptVisualFont option:nth-child(2)', o => o.value);
  await page.selectOption('#rptVisualFont', fontVal);
  check('the font is set on the visual', (await vis()).font === fontVal, [fontVal, (await vis()).font]);
  await page.click('.rfp-card[data-rfp-card="g:pos"] .rfp-head');
  await page.fill('input[data-rfp-key="w"]', '600'); await page.press('input[data-rfp-key="w"]', 'Tab');
  await page.waitForTimeout(300);
  check('width can be typed', (await vis()).w === 600, await vis());
  await page.fill('input[data-rfp-key="x"]', '5000'); await page.press('input[data-rfp-key="x"]', 'Tab');
  await page.waitForTimeout(300);
  let v = await vis();
  check('a position past the page is kept on the page', v.x + v.w <= 1280, v);
  check('...and the box shows the kept value', Number(await page.inputValue('input[data-rfp-key="x"]')) === v.x);

  console.log('\nOther visuals\n');
  await page.evaluate(() => { selectedVisualIds = [currentPage().visuals.find(x => x.type === 'card').id]; renderReportCanvas(); renderPropertiesPanel(); });
  await page.click('[data-rfp-sub="visual"]');
  names = await cardNames();
  check('a Card gets its own sections', names.length >= 1 && !names.includes('X axis'), names);

  check('no uncaught page errors', errors.length === 0, errors);
  await page.evaluate(() => { markWorkspaceSaved(); newReport({ quiet: true }); });
  await browser.close();
  console.log(fails ? `\n${fails} FAILURE${fails > 1 ? 'S' : ''}` : '\nAll browser checks passed.');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
