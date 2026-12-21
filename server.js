/* ===========================================================================
   server.js — entry point.

   This file's only job is wiring: load config, mount middleware, mount
   routes, listen. All the actual logic lives in config/, middleware/,
   routes/, and services/. If you're looking for where something happens,
   it's very unlikely to be in here.

   To run against the built-in sample data instead of SQL Server:
       npm run start:sample
   =========================================================================== */

const express = require('express');
const cors = require('cors');
const { apiNotFound, errorHandler } = require('./middleware/errors');
const path = require('path');

const { env, validate } = require('./config/env');
const { checkConfig, getPool, dbConfig } = require('./config/db');
const { sessionMiddleware, applyProxySettings, requireAuth, router: authRoutes } = require('./middleware/auth');
const { hasAnyUsers } = require('./services/users');
const metadataStore = require('./services/metadataStore');
const uploads = require('./services/uploads');
const apiRoutes = require('./routes/api');
const uploadRoutes = require('./routes/upload');
const { migrateOldWorkspaceFile } = require('./routes/workspace');
const metadataRoutes = require('./routes/metadata');
const internalRoutes = require('./routes/internal');
const computeRoutes = require('./routes/compute');
const workspacesRoutes = require('./routes/workspaces');
const reportsRoutes = require('./routes/reports');
const aggregateRoutes = require('./routes/aggregate');

// ── Fail loudly at startup rather than at the first request ────────────────
const envProblems = validate();
const dbProblems = checkConfig();
if (envProblems.length || dbProblems.length) {
  console.log('\n⚠️  Configuration problems:\n');
  [...envProblems, ...dbProblems].forEach(p => console.log('   • ' + p));
  console.log('');
}
// Workspaces are required for any report to be reachable, so make sure one
// exists and adopt any pre-workspace reports into it. Runs before the first
// request rather than lazily, so there is never a window where a report
// exists that no permission check can match.
try {
  // The pre-report single save slot, if one is still lying around, becomes an
  // ordinary report first, so the adoption below picks it up too.
  migrateOldWorkspaceFile();
  const wsvc = require('./services/workspaces');
  const { listUsernames } = require('./services/users');
  const all = listUsernames();
  const admin = (all.find(u => u.role === 'admin') || all[0] || {}).username;
  // Only treat this as an upgrade (and therefore preserve everyone's prior
  // access) if reports that predate workspaces actually exist.
  const reportsFile = require('./config/env').env.reportsFile;
  let hasLegacyReports = false;
  try {
    const raw = JSON.parse(require('fs').readFileSync(reportsFile, 'utf8'));
    hasLegacyReports = Object.values(raw.reports || {}).some(r => !r.workspaceId);
  } catch (e) { /* no reports file yet — fresh install */ }

  const created = wsvc.ensureDefaultWorkspace(all.map(u => u.username), admin, hasLegacyReports);
  if (created) {
    const moved = require('./routes/reports').migrateLegacyReports(created.id);
    console.log(moved
      ? `\u2139\uFE0F  Upgraded to workspaces: created "${created.name}", moved ${moved} existing report(s) into it, and kept everyone's existing access.\n`
      : `\u2139\uFE0F  Created default workspace "${created.name}". Only ${admin} has access \u2014 grant others from Workspaces & access.\n`);
  }
  // Uploads from before they belonged to a workspace are placed where they
  // are used (see services/tableAccess.js). Logs each one it moves.
  require('./services/tableAccess').migrateUnassignedUploads();
} catch (e) {
  console.error('[workspaces] setup failed:', e.message);
}

if (!hasAnyUsers()) {
  console.log('⚠️  No users are set up yet. Nobody can log in until you run:  npm run adduser\n');
}
if (!env.internalSidecarSecret) {
  console.log('ℹ️  INTERNAL_SIDECAR_SECRET is not set — the optional Python compute sidecar');
  console.log('    (pyservice/) won\'t be able to read data even if it\'s running. Set it in .env');
  console.log('    if you\'re using the sidecar; harmless to leave unset otherwise.\n');
}

const app = express();
applyProxySettings(app);
app.use(cors());
app.use(express.json());
app.use(sessionMiddleware());
// Never let the browser cache anything during development — a stale copy
// makes a real fix look like it "isn't working" even after you've saved it.
app.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

// Auth routes (login/logout/me) are reachable while logged out; the login
// page itself is static and served before the auth gate below. The internal
// sidecar endpoint is ALSO reachable without a session — it has its own
// secret-based gate instead, since the Python sidecar has no user session.
app.use(authRoutes);
app.use(internalRoutes);
app.get('/login', (req, res) => res.sendFile(path.join(__dirname, 'public', 'login.html')));

// The stylesheet the sign-in page needs has to be reachable before sign-in.
// Everything else in public/ stays behind requireAuth below; only css/ is
// opened up, and it holds design tokens and layout, nothing about the data.
// Without this, /login renders unstyled: express.static sits after
// requireAuth, so its own <link> was answered with a 302 back to /login.
app.use('/css', express.static(path.join(__dirname, 'public', 'css')));
// vendor/ holds the five open-source browser libraries the app ships (Chart.js,
// SheetJS, jsPDF, jsPDF-AutoTable, html2canvas). Same reasoning: no data in it.
app.use('/vendor', express.static(path.join(__dirname, 'public', 'vendor')));

// Everything past this point requires a session.
app.use(requireAuth);
app.use(express.static(path.join(__dirname, 'public')));
app.use(apiRoutes);
app.use(uploadRoutes);
app.use(workspacesRoutes);   // real workspaces + membership
app.use(reportsRoutes);      // workspace-scoped reports (draft/publish)
app.use(aggregateRoutes);    // server-side GROUP BY, on the user's own connection
app.use(metadataRoutes);
app.use(computeRoutes);

// Catch-all for client-side view routing. Express 5 needs '/{*path}'; on
// Express 4 (what this app uses) '*' is correct.
// Unknown /api/ paths answer 404 JSON; everything else is client-side view
// routing and gets the app shell. Thrown errors end in errorHandler.
app.use(apiNotFound);
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});
app.use(errorHandler);

async function initializeServerData() {
  try {
    const pool = await getPool();
    console.log('    Database connection OK');
    await metadataStore.connectSqlBackend(pool);
    const { tableCount, relationshipCount } = await metadataStore.syncFromSqlServer(pool);
    console.log(`    Discovered ${tableCount} table(s)/view(s), ${relationshipCount} foreign-key relationship(s)`);
    await uploads.reconcileWithMetadataStore();
  } catch (e) {
    console.log(`\nCould not connect to SQL Server: ${e.message}`);
    console.log('    Falling back to local metadata storage; SQL tables will be unavailable until restart.\n');
    await metadataStore.initFileBackendOnly();
    await uploads.reconcileWithMetadataStore();
  }
}

async function startServer() {
  await initializeServerData();
  app.listen(env.PORT, () => {
    console.log(`\nPivot Reporter running at http://localhost:${env.PORT}`);
    console.log(`    Database: ${dbConfig.database || '(not set)'} on ${dbConfig.server}${dbConfig.port ? ':' + dbConfig.port : ''}`);
    console.log('');
  });
}

startServer().catch(e => { console.error('[startup] initialization failed:', e); process.exitCode = 1; });