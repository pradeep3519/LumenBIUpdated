/*
 * Browser check for the Matrix visual — real Chromium, real DOM, real CSS.
 * Run against a sample-data server:  node scripts/e2e-matrix.js
 * (expects PIVOT_URL, default http://localhost:3111)
 */
const { chromium } = require('playwright');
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
  await page.evaluate(async () => {
    const sel = document.getElementById('tableSelect');
    const opt = [...sel.options]
      .map(o => ({ o, n: parseInt((o.textContent.match(/\((\d+)\)\s*$/) || [0, 0])[1], 10) }))
      .sort((a, b) => b.n - a.n)[0];
    // Remember the rows already loaded: the change handler fetches the new
    // table asynchronously, and until it lands rawData is still the OLD
    // table. Building the visual from those columns made it reference a
    // table it does not read from.
    window.__e2ePrevRows = typeof rawData !== 'undefined' ? rawData : null;
    sel.value = opt.o.value;
    sel.dispatchEvent(new Event('change'));
  });
  await page.waitForFunction(() => typeof rawData !== 'undefined' && rawData.length > 0
    && (rawData !== window.__e2ePrevRows || document.getElementById('tableSelect').value === currentTable && window.__e2ePrevRows === null),
    null, { timeout: 30000 });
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
