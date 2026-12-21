/* ===========================================================================
   scripts/test-proxy-settings.js — TRUST_PROXY and COOKIE_SECURE.

   Settings are read once at startup, so every scenario runs in its own child
   process with its own environment. Each child boots the real
   applyProxySettings + sessionMiddleware and answers one request.

   Run:  node scripts/test-proxy-settings.js
   =========================================================================== */

const { spawn } = require('child_process');
const os = require('os');
const path = require('path');
const fs = require('fs');

if (process.argv[2] === '--child') {
  const express = require('express');
  const { applyProxySettings, sessionMiddleware } = require('../middleware/auth');
  const { validate } = require('../config/env');
  const app = express();
  applyProxySettings(app);
  app.use(sessionMiddleware());
  app.get('/probe', (req, res) => {
    req.session.touched = true;
    res.json({ ip: req.ip, secure: req.secure, problems: validate().filter(p => /COOKIE_SECURE/.test(p)).length });
  });
  const server = app.listen(0, '127.0.0.1', () => process.stdout.write(JSON.stringify({ port: server.address().port }) + '\n'));
  return;
}

let failures = 0, total = 0;
function check(label, ok, detail) {
  total++;
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : '*** FAIL ***'}  ${label}${!ok ? '  (got ' + JSON.stringify(detail) + ')' : ''}`);
}

const sessionsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'proxy-test-sessions-'));

function scenario(envVars, headers) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env, SESSION_SECRET: 'test', SESSIONS_DIR: sessionsDir, TRUST_PROXY: '', COOKIE_SECURE: '', ...envVars };
    const child = spawn(process.execPath, [__filename, '--child'], { env, stdio: ['ignore', 'pipe', 'inherit'] });
    let buf = '';
    child.stdout.on('data', async chunk => {
      buf += chunk;
      if (!buf.includes('\n')) return;
      const { port } = JSON.parse(buf.split('\n')[0]);
      try {
        const r = await fetch(`http://127.0.0.1:${port}/probe`, { headers });
        const body = await r.json();
        resolve({ ...body, cookie: r.headers.get('set-cookie') });
      } catch (e) { reject(e); }
      finally { child.kill(); }
    });
    child.on('error', reject);
  });
}

const viaProxy = { 'X-Forwarded-For': '203.0.113.9', 'X-Forwarded-Proto': 'https' };

(async () => {
  console.log('── Defaults (nothing set): behaves as before ──');
  let r = await scenario({}, viaProxy);
  check('X-Forwarded-For is ignored, so a client cannot pick its own address', r.ip !== '203.0.113.9', r.ip);
  check('session cookie is set', !!r.cookie, r.cookie);
  check('...and is not marked Secure', !/;\s*Secure/i.test(r.cookie || ''), r.cookie);

  console.log('\n── TRUST_PROXY=1 ──');
  r = await scenario({ TRUST_PROXY: '1' }, viaProxy);
  check('req.ip is the real client the proxy reported', r.ip === '203.0.113.9', r.ip);
  check('req.secure follows the proxy\'s X-Forwarded-Proto', r.secure === true, r.secure);

  console.log('\n── TRUST_PROXY=true is one hop, not "trust everyone" ──');
  r = await scenario({ TRUST_PROXY: 'true' }, { 'X-Forwarded-For': '6.6.6.6, 203.0.113.9' });
  check('a spoofed extra address in front is not believed', r.ip === '203.0.113.9', r.ip);

  console.log('\n── COOKIE_SECURE=true with TRUST_PROXY=1, behind HTTPS ──');
  r = await scenario({ TRUST_PROXY: '1', COOKIE_SECURE: 'true' }, viaProxy);
  check('cookie is set and marked Secure', /;\s*Secure/i.test(r.cookie || ''), r.cookie);
  check('no configuration warning', r.problems === 0, r.problems);

  console.log('\n── COOKIE_SECURE=true without TRUST_PROXY ──');
  r = await scenario({ COOKIE_SECURE: 'true' }, viaProxy);
  check('startup validation warns about the missing TRUST_PROXY', r.problems === 1, r.problems);
  check('...because the cookie is indeed never sent over what looks like HTTP', !r.cookie, r.cookie);

  console.log('\n── COOKIE_SECURE=auto ──');
  r = await scenario({ TRUST_PROXY: '1', COOKIE_SECURE: 'auto' }, viaProxy);
  check('Secure over HTTPS', /;\s*Secure/i.test(r.cookie || ''), r.cookie);
  r = await scenario({ TRUST_PROXY: '1', COOKIE_SECURE: 'auto' }, { 'X-Forwarded-Proto': 'http' });
  check('plain cookie over HTTP', !!r.cookie && !/;\s*Secure/i.test(r.cookie), r.cookie);

  fs.rmSync(sessionsDir, { recursive: true, force: true });
  console.log(`\n${total - failures}/${total} checks passed${failures ? '  *** FAILURES ABOVE ***' : ''}`);
  process.exit(failures ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
