/* ===========================================================================
   scripts/e2e-model-hierarchy.js — hierarchies can be edited in Model, and
   table and column properties are saved with the report.

   A hierarchy used to be created from the first two columns of the first
   table, with no way to change its levels, and none of it was saved.
   Checks: New opens it in the properties panel; name, table and levels
   (add, reorder, remove) can be changed; switching table drops levels that
   do not exist there; Esc and Delete work; and table and column properties
   come back after save and reopen.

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
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => d.accept());
  const ready = () => page.waitForFunction(() => typeof rawData !== 'undefined' && rawData.length > 0, null, { timeout: 30000 });

  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await page.fill('#username', USER);
  await page.fill('#password', PASS);
  await Promise.all([page.waitForURL(u => !String(u).includes('login'), { timeout: 20000 }), page.click('button[type=submit]')]);
  await ready();

  const setup = await page.evaluate(async () => {
    lmGoto('model');
    await new Promise(r => setTimeout(r, 500));
    const keys = Object.keys(tableCache).filter(k => k.startsWith('sample:'));
    for (const k of ['sample:FundPerformance', 'sample:Holdings']) {
      if (!modelCards.some(c => c.table === k) && typeof addModelCard === 'function') addModelCard(k);
    }
    for (let i = 0; i < 40 && !(tableCache['sample:Holdings'] && tableCache['sample:FundPerformance']); i++) await new Promise(r => setTimeout(r, 150));
    renderModelCanvas();
    modelHierarchies = [];
    return { cards: modelCards.map(c => c.table), keys };
  });
  check('two tables on the model canvas', setup.cards.length >= 2, setup);

  console.log('\nCreating and editing\n');
  await page.evaluate(() => addModelHierarchy());
  await page.waitForSelector('#mdlHierName');
  let h = await page.evaluate(() => JSON.parse(JSON.stringify(modelHierarchies[0])));
  const textStart = await page.evaluate(() => { const hh = modelHierarchies[0]; return hh.columns.length >= 1 && hh.columns.every(c => tableCache[hh.table].dimensions.includes(c)); });
  check('New hierarchy opens it in the properties panel', !!h && await page.isVisible('#mdlHierName'));
  check('...starting from text columns of its table', textStart, h);

  await page.fill('#mdlHierName', 'Fund drill');
  await page.press('#mdlHierName', 'Tab');
  check('it can be renamed', await page.evaluate(() => modelHierarchies[0].name) === 'Fund drill');
  check('...and the explorer shows the new name', /Fund drill/.test(await page.textContent('[data-hier-id]')));

  const free = await page.$$eval('#mdlHierAdd option', os => os.map(o => o.value).filter(Boolean));
  await page.selectOption('#mdlHierAdd', free[0]);
  h = await page.evaluate(() => JSON.parse(JSON.stringify(modelHierarchies[0])));
  check('a level can be added at the bottom', h.columns[h.columns.length - 1] === free[0], h.columns);
  const n = h.columns.length;
  const last = h.columns[n - 1];
  await page.click(`.mdl-hier-level[data-level="${n - 1}"] [data-hier-act="up"]`);
  h = await page.evaluate(() => JSON.parse(JSON.stringify(modelHierarchies[0])));
  check('a level can be moved up', h.columns[n - 2] === last, h.columns);
  check('the top level cannot move up', await page.isDisabled('.mdl-hier-level[data-level="0"] [data-hier-act="up"]'));
  await page.click(`.mdl-hier-level[data-level="0"] [data-hier-act="remove"]`);
  check('a level can be removed', await page.evaluate(() => modelHierarchies[0].columns.length) === n - 1);

  console.log('\nChanging table\n');
  const sw = await page.evaluate(() => {
    const hh = modelHierarchies[0];
    const other = modelCards.map(c => c.table).find(t => t !== hh.table);
    const shared = hh.columns.filter(c => modelColumns(other).includes(c));
    return { other, shared, before: hh.columns.slice() };
  });
  await page.selectOption('#mdlHierTable', sw.other);
  h = await page.evaluate(() => JSON.parse(JSON.stringify(modelHierarchies[0])));
  check('switching table keeps only levels that exist there', h.table === sw.other && JSON.stringify(h.columns) === JSON.stringify(sw.shared), { h, sw });

  console.log('\nSelection\n');
  await page.click('body', { position: { x: 5, y: 5 } }).catch(() => {});
  await page.evaluate(() => document.activeElement && document.activeElement.blur());
  await page.keyboard.press('Escape');
  check('Esc clears it from the panel', await page.evaluate(() => selectedHierId === null && !document.getElementById('mdlHierName')));
  await page.click('[data-hier-id]');
  check('clicking it in the explorer opens it again', await page.isVisible('#mdlHierName'));
  check('...and marks it selected', await page.$$eval('[data-hier-id].active', e => e.length) === 1);

  console.log('\nSaving\n');
  const saved = await page.evaluate(async () => {
    const t = modelCards[0].table;
    const col = modelColumns(t)[0];
    getModelTableMeta(t).description = 'Monthly NAV per fund';
    Object.assign(getModelColumnMeta(t, col), { format: 'currency', description: 'Net asset value' });
    lmGoto('report'); newReport({ quiet: true });
    currentReportName = 'hier-' + Date.now();
    const nm = document.getElementById('reportNameInput'); if (nm) nm.value = currentReportName;
    await saveReport();
    return { id: currentReportId, t, col, hier: JSON.parse(JSON.stringify(modelHierarchies)) };
  });
  await page.reload();
  await ready();
  await page.waitForTimeout(800);
  const back = await page.evaluate(async ({ id, t, col }) => {
    modelHierarchies = []; modelTableMeta = {}; modelColumnMeta = {};
    await loadReport(id, { quiet: true });
    return { hier: modelHierarchies, tdesc: (modelTableMeta[t] || {}).description, cmeta: modelColumnMeta[t + '.' + col] };
  }, saved);
  check('the hierarchy comes back with its levels', JSON.stringify(back.hier) === JSON.stringify(saved.hier), { back: back.hier, saved: saved.hier });
  check('a table description comes back', back.tdesc === 'Monthly NAV per fund', back.tdesc);
  check('column properties come back', back.cmeta && back.cmeta.format === 'currency' && back.cmeta.description === 'Net asset value', back.cmeta);

  console.log('\nDeleting\n');
  await page.evaluate(async () => { lmGoto('model'); await new Promise(r => setTimeout(r, 400)); selectModelHierarchy(modelHierarchies[0].id); });
  await page.click('#mdlHierDelete');
  check('Delete hierarchy removes it', await page.evaluate(() => modelHierarchies.length) === 0);
  check('...and the panel goes back to idle', await page.$$eval('#joinEditor .mdl-editor-idle', e => e.length) === 1);

  check('no uncaught page errors', errors.length === 0, errors);
  await page.evaluate(async id => {
    try { await fetch('/api/reports/' + id, { method: 'DELETE' }); } catch (e) { /* best effort */ }
    modelTableMeta = {}; modelColumnMeta = {};
    markWorkspaceSaved();
  }, saved.id);
  await browser.close();
  console.log(fails ? `\n${fails} FAILURE${fails > 1 ? 'S' : ''}` : '\nAll browser checks passed.');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
