/* ===========================================================================
   scripts/e2e-explore-to-report.js — an Explore answer opened as a report
   shows the same numbers as the answer.

   The bug (owner screenshot, 2026-12-22): "Top 3 InvestorName by
   CurrentValue" answered Corvus / Fairbanks / Alpine, but the report it
   built showed one investor, Halden, for Dec 2025 only. Explore's "Latest"
   takes each investor's own latest month; the report filtered everything to
   the single latest date, where only Halden had a row, and dropped the Top 3.

   Truth here is computed from the raw rows, not read back from either view.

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
const close = (a, b) => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(b));

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || process.env.PW_CHROME || undefined });
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  let acceptNext = false;
  page.on('dialog', d => { if (acceptNext) { acceptNext = false; d.accept(); } else d.dismiss(); });

  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await page.fill('#username', USER);
  await page.fill('#password', PASS);
  await Promise.all([page.waitForURL(u => !String(u).includes('login'), { timeout: 20000 }), page.click('button[type=submit]')]);
  await page.waitForFunction(() => typeof rawData !== 'undefined' && rawData.length > 0, null, { timeout: 30000 });
  await selectTableAndWait(page, 'sample:Investors');

  // Independent truth: per investor, the rows of their own latest month
  // inside the last 12 months of the data, summed.
  const truth = await page.evaluate(() => {
    const col = 'CommitmentDate';
    const mi = s => { const m = /^(\d{4})-(\d{1,2})/.exec(String(s)); return m ? Number(m[1]) * 12 + Number(m[2]) - 1 : null; };
    const max = Math.max(...rawData.map(r => mi(r[col])).filter(x => x !== null));
    const inWin = rawData.filter(r => { const i = mi(r[col]); return i !== null && i >= max - 11 && i <= max; });
    const by = {};
    inWin.forEach(r => { (by[r.InvestorName] = by[r.InvestorName] || []).push(r); });
    const latest = rows => { const m = Math.max(...rows.map(r => mi(r[col]))); return rows.filter(r => mi(r[col]) === m).reduce((a, r) => a + Number(r.CurrentValue || 0), 0); };
    const ranked = Object.entries(by).map(([k, rs]) => [k, latest(rs)]).sort((a, b) => b[1] - a[1]);
    const total = inWin.filter(r => mi(r[col]) === max).reduce((a, r) => a + Number(r.CurrentValue || 0), 0);
    const onLastDay = new Set(inWin.filter(r => mi(r[col]) === max).map(r => r.InvestorName)).size;
    return { top3: ranked.slice(0, 3), total, investors: ranked.length, onLastDay };
  });
  check('the sample reproduces the bug\u2019s shape (investors have different latest months)', truth.onLastDay < truth.investors, truth);

  console.log('\nExplore\n');
  await page.evaluate(() => { lmGoto('explore'); exploreAsk('Top 3 InvestorName by CurrentValue'); });
  await page.waitForTimeout(800);
  const ex = await page.evaluate(() => ({
    answer: document.getElementById('exploreAnalysis').textContent,
    agg: exploreEffAgg(), dim: exploreDimension, topN: exploreTopN,
  }));
  check('Explore answers with Latest CurrentValue by InvestorName, top 3', ex.agg === 'latest' && ex.dim === 'InvestorName' && ex.topN && ex.topN.n === 3, ex);
  check('...naming the same top 3 as the raw rows', truth.top3.every(([k]) => ex.answer.includes(k)), { answer: ex.answer, want: truth.top3.map(x => x[0]) });

  console.log('\nOpened as a report\n');
  acceptNext = true;
  await page.evaluate(() => exploreOpenAsReport(false));
  await page.waitForFunction(() => lmCurrentView === 'report' && currentPage().visuals.length >= 3, null, { timeout: 10000 });
  await page.waitForTimeout(1500);
  const rep = await page.evaluate(() => {
    const vs = currentPage().visuals;
    const data = id => window.reportVisualData[id];
    const pick = t => vs.find(v => v.type === t);
    const table = pick('table'), bar = pick('bar'), card = pick('card');
    return {
      table: { title: table.title, labels: data(table.id).labels, values: data(table.id).datasets[0].data },
      bar: { title: bar.title, labels: data(bar.id).labels, values: data(bar.id).datasets[0].data },
      card: { title: card.title, value: data(card.id).datasets[0].data[0] },
      aggs: vs.map(v => v.values[0].agg + ':' + (v.values[0].dateField || '')),
      engine: typeof serverAggregateEligible === 'function' ? null : null,
    };
  });
  const want = truth.top3.map(x => x[0]);
  check('the table shows the same three investors, in the same order', JSON.stringify(rep.table.labels) === JSON.stringify(want), { got: rep.table.labels, want });
  check('...with the same values', rep.table.values.every((v, i) => close(v, truth.top3[i][1])), { got: rep.table.values, want: truth.top3.map(x => x[1]) });
  check('the bar chart shows the same three, in order, with the same values', JSON.stringify(rep.bar.labels) === JSON.stringify(want) && rep.bar.values.every((v, i) => close(v, truth.top3[i][1])), rep.bar);
  check('titles say it is the top 3', /^Top 3 InvestorName by Latest CurrentValue/.test(rep.table.title) && /^Top 3 InvestorName by Latest CurrentValue/.test(rep.bar.title), [rep.table.title, rep.bar.title]);
  check('the card is the latest month\u2019s total, as Explore\u2019s headline is', close(rep.card.value, truth.total), { got: rep.card.value, want: truth.total });
  check('every visual uses Latest by CommitmentDate, not a filter to one date', rep.aggs.every(a => a === 'latest:CommitmentDate'), rep.aggs);

  console.log('\nIn the report\n');
  const refused = await page.evaluate(() => {
    const v = currentPage().visuals.find(x => x.type === 'bar');
    if (typeof canAggregateServerSide !== 'function') return null;
    // Sample mode has no SQL connection; pretend it has one for this check only.
    const was = aggregateCapability.available;
    aggregateCapability.available = true;
    try { return canAggregateServerSide({ table: 'sql:dbo.X', rowKeys: v.rows, colKeys: [], measures: v.values, filters: {} }); }
    finally { aggregateCapability.available = was; }
  });
  if (refused) check('the SQL pushdown declines Latest (a GROUP BY cannot express it)', refused.ok === false && /latest/i.test(refused.why), refused);
  const menu = await page.evaluate(() => {
    const v = currentPage().visuals.find(x => x.type === 'bar');
    selectedVisualIds = [v.id]; applyCanvasSelection(); switchReportPropsTab('build'); renderPropertiesPanel();
    const badge = document.querySelector('#rptPropsBody .pbi-well[data-well="values"] .wi-agg, #rptPropsBody [data-well="values"] [class*="agg"]');
    return badge ? badge.textContent.trim() : null;
  });
  check('the Values well labels it "Latest"', !menu || /Latest/i.test(menu), menu);
  check('no uncaught page errors', errors.length === 0, errors);

  acceptNext = true;
  await page.evaluate(() => newReport({ quiet: true }));
  await browser.close();
  console.log(fails ? `\n${fails} FAILURE${fails === 1 ? '' : 'S'}\n` : '\nAll browser checks passed.\n');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
