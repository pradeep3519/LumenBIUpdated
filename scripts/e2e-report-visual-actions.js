/* ===========================================================================
   scripts/e2e-report-visual-actions.js — the buttons on a visual's header:
   Focus, Show data, Sort, Export, More. Sort orders are checked against
   totals computed here from the raw rows, not read back from the app.

   Env:  PIVOT_URL / PIVOT_BASE, PIVOT_USER, PIVOT_PASS, CHROMIUM_PATH / PW_CHROME
   =========================================================================== */

const fs = require('fs');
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
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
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
    // Pinned, so the panes sit beside the visuals these checks click rather
    // than floating over them.
    lmSetRailPinned(true); lmSetRailCollapsed(false);
    newReport({ quiet: true });
    addReportVisual('column');
    const c = currentPage().visuals.at(-1);
    Object.assign(c, { x: 20, y: 20, w: 520, h: 300, rows: ['FundName'], cols: [], values: [{ name: 'AUM', agg: 'sum' }], title: 'AUM by fund' });
    addReportVisual('table');
    const t = currentPage().visuals.at(-1);
    Object.assign(t, { x: 560, y: 20, w: 320, h: 300, rows: ['Strategy'], cols: [], values: [{ name: 'NAV', agg: 'sum' }], title: 'NAV by strategy' });
    selectedVisualIds = [];
    renderReportCanvas();
    return { chart: c.id, table: t.id };
  });
  await page.waitForTimeout(1300);

  // Independent answers.
  const truth = await page.evaluate(() => {
    const sum = (key, val) => { const m = {}; rawData.forEach(r => { m[r[key]] = (m[r[key]] || 0) + Number(r[val] || 0); }); return m; };
    return { aum: sum('FundName', 'AUM'), nav: sum('Strategy', 'NAV') };
  });
  const order = (m, dir) => Object.keys(m).sort((a, b) => dir === 'desc' ? m[b] - m[a] : m[a] - m[b]);
  const shown = id => page.evaluate(id => window.reportVisualData[id].labels.map(String), id);

  console.log('\nThe toolbar\n');
  const vis = id => page.evaluate(id => getComputedStyle(document.querySelector(`.rpt-visual[data-id="${id}"] .rpt-va`)).opacity, id);
  await page.mouse.move(5, 500);
  check('the toolbar is out of the way until you point at the visual', (await vis(ids.chart)) === '0');
  await page.hover(`.rpt-visual[data-id="${ids.chart}"] .rpt-visual-head`);
  await page.waitForTimeout(250);
  check('pointing at it shows the toolbar', (await vis(ids.chart)) === '1');
  const acts = await page.$$eval(`.rpt-visual[data-id="${ids.chart}"] .rpt-va-btn`, bs => bs.map(b => b.dataset.act + ':' + b.getAttribute('aria-label')));
  check('Focus, Show data, Sort, Export and More are there, each labelled', ['focus', 'data', 'sort', 'export', 'more'].every(a => acts.some(x => x.startsWith(a + ':') && x.length > a.length + 2)), acts);

  console.log('\nSort\n');
  const pickSort = async (id, label) => {
    await page.hover(`.rpt-visual[data-id="${id}"] .rpt-visual-head`);
    await page.click(`.rpt-visual[data-id="${id}"] .rpt-va-btn[data-act="sort"]`);
    await page.click(`.rpt-va-menu button:has-text("${label}")`);
    await page.waitForTimeout(500);
  };
  await pickSort(ids.chart, 'Largest first');
  check('Largest first orders the funds by total AUM, biggest first', JSON.stringify(await shown(ids.chart)) === JSON.stringify(order(truth.aum, 'desc')), { got: await shown(ids.chart), want: order(truth.aum, 'desc') });
  check('...the sort button shows it is on', await page.$eval(`.rpt-visual[data-id="${ids.chart}"] .rpt-va-btn[data-act="sort"]`, b => b.classList.contains('on')));
  check('...and the author\u2019s sort is saved with the visual', await page.evaluate(id => JSON.stringify(findVisual(id).sort), ids.chart) === '{"by":"value","dir":"desc"}');
  await pickSort(ids.chart, 'A to Z');
  const az = Object.keys(truth.aum).sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
  check('A to Z orders them by name', JSON.stringify(await shown(ids.chart)) === JSON.stringify(az), await shown(ids.chart));
  await pickSort(ids.table, 'Smallest first');
  const tableRows = await page.$$eval(`#rptVisualBody-${ids.table} tbody tr`, trs => trs.map(tr => tr.cells[0].textContent.trim()).filter(t => t && t !== 'Total'));
  check('tables sort too (Smallest first by NAV)', JSON.stringify(tableRows) === JSON.stringify(order(truth.nav, 'asc')), { got: tableRows, want: order(truth.nav, 'asc') });
  await pickSort(ids.chart, 'Data order');
  check('Data order turns sorting off', await page.evaluate(id => findVisual(id).sort === null, ids.chart));
  await pickSort(ids.chart, 'Largest first');

  console.log('\nShow data\n');
  await page.click(`.rpt-visual[data-id="${ids.chart}"] .rpt-va-btn[data-act="data"]`);
  await page.waitForSelector('.dt-overlay');
  const dt = await page.evaluate(() => ({
    tabs: [...document.querySelectorAll('.dt-tabs button')].map(b => b.textContent),
    first: [...document.querySelectorAll('.dt-body tbody tr')].map(tr => [tr.cells[0].textContent, tr.cells[1].textContent]),
  }));
  check('Show data has "Shown in the visual" and "Underlying rows"', JSON.stringify(dt.tabs) === '["Shown in the visual","Underlying rows"]', dt.tabs);
  check('...the shown numbers are the chart\u2019s, in the chart\u2019s order', JSON.stringify(dt.first.map(r => r[0])) === JSON.stringify(order(truth.aum, 'desc')), dt.first);
  await page.click('.dt-tabs button:nth-child(2)');
  const under = await page.evaluate(() => ({ stat: document.querySelector('.dt-stat').textContent, n: rawData.length }));
  check('...Underlying rows says how many rows there are', under.stat.startsWith(under.n.toLocaleString() + ' row'), under);
  await page.keyboard.press('Escape');
  check('Esc closes it', !(await page.$('.dt-overlay')));

  console.log('\nExport\n');
  await page.hover(`.rpt-visual[data-id="${ids.chart}"] .rpt-visual-head`);
  await page.click(`.rpt-visual[data-id="${ids.chart}"] .rpt-va-btn[data-act="export"]`);
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('.rpt-va-menu button:has-text("numbers shown")')]);
  const csv = fs.readFileSync(await dl.path(), 'utf8').trim().split('\n');
  const top = order(truth.aum, 'desc')[0];
  check('Export > numbers shown downloads the summary in the chart\u2019s order', csv[0] === 'FundName,AUM' && csv[1].startsWith(top) && csv.length === 1 + Object.keys(truth.aum).length, csv.slice(0, 3));

  console.log('\nFocus\n');
  const frameW = await page.$eval(`.rpt-visual[data-id="${ids.chart}"]`, el => el.getBoundingClientRect().width);
  await page.click(`.rpt-visual[data-id="${ids.chart}"] .rpt-va-btn[data-act="focus"]`);
  await page.waitForSelector('.rpt-focus-overlay');
  await page.waitForTimeout(800);
  const f = await page.evaluate(id => {
    const ov = document.querySelector('.rpt-focus-overlay').getBoundingClientRect();
    const wrap = document.querySelector('#pivotViewWrap .rpt-canvas-wrap').getBoundingClientRect();
    const svg = document.querySelector(`.rpt-focus-overlay #rptVisualBody-${id} svg`);
    return { ov: [ov.left, ov.top, ov.width, ov.height].map(Math.round), wrap: [wrap.left, wrap.top, wrap.width, wrap.height].map(Math.round),
      svgW: svg ? svg.getBoundingClientRect().width : 0, ids: document.querySelectorAll(`#rptVisualBody-${id}`).length };
  }, ids.chart);
  check('Focus covers the canvas area', JSON.stringify(f.ov) === JSON.stringify(f.wrap), f);
  check('...and redraws the chart large', f.svgW > frameW * 1.3, { svgW: f.svgW, frameW });
  check('...with only one copy of the visual\u2019s body on the page', f.ids === 1, f.ids);
  await page.evaluate(() => { fltScopeState('page').values.Strategy = new Set([String(rawData[0].Strategy)]); fltRefreshData(); });
  await page.waitForTimeout(500);
  const filteredLabels = await shown(ids.chart);
  check('a filter while focused updates the focused chart', filteredLabels.length < Object.keys(truth.aum).length && !!(await page.$('.rpt-focus-overlay svg')), filteredLabels);
  await page.evaluate(() => fltClearAllFilters());
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  const back = await page.evaluate(id => ({ overlay: !!document.querySelector('.rpt-focus-overlay'), body: !!document.querySelector(`.rpt-visual[data-id="${id}"] #rptVisualBody-${id} svg`) }), ids.chart);
  check('Esc returns to the report, chart back in its frame', !back.overlay && back.body, back);

  await page.evaluate(() => { if (typeof lmSetZoom === 'function') lmSetZoom(0.5); else if (typeof lmZoomTo === 'function') lmZoomTo(0.5); });
  await page.waitForTimeout(400);
  await page.evaluate(id => focusVisual(id), ids.chart);
  await page.waitForTimeout(500);
  const z = await page.evaluate(() => {
    const ov = document.querySelector('.rpt-focus-overlay').getBoundingClientRect();
    const wrap = document.querySelector('#pivotViewWrap .rpt-canvas-wrap').getBoundingClientRect();
    return Math.abs(ov.left - wrap.left) + Math.abs(ov.top - wrap.top) + Math.abs(ov.width - wrap.width);
  });
  check('Focus lands in the right place when the canvas is zoomed', z < 2, z);
  await page.click('.rpt-focus-back');
  await page.evaluate(() => { if (typeof lmSetZoom === 'function') lmSetZoom(1); else if (typeof lmZoomTo === 'function') lmZoomTo(1); });

  console.log('\nMore menu\n');
  await page.hover(`.rpt-visual[data-id="${ids.chart}"] .rpt-visual-head`);
  await page.click(`.rpt-visual[data-id="${ids.chart}"] .rpt-va-btn[data-act="more"]`);
  const more = await page.$$eval('.rpt-context-menu .rpt-context-item', is => is.map(i => i.textContent));
  check('More keeps the authoring actions and no longer repeats the toolbar', more.includes('Duplicate') && more.includes('Delete') && !more.some(t => /Focus|Explore|Show Data|^Export$/.test(t)), more);
  await page.keyboard.press('Escape');
  await page.evaluate(() => closeAnyOpenMenu());

  console.log('\nReading (view mode)\n');
  await page.evaluate(() => { markWorkspaceSaved(); setReportMode('view'); });
  await page.waitForTimeout(500);
  const viewActs = await page.$$eval(`.rpt-visual[data-id="${ids.chart}"] .rpt-va-btn`, bs => bs.map(b => b.dataset.act));
  check('readers get Focus, Show data, Sort and Export, but not More', JSON.stringify(viewActs) === '["focus","data","sort","export"]', viewActs);
  await pickSort(ids.chart, 'Z to A');
  const zToA = az.slice().reverse();
  check('a reader can sort', JSON.stringify(await shown(ids.chart)) === JSON.stringify(zToA), await shown(ids.chart));
  const rs = await page.evaluate(id => ({ saved: JSON.stringify(findVisual(id).sort), dirty: hasUnsavedChanges() }), ids.chart);
  check('...without changing the report or creating unsaved work', rs.saved === '{"by":"value","dir":"desc"}' && !rs.dirty, rs);
  await page.evaluate(() => setReportMode('edit'));
  await page.waitForTimeout(400);
  check('back in edit mode the author\u2019s sort is shown again', JSON.stringify(await shown(ids.chart)) === JSON.stringify(order(truth.aum, 'desc')));

  check('no uncaught page errors', errors.length === 0, errors);
  acceptNext = true;
  await page.evaluate(() => newReport({ quiet: true }));
  await browser.close();
  console.log(fails ? `\n${fails} FAILURE${fails === 1 ? '' : 'S'}\n` : '\nAll browser checks passed.\n');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
