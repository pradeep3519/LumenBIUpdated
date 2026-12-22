/* ===========================================================================
   scripts/e2e-overview.js — the Overview area and the report viewer.

   Signing in lands on Overview; the catalogue lists the reports you can
   open with when their data was last refreshed; opening one shows it
   full-screen and read-only; refreshes (including failed ones) and opens are
   recorded for everyone; Ask a question answers from the chosen dataset;
   Develop is only offered to people who can author.

   Needs the users from docs/AUDIT.md section 7 (e2etest, and bob / pw).

   Env:  PIVOT_URL / PIVOT_BASE, PIVOT_USER, PIVOT_PASS, CHROMIUM_PATH / PW_CHROME
   =========================================================================== */

const { chromium } = require('playwright');
const { selectTableAndWait } = require('./e2e-table');
const BASE = process.env.PIVOT_URL || process.env.PIVOT_BASE || 'http://localhost:3111';
const USER = process.env.PIVOT_USER || 'e2etest';
const PASS = process.env.PIVOT_PASS || 'e2etest123';
const VIEWER = process.env.PIVOT_VIEWER || 'bob';
const VIEWER_PASS = process.env.PIVOT_VIEWER_PASS || 'pw';

let fails = 0;
let globalCleanup = async () => {};
const check = (label, cond, detail) => {
  if (cond) console.log('  ok    ' + label);
  else { fails++; console.log('  FAIL  ' + label + (detail !== undefined ? '\n        ' + JSON.stringify(detail) : '')); }
};

async function signIn(browser, user, pass) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', e => page.errors.push(e.message));
  page.on('dialog', d => d.dismiss());
  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await page.fill('#username', user);
  await page.fill('#password', pass);
  await Promise.all([page.waitForURL(u => !String(u).includes('login'), { timeout: 20000 }), page.click('button[type=submit]')]);
  await page.waitForFunction(() => typeof lmCurrentView !== 'undefined' && typeof lmWorkspacesLoaded !== 'undefined' && lmWorkspacesLoaded, null, { timeout: 30000 });
  await page.waitForTimeout(800);
  return { ctx, page };
}

