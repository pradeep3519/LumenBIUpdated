/* ===========================================================================
   scripts/e2e-report-hierarchy.js — hierarchies from Model in Report.

   A hierarchy is listed under its table in Fields. Ticking it, or dropping
   it on a well, a visual or the empty page, adds every level that exists in
   the table, top first; levels already in the visual are not doubled.
   Anything that takes one field (the Filters pane) gets the top level.
   With its levels in a chart, Drill down walks them.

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
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 1000 } })).newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => d.accept());

  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await page.fill('#username', USER);
  await page.fill('#password', PASS);
  await Promise.all([page.waitForURL(u => !String(u).includes('login'), { timeout: 20000 }), page.click('button[type=submit]')]);
  await page.waitForFunction(() => typeof rawData !== 'undefined' && rawData.length > 0, null, { timeout: 30000 });

  const ctx = await page.evaluate(() => {
    lmGoto('report'); newReport({ quiet: true });
    const cols = Object.keys(rawData[0]);
    const text = cols.filter(c => typeof rawData[0][c] === 'string');
    const outer = text.map(c => ({ c, n: new Set(rawData.map(r => r[c])).size })).filter(x => x.n > 1 && x.n <= 8).sort((a, b) => a.n - b.n)[0].c;
    const inner = text.map(c => ({ c, n: new Set(rawData.map(r => r[c])).size })).filter(x => x.c !== outer && x.n > new Set(rawData.map(r => r[outer])).size && x.n <= 40).sort((a, b) => a.n - b.n)[0].c;
    const num = cols.includes('AUM') ? 'AUM' : cols.find(c => typeof rawData[0][c] === 'number');
    modelHierarchies = [
      { id: 'hier90', name: 'Drill path', table: currentTable, columns: [outer, inner] },
      { id: 'hier91', name: 'Other table', table: 'sample:NoSuchTable', columns: [outer] },
      { id: 'hier92', name: 'Half gone', table: currentTable, columns: ['NoSuchColumn', outer] },
    ];
    lmSetRailFieldsHeight(520);
    renderReportFieldsPanel();
    return { outer, inner, num, table: currentTable };
  });
  const row = name => page.locator('.pbi-hier-row', { hasText: name }).first();
  const visual = id => page.evaluate(id => { const v = findVisual(id); return { rows: v.rows.slice(), cols: v.cols.slice(), values: v.values.map(x => x.name) }; }, id);

  console.log('\nFields list\n');
  const listed = await page.$$eval('.pbi-table-node', nodes => nodes.map(n => ({ key: n.dataset.key, hiers: [...n.querySelectorAll('.pbi-hier-row')].map(r => r.textContent) })));
  const own = listed.find(n => n.key === ctx.table);
  check('a hierarchy is listed under its own table', own && own.hiers.some(t => t.includes('Drill path')), listed);
  check('...with its levels shown', own && own.hiers.some(t => t.includes(ctx.outer + ' > ' + ctx.inner)), own);
  check('one for a table that is not loaded is not listed', !listed.some(n => n.hiers.some(t => t.includes('Other table'))));
  check('a level the table no longer has is left out', own && own.hiers.some(t => t.includes('Half gone') && !t.includes('NoSuchColumn')), own);
  await page.fill('#rptFieldSearch', 'drill');
  await page.dispatchEvent('#rptFieldSearch', 'input');
  check('search finds it by name', await page.$$eval('.pbi-hier-row', r => r.some(x => x.textContent.includes('Drill path'))));
  await page.fill('#rptFieldSearch', '');
  await page.dispatchEvent('#rptFieldSearch', 'input');

  console.log('\nTicking\n');
  const chart = await page.evaluate(num => {
    addReportVisual('column'); const v = currentPage().visuals[currentPage().visuals.length - 1];
    v.values = [{ name: num, agg: 'sum' }]; v.w = 620; v.h = 360; v.x = 20; v.y = 20;
    selectedVisualIds = [v.id]; renderReportCanvas(); renderPropertiesPanel();
    return v.id;
  }, ctx.num);
  await row('Drill path').scrollIntoViewIfNeeded();
  await row('Drill path').locator('input').check();
  let v = await visual(chart);
  check('ticking adds every level, top first', JSON.stringify(v.rows) === JSON.stringify([ctx.outer, ctx.inner]), v);
  check('...and the row shows as ticked', await row('Drill path').locator('input').isChecked());
  await row('Drill path').locator('input').uncheck();
  v = await visual(chart);
  check('unticking removes every level', v.rows.length === 0, v);
  await page.evaluate(({ id, outer }) => { findVisual(id).rows = [outer]; renderPropertiesPanel(); renderReportFieldsPanel(); }, { id: chart, outer: ctx.outer });
  check('with only some levels in use the box is part-ticked', await row('Drill path').locator('input').evaluate(b => b.indeterminate));

  console.log('\nDragging\n');
  // To the Axis well: the level already there stays, the other is added.
  const well = page.locator('.pbi-well-zone[data-well="rows"], [data-well="rows"].pbi-well-zone').first();
  const wellSel = await page.evaluate(() => {
    const z = [...document.querySelectorAll('[data-well]')].find(el => el.dataset.well === 'rows');
    return z ? (z.id ? '#' + z.id : null) : null;
  });
  const wellLoc = (await well.count()) ? well : page.locator('[data-well="rows"]').first();
  await row('Drill path').dragTo(wellLoc);
  v = await visual(chart);
  check('dropping on a well adds the missing levels and keeps the order', JSON.stringify(v.rows) === JSON.stringify([ctx.outer, ctx.inner]), { v, wellSel });

  await page.evaluate(id => { findVisual(id).rows = []; renderReportCanvas(); renderPropertiesPanel(); }, chart);
  await row('Drill path').dragTo(page.locator(`.rpt-visual[data-id="${chart}"]`));
  v = await visual(chart);
  check('dropping on a visual adds every level to its category well', JSON.stringify(v.rows) === JSON.stringify([ctx.outer, ctx.inner]), v);

  const count = await page.evaluate(() => currentPage().visuals.length);
  // Below the chart (which ends at y 380 on the page), in empty space.
  const emptyY = await page.evaluate(() => Math.round(420 * lmCanvasZoom));
  await row('Drill path').dragTo(page.locator('#reportCanvas'), { targetPosition: { x: 40, y: emptyY } });
  const made = await page.evaluate(n => { const p = currentPage(); return p.visuals.length > n ? { type: p.visuals[n].type, rows: p.visuals[n].rows } : null; }, count);
  check('dropping on the empty page makes a table of all its levels', made && made.type === 'table' && JSON.stringify(made.rows) === JSON.stringify([ctx.outer, ctx.inner]), made);

  await page.evaluate(() => lmSetRailTab('paneFilters'));
  await page.waitForTimeout(200);
  const zone = page.locator('#paneFilters .flt-dropzone').first();
  await row('Drill path').dragTo(zone);
  // Whichever scope the first drop zone belongs to, it now holds a card for
  // the top level only.
  const flt = await page.evaluate(() => {
    const keys = ['visual', 'page', 'report'].map(k => { const st = fltScopeState(k); return st ? Object.keys(st.values) : []; });
    return JSON.stringify([].concat(...keys));
  });
  check('the Filters pane gets the top level', flt.includes(ctx.outer) && !flt.includes(ctx.inner), flt);
  await page.evaluate(() => lmSetRailTab('paneViz'));

  console.log('\nDrill down\n');
  await page.evaluate(id => { selectedVisualIds = [id]; renderReportCanvas(); }, chart);
  await page.hover(`.rpt-visual[data-id="${chart}"]`);
  const drillBtn = `.rpt-visual[data-id="${chart}"] .rpt-va-btn[data-act="drill"]`;
  check('the chart offers Drill down', !!(await page.$(drillBtn)));
  await page.click(drillBtn);
  await page.waitForTimeout(300);
  const labels = id => page.evaluate(id => (window.reportVisualData[id] || { labels: [] }).labels.map(String), id);
  const truth = await page.evaluate(({ outer, inner }) => {
    const tops = [...new Set(rawData.map(r => String(r[outer])))].sort();
    const pick = tops[0];
    return { tops, pick, kids: [...new Set(rawData.filter(r => String(r[outer]) === pick).map(r => String(r[inner])))].sort() };
  }, ctx);
  check('drill mode shows the top level', JSON.stringify((await labels(chart)).sort()) === JSON.stringify(truth.tops), await labels(chart));
  await page.evaluate(({ id, pick }) => vaDrillInto(findVisual(id), pick), { id: chart, pick: truth.pick });
  await page.waitForTimeout(300);
  check(`drilling into "${truth.pick}" shows its next level`, JSON.stringify((await labels(chart)).sort()) === JSON.stringify(truth.kids), await labels(chart));

  check('no uncaught page errors', errors.length === 0, errors);
  await page.evaluate(() => { modelHierarchies = []; reportFilters = {}; markWorkspaceSaved(); newReport({ quiet: true }); });
  await browser.close();
  console.log(fails ? `\n${fails} FAILURE${fails > 1 ? 'S' : ''}` : '\nAll browser checks passed.');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
