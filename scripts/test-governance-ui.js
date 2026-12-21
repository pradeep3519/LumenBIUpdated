// Frontend governance test. Boots the real page in jsdom against the REAL
// server (no mocked fetch) so the UI is exercised against actual permission
// responses rather than what I assume they'd be.
const { JSDOM } = require('jsdom');
const fs = require('fs');
const BASE = 'http://localhost:3000';

// Every script index.html loads, in the same order. A name missing here is
// fetched over the network instead of being inlined, and without a session
// cookie that returns the login page — which then fails to parse as JS.
const FILES = ['icons', 'state', 'viz-theme', 'boot', 'filters', 'filter-bar', 'pivot-builder', 'exports',
  'calculations', 'calculated-columns', 'measures', 'transform', 'report-builder', 'report-canvas',
  'report-canvas-ui', 'report-canvas-panels', 'report-matrix', 'sql-query', 'model', 'data-view', 'dashboard',
  'team-features', 'governance', 'server-aggregate', 'shell', 'metadata-admin', 'command-palette', 'viz-pane'];

const results = [];
function check(label, actual, expected) {
  const pass = JSON.stringify(actual) === JSON.stringify(expected);
  results.push(pass);
  console.log(`${pass ? 'PASS' : '*** FAIL ***'}  ${label}  (got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)})`);
}

