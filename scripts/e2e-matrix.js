/*
 * Browser check for the Matrix visual — real Chromium, real DOM, real CSS.
 * Run against a sample-data server:  node scripts/e2e-matrix.js
 * (expects PIVOT_URL, default http://localhost:3111)
 */
const { chromium } = require('playwright');
const { selectTableAndWait } = require('./e2e-table');
const BASE = process.env.PIVOT_URL || process.env.PIVOT_BASE || 'http://localhost:3111';
const USER = process.env.PIVOT_USER || 'e2etest';
const PASS = process.env.PIVOT_PASS || 'e2etest123';

const fs = require('fs');
const path = require('path');

// Serve the CDN libraries from node_modules when they happen to be installed,
// so this check also runs on a machine with no internet access. When they are
// not installed the request goes to the real CDN, which is what happens on a
// normal developer machine.
const CDN_LOCAL = {
  'chart.umd.min.js': 'chart.js/dist/chart.umd.js',
  'xlsx.full.min.js': 'xlsx/dist/xlsx.full.min.js',
  'jspdf.umd.min.js': 'jspdf/dist/jspdf.umd.min.js',
  'jspdf.plugin.autotable.min.js': 'jspdf-autotable/dist/jspdf.plugin.autotable.min.js',
  'html2canvas.min.js': 'html2canvas/dist/html2canvas.min.js',
};
async function serveVendorLocally(page) {
  await page.route('https://cdnjs.cloudflare.com/**', route => {
    const name = route.request().url().split('/').pop();
    const rel = CDN_LOCAL[name];
    const local = rel && path.join(__dirname, '..', 'node_modules', rel);
    if (local && fs.existsSync(local)) {
      return route.fulfill({ status: 200, contentType: 'application/javascript', body: fs.readFileSync(local) });
    }
    return route.continue();
  });
}

let failures = 0;
const check = (label, cond, detail) => {
  if (cond) console.log(`  ok    ${label}`);
  else { failures++; console.log(`  FAIL  ${label}${detail ? '\n        ' + detail : ''}`); }
};

