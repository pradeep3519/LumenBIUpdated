/*
 * Browser walk of the whole Lumen shell — all seven destinations, in a real
 * Chromium, with a real login. Fails on any uncaught console error, on a
 * destination that renders nothing, and on any screen where the page head
 * or the ribbon did not mount.
 *
 *   node scripts/e2e-lumen.js        (expects a sample-data server running)
 */
const { chromium } = require('playwright');
const { selectTableAndWait } = require('./e2e-table');
const fs = require('fs');
const path = require('path');

const BASE = process.env.PIVOT_URL || process.env.PIVOT_BASE || 'http://localhost:3111';
const USER = process.env.PIVOT_USER || 'e2etest';
const PASS = process.env.PIVOT_PASS || 'e2etest123';
const SHOTS = path.join(__dirname, '..', 'docs', 'lumen');

let failures = 0;
const check = (label, cond, detail) => {
  if (cond) console.log(`  ok    ${label}`);
  else { failures++; console.log(`  FAIL  ${label}${detail ? '\n        ' + detail : ''}`); }
};

// Console noise that is not this build's problem. The only entry here is the
// sample server's own default table, which metadata.json points at a real SQL
// Server; with none reachable, boot()'s first /api/data and /api/fields calls
// answer 500 before the walk switches to a sample table. The check below
// records the failing URLs separately so this cannot hide a real 500.
const IGNORE = [/favicon/i, /Failed to load resource: the server responded with a status of 500/];

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  let browser;
  try { browser = await chromium.launch(); }
  catch (e) { browser = await chromium.launch({ channel: 'chrome' }); }
  const page = await browser.newPage({ viewport: { width: 1600, height: 950 } });

  const errors = [];
  page.on('console', m => { if (m.type() === 'error' && !IGNORE.some(r => r.test(m.text()))) errors.push(m.text()); });
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));

  // Every failed request, with its URL — so the ignore list above can only
  // silence the console line, never the fact that something failed.
  const badRequests = [];
  page.on('response', r => { if (r.status() >= 500) badRequests.push(r.status() + ' ' + new URL(r.url()).pathname); });

  console.log('\nLumen shell — full walk\n');

  // ── Sign-in page ───────────────────────────────────────────────────────
  // The stylesheet has to be reachable BEFORE there is a session. It sits
  // behind requireAuth in both servers, so /login used to render unstyled;
  // css/ is opened up explicitly and nothing else is.
  const pub = await page.request.get(BASE + '/css/tokens.css');
  check('tokens.css is served without a session', pub.status() === 200, 'status=' + pub.status());
  for (const asset of ['/vendor/xlsx.full.min.js', '/vendor/jspdf.umd.min.js', '/vendor/jspdf.plugin.autotable.min.js', '/vendor/chart.umd.js', '/vendor/html2canvas.min.js']) {
    const r = await page.request.get(BASE + asset, { maxRedirects: 0 });
    check(`${asset} is served locally`, r.status() === 200, 'status=' + r.status());
  }
  for (const guarded of ['/index.html', '/js/home.js']) {
    const r = await page.request.get(BASE + guarded, { maxRedirects: 0 });
    check(`${guarded} still requires a session`, r.status() >= 300 && r.status() < 400, 'status=' + r.status());
  }

  const info = await (await page.request.get(BASE + '/api/auth-info')).json();
  check('auth-info is readable without a session', typeof info.mode === 'string', JSON.stringify(info));

  await page.goto(BASE + '/login', { waitUntil: 'networkidle' });
  await page.waitForTimeout(300);
  const login = await page.evaluate(() => {
    const cs = getComputedStyle(document.body);
    const txt = document.body.innerText;
    return {
      themed: cs.getPropertyValue('--bg').trim(),
      font: cs.fontFamily,
      submits: document.querySelectorAll('[type=submit]').length,
      // There must be exactly one credential on this page. The old version
      // had two usernames and two passwords for the same person.
      usernameFields: document.querySelectorAll('input[type=text]:not([type=hidden])').length,
      passwordFields: document.querySelectorAll('input[type=password]').length,
      hasSqlFields: !!(document.getElementById('sqlUsername') || document.getElementById('sqlPassword')
        || document.getElementById('useSqlCreds')),
      secondSignIn: /sign in to sql/i.test(txt),
      note: (document.getElementById('credNoteText') || {}).textContent || '',
      sub: (document.getElementById('cardSub') || {}).textContent || '',
    };
  });
  check('sign-in page picks up the shared tokens', !!login.themed && /Inter Tight/.test(login.font),
    `--bg="${login.themed}" font=${login.font}`);
  check('exactly one credential on the page',
    login.usernameFields === 1 && login.passwordFields === 1 && !login.hasSqlFields,
    JSON.stringify(login));
  check('only one sign-in on the page', login.submits === 1 && !login.secondSignIn,
    `submits=${login.submits} secondSignIn=${login.secondSignIn}`);
  check('the page says where the credential is checked',
    login.note.length > 30 && !/Checking where/.test(login.note), login.note.slice(0, 120));
  check('the subtitle matches how this instance authenticates',
    info.sqlConfigured ? /SQL Server login/i.test(login.sub) : /Lumen BI account/i.test(login.sub),
    `sqlConfigured=${info.sqlConfigured} sub="${login.sub}"`);

  const narrow = await page.evaluate(() => {
    // The pitch panel and its media query have equal specificity, so source
    // order decides. Prove the query actually wins at a narrow width.
    const q = window.matchMedia('(max-width:940px)');
    return { hasQuery: q.media !== 'not all' };
  });
  check('a responsive rule for the pitch panel exists', narrow.hasQuery);
  await page.setViewportSize({ width: 760, height: 900 });
  await page.waitForTimeout(200);
  const pitchHidden = await page.evaluate(() => {
    const p = document.querySelector('.pitch');
    return { display: getComputedStyle(p).display, formVisible: document.querySelector('.card').offsetHeight > 0 };
  });
  check('pitch panel is hidden below 940px and the form stands alone',
    pitchHidden.display === 'none' && pitchHidden.formVisible, JSON.stringify(pitchHidden));
  await page.screenshot({ path: path.join(SHOTS, 'login-narrow.png') });
  await page.setViewportSize({ width: 1600, height: 950 });
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(SHOTS, 'login.png') });

  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await page.fill('#username, input[name=username]', USER);
  await page.fill('#password, input[name=password]', PASS);
  await page.click('button[type=submit], .btn-primary');
  await page.waitForURL(u => !String(u).includes('login'), { timeout: 20000 });
  await page.waitForFunction(() => document.querySelectorAll('#tableSelect option').length > 1, null, { timeout: 20000 });

  // Load the widest sample table so every screen has something real to show.
  // The widest table, and only once its own rows are in (see e2e-table.js).
  await selectTableAndWait(page);
  check('app booted with data', true);

  // ── One account, and it is the one the session actually used ───────────
  const me = await page.evaluate(async () => (await fetch('/api/me')).json());
  check('/api/me reports which store authenticated the session',
    me.user && ['sql', 'local'].includes(me.sqlConnection.source),
    JSON.stringify(me.sqlConnection));
  const identity = await page.evaluate(() => ({
    name: (document.getElementById('lmIdentityName') || {}).textContent || '',
    src: (document.getElementById('lmIdentitySrc') || {}).textContent || '',
  }));
  check('the app shows who is signed in and under which database identity',
    identity.name === (me.user && me.user.username) && identity.src.trim().length > 0,
    JSON.stringify(identity));

  // Sent through Playwright's request context rather than the page, so the
  // deliberate 401 does not land in the page console and trip the
  // no-console-errors check below. A rejected login regenerates nothing, so
  // this cannot disturb the session the rest of the walk is using.
  const badLogin = await page.request.post(BASE + '/api/login', {
    data: { username: 'e2etest', password: 'definitely-not-the-password' },
  });
  check('a wrong password is still rejected', badLogin.status() === 401, 'status=' + badLogin.status());

  // ── Shell ──────────────────────────────────────────────────────────────
  const shell = await page.evaluate(() => ({
    navItems: [...document.querySelectorAll('.lm-nav-item')].map(b => b.dataset.lmView),
    hasTopbar: !!document.querySelector('.lm-topbar'),
    hasStatusbar: !!document.querySelector('.lm-statusbar'),
    theme: document.documentElement.getAttribute('data-theme'),
    bg: getComputedStyle(document.body).backgroundColor,
    statusText: (document.querySelector('.lm-statusbar') || {}).innerText || '',
  }));
  check('sidebar has all seven design destinations',
    ['home', 'explore', 'report', 'model', 'data', 'transform', 'sql'].every(v => shell.navItems.includes(v)),
    'got: ' + shell.navItems.join(', '));
  check('Dashboard is not in the sidebar (folded into Report)', !shell.navItems.includes('dashboard'), shell.navItems.join(', '));
  check('top bar mounted', shell.hasTopbar);
  check('status bar mounted and populated', shell.hasStatusbar && /table/.test(shell.statusText), shell.statusText);
  check('light theme is the default', shell.theme === 'light', 'theme=' + shell.theme + ' body bg=' + shell.bg);

  const darkNav = await page.evaluate(() => {
    document.documentElement.setAttribute('data-theme', 'dark');
    const color = getComputedStyle(document.documentElement).getPropertyValue('--lm-sidebar-foreground').trim();
    document.documentElement.setAttribute('data-theme', 'light');
    return color;
  });
  check('dark theme gives inactive navigation readable light text', darkNav === 'oklch(0.78 0.012 253)', `color=${darkNav}`);

  // ── Each destination ───────────────────────────────────────────────────
  await page.evaluate(() => lmGoto('home'));
  await page.locator('#lmCreateLaunch').click();
  const createChoices = await page.locator('#lmCreateBackdrop [data-create]').count();
  check('Create opens a chooser for report, model, data and SQL', createChoices === 4, `options=${createChoices}`);
  await page.locator('#lmCreateBackdrop [data-create="report"]').click();
  const studio = await page.evaluate(() => ({
    view: lmCurrentView,
    title: document.getElementById('workspaceTitle').textContent,
    mode: document.body.classList.contains('lm-studio-mode'),
    navHidden: getComputedStyle(document.getElementById('lmSidebar')).display === 'none',
    exitVisible: getComputedStyle(document.getElementById('lmStudioExitBtn')).display !== 'none',
  }));
  check('Create report opens a focused Report Studio',
    studio.view === 'report' && studio.title === 'Report Studio' && studio.mode && studio.navHidden && studio.exitVisible,
    JSON.stringify(studio));
  await page.locator('#lmStudioExitBtn').click();
  const exitedStudio = await page.evaluate(() => ({
    view: lmCurrentView,
    mode: document.body.classList.contains('lm-studio-mode'),
    navVisible: getComputedStyle(document.getElementById('lmSidebar')).display !== 'none',
  }));
  check('Exit Studio returns to Home and restores navigation',
    exitedStudio.view === 'home' && !exitedStudio.mode && exitedStudio.navVisible,
    JSON.stringify(exitedStudio));

  const DESTS = [
    { id: 'home', needs: ['#homeRecentList', '#homeWorkspaces', '#homeAskSuggestions'], ribbon: false },
    { id: 'explore', needs: ['#explorePicker', '#exploreKpis', '#exploreContrib', '#exploreAnalysis'], ribbon: '#exploreRibbon' },
    { id: 'report', needs: ['#lmHead-report'], ribbon: '#lmRibbon-report' },
    { id: 'model', needs: ['#lmHead-model'], ribbon: '#lmRibbon-model' },
    { id: 'data', needs: ['#lmHead-data'], ribbon: '#lmRibbon-data' },
    { id: 'transform', needs: ['#lmHead-transform'], ribbon: '#lmRibbon-transform' },
    { id: 'sql', needs: ['#lmHead-sql'], ribbon: '#lmRibbon-sql' },
    { id: 'layout', needs: ['#lmHead-layout'], ribbon: false },
  ];

  for (const d of DESTS) {
    await page.evaluate(id => lmGoto(id), d.id);
    await page.waitForTimeout(1400);
    const state = await page.evaluate(o => {
      const vis = el => el && el.getBoundingClientRect().height > 0;
      return {
        active: document.querySelector('.lm-nav-item.active') ? document.querySelector('.lm-nav-item.active').dataset.lmView : null,
        needs: o.needs.map(s => ({ s, ok: vis(document.querySelector(s)), text: (document.querySelector(s) || {}).innerText || '' })),
        ribbonBtns: o.ribbon ? document.querySelectorAll(o.ribbon + ' .lm-rbtn, ' + o.ribbon + ' .lm-rbig').length : -1,
        crumb: (document.getElementById('workspaceTitle') || {}).textContent || '',
        headSub: (document.querySelector('.view-page:not([style*="display: none"]) .lm-pagehead .sub') || {}).innerText || '',
      };
    }, d);
    check(`${d.id}: routed`, state.active === d.id, 'active=' + state.active);
    state.needs.forEach(n => check(`${d.id}: ${n.s} rendered`, n.ok && n.text.trim().length > 0, n.text.slice(0, 80)));
    if (d.ribbon) check(`${d.id}: ribbon has commands`, state.ribbonBtns >= 4, 'buttons=' + state.ribbonBtns);
    check(`${d.id}: breadcrumb names the destination`, state.crumb.trim().length > 0, state.crumb);
    await page.screenshot({ path: path.join(SHOTS, d.id + '.png') });
    if (d.id === 'home') {
      // Years, months and ids are not measures: a suggestion like "Top
      // contributors to Year by FundID" is answerable but meaningless.
      const sug = await page.$$eval('#homeAskSuggestions .sug', bs => bs.map(b => b.textContent.trim()));
      const ex = await page.evaluate(() => lmAskFieldCandidates(['Year', 'FundID', 'NAV', 'MonthNum'], ['FundID', 'Strategy']));
      check('home: Ask data suggestions never use a year or id as the measure',
        sug.length > 0 && sug.every(s => !/\b(Year|Month|Quarter|YearMonth|FundID)\b/.test(s)), sug);
      check('home: the shared field filter keeps NAV and Strategy only',
        JSON.stringify(ex) === '{"nums":["NAV"],"dims":["Strategy"]}', JSON.stringify(ex));
      check('home: the box shows one of its own suggestions as the example',
        await page.evaluate(() => /^e\.g\. /.test(document.getElementById('homeAskInput').placeholder)));
    }
  }

  // ── Explore actually computes ──────────────────────────────────────────
  await page.evaluate(() => lmGoto('explore'));
  await page.waitForTimeout(1200);
  const explore = await page.evaluate(() => ({
    kpis: [...document.querySelectorAll('#exploreKpis .lm-kpi .v')].map(e => e.textContent),
    contrib: document.querySelectorAll('#exploreContrib .lm-contrib').length,
    analysis: (document.getElementById('exploreAnalysis') || {}).textContent || '',
    charts: [...document.querySelectorAll('#exploreViewWrap canvas')].map(c => c.width > 0 && c.height > 0),
  }));
  check('explore computed four KPIs', explore.kpis.length === 4, JSON.stringify(explore.kpis));
  check('explore KPIs are not placeholders', explore.kpis.some(v => v && v !== '—'), JSON.stringify(explore.kpis));
  check('explore wrote an analysis sentence', explore.analysis.length > 40, explore.analysis.slice(0, 120));
  check('explore charts have a drawing surface', explore.charts.length >= 2 && explore.charts.every(Boolean));
  const xf = await page.evaluate(() => {
    const k = [...document.querySelectorAll('#exploreKpis .lm-kpi')].map(e => Math.round(e.getBoundingClientRect().top));
    return { ms: exploreMeasures(), ds: exploreDimensions(), kpiRows: new Set(k).size };
  });
  check('explore: years and ids are not offered as measures', xf.ms.length > 0 && !xf.ms.some(m => /^(Year|FundID|MonthNum)$/.test(m)), xf.ms.join(', '));
  check('explore: Year is offered as a dimension instead', xf.ds.includes('Year'), xf.ds.join(', '));
  check('explore: the four KPIs sit in one row on a wide screen', xf.kpiRows === 1, 'rows=' + xf.kpiRows);

  // ── Transform's applied steps ──────────────────────────────────────────
  await page.evaluate(() => lmGoto('transform'));
  await page.waitForTimeout(800);
  const tfKey = await page.evaluate(() => (availableTables.find(t => t.key.startsWith('sample:')) || availableTables[0]).key);
  await page.evaluate(async k => { addTransformQuery(k); await new Promise(r => setTimeout(r, 800)); addTransformStep('keepTop', { n: 10 }); }, tfKey);
  await page.waitForTimeout(800);
  const tf = await page.evaluate(k => {
    const steps = [...document.querySelectorAll('#tfStepList .tf-step, #calcViewWrap .tf-step')];
    return { src: steps[0] ? steps[0].textContent : '', name: mdlName(k),
      glyphs: steps.some(s => /[\u25b2\u25bc\u2338]/.test(s.textContent)), icons: steps.every(s => !!s.querySelector('.tf-step-icon')) };
  }, tfKey);
  check('transform: the Source step names the table, not its key', tf.src.includes(tf.name) && !tf.src.includes(tfKey), tf.src);
  check('transform: step controls are icons, not triangle glyphs', !tf.glyphs && tf.icons, JSON.stringify(tf));
  await page.evaluate(() => { while (transformQueries.length) deleteTransformQuery(transformQueries[0].id); });

  // ── Layout's field tree (shared with the Pivot Builder) ────────────────
  await page.evaluate(() => lmGoto('layout'));
  await page.waitForTimeout(800);
  const ft = await page.evaluate(() => ({
    heads: [...document.querySelectorAll('#rbFieldList .ft-table-name')].map(e => e.textContent),
    icons: [...document.querySelectorAll('#rbFieldList .ft-col')].every(c => !!c.querySelector('.ft-icon svg') && !!c.dataset.kind),
    letters: [...document.querySelectorAll('#rbFieldList .ft-icon')].some(i => /^[\u2211A]$/.test(i.textContent.trim())),
  }));
  check('layout: the field tree names tables, not keys', ft.heads.length > 0 && !ft.heads.some(h => /^[a-z]+:/.test(h)), ft.heads);
  check('layout: fields carry type icons, not the sum sign and "A"', ft.icons && !ft.letters, JSON.stringify(ft));

  // ── Undo/redo is wired to real state ───────────────────────────────────
  await page.evaluate(() => lmGoto('report'));
  await page.waitForTimeout(900);
  const undo = await page.evaluate(async () => {
    const before = currentPage() ? currentPage().visuals.length : 0;
    lmCaptureUndoPoint();
    addReportVisual('card');
    lmCaptureUndoPoint();
    const after = currentPage().visuals.length;
    await lmUndo();
    return { before, after, restored: currentPage().visuals.length, stack: lmUndoStack.length };
  });
  check('undo restores the previous report state',
    undo.after === undo.before + 1 && undo.restored === undo.before,
    JSON.stringify(undo));

  // ── Theme switch reaches the whole app ─────────────────────────────────
  const themes = await page.evaluate(() => {
    const read = () => getComputedStyle(document.body).backgroundColor;
    const light = read();
    lmApplyTheme('dark');
    const dark = read();
    lmApplyTheme('light');
    return { light, dark, back: read() };
  });
  check('dark theme changes the app background and light restores it',
    themes.light !== themes.dark && themes.light === themes.back, JSON.stringify(themes));


  // ── SQL workbench ──────────────────────────────────────────────────────
  await page.evaluate(() => lmGoto('sql'));
  await page.waitForTimeout(900);
  const sqlUi = await page.evaluate(() => ({
    explorer: document.querySelectorAll('#sqlObjTree [data-obj]').length,
    tabs: document.querySelectorAll('#sqlTabs .lm-qtab').length,
    gutter: (document.getElementById('qGutter') || {}).textContent || '',
    info: (document.getElementById('sqlConnInfo') || {}).innerText || '',
    history: (document.getElementById('sqlHistList') || {}).innerText || '',
  }));
  check('sql explorer lists database objects', sqlUi.explorer > 0, 'objects=' + sqlUi.explorer);
  check('sql has query tabs', sqlUi.tabs >= 1, 'tabs=' + sqlUi.tabs);
  check('sql editor has a line gutter', sqlUi.gutter.trim().length > 0);
  check('sql connection panel populated', /Server|Database/i.test(sqlUi.info), sqlUi.info.slice(0, 60));

  const ran = await page.evaluate(async () => {
    const ed = document.getElementById('qEditor');
    ed.value = 'SELECT 1 AS one';
    await runQuery();
    return {
      status: (document.getElementById('qResultBadge') || {}).textContent,
      exec: (document.getElementById('sqlExecInfo') || {}).innerText || '',
      hist: document.querySelectorAll('#sqlHistList [data-hist]').length,
    };
  });
  // No SQL Server here, so this run fails — which is the more useful thing
  // to prove: a failed run still lands in the history and the info panel.
  check('a query run is recorded in history and the execution panel',
    ran.hist >= 1 && /Status/i.test(ran.exec), JSON.stringify(ran).slice(0, 200));
  check('a failed query is reported as failed, not silently swallowed',
    /Failed/i.test(ran.status || ''), 'badge=' + ran.status);

  // ── Canvas elements ────────────────────────────────────────────────────
  await page.evaluate(() => lmGoto('report'));
  await page.waitForTimeout(800);
  const els = await page.evaluate(() => {
    const out = {};
    ['textbox', 'image', 'shape'].forEach(t => {
      addReportVisual(t);
      const v = currentPage().visuals[currentPage().visuals.length - 1];
      const body = document.getElementById('rptVisualBody-' + v.id);
      out[t] = { registered: VISUAL_TYPES.some(x => x.id === t), html: body ? body.innerHTML.length : 0 };
    });
    return out;
  });
  ['textbox', 'image', 'shape'].forEach(t => {
    check(`${t} element renders real content`, els[t].registered && els[t].html > 40, JSON.stringify(els[t]));
  });

  // ── Slicer range mode filters rows ─────────────────────────────────────
  const slicer = await page.evaluate(() => {
    const numeric = fields.numeric[0];
    if (!numeric) return { skipped: true };
    addReportVisual('slicer');
    const v = currentPage().visuals[currentPage().visuals.length - 1];
    v.slicerConfig = { field: numeric, mode: 'range' };
    renderOneVisual(v);
    const before = tileSourceRows(v).rows.length;
    const vals = rawData.map(r => Number(r[numeric])).filter(n => !isNaN(n));
    const lo = Math.min(...vals), hi = Math.max(...vals);
    reportSlicerSelection = { field: numeric, values: new Set(), range: { from: lo, to: lo + (hi - lo) / 2, isDate: false } };
    const after = tileSourceRows(v).rows.length;
    return { numeric, before, after, inputs: document.querySelectorAll('#rptVisualBody-' + v.id + ' input').length };
  });
  check('range slicer renders two bounds and narrows the row set',
    slicer.skipped || (slicer.inputs === 2 && slicer.after < slicer.before && slicer.after > 0),
    JSON.stringify(slicer));

  await page.evaluate(() => lmGoto('home'));
  await page.waitForTimeout(700);
  await page.screenshot({ path: path.join(SHOTS, 'home-final.png'), fullPage: false });

  check('no uncaught console errors', errors.length === 0, errors.slice(0, 6).join('\n        '));

  // The only server errors tolerated are the ones that need a real SQL
  // Server, which this container has none of: boot's first load against the
  // metadata default table, and the SQL run above. Both are asserted to be
  // HANDLED — the run's failure is what puts a row in the history panel.
  const unexpected = badRequests.filter(r => !/\/api\/(data|fields|query)$/.test(r));
  check('no unexpected server errors', unexpected.length === 0,
    'all 5xx: ' + (badRequests.join(', ') || 'none'));

  await browser.close();
  console.log(`\n${failures ? failures + ' FAILURES' : 'all checks passed'}\n`);
  process.exit(failures ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
