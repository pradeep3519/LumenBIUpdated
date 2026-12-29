/* ===========================================================================
   scripts/e2e-dashboard.js — Dashboard folded into Report (2026-12-29).

   A report saved with Dashboard tiles must come back with every tile as a
   visual on a Report page called "Dashboard": same type, title, fields,
   table, settings, position and size, and the same numbers. The conversion
   happens once (the tiles are cleared, so the next save stores the page),
   an otherwise empty report gets the Dashboard page in place of its blank
   Page 1, and Dashboard is gone from the sidebar with lmGoto('dashboard')
   opening Report.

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
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => d.accept());
  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await page.fill('#username', USER);
  await page.fill('#password', PASS);
  await Promise.all([page.waitForURL(u => !String(u).includes('login'), { timeout: 20000 }), page.click('button[type=submit]')]);
  await page.waitForFunction(() => typeof rawData !== 'undefined' && rawData.length > 0, null, { timeout: 30000 });

  console.log('\nNavigation\n');
  const nav = await page.evaluate(() => {
    lmGoto('dashboard');
    return { items: [...document.querySelectorAll('.lm-nav-item')].map(b => b.dataset.lmView), view: lmCurrentView };
  });
  check('Dashboard is not in the sidebar', !nav.items.includes('dashboard'), nav.items);
  check('opening Dashboard opens Report', nav.view === 'report', nav.view);

  console.log('\nA saved dashboard comes back as a Report page\n');
  // A report saved before the fold: an empty Page 1 plus three tiles, one of
  // them from before free positioning (grid width, no x/y).
  const res = await page.evaluate(async () => {
    newReport({ quiet: true });
    const m = (fields.numeric || []).find(n => !/^year$/i.test(n)), d = fields.dimensions[0], d2 = fields.dimensions[1];
    const tile = o => Object.assign({ id: 'tile' + Math.random().toString(36).slice(2, 7), rows: [], cols: [], values: [],
      viz: JSON.parse(JSON.stringify(DEFAULT_VIZ)), tableKey: currentTable }, o);
    const tiles = [
      tile({ title: 'By first', chartType: 'bar', rows: [d], values: [{ name: m, agg: 'sum' }], x: 30, y: 30, w: 480, h: 300 }),
      tile({ title: 'Table', chartType: 'table', rows: [d2], values: [{ name: m, agg: 'avg' }], x: 530, y: 30, w: 480, h: 300 }),
      tile({ title: 'Old grid tile', chartType: 'column', rows: [d], values: [{ name: m, agg: 'max' }], w: 12 }),
    ];
    tiles[0].viz.colors = 'custom-marker';
    const snap = collectWorkspaceSnapshot();
    snap.dashTiles = tiles;
    // What each tile showed, before the conversion.
    const shown = spec => { const c = computeTileChartData(spec, tileSourceRows(spec).rows); return c ? c.datasets[0].data.map(Number) : null; };
    const before = tiles.map(shown);
    await applyWorkspaceSnapshot(snap);
    const pg = reportPages.find(p => p.name === 'Dashboard');
    const after = pg ? pg.visuals.map(shown) : [];
    const again = collectWorkspaceSnapshot();
    return {
      pages: reportPages.map(p => p.name), current: !!pg && currentPageId === pg.id,
      visuals: pg ? pg.visuals.map(v => ({ type: v.type, title: v.title, rows: v.rows, values: v.values.map(x => x.name + ':' + x.agg),
        x: v.x, y: v.y, w: v.w, h: v.h, tableKey: v.tableKey, border: !!(v.effects && v.effects.border) })) : [],
      marker: pg && pg.visuals[0].viz.colors, size: pg && pg.size,
      tiles: tiles.map(t => ({ type: t.chartType, title: t.title, rows: t.rows, values: t.values.map(x => x.name + ':' + x.agg), tableKey: t.tableKey })),
      before, after, tilesLeft: dashTiles.length, savedTiles: (again.dashTiles || []).length,
      savedPage: (again.reportPages || []).some(p => p.name === 'Dashboard'),
    };
  });
  check('a report that was only a dashboard opens on the Dashboard page, with no blank page in front',
    JSON.stringify(res.pages) === '["Dashboard"]' && res.current, res.pages);
  check('every tile became a visual of the same type, title, fields and table',
    res.visuals.length === 3 && res.visuals.every((v, i) => v.type === res.tiles[i].type && v.title === res.tiles[i].title
      && JSON.stringify(v.rows) === JSON.stringify(res.tiles[i].rows) && JSON.stringify(v.values) === JSON.stringify(res.tiles[i].values)
      && v.tableKey === res.tiles[i].tableKey), { visuals: res.visuals, tiles: res.tiles });
  check('positions and sizes are kept',
    res.visuals[0].x === 30 && res.visuals[1].x === 530 && res.visuals[0].w === 480 && res.visuals[0].h === 300, res.visuals);
  check('a tile from before free positioning gets a pixel size', res.visuals[2].w >= 300 && Number.isFinite(res.visuals[2].x), res.visuals[2]);
  check('the tile\'s chart settings come across', res.marker === 'custom-marker', res.marker);
  check('tiles keep their card frame (border on)', res.visuals.every(v => v.border));
  check('the sheet is big enough for every tile', res.visuals.every(v => v.x + v.w <= res.size.w && v.y + v.h <= res.size.h), res.size);
  check('each visual shows exactly the numbers its tile did',
    res.before.length === 3 && res.before.every(Boolean) && JSON.stringify(res.before) === JSON.stringify(res.after),
    { before: res.before, after: res.after });
  check('the conversion happens once: tiles are cleared and the next save stores the page',
    res.tilesLeft === 0 && res.savedTiles === 0 && res.savedPage, res);

  console.log('\nA report with pages keeps them\n');
  const keep = await page.evaluate(async () => {
    newReport({ quiet: true });
    rbaAddStarterPage();
    const snap = collectWorkspaceSnapshot();
    const names = snap.reportPages.map(p => p.name);
    snap.dashTiles = [{ id: 'tileK', title: 'K', chartType: 'bar', rows: [fields.dimensions[0]], cols: [],
      values: [{ name: fields.numeric[1] || fields.numeric[0], agg: 'sum' }], x: 20, y: 20, w: 400, h: 280,
      viz: JSON.parse(JSON.stringify(DEFAULT_VIZ)), tableKey: currentTable }];
    await applyWorkspaceSnapshot(snap);
    return { before: names, after: reportPages.map(p => p.name) };
  });
  check('existing pages stay first and the Dashboard page is added after them',
    JSON.stringify(keep.after) === JSON.stringify([...keep.before, 'Dashboard']), keep);

  await page.evaluate(() => lmGoto('report'));
  await page.waitForTimeout(800);
  const drawn = await page.evaluate(() => {
    switchReportPage(reportPages[reportPages.length - 1].id);
    return document.querySelectorAll('#reportCanvas .rpt-visual').length;
  });
  check('the Dashboard page draws on the canvas', drawn === 1, drawn);

  check('no uncaught page errors', errors.length === 0, errors);
  await browser.close();
  console.log(fails ? `\n${fails} FAILURE${fails === 1 ? '' : 'S'}\n` : '\nAll browser checks passed.\n');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
