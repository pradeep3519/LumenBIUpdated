/* ===========================================================================
   scripts/e2e-report-interactions.js — clicking charts: cross-filter the
   other visuals on the page, and drill down one level at a time. Every
   filtered number is checked against an answer computed here from the raw
   rows.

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
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 980 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  let acceptNext = false;
  page.on('dialog', d => { if (acceptNext) { acceptNext = false; d.accept(); } else d.dismiss(); });

  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await page.fill('#username', USER);
  await page.fill('#password', PASS);
  await Promise.all([page.waitForURL(u => !String(u).includes('login'), { timeout: 20000 }), page.click('button[type=submit]')]);
  await page.waitForFunction(() => typeof rawData !== 'undefined' && rawData.length > 0, null, { timeout: 30000 });
  await selectTableAndWait(page, 'sample:FundPerformance');

  const ids = await page.evaluate(() => {
    lmGoto('report');
    // Pinned, so the pane sits beside the visuals these checks click rather
    // than floating over the right-hand ones.
    lmSetRailPinned(true); lmSetRailCollapsed(false);
    newReport({ quiet: true });
    lmSetRailTab('paneViz');
    const mk = (type, o) => { addReportVisual(type); const v = currentPage().visuals.at(-1); Object.assign(v, o); return v.id; };
    const out = {
      chart: mk('column', { x: 20, y: 20, w: 480, h: 280, rows: ['Strategy'], cols: [], values: [{ name: 'NAV', agg: 'sum' }], title: 'NAV by strategy' }),
      table: mk('table', { x: 520, y: 20, w: 330, h: 280, rows: ['FundName'], cols: [], values: [{ name: 'AUM', agg: 'sum' }], title: 'AUM by fund' }),
      card: mk('card', { x: 870, y: 20, w: 240, h: 130, rows: [], cols: [], values: [{ name: 'AUM', agg: 'sum' }], title: 'Total AUM' }),
      multi: mk('column', { x: 20, y: 320, w: 830, h: 280, rows: ['Strategy', 'FundName'], cols: [], values: [{ name: 'AUM', agg: 'sum' }], title: 'AUM by strategy and fund' }),
      pie: mk('pie', { x: 870, y: 170, w: 300, h: 300, rows: ['Strategy'], cols: [], values: [{ name: 'AUM', agg: 'sum' }], title: 'AUM share' }),
    };
    selectedVisualIds = [];
    renderReportCanvas();
    return out;
  });
  await page.waitForTimeout(1500);

  const truth = await page.evaluate(() => {
    const strategies = [...new Set(rawData.map(r => String(r.Strategy)))];
    const pick = strategies[0];
    const rows = rawData.filter(r => String(r.Strategy) === pick);
    return {
      strategies, pick,
      funds: [...new Set(rows.map(r => String(r.FundName)))].sort(),
      aum: rows.reduce((a, r) => a + Number(r.AUM || 0), 0),
      allFunds: [...new Set(rawData.map(r => String(r.FundName)))].length,
      combos: new Set(rawData.map(r => r.Strategy + ' / ' + r.FundName)).size,
    };
  });
  const labels = id => page.evaluate(id => (window.reportVisualData[id] || { labels: [] }).labels.map(String), id);
  const cardValue = () => page.evaluate(id => window.reportVisualData[id].datasets[0].data[0], ids.card);
  // Click the middle of the bar for `label` through the chart's own hit area.
  const clickBar = async (id, label) => {
    const ls = await labels(id);
    const i = ls.indexOf(label);
    const box = await page.locator(`#rptVisualBody-${id} .bk-hit`).boundingBox();
    await page.mouse.click(box.x + box.width * (i + 0.5) / ls.length, box.y + box.height * 0.7);
    await page.waitForTimeout(600);
  };

  console.log('\nCross-filter\n');
  const before = await cardValue();
  await clickBar(ids.chart, truth.pick);
  const tableLabels = (await labels(ids.table)).sort();
  check(`clicking "${truth.pick}" filters the table to that strategy's funds`, JSON.stringify(tableLabels) === JSON.stringify(truth.funds), { got: tableLabels, want: truth.funds });
  check('...and the card to that strategy\u2019s total AUM', Math.abs((await cardValue()) - truth.aum) < 1e-6 * Math.max(1, truth.aum), { got: await cardValue(), want: truth.aum });
  check('...while the clicked chart keeps every strategy', (await labels(ids.chart)).length === truth.strategies.length);
  check('...and marks the clicked bar', !!(await page.$(`#rptVisualBody-${ids.chart} .bk-select-band`)));
  const chip = await page.textContent('#rptCrossFilterChip');
  check('a chip in the page bar says what is filtered', chip.includes('NAV by strategy') && chip.includes(`Strategy = ${truth.pick}`), chip);
  const pushed = await page.evaluate(id => mergedFiltersFor(findVisual(id)), ids.table);
  check('the SQL pushdown gets the same filter', JSON.stringify(pushed.Strategy) === JSON.stringify([truth.pick]), pushed);
  await clickBar(ids.chart, truth.pick);
  check('clicking the same bar again clears it', await page.evaluate(() => reportCrossFilter === null) && (await labels(ids.table)).length === truth.allFunds);
  await clickBar(ids.chart, truth.pick);
  await page.mouse.move(5, 900);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  check('Esc clears it', await page.evaluate(() => reportCrossFilter === null) && Math.abs((await cardValue()) - before) < 1e-6 * Math.max(1, before));
  await clickBar(ids.chart, truth.pick);
  await page.click('#rptCrossFilterChip button');
  await page.waitForTimeout(300);
  check('the chip\u2019s clear button clears it', await page.evaluate(() => reportCrossFilter === null && document.getElementById('rptCrossFilterChip').hidden));

  await page.evaluate(() => { const s = [...document.querySelectorAll('#rptPageList *')]; });
  const pieSlice = await page.$(`#rptVisualBody-${ids.pie} [data-bk-label="${truth.pick}"]`);
  check('pie slices are clickable', !!pieSlice);
  if (pieSlice) {
    await pieSlice.click();
    await page.waitForTimeout(500);
    check('...and clicking one cross-filters too', JSON.stringify((await labels(ids.table)).sort()) === JSON.stringify(truth.funds));
    await page.evaluate(() => clearCrossFilter());
  }

  await page.evaluate(id => { findVisual(id).interactions.crossFilter = false; renderOneVisual(findVisual(id)); }, ids.chart);
  await page.waitForTimeout(300);
  await clickBar(ids.chart, truth.pick);
  check('with cross-filter turned off for a visual, clicking it filters nothing', await page.evaluate(() => reportCrossFilter === null));
  await page.evaluate(id => { findVisual(id).interactions.crossFilter = true; renderOneVisual(findVisual(id)); }, ids.chart);

  console.log('\nTable rows\n');
  const fundTruth = await page.evaluate(() => {
    const fund = String(rawData[0].FundName);
    const rows = rawData.filter(r => String(r.FundName) === fund);
    return { fund, strategies: [...new Set(rows.map(r => String(r.Strategy)))].sort(), aum: rows.reduce((a, r) => a + Number(r.AUM || 0), 0) };
  });
  await page.click(`#rptVisualBody-${ids.table} tr[data-label="${fundTruth.fund}"]`);
  await page.waitForTimeout(500);
  check(`clicking the "${fundTruth.fund}" row filters the chart to its strategy`, JSON.stringify((await labels(ids.chart)).sort()) === JSON.stringify(fundTruth.strategies), await labels(ids.chart));
  check('...and the card to its AUM', Math.abs((await cardValue()) - fundTruth.aum) < 1e-6 * Math.max(1, fundTruth.aum), { got: await cardValue(), want: fundTruth.aum });
  const marks = await page.evaluate(id => ({
    sel: [...document.querySelectorAll(`#rptVisualBody-${id} tr.xf-selected`)].map(t => t.dataset.label),
    dim: document.querySelectorAll(`#rptVisualBody-${id} tr.xf-dimmed`).length,
    dash: typeof dashCrossFilter === 'undefined' ? null : dashCrossFilter,
  }), ids.table);
  check('...the clicked row is marked and the rest dimmed', JSON.stringify(marks.sel) === JSON.stringify([fundTruth.fund]) && marks.dim === truth.allFunds - 1, marks);
  check('...and the Dashboard\u2019s own filter is left alone (it used to be set from here)', !marks.dash, marks.dash);
  await page.evaluate(() => clearCrossFilter());
  await page.focus(`#rptVisualBody-${ids.table} tr[data-label="${fundTruth.fund}"]`);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(400);
  check('Enter on a focused row filters too', await page.evaluate(() => !!reportCrossFilter));
  await page.evaluate(() => clearCrossFilter());

  console.log('\nCombined categories and drill down\n');
  const combined = await labels(ids.multi);
  check('a chart with two category fields still shows them combined, as before', combined.length === truth.combos && combined.every(l => l.includes(' / ')), combined.slice(0, 2));
  const firstCombo = combined[0];
  const [cs, cf] = firstCombo.split(' / ');
  await clickBar(ids.multi, firstCombo);
  const pairs = await page.evaluate(() => reportCrossFilter && reportCrossFilter.pairs);
  check('clicking a combined bar filters by both fields', JSON.stringify(pairs) === JSON.stringify([['Strategy', cs], ['FundName', cf]]), pairs);
  await page.evaluate(() => clearCrossFilter());

  await page.hover(`.rpt-visual[data-id="${ids.multi}"] .rpt-visual-head`);
  check('it offers Drill down', !!(await page.$(`.rpt-visual[data-id="${ids.multi}"] .rpt-va-btn[data-act="drill"]`)));
  check('a single-field chart does not', !(await page.$(`.rpt-visual[data-id="${ids.chart}"] .rpt-va-btn[data-act="drill"]`)));
  await page.click(`.rpt-visual[data-id="${ids.multi}"] .rpt-va-btn[data-act="drill"]`);
  await page.waitForTimeout(600);
  check('drill mode shows the top level only', JSON.stringify((await labels(ids.multi)).sort()) === JSON.stringify(truth.strategies.slice().sort()), await labels(ids.multi));
  await clickBar(ids.multi, truth.pick);
  check(`clicking "${truth.pick}" drills into its funds`, JSON.stringify((await labels(ids.multi)).sort()) === JSON.stringify(truth.funds), await labels(ids.multi));
  const crumbs = await page.textContent(`.rpt-visual[data-id="${ids.multi}"] .rpt-drill-crumbs`);
  check('a breadcrumb shows the path', crumbs.includes('Strategy: All') && crumbs.includes(truth.pick) && crumbs.includes('by FundName'), crumbs);
  check('drilling does not filter the other visuals', (await labels(ids.table)).length === truth.allFunds);
  await page.click(`.rpt-visual[data-id="${ids.multi}"] .rpt-drill-crumbs button[data-depth="0"]`);
  await page.waitForTimeout(500);
  check('the breadcrumb goes back up', (await labels(ids.multi)).length === truth.strategies.length);
  await page.click(`.rpt-visual[data-id="${ids.multi}"] .rpt-va-btn[data-act="drill"]`);
  await page.waitForTimeout(500);
  check('turning drill mode off shows the combined view again', (await labels(ids.multi)).length === truth.combos);
  check('drill state is never saved into the report', await page.evaluate(id => !('drill' in findVisual(id)) && JSON.stringify(collectWorkspaceSnapshot()).indexOf('"path"') < 0, ids.multi));

  console.log('\nReaders\n');
  await page.evaluate(() => { markWorkspaceSaved(); setReportMode('view'); });
  await page.waitForTimeout(700);
  await clickBar(ids.chart, truth.pick);
  check('readers can click to filter in view mode', JSON.stringify((await labels(ids.table)).sort()) === JSON.stringify(truth.funds));
  check('...without creating unsaved work', await page.evaluate(() => !hasUnsavedChanges()));
  await page.evaluate(() => { clearCrossFilter(); setReportMode('edit'); });

  console.log('\nPages\n');
  await clickBar(ids.chart, truth.pick);
  await page.evaluate(() => { addReportPage ? addReportPage() : null; });
  await page.waitForTimeout(500);
  const onOther = await page.evaluate(() => ({ chip: document.getElementById('rptCrossFilterChip').hidden, page: currentPageId, cf: reportCrossFilter && reportCrossFilter.pageId }));
  check('a cross-filter stays on its own page', onOther.chip && onOther.cf !== onOther.page, onOther);

  check('no uncaught page errors', errors.length === 0, errors);
  acceptNext = true;
  await page.evaluate(() => newReport({ quiet: true }));
  await browser.close();
  console.log(fails ? `\n${fails} FAILURE${fails === 1 ? '' : 'S'}\n` : '\nAll browser checks passed.\n');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