(async () => {
  // Use whatever Chrome/Chromium this machine has: PW_CHROME wins, then
  // Playwright's bundled build, then the installed Chrome channel.
  const launchOpts = process.env.PW_CHROME
    ? { executablePath: process.env.PW_CHROME }
    : {};
  let browser;
  try { browser = await chromium.launch(launchOpts); }
  catch (e) { browser = await chromium.launch({ channel: 'chrome' }); }
  const page = await browser.newPage({ viewport: { width: 1600, height: 950 } });
  const consoleErrors = [];
  page.on('console', m => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  page.on('pageerror', e => consoleErrors.push('pageerror: ' + e.message));
  await serveVendorLocally(page);

  console.log('\nMatrix visual — browser check\n');

  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await page.fill('#username, input[name=username]', USER);
  await page.fill('#password, input[name=password]', PASS);
  await page.click('button[type=submit], .btn-primary');
  await page.waitForURL(u => !String(u).includes('login'), { timeout: 20000 });
  // Pick a table that actually has rows in sample mode (the default table
  // in metadata points at a SQL table this offline container can't reach).
  await page.waitForFunction(() => document.querySelectorAll('#tableSelect option').length > 1, null, { timeout: 20000 });
  // The widest table, and only once its own rows are in (see e2e-table.js).
  await selectTableAndWait(page);
  check('app booted with data', true);

  // Build the matrix through the app's own API rather than by dragging —
  // the drag surface already has its own tests; what needs proving here is
  // that the renderer produces a real, laid-out table in a real browser.
  const built = await page.evaluate(() => {
    // The report canvas has to be the visible view or the table renders into
    // a hidden container and never lays out. The Lumen shell navigates by
    // lmGoto(); the older tab strip is still handled for anyone on it.
    if (typeof lmGoto === 'function') lmGoto('report');
    else {
      const tab = [...document.querySelectorAll('.view-tab')].find(b => b.dataset.view === 'pivot');
      if (tab) tab.click();
    }
    addReportVisual('matrix');
    const v = currentPage().visuals[currentPage().visuals.length - 1];
    v.x = 24; v.y = 24; v.w = 1100; v.h = 620;
    v.rows = ['Strategy', 'FundName'];
    v.cols = ['Year'];
    v.values = [{ name: 'ReturnPct', agg: 'avg' }, { name: 'NAV', agg: 'sum' }];
    const cols = Object.keys(rawData[0] || {});
    v.rows = v.rows.filter(f => cols.includes(f));
    v.cols = v.cols.filter(f => cols.includes(f));
    v.values = v.values.filter(f => cols.includes(f.name));
    if (!v.rows.length) {
      const text = cols.filter(c => typeof rawData[0][c] === 'string');
      v.rows = text.slice(0, 2);
    }
    if (!v.values.length || !v.cols.length) {
      const used = new Set([...v.rows, ...v.cols, ...v.values.map(x => x.name)]);
      if (!v.cols.length) {
        // A good column field has few distinct members — pick the narrowest.
        const cand = cols.filter(c => !used.has(c))
          .map(c => ({ c, n: new Set(rawData.map(r => r[c])).size }))
          .filter(x => x.n > 1 && x.n <= 12)
          .sort((a, b) => a.n - b.n)[0];
        if (cand) { v.cols = [cand.c]; used.add(cand.c); }
      }
      if (!v.values.length) {
        v.values = cols.filter(c => !used.has(c) && typeof rawData[0][c] === 'number')
          .slice(0, 2).map(n => ({ name: n, agg: 'sum' }));
      }
    }
    renderReportCanvas();
    renderOneVisual(v);
    return { id: v.id, rows: v.rows, cols: v.cols, values: v.values.map(x => x.name), table: v.tableKey };
  });
  console.log(`        built on ${built.table}: rows=${built.rows} cols=${built.cols} values=${built.values}`);

  const sel = `#rptVisualBody-${built.id}`;
  await page.waitForSelector(sel + ' table.mtx-table', { timeout: 15000 });
  check('matrix table rendered', true);

  const before = await page.$$eval(sel + ' tr.mtx-row', els => els.length);
  check('collapsed rows present', before > 0, `got ${before}`);

  const headerHasContent = await page.$$eval(sel + ' td.mtx-header-cell', els =>
    els.every(e => e.textContent.trim().length > 0 && !e.textContent.includes('undefined')));
  check('row headers all have labels', headerHasContent);

  const numsFormatted = await page.$$eval(sel + ' td.num-cell', els =>
    els.slice(0, 20).every(e => /[0-9]|—/.test(e.textContent)));
  check('value cells contain numbers', numsFormatted);

  // Expand the first parent by clicking it, the way a user would.
  await page.click(sel + ' tr.mtx-parent td.mtx-header-cell');
  await page.waitForTimeout(250);
  const after = await page.$$eval(sel + ' tr.mtx-row', els => els.length);
  check('clicking a parent expands it', after > before, `${before} -> ${after}`);

  await page.click(sel + ' [data-mtx-act="expandAll"]');
  await page.waitForTimeout(300);
  const all = await page.$$eval(sel + ' tr.mtx-row', els => els.length);
  check('expand all expands everything', all >= after, `${after} -> ${all}`);

  await page.click(sel + ' [data-mtx-act="collapseAll"]');
  await page.waitForTimeout(300);
  const collapsed = await page.$$eval(sel + ' tr.mtx-row', els => els.length);
  check('collapse all returns to the top level', collapsed === before, `${before} vs ${collapsed}`);

  // Layout: the table must scroll inside the visual, not blow past it.
  const overflow = await page.evaluate(s => {
    const holder = document.querySelector(s);
    const scroll = holder.querySelector('.mtx-scroll');
    return {
      holderW: holder.clientWidth, holderH: holder.clientHeight,
      scrollFits: scroll.clientWidth <= holder.clientWidth + 1 && scroll.clientHeight <= holder.clientHeight + 1,
      scrollable: scroll.scrollWidth > scroll.clientWidth || scroll.scrollHeight > scroll.clientHeight,
    };
  }, sel);
  check('table is contained by the visual frame', overflow.scrollFits, JSON.stringify(overflow));

  const stickyOk = await page.evaluate(s => {
    const th = document.querySelector(s + ' th.mtx-corner');
    return th && getComputedStyle(th).position === 'sticky';
  }, sel);
  check('header row is sticky', stickyOk);

  await page.click(sel + ' [data-mtx-act="expandAll"]');
  await page.waitForTimeout(300);
  await page.screenshot({ path: 'docs/matrix-visual.png', clip: await page.evaluate(s => {
    const el = document.querySelector(s).closest('.rpt-visual') || document.querySelector(s);
    const r = el.getBoundingClientRect();
    return { x: Math.max(0, r.x - 8), y: Math.max(0, r.y - 8), width: Math.min(1580, r.width + 16), height: Math.min(900, r.height + 16) };
  }, sel) });
  console.log('        screenshot: docs/matrix-visual.png');

  // ── Column subtotals (2026-12-29) ──
  // A second column field gives each outer member a subtotal column; a new
  // matrix has them on, and the toolbar switch takes them off.
  const sub = await page.evaluate(async (id) => {
    const v = findVisual(id);
    const cols = Object.keys(rawData[0] || {});
    const used = new Set([...v.rows, ...v.cols, ...v.values.map(x => x.name)]);
    const second = cols.filter(c => !used.has(c) && typeof rawData[0][c] === 'string')
      .map(c => ({ c, n: new Set(rawData.map(r => r[c])).size }))
      .filter(x => x.n > 1 && x.n <= 8).sort((a, b) => a.n - b.n)[0];
    if (!second) return { skipped: true };
    v.cols = [v.cols[0], second.c];
    v.values = v.values.slice(0, 1);
    renderOneVisual(v);
    await new Promise(r => setTimeout(r, 200));
    const body = document.getElementById('rptVisualBody-' + id);
    const outer = new Set(rawData.map(r => r[v.cols[0]] == null || r[v.cols[0]] === '' ? '(blank)' : String(r[v.cols[0]])));
    const heads = [...body.querySelectorAll('th.mtx-colhdr.mtx-sub-col')].map(t => t.textContent);
    // Lay the header out as a grid (rowspan and colspan honoured) and say,
    // for every column, what kind of header sits over it at the top and in
    // the member rows. A subtotal or Total header must sit exactly over the
    // body cells of that kind, or the labels have drifted.
    const align = () => {
      const tbl = body.querySelector('table.mtx-table');
      const grid = [];
      [...tbl.tHead.rows].forEach((tr, r) => {
        grid[r] = grid[r] || [];
        let c = 0;
        [...tr.cells].forEach(cell => {
          while (grid[r][c]) c++;
          for (let i = 0; i < cell.rowSpan; i++) for (let j = 0; j < cell.colSpan; j++) {
            grid[r + i] = grid[r + i] || [];
            grid[r + i][c + j] = cell;
          }
          c += cell.colSpan;
        });
      });
      const firstRow = tbl.tBodies[0].rows[0];
      const cells = [...firstRow.cells];
      const kind = el => el.classList.contains('mtx-sub-col') ? 'sub' : el.classList.contains('mtx-total-col') ? 'total' : 'leaf';
      const bad = [];
      cells.forEach((td, c) => {
        if (!td.classList.contains('num-cell')) return;
        const memberRows = grid.slice(0, grid.length - 1);   // last header row is the value labels
        const kinds = new Set(memberRows.map(row => row[c] && !row[c].classList.contains('mtx-corner') ? kind(row[c]) : null).filter(Boolean));
        const want = kind(td);
        // A leaf column sits under member headers only; a subtotal or Total
        // column under exactly its own header (possibly with outer members above).
        if (want === 'leaf' && (kinds.has('sub') || kinds.has('total'))) bad.push([c, want, [...kinds]]);
        if (want !== 'leaf' && !kinds.has(want)) bad.push([c, want, [...kinds]]);
      });
      const widths = grid.map(row => row.length);
      return { bad, widths, cells: cells.length };
    };
    const a2 = align();
    // Three column fields: subtotals at two outer levels.
    const third = cols.filter(c => !used.has(c) && c !== second.c && typeof rawData[0][c] === 'string')
      .map(c => ({ c, n: new Set(rawData.map(r => r[c])).size })).filter(x => x.n > 1 && x.n <= 4).sort((a, b) => a.n - b.n)[0];
    let a3 = null;
    if (third) {
      v.cols = [v.cols[0], second.c, third.c];
      renderOneVisual(v);
      await new Promise(r => setTimeout(r, 200));
      a3 = align();
      v.cols = v.cols.slice(0, 2);
      renderOneVisual(v);
      await new Promise(r => setTimeout(r, 200));
    }
    return { on: v.matrix.colSubtotals, heads, outer: outer.size, cols: v.cols, a2, a3, third: third && third.c };
  }, built.id);
  if (sub.skipped) console.log('        (no second column field on this table; column subtotals not exercised)');
  else {
    check('a new matrix has column subtotals on', sub.on === true, sub);
    check('one "<member> Total" header per outer column member', sub.heads.length === sub.outer && sub.heads.every(h => / Total$/.test(h)), sub);
    check('every header sits over its own columns (two column fields)', sub.a2.bad.length === 0 && new Set(sub.a2.widths).size === 1 && sub.a2.widths[0] === sub.a2.cells, sub.a2);
    if (sub.a3) check('...and with three (subtotals at two levels)', sub.a3.bad.length === 0 && new Set(sub.a3.widths).size === 1 && sub.a3.widths[0] === sub.a3.cells, sub.a3);
    else console.log('        (no third column field on this table; two-level subtotals not exercised)');
    await page.click(sel + ' [data-mtx-opt="colSubtotals"]');
    await page.waitForTimeout(300);
    const after = await page.evaluate(s => document.querySelectorAll(s + ' .mtx-sub-col').length, sel);
    check('the Column subtotals switch removes them', after === 0, after);
    await page.click(sel + ' [data-mtx-opt="colSubtotals"]');
    await page.waitForTimeout(300);
    await page.screenshot({ path: '/tmp/matrix-colsubs.png', clip: await page.evaluate(s => {
      const r = (document.querySelector(s).closest('.rpt-visual') || document.querySelector(s)).getBoundingClientRect();
      return { x: Math.max(0, r.x - 8), y: Math.max(0, r.y - 8), width: Math.min(1400, r.width + 16), height: Math.min(860, r.height + 16) };
    }, sel) });
  }

  // This offline verification container has no SQL Server, so the app's
  // boot fetch for the default SQL table legitimately 500s. Those are
  // filtered out by name rather than by ignoring errors wholesale — any
  // uncaught exception, and anything mentioning the matrix, still fails.
  const OFFLINE_NOISE = [
    'Failed to load resource: the server responded with a status of 500',
    'Could not load a saved report on boot',
    'ERR_TUNNEL_CONNECTION_FAILED',
  ];
  const real = consoleErrors.filter(t => !OFFLINE_NOISE.some(n => t.includes(n)));
  if (consoleErrors.length !== real.length) {
    console.log(`        (${consoleErrors.length - real.length} offline-container error(s) ignored: no SQL Server here)`);
  }
  check('no console errors from the matrix path', real.length === 0, real.slice(0, 5).join('\n        '));

  await browser.close();
  console.log(`\n${failures === 0 ? 'All browser checks passed.' : failures + ' check(s) failed.'}\n`);
  process.exit(failures === 0 ? 0 : 1);
})().catch(e => { console.error('\nBrowser check crashed:', e.message); process.exit(1); });
