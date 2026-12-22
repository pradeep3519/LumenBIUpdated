/* ===========================================================================
   scripts/e2e-ribbon-tabs.js — the Report ribbon, Power BI style: Home /
   Insert / View tabs with large icon-over-label buttons. Every button must
   actually run its command (a first version drew them and wired none).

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
  let acceptNext = false;
  page.on('dialog', d => { if (acceptNext) { acceptNext = false; d.accept(); } else d.dismiss(); });

  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.removeItem('lmRibbonTabs'));
  await page.fill('#username', USER);
  await page.fill('#password', PASS);
  await Promise.all([page.waitForURL(u => !String(u).includes('login'), { timeout: 20000 }), page.click('button[type=submit]')]);
  await page.waitForFunction(() => typeof rawData !== 'undefined' && rawData.length > 0, null, { timeout: 30000 });
  await page.evaluate(() => { lmGoto('report'); newReport({ quiet: true }); renderReportCanvas(); });
  await page.waitForTimeout(600);
  const R = '#lmRibbon-report';
  const ribbon = () => page.evaluate(R => {
    const h = document.querySelector(R);
    return {
      tabs: [...h.querySelectorAll('.lm-rtab')].map(t => t.textContent.trim()),
      active: (h.querySelector('.lm-rtab.active') || {}).textContent,
      groups: [...h.querySelectorAll('.lm-rbgroup > .lbl')].map(l => l.textContent),
      buttons: [...h.querySelectorAll('.lm-rbig')].map(b => b.textContent.trim()),
      bodyShown: !h.querySelector('.lm-rbody').hidden,
    };
  }, R);

  console.log('\nTabs\n');
  let r = await ribbon();
  check('the Report ribbon has Home, Insert and View tabs', JSON.stringify(r.tabs) === '["Home","Insert","View"]', r.tabs);
  check('Home is open first, with Report, Data and Share groups', r.active === 'Home' && JSON.stringify(r.groups) === '["Report","Data","Share"]', r);
  check('buttons are large, each with an icon and a label', await page.$$eval(`${R} .lm-rbig`, bs => bs.length >= 6 && bs.every(b => b.querySelector('svg') && b.textContent.trim())));

  // Every button on every tab is wired: stub the commands and click each.
  const tabs = r.tabs;
  const dead = [];
  for (const t of tabs) {
    // A visual on the page, so Select has something to select. Done per tab
    // because Home > New report really runs and empties the page.
    await page.evaluate(() => { markWorkspaceSaved(); if (!currentPage().visuals.length) addReportVisual('card'); selectedVisualIds = []; });
    await page.click(`${R} .lm-rtab[data-lm-tab="${t}"]`);
    const cmds = await page.$$eval(`${R} .lm-rbig[data-lm-cmd]`, bs => bs.map(b => b.dataset.lmCmd));
    for (const cmd of cmds) {
      const fired = await page.evaluate(([R, cmd]) => {
        // Count anything that happens: a menu, a dialog, a state change, a toast.
        const names = ['newReport', 'openReportsModal', 'addReportVisual', 'addReportPage', 'lmRevealPane', 'openMeasureModal', 'refreshData', 'lmPopupMenu', 'lmZoomMenu', 'lmToggleCanvasGrid', 'lmAlignMenu', 'lmSelectAllVisuals', 'lmBookmarksMenu', 'showToast'];
        const saved = {};
        let hit = null;
        names.forEach(n => { if (typeof window[n] === 'function') { saved[n] = window[n]; window[n] = function () { hit = hit || n; }; } });
        // Some commands are wired to the function itself rather than looked
        // up by name, so also count what they visibly do.
        const before = { menus: document.querySelectorAll('.rpt-context-menu, .lm-popup').length, sel: JSON.stringify(selectedVisualIds), grid: lmCanvasGrid };
        try { document.querySelector(`${R} [data-lm-cmd="${cmd}"]`).click(); }
        finally {
          Object.entries(saved).forEach(([n, f]) => { window[n] = f; });
          // Grid re-mounts the ribbon while the stubs are in place, which
          // would leave stubs wired to its buttons. Re-mount with the real ones.
          lmRemountRibbons();
        }
        if (!hit && document.querySelectorAll('.rpt-context-menu, .lm-popup').length > before.menus) hit = 'menu';
        if (!hit && JSON.stringify(selectedVisualIds) !== before.sel) hit = 'selection';
        if (lmCanvasGrid !== before.grid) { hit = hit || 'grid'; lmToggleCanvasGrid(); }
        if (typeof closeAnyOpenMenu === 'function') closeAnyOpenMenu();
        document.querySelectorAll('.lm-popup').forEach(m => m.remove());
        return hit;
      }, [R, cmd]);
      if (!fired) dead.push(t + ' ' + cmd);
    }
  }
  check('every button on every tab runs its command', dead.length === 0, dead);

  await page.click(`${R} .lm-rtab[data-lm-tab="Insert"]`);
  const before = await page.evaluate(() => currentPage().visuals.length);
  await page.click(`${R} [data-lm-cmd="ins:0"]`);
  await page.waitForTimeout(400);
  check('Insert > Visual really adds a visual', await page.evaluate(n => currentPage().visuals.length === n + 1, before));
  await page.click(`${R} .lm-rtab[data-lm-tab="View"]`);
  const g0 = await page.evaluate(() => lmCanvasGrid);
  await page.click(`${R} .lm-rbig:has-text("Grid")`);
  await page.waitForTimeout(300);
  check('View > Grid really toggles the grid', await page.evaluate(g => lmCanvasGrid !== g, g0));
  await page.click(`${R} .lm-rbig:has-text("Grid")`);

  console.log('\nRemembered\n');
  await page.waitForTimeout(3400);   // the ribbons re-mount every 3s
  check('the open tab survives the periodic re-mount', (await ribbon()).active === 'View');
  acceptNext = true;
  await page.evaluate(() => markWorkspaceSaved());
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => typeof lmCurrentView !== 'undefined' && document.querySelector('#lmRibbon-report .lm-rtab'), null, { timeout: 20000 });
  await page.evaluate(() => lmGoto('report'));
  await page.waitForTimeout(500);
  check('...and a reload', (await ribbon()).active === 'View');

  console.log('\nCollapse\n');
  await page.click(`${R} [data-lm-collapse]`);
  r = await ribbon();
  check('the ribbon collapses to its tabs', !r.bodyShown && r.tabs.length === 3, r);
  await page.click(`${R} .lm-rtab[data-lm-tab="Home"]`);
  r = await ribbon();
  check('clicking a tab while collapsed opens it on that tab', r.bodyShown && r.active === 'Home', r);
  await page.keyboard.press('Control+F1');
  check('Ctrl+F1 collapses it', !(await ribbon()).bodyShown);
  await page.keyboard.press('Control+F1');
  check('...and shows it again', (await ribbon()).bodyShown);

  check('other workspaces keep their own ribbons', await page.evaluate(() => { lmGoto('model'); return !!document.querySelector('#lmRibbon-model .lm-rbtn') && !document.querySelector('#lmRibbon-model .lm-rtab'); }));
  check('no uncaught page errors', errors.length === 0, errors);
  await page.evaluate(() => localStorage.removeItem('lmRibbonTabs'));
  await browser.close();
  console.log(fails ? `\n${fails} FAILURE${fails === 1 ? '' : 'S'}\n` : '\nAll browser checks passed.\n');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
