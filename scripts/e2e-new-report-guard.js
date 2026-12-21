/* ===========================================================================
   scripts/e2e-new-report-guard.js

   "Create report" asks before discarding unsaved work. It must ask when the
   report itself has changed, and must NOT ask when nothing it clears has
   changed. Until 2026-12-21 it compared the whole workspace snapshot, so
   switching the active table (which a new report keeps) triggered the
   prompt, but only if the switch came after the page had settled. That made
   e2e-lumen.js fail roughly one run in four.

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
  const b = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || process.env.PW_CHROME || undefined });
  const page = await b.newPage({ viewport: { width: 1440, height: 900 } });
  const dialogs = [];
  let answer = false;
  page.on('dialog', d => { dialogs.push(d.message()); answer ? d.accept() : d.dismiss(); });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));

  console.log('\nCreate report: when to ask before discarding\n');
  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await page.fill('#username', USER);
  await page.fill('#password', PASS);
  await Promise.all([page.waitForURL(u => !String(u).includes('login'), { timeout: 20000 }), page.click('button[type=submit]')]);
  await page.waitForFunction(() => document.querySelectorAll('#tableSelect option').length > 1, null, { timeout: 20000 });
  // Let start-up finish, so its "nothing to lose yet" baseline is recorded
  // BEFORE anything below. This is the timing that used to go wrong.
  await page.waitForFunction(() => typeof hasUnsavedChanges === 'function' && typeof lastSavedSnapshotJSON !== 'undefined' && lastSavedSnapshotJSON !== null, null, { timeout: 20000 });
  await page.evaluate(() => newReport({ quiet: true }));

  const other = await page.evaluate(() => {
    const sel = document.getElementById('tableSelect');
    const pick = [...sel.options].map(o => o.value).find(v => v && v !== currentTable);
    sel.value = pick;
    sel.dispatchEvent(new Event('change'));
    return pick;
  });
  await page.waitForFunction(t => currentTable === t && rawData.length > 0, other, { timeout: 30000 });

  let n = dialogs.length;
  // Read the page-leave guard first: opening a new report resets the baseline.
  const afterSwitch = await page.evaluate(() => { const whole = hasUnsavedChanges(); return { whole, opened: openReportStudio() }; });
  check('switching the table alone does not prompt', dialogs.length === n, dialogs.slice(n));
  check('...and Report Studio opens', afterSwitch.opened === true, afterSwitch);
  check('...while the page-leave guard still sees the switch as unsaved', afterSwitch.whole === true, afterSwitch);

  // A real change to the report: a visual on the page.
  await page.evaluate(() => { closeReportStudio(); lmGoto('report'); addReportVisual('table'); });
  n = dialogs.length;
  answer = false;
  const declined = await page.evaluate(() => ({ opened: openReportStudio(), visuals: currentPage().visuals.length }));
  check('a report with a new visual prompts before discarding', dialogs.length === n + 1, dialogs.slice(n));
  check('...and declining keeps it', declined.opened === false && declined.visuals === 1, declined);

  n = dialogs.length;
  answer = true;
  const accepted = await page.evaluate(() => ({ opened: openReportStudio(), visuals: currentPage().visuals.length }));
  check('accepting starts a blank report', dialogs.length === n + 1 && accepted.opened === true && accepted.visuals === 0, accepted);

  check('no uncaught page errors', errors.length === 0, errors);
  await b.close();
  console.log(fails ? `\n${fails} FAILURE${fails === 1 ? '' : 'S'}\n` : '\nAll browser checks passed.\n');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
