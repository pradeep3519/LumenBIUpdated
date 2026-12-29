/* ===========================================================================
   scripts/e2e-report-card-fit.js — a card's value fits its card (S3), and a
   visual this version cannot draw explains itself in plain words (S5).
   See docs/AUDIT.md section 6b.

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

  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await page.fill('#username', USER);
  await page.fill('#password', PASS);
  await Promise.all([page.waitForURL(u => !String(u).includes('login'), { timeout: 20000 }), page.click('button[type=submit]')]);
  await page.waitForFunction(() => typeof rawData !== 'undefined' && rawData.length > 0, null, { timeout: 30000 });
  await selectTableAndWait(page, 'sample:FundPerformance');

  console.log('\nCard values fit their cards\n');
  // The same large total (sum of AUM) in three card widths.
  const ids = await page.evaluate(() => {
    lmGoto('report');
    newReport({ quiet: true });
    const mk = (x, y, w) => {
      addReportVisual('card');
      const v = currentPage().visuals[currentPage().visuals.length - 1];
      Object.assign(v, { x, y, w, h: 130, rows: [], cols: [], values: [{ name: 'AUM', agg: 'sum' }] });
      return v.id;
    };
    const out = { wide: mk(20, 20, 640), narrow: mk(20, 180, 230), tiny: mk(300, 180, 120), map: null };
    addReportVisual('table');
    const m = currentPage().visuals[currentPage().visuals.length - 1];
    // A type this version cannot draw (a report saved by a newer version,
    // say). Map used to be the example; it draws now (e2e-map.js).
    Object.assign(m, { type: 'notAVisualType', x: 700, y: 20, w: 300, h: 200 });
    out.map = m.id;
    renderReportCanvas();
    return out;
  });
  await page.waitForTimeout(700);

  const card = id => page.evaluate(vid => {
    const body = document.getElementById('rptVisualBody-' + vid);
    const el = body.querySelector('.kpi-value');
    const cs = getComputedStyle(body);
    const avail = body.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    return {
      text: el.textContent, title: el.title, px: parseFloat(getComputedStyle(el).fontSize),
      fits: el.scrollWidth <= avail, compact: el.classList.contains('kpi-value-compact'),
      right: Math.round(el.getBoundingClientRect().right), bodyRight: Math.round(body.getBoundingClientRect().right),
    };
  }, id);

  const wide = await card(ids.wide);
  const narrow = await card(ids.narrow);
  const tiny = await card(ids.tiny);
  check('a wide card shows the full number at full size', wide.fits && !wide.compact && wide.px >= 30 && /,/.test(wide.text), wide);
  check('a narrow card shrinks the text so the full number fits', narrow.fits && !narrow.compact && narrow.px < wide.px && narrow.px >= 14, narrow);
  check('...and nothing runs past the card\'s edge', narrow.right <= narrow.bodyRight, narrow);
  check('a card too small for the full number shows the compact form', tiny.fits && tiny.compact && /[KMB]$/.test(tiny.text), tiny);
  check('...never below the readable floor', tiny.px >= 14, tiny.px);
  check('the exact figure is always in the tooltip', [wide, narrow, tiny].every(c => c.title === wide.text), [wide.title, narrow.title, tiny.title]);

  // Resizing re-fits: widen the tiny card and it shows the full number again.
  await page.evaluate(vid => { const v = findVisual(vid); v.w = 640; renderReportCanvas(); }, ids.tiny);
  await page.waitForTimeout(500);
  const grown = await card(ids.tiny);
  check('widening a card brings the full number back', grown.fits && !grown.compact && grown.text === wide.text, grown);

  console.log('\nA visual this version cannot draw\n');
  const mapText = await page.evaluate(vid => document.getElementById('rptVisualBody-' + vid).innerText, ids.map);
  check('a visual of a type this version cannot draw says so, in plain words', /not available in this version/.test(mapText), mapText);
  check('...and what to do about it', /Visualizations pane/.test(mapText), mapText);
  check('...with no developer wording', !/renderer|phase|not built/i.test(mapText), mapText);
  check('no uncaught page errors', errors.length === 0, errors);

  await browser.close();
  console.log(fails ? `\n${fails} FAILURE${fails === 1 ? '' : 'S'}\n` : '\nAll browser checks passed.\n');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
