/* ===========================================================================
   scripts/test-upload-scope.js — uploads belong to a workspace.

   Part 1 hits the real HTTP API of a running sample server (PIVOT_URL,
   default http://localhost:3000) with real sessions, the same way
   test-governance.js does. Needs the users sysadmin / alice / bob / carol
   with password "pw".

   Part 2 runs the start-up migration in a child process against temporary
   files, so it never touches data/.

   Run:  node scripts/test-upload-scope.js
   =========================================================================== */

const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

let failures = 0, total = 0;
function check(label, actual, expected) {
  total++;
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : '*** FAIL ***'}  ${label}${ok ? '' : `  (got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)})`}`);
}

/* ── Part 2 runs here when this file is started as the migration child ── */
if (process.argv[2] === '--migration-child') {
  const access = require('../services/tableAccess');
  const uploads = require('../services/uploads');
  const moves = access.migrateUnassignedUploads();
  process.stdout.write(JSON.stringify({
    moves: moves.map(m => [m.key, m.workspaceId]).sort(),
    stored: uploads.listUploads().map(u => [u.key, u.workspaceId]).sort(),
  }));
  return;
}

const BASE = process.env.PIVOT_URL || 'http://localhost:3000';
const jars = {};

async function login(user) {
  const r = await fetch(`${BASE}/api/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: user, password: 'pw' }),
  });
  jars[user] = (r.headers.get('set-cookie') || '').split(';')[0];
  return r.status;
}

async function as(user, p, opts = {}) {
  const headers = { Cookie: jars[user] || '', ...(opts.headers || {}) };
  if (opts.body && !(opts.body instanceof FormData)) headers['Content-Type'] = 'application/json';
  const r = await fetch(BASE + p, { ...opts, headers });
  let body = null;
  try { body = await r.json(); } catch (e) { /* empty */ }
  return { status: r.status, body };
}

function csvForm(name, workspaceId) {
  const fd = new FormData();
  if (workspaceId) fd.append('workspaceId', workspaceId);
  fd.append('file', new Blob(['Region,Amount\nEast,10\nWest,20\n'], { type: 'text/csv' }), name);
  return fd;
}

async function httpPart() {
  for (const u of ['sysadmin', 'alice', 'bob', 'carol']) {
    if (await login(u) !== 200) throw new Error(`Could not sign in as ${u}. See docs/AUDIT.md section 7 for test setup.`);
  }
  const stamp = Date.now();
  const A = (await as('sysadmin', '/api/workspaces', { method: 'POST', body: JSON.stringify({ name: 'Uploads A ' + stamp }) })).body.id;
  const B = (await as('sysadmin', '/api/workspaces', { method: 'POST', body: JSON.stringify({ name: 'Uploads B ' + stamp }) })).body.id;
  await as('sysadmin', `/api/workspaces/${A}/members/alice`, { method: 'PUT', body: JSON.stringify({ role: 'contributor' }) });
  await as('sysadmin', `/api/workspaces/${A}/members/bob`, { method: 'PUT', body: JSON.stringify({ role: 'viewer' }) });

  console.log('── Uploading ──');
  const up = await as('alice', '/api/uploads', { method: 'POST', body: csvForm(`scope-${stamp}.csv`, A) });
  check('a contributor can upload into her workspace', up.status, 200);
  check('...and the upload records the workspace', up.body.workspaceId, A);
  const KEY = up.body.key;
  const RAW = KEY.slice('upload:'.length);
  check('an upload with no workspace is refused', (await as('alice', '/api/uploads', { method: 'POST', body: csvForm('x.csv') })).status, 400);
  check('cannot upload into a workspace she is not in', (await as('alice', '/api/uploads', { method: 'POST', body: csvForm('x.csv', B) })).status, 403);
  check('a viewer cannot upload', (await as('bob', '/api/uploads', { method: 'POST', body: csvForm('x.csv', A) })).status, 403);

  console.log('\n── Who sees it ──');
  const listed = async u => (await as(u, '/api/uploads')).body.uploads.some(x => x.key === RAW);
  check('uploader sees it in /api/uploads', await listed('alice'), true);
  check('a viewer of the workspace sees it', await listed('bob'), true);
  check('a non-member does not', await listed('carol'), false);
  check('a system admin does', await listed('sysadmin'), true);

  const tables = async u => (await as(u, '/api/tables')).body;
  const bobTables = await tables('bob');
  const carolTables = await tables('carol');
  check('it is in a member\'s table list', bobTables.tables.some(t => t.key === KEY), true);
  check('...labelled with its workspace', (bobTables.tables.find(t => t.key === KEY) || {}).workspaceId, A);
  check('it is not in a non-member\'s table list', carolTables.tables.some(t => t.key === KEY), false);
  check('a non-member\'s default table is never someone else\'s upload', String(carolTables.defaultTable).startsWith('upload:') && carolTables.defaultTable === KEY, false);

  console.log('\n── Reading rows ──');
  check('a member can read its rows', (await as('bob', `/api/data?table=${encodeURIComponent(KEY)}`)).status, 200);
  check('a non-member gets 404, as if it did not exist', (await as('carol', `/api/data?table=${encodeURIComponent(KEY)}`)).status, 404);
  check('...from /api/fields too', (await as('carol', `/api/fields?table=${encodeURIComponent(KEY)}`)).status, 404);
  check('...and the compute service is not asked on her behalf',
    (await as('carol', '/api/compute/pivot', { method: 'POST', body: JSON.stringify({ table: KEY, rows: ['Region'] }) })).status, 404);
  const memberCompute = (await as('bob', '/api/compute/pivot', { method: 'POST', body: JSON.stringify({ table: KEY, rows: ['Region'] }) })).status;
  check('a member passes the check (503 here only because the sidecar is not running)', memberCompute !== 404 && memberCompute !== 403, true);
  check('a join naming her table is refused too',
    (await as('carol', '/api/compute/join', { method: 'POST', body: JSON.stringify({ relationships: [{ fromTable: 'sample:Funds', toTable: KEY, clauses: [] }] }) })).status, 404);

  console.log('\n── Deleting ──');
  check('a viewer cannot delete it', (await as('bob', `/api/uploads/${RAW}`, { method: 'DELETE' })).status, 403);
  check('a non-member is told it does not exist', (await as('carol', `/api/uploads/${RAW}`, { method: 'DELETE' })).status, 404);
  check('a contributor can delete it', (await as('alice', `/api/uploads/${RAW}`, { method: 'DELETE' })).status, 200);

  console.log('\n── Deleting a workspace deletes its uploads ──');
  const inB = await as('sysadmin', '/api/uploads', { method: 'POST', body: csvForm(`scope-b-${stamp}.csv`, B) });
  const delB = await as('sysadmin', `/api/workspaces/${B}`, { method: 'DELETE' });
  check('workspace deleted, reporting one upload removed', [delB.status, delB.body.removedUploads], [200, 1]);
  check('the upload is gone', (await as('sysadmin', '/api/uploads')).body.uploads.some(x => `upload:${x.key}` === inB.body.key), false);
  await as('sysadmin', `/api/workspaces/${A}`, { method: 'DELETE' });
}

