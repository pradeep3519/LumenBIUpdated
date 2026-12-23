/* ===========================================================================
   scripts/e2e-report-font.js — the report theme font: one font for every
   visual in a report, saved with the report, with a per-visual override in
   Format.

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
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  const dialogs = [];
  page.on('pageerror', e => errors.push(e.message));
  let acceptNext = false;
  page.on('dialog', d => { dialogs.push(d.message()); if (acceptNext) { acceptNext = false; d.accept(); } else d.dismiss(); });

  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.removeItem('lmFonts'));
  await page.fill('#username', USER);
  await page.fill('#password', PASS);
  await Promise.all([page.waitForURL(u => !String(u).includes('login'), { timeout: 20000 }), page.click('button[type=submit]')]);
  await page.waitForFunction(() => typeof rawData !== 'undefined' && rawData.length > 0, null, { timeout: 30000 });
  await selectTableAndWait(page, 'sample:FundPerformance');

  const ids = await page.evaluate(() => {
    lmGoto('report');
    newReport({ quiet: true });
    lmSetRailTab('paneViz');
    addReportVisual('column');
    const a = currentPage().visuals.at(-1);
    Object.assign(a, { x: 20, y: 20, w: 460, h: 280, rows: ['Strategy'], cols: [], values: [{ name: 'NAV', agg: 'sum' }] });
    addReportVisual('card');
    const b = currentPage().visuals.at(-1);
    Object.assign(b, { x: 500, y: 20, w: 300, h: 140, rows: [], cols: [], values: [{ name: 'AUM', agg: 'sum' }] });
    selectedVisualIds = [];
    renderReportCanvas();
    renderPropertiesPanel();
    return { chart: a.id, card: b.id };
  });
  await page.waitForTimeout(1300);

  const fonts = () => page.evaluate(ids => {
    const fam = el => el ? getComputedStyle(el).fontFamily : null;
    const chart = document.querySelector(`#rptVisualBody-${ids.chart} svg text`);
    const card = document.querySelector(`#rptVisualBody-${ids.card} .kpi-value`);
    const title = document.querySelector(`.rpt-visual[data-id="${ids.chart}"] .rpt-visual-title`);
    return { chart: fam(chart), card: fam(card), title: fam(title), app: getComputedStyle(document.querySelector('.pbi-rail')).fontFamily };
  }, ids);

  console.log('\nReport font\n');
  let f = await fonts();
  check('a new report uses the designed fonts', /Inter Tight/.test(f.chart) && /Space Grotesk/.test(f.card), f);
  check('with nothing selected, the pane offers a report font', await page.$('#rptReportFont') !== null);

  await page.selectOption('#rptReportFont', 'ibm-plex-sans');
  await page.waitForTimeout(500);
  f = await fonts();
  check('choosing IBM Plex Sans restyles the chart text', /IBM Plex Sans/.test(f.chart), f.chart);
  check('...the card number', /IBM Plex Sans/.test(f.card), f.card);
  check('...and the visual titles', /IBM Plex Sans/.test(f.title), f.title);
  check('...but not the app around the report', /Inter Tight/.test(f.app), f.app);

  console.log('\nPer-visual override\n');
  await page.evaluate(id => { selectedVisualIds = [id]; applyCanvasSelection(); switchReportPropsTab('format'); }, ids.card);
  // The visual's font is under Format > General > Font (Power BI layout).
  await page.click('[data-rfp-sub="general"]');
  await page.click('.rfp-card[data-rfp-card="g:font"] .rfp-head');
  await page.waitForSelector('#rptVisualFont');
  const inheritLabel = await page.evaluate(() => document.querySelector('#rptVisualFont option[value=""]').textContent);
  check('Format offers a font, defaulting to the report font by name', /Report font \(IBM Plex Sans\)/.test(inheritLabel), inheritLabel);
  await page.selectOption('#rptVisualFont', 'jetbrains-mono');
  await page.waitForTimeout(400);
  f = await fonts();
  check('a visual can use its own font, monospace included', /JetBrains Mono/.test(f.card), f.card);
  check('...while the others keep the report font', /IBM Plex Sans/.test(f.chart), f.chart);
  await page.evaluate(() => switchReportPropsTab('build'));

  console.log('\nSaved with the report\n');
  const snap = await page.evaluate(() => JSON.parse(JSON.stringify(collectWorkspaceSnapshot())));
  check('the report font is part of the saved report', snap.reportTheme && snap.reportTheme.font === 'ibm-plex-sans', snap.reportTheme);
  const cardSaved = snap.reportPages[0].visuals.find(v => v.id === ids.card);
  check('...and so is the visual override', cardSaved && cardSaved.font === 'jetbrains-mono', cardSaved && cardSaved.font);

  dialogs.length = 0;
  const cleared = await page.evaluate(() => newReport());
  check('"Create report" asks before discarding a report with a font change', cleared === false && dialogs.length === 1, { cleared, dialogs });

  acceptNext = true;   // this time, yes: discard it
  await page.evaluate(() => { newReport({ quiet: true }); });
  await page.waitForTimeout(300);
  const fresh = await page.evaluate(() => reportTheme.font);
  check('a new report starts on the designed fonts again', fresh === null, fresh);

  await page.evaluate(async s => { await applyWorkspaceSnapshot(s); lmGoto('report'); renderReportCanvas(); }, snap);
  await page.waitForTimeout(1300);
  f = await fonts();
  check('opening the saved report brings its fonts back', /IBM Plex Sans/.test(f.chart) && /JetBrains Mono/.test(f.card), f);

  console.log('\nPreview\n');
  await page.evaluate(() => { if (typeof setReportMode === 'function') setReportMode('view'); });
  await page.waitForTimeout(600);
  f = await fonts();
  check('the read-only view shows the same fonts', /IBM Plex Sans/.test(f.chart) && /JetBrains Mono/.test(f.card), f);
  await page.evaluate(() => { if (typeof setReportMode === 'function') setReportMode('edit'); newReport({ quiet: true }); });

  check('no uncaught page errors', errors.length === 0, errors);
  await browser.close();
  console.log(fails ? `\n${fails} FAILURE${fails === 1 ? '' : 'S'}\n` : '\nAll browser checks passed.\n');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