const api = (page, path, opts) => page.evaluate(async ([path, opts]) => {
  const res = await fetch(path, Object.assign({ headers: { 'Content-Type': 'application/json' } }, opts || {}));
  let body = null; try { body = await res.json(); } catch (e) { /* none */ }
  return { status: res.status, body };
}, [path, opts || null]);

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || process.env.PW_CHROME || undefined });
  const { ctx, page } = await signIn(browser, USER, PASS);

  console.log('\nSigning in\n');
  let s = await page.evaluate(() => ({
    view: lmCurrentView, overview: document.body.classList.contains('lm-overview-mode'),
    sidebar: getComputedStyle(document.getElementById('lmSidebar')).display,
    develop: !document.querySelector('#lmModeSwitch [data-mode="develop"]').hidden,
  }));
  check('everyone lands on Overview after signing in', s.view === 'overview' && s.overview, s);
  check('Overview has no authoring sidebar', s.sidebar === 'none', s.sidebar);
  check('an author is offered Develop', s.develop);

  // A real report with two visuals, saved and published, to read.
  const name = 'Overview test ' + Date.now();
  await selectTableAndWait(page, 'sample:FundPerformance');
  const created = await page.evaluate(async name => {
    lmGoto('report');
    newReport({ quiet: true });
    addReportVisual('column');
    Object.assign(currentPage().visuals.at(-1), { x: 20, y: 20, w: 460, h: 280, rows: ['Strategy'], cols: [], values: [{ name: 'NAV', agg: 'sum' }] });
    addReportVisual('card');
    Object.assign(currentPage().visuals.at(-1), { x: 500, y: 20, w: 300, h: 140, rows: [], cols: [], values: [{ name: 'AUM', agg: 'sum' }] });
    const res = await fetch('/api/reports', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, workspaceId: currentWorkspaceId, data: collectWorkspaceSnapshot() }) });
    const r = await res.json();
    await fetch(`/api/reports/${r.id}/publish`, { method: 'POST' });
    newReport({ quiet: true });
    markWorkspaceSaved();
    return { id: r.id, ws: currentWorkspaceId };
  }, name);
  check('test report created and published', !!created.id, created);
  // Always delete it, even if a check below throws: the app opens the most
  // recently saved report on start-up, so a leftover would leak into every
  // other browser suite.
  const cleanup = async () => {
    try { await api(page, `/api/reports/${created.id}`, { method: 'DELETE' }); } catch (e) { /* page may be gone */ }
  };
  globalCleanup = cleanup;

  console.log('\nCatalogue\n');
  await page.evaluate(() => lmSetAppMode('overview'));
  await page.waitForSelector(`.ov-card[data-open="${created.id}"]`, { timeout: 10000 });
  const card = await page.evaluate(id => {
    const c = document.querySelector(`.ov-card[data-open="${id}"]`);
    return { text: c.innerText, refresh: c.querySelector('.ov-refresh').className };
  }, created.id);
  check('the new report is in the catalogue', card.text.includes(name), card.text);
  check('...saying its data has not been refreshed yet', /Not refreshed yet/.test(card.text) && /ov-refresh-never/.test(card.refresh), card);
  await page.fill('#ovSearch', name.slice(-8));
  const found = await page.$$eval('#ovCatalogue .ov-card', cs => cs.map(c => c.dataset.open));
  check('search narrows the catalogue to it', found.length === 1 && found[0] === created.id, found);
  await page.fill('#ovSearch', 'zzz-no-such-report');
  check('a search with no match says so', /Nothing matches/.test(await page.textContent('#ovCatalogue')));
  await page.fill('#ovSearch', '');

  console.log('\nThe viewer\n');
  await page.click(`.ov-card[data-open="${created.id}"]`);
  await page.waitForFunction(() => lmViewerMode && lmCurrentView === 'report', null, { timeout: 15000 });
  await page.waitForTimeout(1500);
  s = await page.evaluate(() => ({
    edit: reportEditMode,
    visuals: document.querySelectorAll('#reportCanvas > .rpt-visual').length,
    rail: getComputedStyle(document.getElementById('pbiRail')).display,
    ribbon: [...document.querySelectorAll('#pivotViewWrap .lm-ribbon')].map(r => getComputedStyle(r).display),
    sidebar: getComputedStyle(document.getElementById('lmSidebar')).display,
    bar: document.getElementById('lmViewerBar').innerText,
    rendered: [...document.querySelectorAll('#reportCanvas .rpt-visual-body')].every(b => b.querySelector('svg, .kpi-value')),
  }));
  check('opening a report shows it read-only', s.edit === false, s.edit);
  check('...full-screen: no sidebar, no rail, no ribbon', s.sidebar === 'none' && s.rail === 'none' && s.ribbon.every(d => d === 'none'), s);
  check('...with both visuals drawn', s.visuals === 2 && s.rendered, s);
  check('...and a bar naming the report', s.bar.includes(name), s.bar);
  const opened = await api(page, `/api/reports?workspaceId=${created.ws}`);
  const mine = (opened.body.reports || []).find(r => r.id === created.id);
  check('opening it is recorded for everyone', mine && mine.activity && mine.activity.lastOpenedBy === USER, mine && mine.activity);

  await page.click('#lmViewerRefresh');
  await page.waitForFunction(() => /Refreshed/.test((document.getElementById('lmViewerRefreshed') || {}).textContent || ''), null, { timeout: 15000 });
  const refreshed = await page.textContent('#lmViewerRefreshed');
  check('Refresh data shows the new refresh time and who did it', /Refreshed just now by/.test(refreshed) && refreshed.includes(USER), refreshed);

  // A refresh whose load fails is recorded as failed, not as a success.
  await page.route('**/api/data**', r => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"database unavailable"}' }));
  await page.click('#lmViewerRefresh');
  await page.waitForFunction(() => /failed/i.test((document.getElementById('lmViewerRefreshed') || {}).textContent || ''), null, { timeout: 15000 }).catch(() => {});
  const failedText = await page.textContent('#lmViewerRefreshed');
  const toast = await page.evaluate(() => [...document.querySelectorAll('.toast')].map(t => t.textContent).join(' | '));
  await page.unroute('**/api/data**');
  check('a failed refresh is shown as failed', /Refresh failed/.test(failedText), failedText);
  check('...and its message says so instead of "Data refreshed"', /Refresh failed/.test(toast), toast);
  await page.click('#lmViewerRefresh');
  await page.waitForFunction(() => /Refreshed just now/.test((document.getElementById('lmViewerRefreshed') || {}).textContent || ''), null, { timeout: 15000 });

  console.log('\nBack to Overview\n');
  await page.click('#lmViewerBack');
  await page.waitForFunction(() => lmCurrentView === 'overview' && !lmViewerMode, null, { timeout: 10000 });
  await page.waitForSelector(`#ovRecent [data-open="${created.id}"]`, { timeout: 10000 });
  const recent = await page.textContent(`#ovRecent [data-open="${created.id}"]`);
  check('the report is now under Recently active', recent.includes(name) && /Refreshed just now/.test(recent), recent);
  check('leaving the viewer ends read-only mode', await page.evaluate(() => reportEditMode === true && !document.body.classList.contains('lm-viewer-mode')));

  console.log('\nEdit and switching areas\n');
  await page.click(`.ov-card[data-open="${created.id}"] [data-act="edit"]`);
  await page.waitForFunction(() => lmCurrentView === 'report' && !lmViewerMode, null, { timeout: 15000 });
  await page.waitForTimeout(800);
  s = await page.evaluate(() => ({ edit: reportEditMode, sidebar: getComputedStyle(document.getElementById('lmSidebar')).display, name: currentReportName }));
  check('Edit opens the report in Develop, editable, with the sidebar', s.edit && s.sidebar !== 'none' && s.name === name, s);
  await page.evaluate(() => lmGoto('model'));
  await page.click('#lmModeSwitch [data-mode="overview"]');
  check('the Overview tab switches to Overview', await page.evaluate(() => lmCurrentView === 'overview'));
  await page.click('#lmModeSwitch [data-mode="develop"]');
  check('Develop brings you back to the screen you left', await page.evaluate(() => lmCurrentView === 'model'));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => typeof lmCurrentView !== 'undefined' && lmWorkspacesLoaded, null, { timeout: 30000 });
  await page.waitForTimeout(800);
  check('a reload keeps you where you were (only signing in lands on Overview)', await page.evaluate(() => lmCurrentView === 'model'), await page.evaluate(() => lmCurrentView));

  console.log('\nAsk a question\n');
  await page.evaluate(() => lmSetAppMode('overview'));
  await page.waitForSelector('#ovAskTable option', { state: 'attached' });
  await page.evaluate(() => sessionStorage.removeItem('lmAskSession'));
  await page.selectOption('#ovAskTable', 'sample:FundPerformance');
  await page.fill('#ovAskInput', 'top 3 Strategy by NAV');
  await page.press('#ovAskInput', 'Enter');
  await page.waitForSelector('#ovAskThread .ov-a', { timeout: 15000 });
  const ans = await page.evaluate(() => {
    const a = [...document.querySelectorAll('#ovAskThread .ov-a')].pop();
    return { text: a.querySelector('.ov-a-text').textContent, bars: a.querySelectorAll('.ov-bar-row').length, calc: !!a.querySelector('.ov-calc') };
  });
  const expected = await page.evaluate(() => {
    const sums = {};
    rawData.forEach(r => { sums[r.Strategy] = (sums[r.Strategy] || 0) + Number(r.NAV); });
    return Object.keys(sums).length;
  });
  check('a question gets a written answer', /Strategy/.test(ans.text) && ans.text.length > 20, ans.text);
  check('...with a ranked breakdown of exactly the top 3', ans.bars === 3 && expected >= 3, { bars: ans.bars, strategies: expected });
  check('...and its calculation', ans.calc);
  await page.fill('#ovAskInput', 'what is the weather on mars');
  await page.press('#ovAskInput', 'Enter');
  await page.waitForFunction(() => document.querySelectorAll('#ovAskThread .ov-a').length === 2, null, { timeout: 15000 });
  const miss = await page.evaluate(() => [...document.querySelectorAll('#ovAskThread .ov-a')].pop().className);
  check('a question it cannot match is answered as such, not with a made-up number', /ov-a-error/.test(miss), miss);
  check('no uncaught page errors (author)', page.errors.length === 0, page.errors);

  console.log('\nA reader who cannot author\n');
  const member = await api(page, `/api/workspaces/${created.ws}/members`);
  const already = (member.body && (member.body.members || [])).find(m => (m.username || m.user) === VIEWER);
  if (!already) await api(page, `/api/workspaces/${created.ws}/members/${VIEWER}`, { method: 'PUT', body: JSON.stringify({ role: 'viewer' }) });
  let viewer;
  try { viewer = await signIn(browser, VIEWER, VIEWER_PASS); } catch (e) { viewer = null; }
  if (!viewer) {
    check(`signed in as ${VIEWER} (see docs/AUDIT.md section 7)`, false);
  } else {
    const vp = viewer.page;
    const canDev = await vp.evaluate(() => lmCanDevelop());
    if (canDev) {
      console.log(`  skip  ${VIEWER} can author somewhere on this server, so the reader checks do not apply`);
    } else {
      s = await vp.evaluate(() => ({
        view: lmCurrentView,
        switchShown: getComputedStyle(document.getElementById('lmModeSwitch')).display !== 'none',
      }));
      check('a reader lands on Overview', s.view === 'overview', s.view);
      check('...and is not offered Develop', !s.switchShown, s);
      await vp.evaluate(() => lmGoto('model'));
      check('...and cannot get into Develop screens', await vp.evaluate(() => lmCurrentView === 'overview'));
      await vp.waitForSelector(`.ov-card[data-open="${created.id}"]`, { timeout: 10000 });
      const editLink = await vp.$(`.ov-card[data-open="${created.id}"] [data-act="edit"]`);
      check('...sees the published report, with no Edit link', !editLink);
      await vp.click(`.ov-card[data-open="${created.id}"]`);
      await vp.waitForFunction(() => lmViewerMode, null, { timeout: 15000 });
      await vp.waitForTimeout(1200);
      const rv = await vp.evaluate(() => ({ visuals: document.querySelectorAll('#reportCanvas > .rpt-visual').length, edit: !!document.getElementById('lmViewerEdit') }));
      check('...and can open it in the viewer, without an Edit button', rv.visuals === 2 && !rv.edit, rv);
      check('no uncaught page errors (reader)', vp.errors.length === 0, vp.errors);
    }
    await viewer.ctx.close();
  }
  if (!already) await api(page, `/api/workspaces/${created.ws}/members/${VIEWER}`, { method: 'DELETE' });

  await cleanup();
  await ctx.close();
  await browser.close();
  console.log(fails ? `\n${fails} FAILURE${fails === 1 ? '' : 'S'}\n` : '\nAll browser checks passed.\n');
  process.exit(fails ? 1 : 0);
})().catch(async e => { console.error(e); await globalCleanup(); process.exit(1); });
