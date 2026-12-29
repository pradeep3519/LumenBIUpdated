/* ===========================================================================
   scripts/e2e-visual-types.js — every visual in the Report gallery draws.

   With one category and one measure, every type the gallery offers (except
   Map, which needs a column of country names and has its own suite,
   e2e-map.js) must draw real marks
   and no "nothing to plot" message. Then two layouts that were broken:
   the funnel's labels must not sit on its segments and its change figures
   must match the data, and the gauge must be a half circle whose needle
   never crosses the number, with a single value at the half-way mark.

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

  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await page.fill('#username', USER);
  await page.fill('#password', PASS);
  await Promise.all([page.waitForURL(u => !String(u).includes('login'), { timeout: 20000 }), page.click('button[type=submit]')]);
  await page.waitForFunction(() => typeof rawData !== 'undefined' && rawData.length > 0, null, { timeout: 30000 });

  const fields = await page.evaluate(() => {
    lmGoto('report'); newReport({ quiet: true });
    const cols = Object.keys(rawData[0]);
    return {
      num: cols.includes('AUM') ? 'AUM' : cols.find(c => typeof rawData[0][c] === 'number'),
      cat: cols.includes('Strategy') ? 'Strategy' : cols.find(c => typeof rawData[0][c] === 'string'),
    };
  });

  console.log('\nEvery gallery type draws\n');
  const results = await page.evaluate(async ({ num, cat }) => {
    const out = [];
    for (const t of reportGalleryTypes()) {
      if (t.id === 'map') continue;   // needs country names: e2e-map.js
      const pg = currentPage(); pg.visuals = [];
      addReportVisual(t.id);
      const v = pg.visuals[0];
      v.rows = ['card', 'gauge'].includes(t.id) ? [] : [cat];
      v.values = [{ name: num, agg: 'sum' }];
      if (v.slicerConfig) v.slicerConfig.field = cat;
      renderReportCanvas();
      await new Promise(r => setTimeout(r, 120));
      const el = document.querySelector(`.rpt-visual[data-id="${v.id}"]`);
      const text = el ? el.innerText : '';
      const marks = el ? el.querySelectorAll('svg path, svg rect, svg circle, svg line, canvas, table td, .rpt-slicer-item, .lm-slicer-btn, input, select, .kpi-value, .rpt-card-value').length : 0;
      out.push({ id: t.id, marks, empty: /Nothing to plot|needs positive values|Every slice is zero|Add fields/i.test(text), zero: /^\s*0\s*$/.test(text.replace(t.name, '').replace(v.title || '', '')) });
    }
    return out;
  }, fields);
  const bad = results.filter(r => !r.marks || r.empty || r.zero);
  check(`all ${results.length} types draw marks with one category and one measure`, bad.length === 0, bad);

  console.log('\nFunnel\n');
  const fun = await page.evaluate(async ({ num, cat }) => {
    const pg = currentPage(); pg.visuals = [];
    addReportVisual('funnel');
    const v = pg.visuals[0];
    Object.assign(v, { rows: [cat], values: [{ name: num, agg: 'sum' }], w: 620, h: 340, x: 20, y: 20 });
    renderReportCanvas();
    await new Promise(r => setTimeout(r, 900)); // the widen animation
    const el = document.querySelector(`.rpt-visual[data-id="${v.id}"]`);
    const box = n => { const b = n.getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top, b: b.bottom }; };
    const segs = [...el.querySelectorAll('.bk-funnel-seg')].map(box);
    const texts = [...el.querySelectorAll('.bk-funnel-name, .bk-funnel-value')].map(box);
    const overlaps = [];
    texts.forEach((t, i) => segs.forEach((s, j) => {
      const ox = Math.min(t.r, s.r) - Math.max(t.l, s.l), oy = Math.min(t.b, s.b) - Math.max(t.t, s.t);
      if (ox > 1 && oy > 1) overlaps.push([i, j]);
    }));
    const vb = box(el);
    const data = computeTileChartData(v, tileSourceRows(v).rows);
    const valsIn = data.datasets[0].data.map(Number);
    const want = valsIn.slice(1).map((x, i) => { const d = (x / valsIn[i]) * 100 - 100; return (d >= 0 ? '+' : '\u2212') + Math.abs(d).toFixed(0) + '%'; });
    const got = [...el.querySelectorAll('.bk-funnel-value')].slice(1).map(n => (n.textContent.match(/[+\u2212]\d+%/) || [''])[0]);
    return { segs: segs.length, overlaps, inside: segs.every(s => s.l >= vb.l - 1 && s.r <= vb.r + 1), want, got };
  }, fields);
  check('draws one segment per category', fun.segs >= 3, fun.segs);
  check('no name or value sits on a segment', fun.overlaps.length === 0, fun.overlaps);
  check('every segment stays inside the visual', fun.inside);
  check('change from the previous stage is signed and correct', JSON.stringify(fun.want) === JSON.stringify(fun.got), fun);
  check('...an increase reads +, not a down arrow', fun.got.some(x => x.startsWith('+')) === fun.want.some(x => x.startsWith('+')), fun.got);

  console.log('\nGauge\n');
  const gau = await page.evaluate(async ({ num }) => {
    const pg = currentPage(); pg.visuals = [];
    addReportVisual('gauge');
    const v = pg.visuals[0];
    Object.assign(v, { rows: [], values: [{ name: num, agg: 'sum' }], w: 620, h: 340, x: 20, y: 20 });
    renderReportCanvas();
    await new Promise(r => setTimeout(r, 1200)); // the sweep
    const el = document.querySelector(`.rpt-visual[data-id="${v.id}"]`);
    const total = rawData.reduce((s, r) => s + (Number(r[num]) || 0), 0);
    const needle = el.querySelector('.bk-needle line').getBoundingClientRect();
    const hub = el.querySelector('.bk-needle circle').getBoundingClientRect();
    const valueText = [...el.querySelectorAll('svg text')].sort((a, b) => b.getBoundingClientRect().height - a.getBoundingClientRect().height)[0].getBoundingClientRect();
    const maxLabel = el.querySelector('.bk-gauge-max').textContent;
    return { total, maxLabel, needleBottom: needle.bottom, hubCenter: hub.top + hub.height / 2, needleTop: needle.top, valueTop: valueText.top, needleW: needle.width };
  }, fields);
  check('a single value is drawn against twice itself (needle at half way)', gau.needleW < 4, gau);
  check('...and the range end says so', /\d/.test(gau.maxLabel), gau.maxLabel);
  check('the needle never goes below the centre line', gau.needleBottom <= gau.hubCenter + 4, gau);
  check('the number sits below the needle, not across it', gau.valueTop >= gau.hubCenter, gau);

  check('no uncaught page errors', errors.length === 0, errors);
  await page.evaluate(() => { markWorkspaceSaved(); newReport({ quiet: true }); });
  await browser.close();
  console.log(fails ? `\n${fails} FAILURE${fails > 1 ? 'S' : ''}` : '\nAll browser checks passed.');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
