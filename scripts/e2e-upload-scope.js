/* ===========================================================================
   scripts/e2e-upload-scope.js — uploading through the real UI.

   A contributor uploads a CSV through the Upload menu item; it must land in
   her current workspace and become the active table. A viewer of the same
   workspace must not be offered the Upload item at all. Sets up its own
   workspace over the API and deletes it afterwards (which also deletes the
   upload).

   Needs users sysadmin / alice / bob with password "pw".
   Env:  PIVOT_URL / PIVOT_BASE, CHROMIUM_PATH / PW_CHROME
   =========================================================================== */

const { chromium } = require('playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');
const BASE = process.env.PIVOT_URL || process.env.PIVOT_BASE || 'http://localhost:3111';

let fails = 0;
const check = (label, cond, detail) => {
  if (cond) console.log('  ok    ' + label);
  else { fails++; console.log('  FAIL  ' + label + (detail !== undefined ? '\n        ' + JSON.stringify(detail) : '')); }
};

async function api(cookie, p, opts = {}) {
  const r = await fetch(BASE + p, { ...opts, headers: { 'Content-Type': 'application/json', Cookie: cookie } });
  return r.json().catch(() => null);
}
async function apiLogin(user) {
  const r = await fetch(BASE + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: user, password: 'pw' }) });
  return (r.headers.get('set-cookie') || '').split(';')[0];
}

async function signIn(browser, user) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await page.fill('#username', user);
  await page.fill('#password', 'pw');
  await Promise.all([page.waitForURL(u => !String(u).includes('login'), { timeout: 20000 }), page.click('button[type=submit]')]);
  await page.waitForFunction(() => typeof myWorkspaces !== 'undefined' && myWorkspaces.length > 0, null, { timeout: 20000 });
  return { page, errors };
}

(async () => {
  const admin = await apiLogin('sysadmin');
  const name = 'Upload UI ' + Date.now();
  const WS = (await api(admin, '/api/workspaces', { method: 'POST', body: JSON.stringify({ name }) })).id;
  await api(admin, `/api/workspaces/${WS}/members/alice`, { method: 'PUT', body: JSON.stringify({ role: 'contributor' }) });
  await api(admin, `/api/workspaces/${WS}/members/bob`, { method: 'PUT', body: JSON.stringify({ role: 'viewer' }) });
  const csv = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-upload-')), 'regional-sales.csv');
  fs.writeFileSync(csv, 'Region,Amount\nEast,10\nWest,20\nNorth,5\n');

  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || process.env.PW_CHROME || undefined });
  try {
    console.log('\nUploads belong to the current workspace\n');
    const alice = await signIn(browser, 'alice');
    await alice.page.evaluate(id => switchWorkspace(id), WS);
    check('the Upload item is offered to a contributor',
      await alice.page.evaluate(() => getComputedStyle(document.getElementById('uploadBtn')).display !== 'none'));
    await alice.page.setInputFiles('#uploadInput', csv);
    await alice.page.waitForFunction(() => String(currentTable).startsWith('upload:') && rawData.length === 3, null, { timeout: 20000 });
    const after = await alice.page.evaluate(() => ({
      table: currentTable,
      option: [...document.querySelectorAll('#tableSelect option')].find(o => o.value === currentTable)?.title || '',
      toast: [...document.querySelectorAll('.toast')].map(t => t.textContent).join(' | '),
    }));
    check('the uploaded file becomes the active table', after.table.startsWith('upload:'), after);
    check('the toast says which workspace it was shared with', after.toast.includes(name), after.toast);
    check('the table picker says which workspace it belongs to', after.option.includes(name), after.option);
    const stored = (await api(admin, '/api/uploads')).uploads.find(u => 'upload:' + u.key === after.table);
    check('the server recorded the workspace', stored && stored.workspaceId === WS, stored);
    check('no uncaught page errors for the contributor', alice.errors.length === 0, alice.errors);

    const bob = await signIn(browser, 'bob');
    await bob.page.evaluate(id => switchWorkspace(id), WS);
    const bobView = await bob.page.evaluate(t => ({
      hidden: getComputedStyle(document.getElementById('uploadBtn')).display === 'none',
      canSee: [...document.querySelectorAll('#tableSelect option')].some(o => o.value === t),
    }), after.table);
    check('a viewer is not offered the Upload item', bobView.hidden, bobView);
    check('...but can see and use the workspace\'s upload', bobView.canSee, bobView);
    check('no uncaught page errors for the viewer', bob.errors.length === 0, bob.errors);
  } finally {
    await browser.close();
    await api(admin, `/api/workspaces/${WS}`, { method: 'DELETE' });
  }
  console.log(fails ? `\n${fails} FAILURE${fails === 1 ? '' : 'S'}\n` : '\nAll browser checks passed.\n');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
