/* ===========================================================================
   scripts/e2e-map.js — the Report Map visual (report-map.js).

   - Locations match countries by ISO code or any English name, ignoring
     case, accents and punctuation; a made-up name matches nothing.
   - A map of MarketValue by Country on the sample Holdings shades exactly
     the countries in the data, each with the total of its own rows, the
     largest darkest; a location that is not a country ("Global") is listed
     under the map, not dropped.
   - Clicking a country cross-filters the page like a bar, and the other
     visual's total becomes that country's.
   - The boundaries are the app's own file: no request leaves the app.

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
  const outside = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => d.accept());
  page.on('request', r => { const u = r.url(); if (/world|countries|topojson|geojson/i.test(u) && !u.startsWith(BASE)) outside.push(u); });
  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await page.fill('#username', USER);
  await page.fill('#password', PASS);
  await Promise.all([page.waitForURL(u => !String(u).includes('login'), { timeout: 20000 }), page.click('button[type=submit]')]);
  await page.waitForFunction(() => typeof rawData !== 'undefined' && rawData.length > 0, null, { timeout: 30000 });
  await selectTableAndWait(page, 'sample:Holdings');
  await page.evaluate(() => { lmGoto('report'); newReport({ quiet: true }); lmSetRailPinned(true); lmSetRailCollapsed(true); });
  await page.waitForTimeout(500);

  console.log('\nMatching names to countries\n');
  const match = await page.evaluate(async () => {
    await rptLoadWorld();
    const a3 = s => (rptMatchCountry(s) || {}).a3 || null;
    return {
      us: ['USA', 'U.S.', 'united states of america', 'United States', 'US'].map(a3),
      india: ['IN', 'IND', 'india', ' India '].map(a3),
      ivory: [a3("Côte d'Ivoire"), a3("Cote d'Ivoire")],
      uk: [a3('United Kingdom'), a3('GB'), a3('GBR')],
      none: [a3('Narnia'), a3('Global'), a3('North America'), a3('')],
      count: rptWorld.countries.length,
    };
  });
  check('the map has the world\'s countries', match.count > 150, match.count);
  check('the US matches by every usual name and code', match.us.every(x => x === 'USA'), match.us);
  check('India matches by code and name, any case', match.india.every(x => x === 'IND'), match.india);
  check('accents are ignored', match.ivory.every(x => x === 'CIV'), match.ivory);
  check('the UK matches by name and both ISO codes', match.uk.every(x => x === 'GBR'), match.uk);
  check('a name that is not a country matches nothing', match.none.every(x => x === null), match.none);

  console.log('\nA map of MarketValue by Country\n');
  const res = await page.evaluate(async () => {
    const pg = currentPage(); pg.visuals = [];
    addReportVisual('map');
    const v = pg.visuals[0];
    Object.assign(v, { rows: ['Country'], values: [{ name: 'MarketValue', agg: 'sum' }], x: 20, y: 20, w: 760, h: 420, title: 'Map' });
    addReportVisual('card');
    const card = pg.visuals[1];
    Object.assign(card, { values: [{ name: 'MarketValue', agg: 'sum' }], x: 800, y: 20, w: 260, h: 140, title: 'Total' });
    renderReportCanvas();
    for (let i = 0; i < 30 && !document.querySelector('.rpt-map-svg'); i++) await new Promise(r => setTimeout(r, 100));
    // Independent answer, straight from the rows.
    const want = {};
    rawData.forEach(r => { want[r.Country] = (want[r.Country] || 0) + Number(r.MarketValue); });
    const el = document.querySelector(`.rpt-visual[data-id="${v.id}"]`);
    const shaded = [...el.querySelectorAll('.rpt-map-c.has')].map(p => ({ label: p.dataset.label, fill: p.getAttribute('fill'),
      value: Number((p.querySelector('title').textContent.split('\n')[1] || '').replace(/[^0-9.\-]/g, '')) }));
    const pct = f => Number((f.match(/(\d+)%/) || [0, 0])[1]);
    return { mapId: v.id, cardId: card.id, want, shaded: shaded.map(s => ({ ...s, pct: pct(s.fill) })),
      note: (el.querySelector('.rpt-map-unmatched') || {}).textContent || '', legend: !!el.querySelector('.rpt-map-legend'),
      paths: el.querySelectorAll('.rpt-map-c').length };
  });
  const wantCountries = Object.keys(res.want).filter(c => c !== 'Global').sort();
  check('every country in the data is shaded, and nothing else',
    JSON.stringify(res.shaded.map(s => s.label).sort()) === JSON.stringify(wantCountries), { shaded: res.shaded.map(s => s.label), want: wantCountries });
  // Tooltips show the formatted figure; compare to the nearest whole unit.
  check('each country carries the total of its own rows',
    res.shaded.every(s => Math.abs(s.value - Math.round(res.want[s.label])) <= 1), res.shaded.map(s => [s.label, s.value, res.want[s.label]]));
  const top = res.shaded.slice().sort((a, b) => b.value - a.value)[0];
  check('the largest value has the darkest shade', res.shaded.every(s => s.pct <= top.pct) && top.pct === 100, res.shaded.map(s => [s.label, s.pct]));
  check('"Global" is listed under the map, not dropped', /1 location not on the map: Global/.test(res.note), res.note);
  check('there is a legend from smallest to largest', res.legend);
  check('countries without data are still drawn', res.paths > res.shaded.length, res.paths);

  console.log('\nClicking a country filters the page\n');
  const target = top.label;
  await page.click(`.rpt-visual[data-id="${res.mapId}"] .rpt-map-c.has[data-label="${target}"]`);
  await page.waitForTimeout(500);
  const after = await page.evaluate(({ cardId, target }) => {
    const cf = reportCrossFilter;
    const cardData = (window.reportVisualData || {})[cardId];
    return { pairs: cf && cf.pairs, card: cardData ? Number(cardData.datasets[0].data[0]) : null,
      sel: !!document.querySelector(`.rpt-map-c.sel[data-label="${target}"]`),
      dim: document.querySelectorAll('.rpt-map-c.dim').length };
  }, { cardId: res.cardId, target });
  check('the click sets a cross-filter on Country', after.pairs && after.pairs[0][0] === 'Country' && after.pairs[0][1] === target, after.pairs);
  check('the other visual now shows that country\'s total', Math.abs(after.card - res.want[target]) < 1, { card: after.card, want: res.want[target] });
  check('the picked country is outlined and the rest fade', after.sel && after.dim > 0, after);

  check('no boundary data was fetched from outside the app', outside.length === 0, outside);
  check('no uncaught page errors', errors.length === 0, errors);
  await page.screenshot({ path: require('path').join(__dirname, '..', 'docs', 'lumen', 'map-visual.png') });
  await browser.close();
  console.log(fails ? `\n${fails} FAILURE${fails === 1 ? '' : 'S'}\n` : '\nAll browser checks passed.\n');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