function migrationPart() {
  console.log('\n── Start-up migration of uploads that predate workspaces ──');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'upload-migration-'));
  const uploadsDir = path.join(dir, 'uploads');
  fs.mkdirSync(uploadsDir);
  const upload = key => ({ key, label: key + '.csv', rows: [{ a: 1 }], numeric: ['a'], dimensions: [], uploadedAt: '2026-01-01', uploadedBy: 'x' });
  ['used_by_finance', 'used_by_two', 'unused'].forEach(k => fs.writeFileSync(path.join(uploadsDir, k + '.json'), JSON.stringify(upload(k))));
  fs.writeFileSync(path.join(uploadsDir, 'already_placed.json'), JSON.stringify({ ...upload('already_placed'), workspaceId: 'ws3' }));
  fs.writeFileSync(path.join(dir, 'workspaces.json'), JSON.stringify({
    seq: 4, memberships: [],
    workspaces: {
      ws1: { id: 'ws1', name: 'General', createdAt: '2026-01-01' },
      ws2: { id: 'ws2', name: 'Finance', createdAt: '2026-02-01' },
      ws3: { id: 'ws3', name: 'Ops', createdAt: '2026-03-01' },
    },
  }));
  fs.writeFileSync(path.join(dir, 'reports.json'), JSON.stringify({
    reports: {
      r1: { id: 'r1', workspaceId: 'ws2', data: { currentTable: 'upload:used_by_finance' } },
      r2: { id: 'r2', workspaceId: 'ws2', data: { currentTable: 'upload:used_by_two' } },
      r3: { id: 'r3', workspaceId: 'ws3', publishedData: { dashTiles: [{ table: 'upload:used_by_two' }] } },
    },
  }));
  const r = spawnSync(process.execPath, [__filename, '--migration-child'], {
    env: {
      ...process.env, UPLOADS_DIR: uploadsDir, WORKSPACES_FILE: path.join(dir, 'workspaces.json'),
      REPORTS_FILE: path.join(dir, 'reports.json'), METADATA_FILE: path.join(dir, 'metadata.json'),
      SESSION_SECRET: 'x', DB_NAME: '',
    },
    encoding: 'utf8',
  });
  let out = null;
  try { out = JSON.parse(r.stdout.slice(r.stdout.indexOf('{"moves"'))); }
  catch (e) { console.error(r.stdout, r.stderr); }
  const stored = Object.fromEntries((out && out.stored) || []);
  check('used by reports in one workspace: goes to that workspace', stored.used_by_finance, 'ws2');
  check('used by reports in two workspaces: goes to General', stored.used_by_two, 'ws1');
  check('used by nothing: goes to General', stored.unused, 'ws1');
  check('already placed: left alone', stored.already_placed, 'ws3');
  check('only unplaced uploads are reported as moved', ((out && out.moves) || []).length, 3);
  const onDisk = JSON.parse(fs.readFileSync(path.join(uploadsDir, 'used_by_finance.json'), 'utf8'));
  check('the decision is saved to disk', onDisk.workspaceId, 'ws2');
  fs.rmSync(dir, { recursive: true, force: true });
}

(async () => {
  let up = false;
  try { up = (await fetch(BASE + '/api/auth-info')).ok; } catch (e) { /* not running */ }
  if (up) await httpPart();
  else console.log(`(no server at ${BASE}; skipped the HTTP part)`);
  migrationPart();
  console.log(`\n${total - failures}/${total} checks passed${failures ? '  *** FAILURES ABOVE ***' : ''}`);
  process.exit(failures ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