async function login(user) {
  const r = await fetch(`${BASE}/api/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: user, password: 'pw' }),
  });
  return (r.headers.get('set-cookie') || '').split(';')[0];
}

async function bootAs(cookie) {
  let html = fs.readFileSync('public/index.html', 'utf8');
  html = html.replace(/<script src="https:[^>]*><\/script>/g, '');
  html = html.replace('<script src="calc-engine.js"></script>',
    '<script>' + fs.readFileSync('public/calc-engine.js', 'utf8') + '</script>');
  FILES.forEach(f => {
    html = html.replace(`<script src="js/${f}.js"></script>`,
      '<script>' + fs.readFileSync(`public/js/${f}.js`, 'utf8') + '</script>');
  });
  const errors = [];
  const dom = new JSDOM(html, {
    url: BASE + '/', runScripts: 'dangerously', resources: 'usable',
    beforeParse(w) {
      // Real network, with this user's session attached.
      w.fetch = (url, opts = {}) => fetch(String(url).startsWith('http') ? url : BASE + url, {
        ...opts, headers: { ...(opts.headers || {}), Cookie: cookie },
      });
      w.HTMLElement.prototype.scrollIntoView = function () {};
      w.Chart = function () { this.destroy = () => {}; };
      w.confirm = () => true;
      // jsdom implements no CSS object at all, so CSS.escape — which the app
      // uses to build a safe id selector — throws. Browsers have it; this is
      // an environment gap, not app behaviour, so polyfill rather than change
      // the app to avoid it.
      if (!w.CSS) w.CSS = {};
      if (!w.CSS.escape) w.CSS.escape = str => String(str).replace(/[^a-zA-Z0-9_-]/g, c => '\\\\' + c);
      w.addEventListener('error', e => errors.push((e.error && e.error.stack) || e.message));
    },
  });
  await new Promise(r => setTimeout(r, 1200));
  return { dom, ev: c => dom.window.eval(c), d: dom.window.document, errors };
}

(async () => {
  console.log('── Contributor (alice) ──');
  {
    const { ev, d, errors } = await bootAs(await login('alice'));
    await ev('loadMyWorkspaces()');
    await new Promise(r => setTimeout(r, 300));
    check('sees only workspaces she belongs to', ev('myWorkspaces.map(w=>w.name)'), ['Finance']);
    check('role resolved', ev('myRole()'), 'contributor');
    check('canAuthorHere', ev('canAuthorHere()'), true);
    check('canAdminHere', ev('canAdminHere()'), false);
    check('picker populated', d.getElementById('workspacePicker').options.length, 1);
    check('role badge shown', d.getElementById('workspaceRoleBadge').textContent, 'contributor');
    check('NOT read-only', d.body.classList.contains('ws-readonly'), false);
    check('admin entry hidden for non-admin', d.getElementById('workspaceAdminBtn').style.display, 'none');

    // Clear any leftover from a previous run first. This test asserts that a
    // freshly saved report reads as a Draft; re-saving one that is already
    // published reads as Published-with-changes, and every later check in
    // this block then fails for the wrong reason.
    await ev(`(async () => {
      const r = await fetch('/api/reports').then(x => x.json());
      for (const rep of (r.reports || [])) {
        if (rep.name === 'Alice Report') await fetch('/api/reports/' + rep.id, { method: 'DELETE' });
      }
    })()`);
    await new Promise(r => setTimeout(r, 300));

    // Save a report through the real UI path
    d.getElementById('reportNameInput').value = 'Alice Report';
    await ev('saveReport()');
    await new Promise(r => setTimeout(r, 400));
    check('report saved and id captured', typeof ev('currentReportId'), 'string');
    check('publish state shows draft', d.getElementById('publishState').textContent.includes('Draft'), true);

    await ev('publishCurrentReport()');
    await new Promise(r => setTimeout(r, 400));
    check('publish state shows Published', d.getElementById('publishState').textContent.includes('Published'), true);
    check('no JS errors', errors.length, 0);
  }

  console.log('\n── Viewer (bob) ──');
  {
    const { ev, d, errors } = await bootAs(await login('bob'));
    await ev('loadMyWorkspaces()');
    await new Promise(r => setTimeout(r, 300));
    check('role resolved', ev('myRole()'), 'viewer');
    check('canAuthorHere is false', ev('canAuthorHere()'), false);
    check('body marked read-only', d.body.classList.contains('ws-readonly'), true);
    check('admin entry hidden', d.getElementById('workspaceAdminBtn').style.display, 'none');

    await ev('renderReportsList()');
    await new Promise(r => setTimeout(r, 400));
    const list = d.getElementById('reportsList').textContent;
    check('viewer sees the published report', list.includes('Alice Report'), true);
    check('no delete control offered to viewer', d.getElementById('reportsList').querySelectorAll('span[title="Delete this report"]').length, 0);
    check('no JS errors', errors.length, 0);
  }

  console.log('\n── Non-member (carol) ──');
  {
    const { ev, d, errors } = await bootAs(await login('carol'));
    await ev('loadMyWorkspaces()');
    await new Promise(r => setTimeout(r, 300));
    check('sees no workspaces', ev('myWorkspaces.length'), 0);
    check('picker disabled', d.getElementById('workspacePicker').disabled, true);
    check('picker explains why', d.getElementById('workspacePicker').textContent.includes('No workspace access'), true);
    check('no JS errors', errors.length, 0);
  }

  console.log('\n── System admin (sysadmin) ──');
  {
    const { ev, d, errors } = await bootAs(await login('sysadmin'));
    await ev('loadMyWorkspaces()');
    await new Promise(r => setTimeout(r, 300));
    check('sees all workspaces', ev('myWorkspaces.length') >= 2, true);
    check('admin entry visible', d.getElementById('workspaceAdminBtn').style.display, '');

    await ev('openWorkspaceAdmin()');
    await new Promise(r => setTimeout(r, 600));
    const adminHtml = d.getElementById('wsAdminList').innerHTML;
    check('admin panel offers workspace creation', adminHtml.includes('wsCreateBtn'), true);
    check('admin panel lists members', d.getElementById('wsAdminList').textContent.includes('alice'), true);
    check('no JS errors', errors.length, 0);
  }

  const passed = results.filter(Boolean).length;
  console.log(`\n${passed}/${results.length} checks passed${passed === results.length ? '' : '  *** FAILURES ABOVE ***'}`);
  process.exit(passed === results.length ? 0 : 1);
})();
