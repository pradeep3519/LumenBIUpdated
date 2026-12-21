/* ===========================================================================
   scripts/e2e-page-heads.js — the subtitle under each page title tells the
   truth, promptly (U8, U9, U11 in docs/AUDIT.md section 6a).

   - Heads follow a change within a frame or two, not on the next tick of a
     3-second timer.
   - Data's subtitle describes the table Data is previewing, not the app's
     active table.
   - Model's table count is the tables on the canvas, matching its status bar.
   - No subtitle ever shows "— —".
   - Transform is called Transform in the heading and breadcrumb.
   - A render-triggered refresh updates text only; ribbons are not rebuilt.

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

const text = (page, id) => page.evaluate(i => (document.getElementById(i) || {}).textContent || '', id);
const subs = page => page.evaluate(() => [...document.querySelectorAll('[id^="lmSub-"]')].map(e => ({ id: e.id, t: e.textContent })));

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || process.env.PW_CHROME || undefined });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => d.dismiss());

  // Watch every subtitle from the first moment, before sign-in finishes.
  await page.addInitScript(() => {
    window.__dashDash = [];
    new MutationObserver(() => {
      document.querySelectorAll('[id^="lmSub-"]').forEach(e => {
        if (/\u2014\s*\u2014|^\u2014\s/.test(e.textContent)) window.__dashDash.push(e.id + ': ' + e.textContent);
      });
    }).observe(document, { subtree: true, childList: true, characterData: true });
  });

  console.log('\nPage heads\n');
  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await page.fill('#username', USER);
  await page.fill('#password', PASS);
  await Promise.all([page.waitForURL(u => !String(u).includes('login'), { timeout: 20000 }), page.click('button[type=submit]')]);
  await page.waitForFunction(() => typeof rawData !== 'undefined' && rawData.length > 0, null, { timeout: 30000 });
  await page.waitForFunction(() => typeof lmGoto === 'function' && lmGoto.__lmHeadsWrapped, null, { timeout: 10000 });
  // Let start-up finish: it restores the last-visited view a moment after
  // sign-in, which reloads that view (see U18 in docs/AUDIT.md).
  await page.waitForTimeout(1500);

  // Data: preview a table other than the active one.
  await page.evaluate(() => lmGoto('data'));
  const other = await page.evaluate(() => availableTables.map(t => t.key).find(k => k !== currentTable));
  const otherInfo = await page.evaluate(k => {
    const t = availableTables.find(x => x.key === k);
    return { label: t.label };
  }, other);
  await page.evaluate(k => selectDataTable(k), other);
  const rows = await (await page.waitForFunction(k => dataViewSelectedTable === k && dataViewState === 'success'
    && dataViewTableData && dataViewTableData.rows.length, other, { timeout: 15000 })).jsonValue();
  await page.waitForTimeout(150); // a frame or two, far below the 3s timer
  const dataSub = await text(page, 'lmSub-data');
  check('Data\'s subtitle names the table being previewed', dataSub.includes(otherInfo.label), { dataSub, expected: otherInfo.label });
  check('...with its row count, straight away', dataSub.includes(rows.toLocaleString() + ' rows'), { dataSub, rows });

  // Model: two tables on the canvas, which auto-link.
  await page.evaluate(() => lmGoto('model'));
  const ribbonBtn = await page.evaluateHandle(() => document.querySelector('#lmRibbon-model [data-lm-cmd]'));
  await page.evaluate(async () => { await addModelCard('sample:Funds'); await addModelCard('sample:Holdings'); });
  await page.waitForTimeout(150);
  const modelSub = await text(page, 'lmSub-model');
  const status = await page.evaluate(() => document.getElementById('mdlStatusBar').textContent);
  check('Model\'s subtitle counts the tables on the canvas, straight away', /\b2 tables\b/.test(modelSub), modelSub);
  check('...and agrees with the Model status bar', /\b2\s*tables\b/.test(status) && /1 relationship\b/.test(modelSub), { modelSub, status });
  const sameRibbon = await page.evaluate(btn => btn.isConnected, ribbonBtn);
  check('a render-triggered refresh leaves the ribbon alone', sameRibbon);

  // Transform naming.
  await page.evaluate(() => lmGoto('transform'));
  await page.waitForTimeout(150);
  const head = await text(page, 'lmHead-transform');
  const crumb = await text(page, 'workspaceTitle');
  check('Transform is called Transform in the heading', head === 'Transform', head);
  check('...and in the breadcrumb', crumb === 'Transform', crumb);

  const all = await subs(page);
  const dd = await page.evaluate(() => window.__dashDash);
  check('no subtitle showed "\u2014 \u2014" at any point', dd.length === 0, dd.slice(0, 5));
  check('no subtitle is empty-handed with a dangling dash now', !all.some(x => /^\u2014|\u2014\s*$/.test(x.t.trim())), all);
  check('no uncaught page errors', errors.length === 0, errors);

  await browser.close();
  console.log(fails ? `\n${fails} FAILURE${fails === 1 ? '' : 'S'}\n` : '\nAll browser checks passed.\n');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
