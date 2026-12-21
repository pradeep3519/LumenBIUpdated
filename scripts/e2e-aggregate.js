/*
 * Browser check for server-side aggregation — real Chromium, real DOM.
 *
 * There is no SQL Server in a verification container, so this does the next
 * most useful thing: it intercepts /api/aggregate in the page and answers it
 * with a known grouped result. That exercises the entire new branch for real
 * — capability gating, request shaping, the pending state, rendering from
 * aggregated rows, the engine indicator — and proves the fallback path is
 * still intact when the feature is off.
 *
 * What it does NOT prove: that SQL Server returns those rows. That needs a
 * real database and is checked by scripts/test-aggregate-sql.js at the
 * statement level plus a manual run against HedgeFundDemo.
 *
 * Run against a sample-data server:  node scripts/e2e-aggregate.js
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
  if (cond) console.log('  ok    ' + label);
  else { failures++; console.log('  FAIL  ' + label + (detail ? '\n        ' + detail : '')); }
};

(async () => {
  const launchOpts = process.env.PW_CHROME ? { executablePath: process.env.PW_CHROME } : {};
  let browser;
  try { browser = await chromium.launch(launchOpts); }
  catch (e) { browser = await chromium.launch({ channel: 'chrome' }); }

  const page = await browser.newPage({ viewport: { width: 1600, height: 950 } });
  const consoleErrors = [];
  page.on('console', m => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  page.on('pageerror', e => consoleErrors.push('pageerror: ' + e.message));
  await serveVendorLocally(page);

  console.log('\nServer-side aggregation — browser check\n');

  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await page.fill('#username, input[name=username]', USER);
  await page.fill('#password, input[name=password]', PASS);
  await page.click('button[type=submit], .btn-primary');
  await page.waitForURL(u => !String(u).includes('login'), { timeout: 20000 });

  await page.waitForFunction(() => document.querySelectorAll('#tableSelect option').length > 1,
    null, { timeout: 20000 });
  // Pinned to FundPerformance. This test retargets a sample visual at a fake
  // SQL table, which only works while the visual's fields resolve to one
  // table. It used to ask for the widest table, but its waits let it read
  // the start-up table's rows (FundPerformance) instead, which is the
  // configuration it actually tested. With Transactions' fields (Year is in
  // several tables) the model resolver rightly refuses the fake table.
  await selectTableAndWait(page, 'sample:FundPerformance');
  check('app booted with data', true);

  // ── 1. Feature off: nothing changes ──────────────────────────────────
  const built = await page.evaluate(() => {
    // The report canvas has to be the visible view or the table renders into
    // a hidden container and never lays out.
    if (typeof lmGoto === 'function') lmGoto('report');
    else {
      const tab = [...document.querySelectorAll('.view-tab')].find(b => b.dataset.view === 'pivot');
      if (tab) tab.click();
    }
    addReportVisual('matrix');
    const v = currentPage().visuals[currentPage().visuals.length - 1];
    v.x = 24; v.y = 24; v.w = 1000; v.h = 520;
    const cols = Object.keys(rawData[0] || {});
    // A row field with few distinct members — a near-unique id would make
    // a 500-row "matrix", which tests nothing and screenshots badly.
    const text = cols.filter(c => typeof rawData[0][c] === 'string')
      .map(c => ({ c, n: new Set(rawData.map(r => r[c])).size }))
      .filter(x => x.n > 1 && x.n <= 12)
      .sort((a, b) => a.n - b.n)
      .map(x => x.c);
    const nums = cols.filter(c => typeof rawData[0][c] === 'number');
    v.rows = text.slice(0, 1);
    v.cols = [];
    v.values = [{ name: nums[0], agg: 'sum' }];
    renderReportCanvas();
    renderOneVisual(v);
    return { id: v.id, row: v.rows[0], value: nums[0], table: v.tableKey };
  });
  const sel = '#rptVisualBody-' + built.id;
  await page.waitForSelector(sel + ' table.mtx-table', { timeout: 15000 });
  check('sample-data visual still renders through the in-browser engine', true);

  const clientTotal = await page.evaluate(o => {
    const rows = rawData;
    return rows.reduce((a, r) => a + (Number(r[o.value]) || 0), 0);
  }, built);

  const shownTotal = await page.evaluate(s => {
    const grand = document.querySelector(s + ' tr.mtx-grand');
    return grand ? grand.textContent : '';
  }, sel);
  check('grand total on screen matches the raw rows',
    shownTotal.includes(await page.evaluate(t => vizFormatNumber(t), clientTotal)),
    'looking for ' + clientTotal + ' in "' + shownTotal.trim() + '"');

  const offReason = await page.evaluate(() => (typeof lastAggregateInfo !== 'undefined' && lastAggregateInfo)
    ? lastAggregateInfo.why : null);
  check('and it says why it did not push down', offReason && /SQL|sample|not a SQL table/i.test(offReason),
    String(offReason));

  // ── 2. Feature on, with /api/aggregate answered locally ──────────────
  const fixture = await page.evaluate(o => {
    // A known grouped result: three groups, one measure, aliased the way
    // services/aggregateQuery.js aliases them.
    const groups = [
      { g: 'Alpha', n: 100, mx: 70 },
      { g: 'Beta', n: 250, mx: 200 },
      { g: 'Gamma', n: 40, mx: 40 },
    ];
    window.__aggCalls = [];
    const realFetch = window.fetch.bind(window);
    window.fetch = async (url, opts) => {
      if (String(url).includes('/api/aggregate/capability')) {
        return new Response(JSON.stringify({ available: true, perUserConnection: false, identity: null }),
          { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (String(url).includes('/api/aggregate')) {
        const body = JSON.parse(opts.body);
        window.__aggCalls.push(body);
        const rows = groups.map(x => {
          const r = { };
          r[body.rowKeys[0]] = x.g;
          body.measures.forEach(m => {
            if (m.agg === 'sum') r[m.alias] = x.n;
            else if (m.agg === 'max') r[m.alias] = x.mx;
            else if (m.agg === 'count') r[m.alias] = 4;
          });
          return r;
        });
        return new Response(JSON.stringify({
          rows, groupCols: body.rowKeys, measureCols: body.measures.map(m => m.alias),
          rowCount: rows.length, truncated: false, limit: 50000, elapsedMs: 12, ranAs: null, sql: 'SELECT ...',
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return realFetch(url, opts);
    };
    return { expectedSum: groups.reduce((a, x) => a + x.n, 0), expectedMax: Math.max(...groups.map(x => x.mx)) };
  }, built);

  await page.evaluate(async o => {
    await checkAggregateCapability();
    const v = findVisual(o.id);
    v.tableKey = 'sql:dbo.Pretend';       // makes the source look like a SQL table
    v.values = [{ name: o.value, agg: 'sum' }, { name: o.value, agg: 'max' }];
    invalidateServerAggregate();
    renderOneVisual(v);
  }, built);

  await page.waitForFunction(s => {
    const t = document.querySelector(s + ' table.mtx-table');
    return t && t.querySelectorAll('tr.mtx-row').length === 3;
  }, sel, { timeout: 15000 });
  check('matrix re-rendered from the aggregated rows', true);

  const req = await page.evaluate(() => window.__aggCalls[window.__aggCalls.length - 1]);
  check('the request grouped by exactly the visual\'s row + column fields',
    JSON.stringify(req.rowKeys) === JSON.stringify([built.row]) && req.colKeys.length === 0,
    JSON.stringify(req));
  check('each measure got its own alias',
    req.measures.length === 2 && new Set(req.measures.map(m => m.alias)).size === 2,
    JSON.stringify(req.measures));

  const text = await page.evaluate(s => document.querySelector(s).textContent, sel);
  const fmtSum = await page.evaluate(n => vizFormatNumber(n), fixture.expectedSum);
  const fmtMax = await page.evaluate(n => vizFormatNumber(n), fixture.expectedMax);
  check('grand total sums the groups', text.includes(fmtSum), 'looking for ' + fmtSum);
  check('grand total of a max is the max, not a sum', text.includes(fmtMax), 'looking for ' + fmtMax);
  check('headers show the column name, not the SQL alias',
    !text.includes('__sum') && !text.includes('__max') && text.includes(built.value),
    text.slice(0, 200));

  const indicator = await page.evaluate(() => {
    const el = document.getElementById('aggregateMode');
    return el ? { html: el.innerHTML, shown: el.style.display !== 'none' } : null;
  });
  check('the UI says which engine ran', indicator && indicator.shown && /Aggregated in SQL/.test(indicator.html),
    JSON.stringify(indicator));

  await page.screenshot({ path: 'docs/aggregate-visual.png', clip: await page.evaluate(s => {
    const el = document.querySelector(s).closest('.rpt-visual') || document.querySelector(s);
    const r = el.getBoundingClientRect();
    return { x: Math.max(0, r.x - 8), y: Math.max(0, r.y - 8), width: Math.min(1580, r.width + 16), height: Math.min(900, r.height + 16) };
  }, sel) });
  console.log('        screenshot: docs/aggregate-visual.png');

  // ── 2b. Interaction survives the aggregated render ───────────────────
  // The aggregated branch renders through a copy of the visual. If expand
  // state or the toolbar toggles lived on that copy, they would reset on
  // every repaint, and a click that re-rendered the copy would ask the
  // server to aggregate an already-aggregated ratio field.
  await page.evaluate(o => {
    const v = findVisual(o.id);
    v.rows = [o.row];
    renderOneVisual(v);
  }, built);
  await page.waitForTimeout(300);
  const beforeToggle = await page.evaluate(s =>
    document.querySelector(s + ' [data-mtx-opt="grandTotal"]').checked, sel);
  await page.click(sel + ' [data-mtx-opt="grandTotal"]');
  await page.waitForTimeout(400);
  const afterToggle = await page.evaluate(s => ({
    checked: document.querySelector(s + ' [data-mtx-opt="grandTotal"]').checked,
    hasGrand: !!document.querySelector(s + ' tr.mtx-grand'),
    stillAggregated: document.querySelector(s).textContent.includes('from SQL'),
  }), sel);
  check('a toolbar toggle sticks across the aggregated re-render',
    afterToggle.checked === !beforeToggle && afterToggle.hasGrand === afterToggle.checked,
    'before=' + beforeToggle + ' after=' + JSON.stringify(afterToggle));
  check('and the visual is still the aggregated one afterwards',
    afterToggle.stillAggregated, JSON.stringify(afterToggle));
  await page.click(sel + ' [data-mtx-opt="grandTotal"]');
  await page.waitForTimeout(300);

  check('the footer calls them groups, not source rows',
    (await page.evaluate(s => document.querySelector(s + ' .mtx-foot').textContent, sel)).includes('from SQL'));

  // ── 3. A second render must not re-query ─────────────────────────────
  const before = await page.evaluate(() => window.__aggCalls.length);
  await page.evaluate(o => renderOneVisual(findVisual(o.id)), built);
  await page.waitForTimeout(300);
  const after = await page.evaluate(() => window.__aggCalls.length);
  check('an unchanged visual re-renders from cache', after === before, before + ' -> ' + after);

  // ── 4. Changing a field must re-query ────────────────────────────────
  await page.evaluate(o => {
    const v = findVisual(o.id);
    v.values = [{ name: o.value, agg: 'sum' }];
    renderOneVisual(v);
  }, built);
  await page.waitForTimeout(500);
  const after2 = await page.evaluate(() => window.__aggCalls.length);
  check('changing the fields issues a new query', after2 > after, after + ' -> ' + after2);

  // ── 5. A server failure falls back, it does not blank the visual ─────
  await page.evaluate(() => {
    const realFetch = window.fetch;
    window.fetch = async (url, opts) => {
      if (String(url).includes('/api/aggregate') && !String(url).includes('capability')) {
        return new Response(JSON.stringify({ error: 'boom' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
      }
      return realFetch(url, opts);
    };
  });
  await page.evaluate(o => {
    const v = findVisual(o.id);
    // Point back at the REAL table, so the fallback has something to load,
    // and force the gate open — this case is about what happens when the
    // query fails, not about which visuals are eligible.
    v.tableKey = o.table;
    v.values = [{ name: o.value, agg: 'sum' }];
    window.__realCanAggregate = window.canAggregateServerSide;
    window.canAggregateServerSide = () => ({ ok: true });
    invalidateServerAggregate();
    renderOneVisual(v);
  }, built);
  await page.waitForFunction(
    sel2 => { const h = document.querySelector(sel2); return h && !!h.querySelector('table.mtx-table'); },
    sel, { timeout: 15000 }).catch(() => {});
  const fellBack = await page.evaluate(s => {
    const holder = document.querySelector(s);
    return { hasTable: !!holder.querySelector('table.mtx-table'), text: holder.textContent.slice(0, 120) };
  }, sel);
  check('a failed aggregate query falls back instead of showing nothing',
    fellBack.hasTable, JSON.stringify(fellBack));
  await page.evaluate(() => { window.canAggregateServerSide = window.__realCanAggregate; });

  const OFFLINE_NOISE = [
    'Failed to load resource: the server responded with a status of 500',
    'Could not load a saved report on boot',
    'ERR_TUNNEL_CONNECTION_FAILED',
  ];
  const real = consoleErrors.filter(t => !OFFLINE_NOISE.some(n => t.includes(n)));
  if (consoleErrors.length !== real.length) {
    console.log('        (' + (consoleErrors.length - real.length) + ' offline-container error(s) ignored: no SQL Server here)');
  }
  check('no console errors from the aggregation path', real.length === 0, real.slice(0, 5).join('\n        '));

  await browser.close();
  console.log('\n' + (failures === 0 ? 'All browser checks passed.' : failures + ' check(s) failed.') + '\n');
  process.exit(failures === 0 ? 0 : 1);
})().catch(e => { console.error('\nBrowser check crashed:', e.message); process.exit(1); });
