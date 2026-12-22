// Governance permission test. Hits the real HTTP API with real sessions —
// the point is to prove the rules hold at the endpoint, not in the UI.
const BASE = 'http://localhost:3000';
const jars = {};

async function login(user) {
  const r = await fetch(`${BASE}/api/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: user, password: 'pw' }),
  });
  jars[user] = (r.headers.get('set-cookie') || '').split(';')[0];
  return r.status;
}

async function as(user, path, opts = {}) {
  const r = await fetch(BASE + path, {
    ...opts,
    headers: { 'Content-Type': 'application/json', Cookie: jars[user] || '', ...(opts.headers || {}) },
  });
  let body = null;
  try { body = await r.json(); } catch (e) { /* empty body */ }
  return { status: r.status, body };
}

const results = [];
function check(label, actual, expected) {
  const pass = actual === expected;
  results.push(pass);
  console.log(`${pass ? 'PASS' : '*** FAIL ***'}  ${label}  (got ${actual}, expected ${expected})`);
}

(async () => {
  for (const u of ['sysadmin', 'alice', 'bob', 'carol']) await login(u);

  // Make the run repeatable. This test asserts on exact workspace counts and
  // on unique names, so leftovers from a previous run turn every later check
  // into a cascade of confusing failures. Clear only what this test creates.
  let baseline = 0;
  {
    const existing = await as('sysadmin', '/api/workspaces');
    for (const w of (existing.body.workspaces || [])) {
      if (w.name === 'Finance' || w.name === 'Operations') {
        await as('sysadmin', `/api/workspaces/${w.id}`, { method: 'DELETE' });
      } else {
        baseline++;
      }
    }
  }

  console.log('\n── Workspace creation is system-admin only ──');
  const fin = await as('sysadmin', '/api/workspaces', { method: 'POST', body: JSON.stringify({ name: 'Finance' }) });
  const ops = await as('sysadmin', '/api/workspaces', { method: 'POST', body: JSON.stringify({ name: 'Operations' }) });
  check('sysadmin creates Finance', fin.status, 200);
  const FIN = fin.body.id, OPS = ops.body.id;
  const sneaky = await as('alice', '/api/workspaces', { method: 'POST', body: JSON.stringify({ name: 'Sneaky' }) });
  check('member CANNOT create a workspace', sneaky.status, 403);

  console.log('\n── Grant membership ──');
  await as('sysadmin', `/api/workspaces/${FIN}/members/alice`, { method: 'PUT', body: JSON.stringify({ role: 'contributor' }) });
  await as('sysadmin', `/api/workspaces/${FIN}/members/bob`, { method: 'PUT', body: JSON.stringify({ role: 'viewer' }) });
  const ghost = await as('sysadmin', `/api/workspaces/${FIN}/members/nosuchuser`, { method: 'PUT', body: JSON.stringify({ role: 'viewer' }) });
  check('cannot grant access to a non-existent user', ghost.status, 400);

  console.log('\n── Workspace visibility is scoped per user ──');
  // sysadmin sees every workspace that already existed (at least the default
  // "General") plus the two created above. Members see only what they were
  // granted. Counting the baseline keeps this true on a data file that has
  // other workspaces in it, instead of assuming a pristine install.
  for (const [u, expected] of [['alice', 1], ['bob', 1], ['carol', 0], ['sysadmin', baseline + 2]]) {
    const r = await as(u, '/api/workspaces');
    check(`${u} sees ${expected} workspace(s)`, r.body.workspaces.length, expected);
  }

  console.log('\n── Report creation respects contributor rights ──');
  const rep = await as('alice', '/api/reports', {
    method: 'POST', body: JSON.stringify({ name: 'Q1 Returns', workspaceId: FIN, data: { v: 1 } }),
  });
  check('contributor creates a report', rep.status, 200);
  const RID = rep.body.id;

  const bobTry = await as('bob', '/api/reports', {
    method: 'POST', body: JSON.stringify({ name: 'Bob Report', workspaceId: FIN, data: { v: 1 } }),
  });
  check('viewer CANNOT create a report', bobTry.status, 403);

  const carolTry = await as('carol', '/api/reports', {
    method: 'POST', body: JSON.stringify({ name: 'Carol Report', workspaceId: FIN, data: { v: 1 } }),
  });
  check('non-member CANNOT create a report in that workspace', carolTry.status, 403);

  console.log('\n── Unpublished drafts are invisible to viewers ──');
  check('author sees own unpublished draft', (await as('alice', `/api/reports?workspaceId=${FIN}`)).body.reports.length, 1);
  check('viewer does NOT see unpublished draft', (await as('bob', `/api/reports?workspaceId=${FIN}`)).body.reports.length, 0);
  check('viewer CANNOT fetch unpublished report directly', (await as('bob', `/api/reports/${RID}`)).status, 403);
  check('non-member CANNOT fetch it at all', (await as('carol', `/api/reports/${RID}`)).status, 403);

  console.log('\n── Publish makes it visible ──');
  check('author publishes', (await as('alice', `/api/reports/${RID}/publish`, { method: 'POST' })).status, 200);
  check('viewer NOW sees it', (await as('bob', `/api/reports?workspaceId=${FIN}`)).body.reports.length, 1);
  check('non-member STILL cannot', (await as('carol', `/api/reports/${RID}`)).status, 403);

  console.log('\n── The core promise: editing a draft does not disturb viewers ──');
  await as('alice', `/api/reports/${RID}`, { method: 'PUT', body: JSON.stringify({ data: { v: 999 } }) });
  const bobSees = await as('bob', `/api/reports/${RID}`);
  check('viewer still gets the PUBLISHED value, not the edit', bobSees.body.data.v, 1);
  const aliceDraft = await as('alice', `/api/reports/${RID}?draft=1`);
  check('author gets their draft', aliceDraft.body.data.v, 999);
  check('list flags unpublished changes', bobSees.body.hasUnpublishedChanges, true);

  console.log('\n── draft=1 is a preference, never a bypass ──');
  const bobDraftAttempt = await as('bob', `/api/reports/${RID}?draft=1`);
  check('viewer asking for draft still gets published', bobDraftAttempt.body.data.v, 1);
  check('and is told it is not the draft', bobDraftAttempt.body.servingDraft, false);

  console.log('\n── Editing and deleting are owner/admin only ──');
  check('viewer CANNOT edit', (await as('bob', `/api/reports/${RID}`, { method: 'PUT', body: JSON.stringify({ data: { v: 5 } }) })).status, 403);
  check('viewer CANNOT publish', (await as('bob', `/api/reports/${RID}/publish`, { method: 'POST' })).status, 403);
  check('viewer CANNOT delete', (await as('bob', `/api/reports/${RID}`, { method: 'DELETE' })).status, 403);
  check('non-member CANNOT delete', (await as('carol', `/api/reports/${RID}`, { method: 'DELETE' })).status, 403);
  check('workspace admin CAN edit someone else\u2019s report', (await as('sysadmin', `/api/reports/${RID}`, { method: 'PUT', body: JSON.stringify({ name: 'Renamed' }) })).status, 200);

  console.log('\n── Cross-workspace isolation ──');
  const opsRep = await as('sysadmin', '/api/reports', { method: 'POST', body: JSON.stringify({ name: 'Ops Only', workspaceId: OPS, data: { v: 7 } }) });
  await as('sysadmin', `/api/reports/${opsRep.body.id}/publish`, { method: 'POST' });
  check('alice cannot see a published report in a workspace she is not in', (await as('alice', `/api/reports/${opsRep.body.id}`)).status, 403);
  check('alice\u2019s unfiltered report list excludes it', (await as('alice', '/api/reports')).body.reports.filter(r => r.workspaceId === OPS).length, 0);

  console.log('\n── Report activity (Overview: last opened, last refresh) ──');
  const savedBefore = (await as('sysadmin', `/api/reports/${RID}`)).body.savedAt;
  check('a viewer can record opening a published report', (await as('bob', `/api/reports/${RID}/activity`, { method: 'POST', body: JSON.stringify({ kind: 'open' }) })).status, 200);
  const refresh = await as('bob', `/api/reports/${RID}/activity`, { method: 'POST', body: JSON.stringify({ kind: 'refresh', status: 'ok', ms: 412, rows: 1440 }) });
  check('...and a data refresh', refresh.status, 200);
  const listed = (await as('alice', `/api/reports?workspaceId=${FIN}`)).body.reports.find(r => r.id === RID);
  check('the list shows who refreshed it last', listed && listed.activity && listed.activity.lastRefreshBy, 'bob');
  check('...the refresh status and row count', listed && listed.activity && `${listed.activity.lastRefreshStatus}/${listed.activity.lastRefreshRows}`, 'ok/1440');
  check('...and who opened it last', listed && listed.activity && listed.activity.lastOpenedBy, 'bob');
  check('recording activity does not change the report\u2019s save time', (await as('sysadmin', `/api/reports/${RID}`)).body.savedAt, savedBefore);
  check('a non-member CANNOT record activity on it', (await as('carol', `/api/reports/${RID}/activity`, { method: 'POST', body: JSON.stringify({ kind: 'open' }) })).status, 403);
  check('an unknown kind is refused', (await as('bob', `/api/reports/${RID}/activity`, { method: 'POST', body: JSON.stringify({ kind: 'delete' }) })).status, 400);
  check('a refresh needs a status', (await as('bob', `/api/reports/${RID}/activity`, { method: 'POST', body: JSON.stringify({ kind: 'refresh' }) })).status, 400);
  const draft = await as('alice', '/api/reports', { method: 'POST', body: JSON.stringify({ name: 'Activity draft', workspaceId: FIN, data: { v: 3 } }) });
  check('a viewer CANNOT record activity on an unpublished draft', (await as('bob', `/api/reports/${draft.body.id}/activity`, { method: 'POST', body: JSON.stringify({ kind: 'open' }) })).status, 403);
  await as('alice', `/api/reports/${draft.body.id}`, { method: 'DELETE' });

  console.log('\n── No back door through the old /api/workspaces/:id report route ──');
  // That legacy route read data/reports.json directly and checked only an
  // old isPrivate flag, so a non-member could read any report by id.
  const legacy = await as('carol', `/api/workspaces/${opsRep.body.id}`);
  check('non-member gets no report body from /api/workspaces/:id', !!(legacy.body && legacy.body.data), false);
  check('...not even a published one in a workspace she is not in', legacy.status === 200, false);

  console.log('\n── Deleting a workspace deletes its reports ──');
  const tmp = await as('sysadmin', '/api/workspaces', { method: 'POST', body: JSON.stringify({ name: 'Scratch ' + Date.now() }) });
  const tmpRep = await as('sysadmin', '/api/reports', { method: 'POST', body: JSON.stringify({ name: 'Scratch report', workspaceId: tmp.body.id, data: { v: 9 } }) });
  const del = await as('sysadmin', `/api/workspaces/${tmp.body.id}`, { method: 'DELETE' });
  check('workspace deleted', del.status, 200);
  check('the delete reports how many reports went with it', del.body.removedReports, 1);
  check('its report is gone, not orphaned', (await as('sysadmin', `/api/reports/${tmpRep.body.id}`)).status, 404);

  console.log('\n── Last-admin protection ──');
  check('cannot remove the only admin', (await as('sysadmin', `/api/workspaces/${FIN}/members/sysadmin`, { method: 'DELETE' })).status, 400);

  const passed = results.filter(Boolean).length;
  console.log(`\n${passed}/${results.length} checks passed${passed === results.length ? '' : '  *** FAILURES ABOVE ***'}`);
  process.exit(passed === results.length ? 0 : 1);
})();
