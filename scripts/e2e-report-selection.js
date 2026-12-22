/* ===========================================================================
   scripts/e2e-report-selection.js — selecting a visual is cheap (S2 in
   docs/AUDIT.md section 6b).

   Selecting used to rebuild the whole canvas, so one click re-rendered,
   re-aggregated and re-animated every visual on the page. It now changes the
   frames' selected class in place. This checks that nothing re-renders, and
   that everything selection drives still follows: the frames, the format
   pane, the Fields ticks, Shift-click multi-select, and a page switch.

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
  const page = await browser.newPage({ viewport: { width: 1600, height: 950 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => d.dismiss());

  console.log('\nSelecting visuals\n');
  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await page.fill('#username', USER);
  await page.fill('#password', PASS);
  await Promise.all([page.waitForURL(u => !String(u).includes('login'), { timeout: 20000 }), page.click('button[type=submit]')]);
  await page.waitForFunction(() => typeof rawData !== 'undefined' && rawData.length > 0, null, { timeout: 30000 });
  await page.waitForTimeout(1500);
  await selectTableAndWait(page, 'sample:FundPerformance');

  const ids = await page.evaluate(() => {
    lmGoto('report');
    newReport({ quiet: true });
    const mk = (type, x, y, rows, values) => {
      addReportVisual(type);
      const v = currentPage().visuals[currentPage().visuals.length - 1];
      Object.assign(v, { x, y, w: 420, h: 260, rows, cols: [], values });
      return v.id;
    };
    const out = [
      mk('column', 20, 20, ['Strategy'], [{ name: 'NAV', agg: 'sum' }]),
      mk('line', 460, 20, ['YearMonth'], [{ name: 'AUM', agg: 'sum' }]),
      mk('table', 20, 300, ['FundName'], [{ name: 'AUM', agg: 'sum' }]),
      mk('card', 460, 300, [], [{ name: 'NAV', agg: 'avg' }]),
    ];
    selectedVisualIds = [];
    renderReportCanvas();
    window.__renders = 0;
    const orig = window.renderOneVisual;
    window.renderOneVisual = function () { window.__renders++; return orig.apply(this, arguments); };
    return out;
  });
  await page.waitForTimeout(600);
  // Count from here: renders still settling after the build (the canvas size
  // observer, a slow chart) are not the click's doing, and counting them made
  // this check flaky in the full run.
  await page.evaluate(() => { window.__renders = 0; });

  const state = () => page.evaluate(() => ({
    renders: window.__renders,
    selectedFrames: [...document.querySelectorAll('#reportCanvas > .rpt-visual.selected')].map(f => f.dataset.id),
    ticked: [...document.querySelectorAll('#rptFieldsTree input[type=checkbox]:checked')].map(c => c.closest('.pbi-field-row') && c.closest('.pbi-field-row').textContent.trim()).filter(Boolean),
    title: (document.querySelector('#rptPropsBody input') || {}).value || '',
    propsText: (document.getElementById('rptPropsBody') || {}).innerText || '',
  }));

  // A real click on the column visual's frame.
  await page.click(`#reportCanvas > .rpt-visual[data-id="${ids[0]}"] .rpt-visual-head`);
  await page.waitForTimeout(400);
  let s = await state();
  check('clicking a visual re-renders no visual', s.renders === 0, s.renders);
  check('...marks only that frame selected', JSON.stringify(s.selectedFrames) === JSON.stringify([ids[0]]), s.selectedFrames);
  check('...shows it in the format pane', /column/i.test(s.title) || /column/i.test(s.propsText), s.title);
  check('...and ticks its fields in the Fields pane', s.ticked.some(t => /Strategy/.test(t)) && s.ticked.some(t => /NAV/.test(t)), s.ticked);

  await page.click(`#reportCanvas > .rpt-visual[data-id="${ids[2]}"] .rpt-visual-head`, { modifiers: ['Shift'] });
  await page.waitForTimeout(400);
  s = await state();
  check('Shift-click adds to the selection', s.selectedFrames.length === 2 && s.selectedFrames.includes(ids[0]) && s.selectedFrames.includes(ids[2]), s.selectedFrames);
  check('...and the format pane says how many are selected', /2 visuals selected/i.test(s.propsText), s.propsText.slice(0, 80));
  check('...still without re-rendering any visual', s.renders === 0, s.renders);

  // A new page: its visual has no frame on the current canvas yet.
  const other = await page.evaluate(() => {
    addReportPage();
    addReportVisual('card');
    const v = currentPage().visuals[0];
    Object.assign(v, { x: 20, y: 20, w: 300, h: 160, rows: [], cols: [], values: [{ name: 'AUM', agg: 'sum' }] });
    renderReportCanvas();
    return v.id;
  });
  await page.waitForTimeout(400);
  await page.evaluate(id => selectVisual(id), other);
  await page.waitForTimeout(200);
  s = await state();
  check('selecting on another page marks that page\'s visual', JSON.stringify(s.selectedFrames) === JSON.stringify([other]), s.selectedFrames);
  check('no uncaught page errors', errors.length === 0, errors);

  await browser.close();
  console.log(fails ? `\n${fails} FAILURE${fails === 1 ? '' : 'S'}\n` : '\nAll browser checks passed.\n');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
