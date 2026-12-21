/* ===========================================================================
   scripts/e2e-data-layout.js — the Data workspace's layout (U7 and U12 in
   docs/AUDIT.md section 6a).

   - The source being previewed reads as selected, not faded like a
     disabled item (it reused Model's "already on canvas" style).
   - Below 1280px the Column Information panel stays out of the grid's way
     until a column is picked, then slides in, with a close button.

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

async function openData(browser, width) {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => d.dismiss());
  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await page.fill('#username', USER);
  await page.fill('#password', PASS);
  await Promise.all([page.waitForURL(u => !String(u).includes('login'), { timeout: 20000 }), page.click('button[type=submit]')]);
  await page.waitForFunction(() => typeof rawData !== 'undefined' && rawData.length > 0, null, { timeout: 30000 });
  await page.evaluate(() => lmGoto('data'));
  await page.waitForFunction(() => document.querySelectorAll('#dataGridWrap .dg-col-head').length > 0, null, { timeout: 20000 });
  await page.waitForTimeout(300);
  return { page, errors };
}

const sources = page => page.evaluate(() => [...document.querySelectorAll('#dataSourcesList .mdl-tbl-item')].map(el => ({
  name: el.querySelector('.mdl-tbl-name').textContent,
  selected: el.classList.contains('selected'),
  current: el.getAttribute('aria-current') === 'true',
  opacity: Number(getComputedStyle(el).opacity),
})));

const panel = page => page.evaluate(() => {
  const p = document.getElementById('dataColumnPanel');
  const r = p.getBoundingClientRect();
  return {
    hasContent: p.classList.contains('has-content'),
    onScreen: r.left < window.innerWidth - 4,
    width: Math.round(r.width),
    text: p.innerText.replace(/\s+/g, ' ').trim().slice(0, 90),
  };
});

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || process.env.PW_CHROME || undefined });

  console.log('\nData at 1440px\n');
  const wide = await openData(browser, 1440);
  let list = await sources(wide.page);
  let sel = list.filter(x => x.selected);
  check('exactly one source is marked selected', sel.length === 1, list);
  check('...and it is not faded like a disabled item', sel.length === 1 && sel[0].opacity === 1, sel);
  check('...and is announced as the current item', sel.length === 1 && sel[0].current, sel);
  const target = list.find(x => !x.selected);
  await wide.page.click(`#dataSourcesList .mdl-tbl-item:not(.selected)`);
  await wide.page.waitForTimeout(800);
  list = await sources(wide.page);
  sel = list.filter(x => x.selected);
  check('clicking another source moves the selection to it', sel.length === 1 && sel[0].name === target.name, { target: target.name, sel });
  const desk = await panel(wide.page);
  check('at desktop width the panel stays in place with the table summary', desk.onScreen && /rows/i.test(desk.text), desk);
  check('no uncaught page errors at 1440px', wide.errors.length === 0, wide.errors);
  await wide.page.close();

  console.log('\nData at 1024px\n');
  const narrow = await openData(browser, 1024);
  let p = await panel(narrow.page);
  const grid = await narrow.page.evaluate(() => ({
    main: Math.round(document.querySelector('#dataViewWrap .model-main').getBoundingClientRect().width),
    view: Math.round(document.getElementById('dataViewWrap').getBoundingClientRect().width),
  }));
  check('with no column picked the panel is out of the way', !p.hasContent && !p.onScreen, p);
  check('...so the grid gets the full width', grid.main >= grid.view - 2, grid);
  await narrow.page.click('#dataGridWrap .dg-col-head >> nth=1');
  await narrow.page.waitForTimeout(400);
  p = await panel(narrow.page);
  check('picking a column slides its profile in', p.hasContent && p.onScreen && /selected column/i.test(p.text), p);
  check('...as a drawer, not a 270px column squeezing the grid', p.width >= 280, p);
  await narrow.page.click('#dataColumnPanel .mdl-editor-close');
  await narrow.page.waitForTimeout(400);
  p = await panel(narrow.page);
  const highlighted = await narrow.page.evaluate(() => document.querySelectorAll('#dataGridWrap .col-selected').length);
  check('closing it puts it away and clears the column highlight', !p.hasContent && !p.onScreen && highlighted === 0, { p, highlighted });

  // Overlapping selections: the first table's data is held back until the
  // second has loaded, so the older response arrives last. It must not win.
  console.log('\nOverlapping selections\n');
  const [slow, fast] = await narrow.page.evaluate(() => {
    const keys = availableTables.map(t => t.key).filter(k => k !== dataViewSelectedTable);
    return [keys[0], keys[1]];
  });
  let release; const held = new Promise(r => { release = r; });
  let inFlight; const requested = new Promise(r => { inFlight = r; });
  await narrow.page.route(u => u.pathname === '/api/data' && u.searchParams.get('table') === slow, async route => {
    inFlight(); await held; await route.continue();
  });
  await narrow.page.evaluate(k => { selectDataTable(k); }, slow);
  await requested;
  await narrow.page.evaluate(k => selectDataTable(k), fast);
  release();
  await narrow.page.waitForTimeout(1500);
  const after = await narrow.page.evaluate(async k => {
    const d = await (await fetch('/api/data?table=' + encodeURIComponent(k))).json();
    return {
      selected: dataViewSelectedTable, state: dataViewState,
      rows: dataViewTableData ? dataViewTableData.rows.length : null, expected: d.data.length,
      highlighted: (document.querySelector('#dataSourcesList .mdl-tbl-item.selected .mdl-tbl-name') || {}).textContent,
      label: availableTables.find(t => t.key === k).label,
    };
  }, fast);
  check('the newer selection stays selected', after.selected === fast && after.highlighted === after.label, after);
  check('...and its rows are the ones previewed, not the late older ones', after.state === 'success' && after.rows === after.expected, after);
  check('no uncaught page errors at 1024px', narrow.errors.length === 0, narrow.errors);

  await browser.close();
  console.log(fails ? `\n${fails} FAILURE${fails === 1 ? '' : 'S'}\n` : '\nAll browser checks passed.\n');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
