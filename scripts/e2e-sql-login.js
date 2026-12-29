/* ===========================================================================
   scripts/e2e-sql-login.js — "Use my SQL login" in the user menu.

   Sample mode has no SQL Server, so:
     - against the real sample server, the item must NOT be offered (there
       is nothing to connect to);
     - the rest stands the server's answers in with page.route, so what is
       checked is the page: the menu items for each state, the dialog, that a
       refusal is shown in the dialog and the password cleared, that success
       updates the identity line and reloads the data, and Stop. The server
       rules themselves are in scripts/test-sql-connect.js.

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
  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await page.fill('#username', USER);
  await page.fill('#password', PASS);
  await Promise.all([page.waitForURL(u => !String(u).includes('login'), { timeout: 20000 }), page.click('button[type=submit]')]);
  await page.waitForFunction(() => typeof rawData !== 'undefined' && rawData.length > 0, null, { timeout: 30000 });

  console.log('\nOn the real sample server\n');
  const real = await page.evaluate(() => ({ items: document.getElementById('lmSqlLoginItems').innerText.trim() }));
  check('nothing to connect to, so it is not offered', real.items === '', real);

  // From here the server's answers are stood in.
  const state = { connected: false, as: null, attachedAs: null, detached: false, posted: [], bootCount: 0 };
  const meBody = () => ({ user: { username: USER, role: 'member', source: 'local' },
    sqlConnection: { connected: state.connected, as: state.as, source: 'local', server: 'sqlhost', database: 'HedgeFundDemo',
      attachable: true, detached: state.detached, attachedAs: state.attachedAs } });
  await page.route('**/api/me', r => r.fulfill({ json: meBody() }));
  await page.route('**/api/sql-connect', async r => {
    const body = JSON.parse(r.request().postData() || '{}');
    state.posted.push(body);
    if (body.sqlPassword !== 'right') return r.fulfill({ status: 400, json: { error: 'SQL Server rejected those credentials.' } });
    Object.assign(state, { connected: true, as: body.sqlUsername, attachedAs: body.sqlUsername, detached: false });
    r.fulfill({ json: { ok: true, connected: true, as: body.sqlUsername } });
  });
  await page.route('**/api/sql-disconnect', r => { Object.assign(state, { connected: false, as: null, attachedAs: null, detached: false }); r.fulfill({ json: { ok: true } }); });

  const menu = () => page.evaluate(() => ({
    items: [...document.querySelectorAll('#lmSqlLoginItems .user-menu-item')].map(b => b.innerText.trim()),
    src: document.getElementById('lmIdentitySrc').innerText.trim(),
    shared: document.getElementById('lmIdentitySrc').classList.contains('shared') }));
  await page.evaluate(() => fetch('/api/me').then(r => r.json()).then(j => { renderIdentity(j.user, j.sqlConnection); renderSqlLoginItems(j.user, j.sqlConnection); }));
  await page.waitForTimeout(200);

  console.log('\nAn app account on an instance with a database\n');
  let m = await menu();
  check('offers "Use my SQL login…"', JSON.stringify(m.items) === '["Use my SQL login…"]', m);
  check('...while the identity says queries use the shared login', /shared database login/.test(m.src) && m.shared, m);

  await page.evaluate(() => { document.getElementById('userMenuDropdown').style.display = 'block'; });
  await page.click('#lmSqlConnectBtn');
  await page.waitForSelector('.lm-sql-login-dialog');
  const dlg = await page.evaluate(() => {
    const d = document.querySelector('.lm-sql-login-dialog');
    return { pass: d.querySelector('#lmSqlPass').type, focus: document.activeElement && document.activeElement.id, text: d.innerText };
  });
  check('the dialog has a password field that hides what is typed', dlg.pass === 'password', dlg);
  check('...focuses the login field', dlg.focus === 'lmSqlUser', dlg);
  check('...and says where queries will run and who you stay signed in as', /sqlhost \/ HedgeFundDemo/.test(dlg.text) && dlg.text.includes(USER), dlg.text);
  await page.screenshot({ path: 'docs/lumen/sql-login-dialog.png' });

  await page.fill('#lmSqlUser', 'carol_sql');
  await page.fill('#lmSqlPass', 'wrong');
  await page.click('.lm-sql-login-dialog [data-ok]');
  await page.waitForFunction(() => /rejected/.test((document.querySelector('.lm-sql-login-error') || {}).textContent || ''));
  const refused = await page.evaluate(() => ({ open: !!document.querySelector('.lm-sql-login-dialog'),
    pass: document.getElementById('lmSqlPass').value, user: document.getElementById('lmSqlUser').value,
    btn: document.querySelector('.lm-sql-login-dialog [data-ok]').disabled }));
  check('a refusal is shown in the dialog, which stays open', refused.open, refused);
  check('...the password is cleared and the login kept', refused.pass === '' && refused.user === 'carol_sql', refused);
  check('...and Connect works again', refused.btn === false, refused);

  await page.evaluate(() => { window.__bootCalls = 0; const b = window.boot; window.boot = async (...a) => { window.__bootCalls++; return b(...a); }; tableCache.__marker = { rows: [] }; });
  await page.fill('#lmSqlPass', 'right');
  await page.click('.lm-sql-login-dialog [data-ok]');
  await page.waitForFunction(() => !document.querySelector('.lm-sql-login-dialog'));
  await page.waitForFunction(() => window.__bootCalls > 0, null, { timeout: 10000 });
  m = await menu();
  const after = await page.evaluate(() => ({ marker: '__marker' in tableCache, boots: window.__bootCalls }));
  check('success closes the dialog and the identity names the login', /SQL login carol_sql/.test(m.src) && !m.shared, m);
  check('...the data is read again under it (cache cleared, reloaded)', !after.marker && after.boots >= 1, after);
  check('...and the menu now offers Stop', JSON.stringify(m.items) === '["Stop using SQL login"]', m);
  check('the password went only in the POST body', state.posted.length === 2 && state.posted[1].sqlPassword === 'right', state.posted.length);

  console.log('\nWhen the login was disconnected\n');
  Object.assign(state, { connected: false, as: null, detached: true });
  await page.evaluate(() => fetch('/api/me').then(r => r.json()).then(j => { renderIdentity(j.user, j.sqlConnection); renderSqlLoginItems(j.user, j.sqlConnection); }));
  await page.waitForTimeout(200);
  m = await menu();
  check('the identity says so', /SQL login carol_sql disconnected/.test(m.src) && m.shared, m);
  check('...and offers Reconnect and Stop', JSON.stringify(m.items) === '["Reconnect SQL login…","Stop using SQL login"]', m);
  await page.evaluate(() => { document.getElementById('userMenuDropdown').style.display = 'block'; });
  await page.click('#lmSqlConnectBtn');
  await page.waitForSelector('.lm-sql-login-dialog');
  const re = await page.evaluate(() => ({ user: document.getElementById('lmSqlUser').value, focus: document.activeElement.id }));
  check('Reconnect fills in the login and asks only for the password', re.user === 'carol_sql' && re.focus === 'lmSqlPass', re);
  await page.keyboard.press('Escape');
  check('Esc closes the dialog', !(await page.$('.lm-sql-login-dialog')));

  await page.evaluate(() => { document.getElementById('userMenuDropdown').style.display = 'block'; });
  await page.click('#lmSqlDisconnectBtn');
  await page.waitForTimeout(600);
  m = await menu();
  check('Stop puts it back to the shared login, with Use offered again', /shared database login/.test(m.src) && JSON.stringify(m.items) === '["Use my SQL login…"]', m);

  check('no uncaught page errors', errors.length === 0, errors);
  await browser.close();
  console.log(fails ? `\n${fails} FAILURE${fails === 1 ? '' : 'S'}\n` : '\nAll browser checks passed.\n');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
