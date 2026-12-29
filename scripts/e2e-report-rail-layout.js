/* ===========================================================================
   scripts/e2e-report-rail-layout.js — the Report rail as one 300px column
   (S1 in docs/AUDIT.md): Visualizations and Filters as tabs, Fields always
   visible below a draggable divider, a count of active filters on the
   Filters tab, and enough room left for the canvas in Report Studio.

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
}

async function openReport(page) {
  await selectTableAndWait(page, 'sample:FundPerformance');
  await page.evaluate(() => { lmGoto('report'); newReport({ quiet: true }); });
  await page.waitForTimeout(600);
}

const railState = page => page.evaluate(() => {
  const vis = id => { const e = document.getElementById(id); return !!e && e.getBoundingClientRect().height > 0 && getComputedStyle(e).display !== 'none'; };
  const rail = document.getElementById('pbiRail');
  const badge = document.getElementById('railFilterCount');
  return {
    tab: rail.dataset.tab,
    selected: [...document.querySelectorAll('#rptToolStrip .lm-tool.on')].map(t => t.dataset.tool),
    viz: vis('paneViz'), filters: vis('paneFilters'), fields: vis('paneFields'),
    fieldsH: Math.round(document.getElementById('paneFields').getBoundingClientRect().height),
    railW: Math.round(rail.getBoundingClientRect().width),
    railH: rail.clientHeight,
    tabsH: rail.querySelector('.pbi-rail-head').offsetHeight,
    badge: badge.hidden ? null : badge.textContent,
    collapsed: rail.classList.contains('collapsed'),
  };
});

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || process.env.PW_CHROME || undefined });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => d.dismiss());

  await signIn(page);
  await page.evaluate(() => localStorage.removeItem('lmRail'));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => typeof rawData !== 'undefined' && rawData.length > 0, null, { timeout: 30000 });
  await openReport(page);

  console.log('\nIcon strip\n');
  let s = await railState(page);
  check('the pane is one 304px column', s.railW === 304, s.railW);
  check('Build is in front by default', s.tab === 'paneViz' && s.viz && !s.filters, s);
  check('Fields is visible with it', s.fields);
  check('...and the strip says Build is open', JSON.stringify(s.selected.filter(t => t !== 'fields')) === '["build"]', s.selected);

  await page.click('#rptToolStrip .lm-tool[data-tool="filters"]');
  s = await railState(page);
  check('the Filters tool brings Filters to the front', s.filters && !s.viz, s);
  check('...Fields is still visible', s.fields);
  check('...and the strip says Filters is open', JSON.stringify(s.selected.filter(t => t !== 'fields')) === '["filters"]', s.selected);

  await page.focus('#rptToolStrip .lm-tool[data-tool="filters"]');
  await page.keyboard.press('ArrowDown');
  check('arrow keys move along the strip', await page.evaluate(() => document.activeElement && document.activeElement.dataset.tool) === 'fields');
  await page.click('#rptToolStrip .lm-tool[data-tool="build"]');
  s = await railState(page);

  console.log('\nActive filter count\n');
  check('no badge while no filter is active', s.badge === null, s.badge);
  const value = await page.evaluate(() => {
    fltAddField('page', 'Strategy');
    const v = String(rawData[0].Strategy);
    fltScopeState('page').values.Strategy = new Set([v]);
    fltRefreshData();          // what ticking a value in the pane calls
    return v;
  });
  await page.waitForTimeout(300);
  s = await railState(page);
  check('ticking a filter value shows a count of 1 on the Filters tool', s.badge === '1', { badge: s.badge, value });
  check('...while Build stays in front', s.tab === 'paneViz');
  await page.evaluate(() => lmSetRailCollapsed(true));
  check('the count stays in view with the pane shut', await page.evaluate(() => !document.getElementById('railFilterCount').hidden && document.getElementById('railFilterCount').offsetParent !== null));
  await page.evaluate(() => lmSetRailCollapsed(false));
  await page.evaluate(() => { fltClearAllFilters(); });
  await page.waitForTimeout(300);
  s = await railState(page);
  check('clearing every filter removes the badge', s.badge === null, s.badge);

  console.log('\nDragging a field to Filters\n');
  const fieldRow = '#rptFieldsTree [draggable="true"]';
  await page.waitForSelector(fieldRow);
  await page.dragAndDrop(fieldRow, '#rptToolStrip .lm-tool[data-tool="filters"]');
  await page.waitForTimeout(500);
  s = await railState(page);
  check('dropping a field on the Filters tool opens Filters', s.tab === 'paneFilters' && s.filters, s.tab);
  const zones = await page.$$('#fltScopes .flt-dropzone');
  // Second zone is "Filters on this page" (the visual scope shows a note when nothing is selected).
  const pageFields = () => page.evaluate(() => new Set([...Object.keys(fltScopeState('page').values), ...Object.keys(fltScopeState('page').meta)]).size);
  const dropped = await pageFields();
  await page.dragAndDrop(fieldRow, '#fltScopes .flt-scope:nth-child(2) .flt-dropzone');
  await page.waitForTimeout(400);
  const after = await pageFields();
  check('a field dragged from Fields lands on the page filters', zones.length >= 2 && after === dropped + 1, { zones: zones.length, dropped, after });
  await page.evaluate(() => { fltClearAllFilters(); Object.keys(fltScopeState('page').meta).forEach(f => fltRemoveField('page', f)); });

  console.log('\nRemembered across a reload\n');
  await page.evaluate(() => { lmSetRailTab('paneFilters'); lmSetFieldsOpen(false); });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => typeof rawData !== 'undefined' && rawData.length > 0, null, { timeout: 30000 });
  await openReport(page);
  s = await railState(page);
  check('the open tool is remembered', s.tab === 'paneFilters', s.tab);
  check('...and so is Fields being shut', await page.evaluate(() => !lmFieldsIsOpen()));
  await page.evaluate(() => lmSetFieldsOpen(true));

  console.log('\nRibbon commands\n');
  await page.evaluate(() => { lmSetRailCollapsed(true); lmRevealPane('paneViz'); });
  s = await railState(page);
  check('Visualizations on the ribbon opens the pane at Build', !s.collapsed && s.tab === 'paneViz', s);
  await page.evaluate(() => lmRevealPane('paneFilters'));
  s = await railState(page);
  check('Filters on the ribbon opens the Filters tab', s.tab === 'paneFilters' && s.filters);
  await page.evaluate(() => lmRevealPane('paneFields'));
  const focused = await page.evaluate(() => document.activeElement && document.activeElement.id);
  check('Fields on the ribbon puts the cursor in the field search', focused === 'rptFieldSearch', focused);

  console.log('\nCanvas room in Report Studio\n');
  await page.evaluate(() => { lmSetRailTab('paneViz'); openReportStudio(); });
  await page.waitForTimeout(600);
  const share = await page.evaluate(() => {
    const main = document.querySelector('.rpt-canvas-main') || document.getElementById('reportCanvas').parentElement;
    return main.getBoundingClientRect().width / window.innerWidth;
  });
  check('in Studio the canvas gets at least 75% of a 1440px screen (was 54%)', share >= 0.75, share.toFixed(3));
  await page.evaluate(() => closeReportStudio());

  console.log('\nBelow 1280px: the rail is a drawer\n');
  await page.evaluate(() => lmSetRailCollapsed(true));   // a saved collapse must not empty the drawer
  await page.setViewportSize({ width: 1200, height: 860 });
  await page.waitForTimeout(500);
  await page.evaluate(() => lmGoto('report'));
  await page.waitForTimeout(400);
  await page.click('.rpt-canvas-main .panel-toggle-btn[data-for=".pbi-rail"]');
  await page.waitForTimeout(500);
  s = await railState(page);
  const drawer = await page.evaluate(() => ({
    open: document.getElementById('pbiRail').classList.contains('open'),
    collapseBtn: getComputedStyle(document.getElementById('railCollapseBtn')).display,
    pinBtn: getComputedStyle(document.getElementById('railPinBtn')).display,
    head: getComputedStyle(document.querySelector('.pbi-rail-head')).display,
  }));
  check('the drawer opens with its head showing, even if the pane was closed', drawer.open && drawer.head !== 'none' && s.viz, { drawer, s });
  await page.click('#rptToolStrip .lm-tool[data-tool="fields"]');
  await page.waitForTimeout(400);
  const both = await page.evaluate(() => {
    const f = document.getElementById('pbiFields').getBoundingClientRect(), r = document.getElementById('pbiRail').getBoundingClientRect();
    return { fieldsOpen: document.getElementById('pbiFields').classList.contains('open'), fieldsOn: f.left < window.innerWidth - 60, toolsRight: Math.round(r.right), fieldsLeft: Math.round(f.left) };
  });
  check('...and Fields opens as its own drawer beside it', both.fieldsOpen && both.fieldsOn && both.toolsRight <= both.fieldsLeft + 1, both);
  await page.click('#fieldsCloseBtn');
  await page.waitForTimeout(300);
  check('...with no pin (a drawer cannot dock)', drawer.pinBtn === 'none', drawer.pinBtn);
  await page.click('#railCollapseBtn');
  await page.waitForTimeout(400);
  check('...and its close button shuts the drawer', await page.evaluate(() => !document.getElementById('pbiRail').classList.contains('open')));
  await page.click('#rptToolStrip .lm-tool[data-tool="filters"]');
  await page.waitForTimeout(400);
  check('a strip tool opens the drawer at that tool', await page.evaluate(() => document.getElementById('pbiRail').classList.contains('open') && document.getElementById('pbiRail').dataset.tab === 'paneFilters'));
  await page.evaluate(() => lmSetRailCollapsed(false));

  check('no uncaught page errors', errors.length === 0, errors);

  await page.evaluate(() => localStorage.removeItem('lmRail'));
  await browser.close();
  console.log(fails ? `\n${fails} FAILURE${fails === 1 ? '' : 'S'}\n` : '\nAll browser checks passed.\n');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
