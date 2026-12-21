/* ===========================================================================
   config/env.js — loads and validates environment variables.

   Nothing in this app should ever read process.env directly outside this
   file. That way there's exactly one place that knows what variables exist,
   what their defaults are, and what "misconfigured" looks like.
   =========================================================================== */

require('dotenv').config();

const env = {
  PORT: Number(process.env.PORT) || 3000,

  // Session
  SESSION_SECRET: process.env.SESSION_SECRET || null, // validated below
  SESSION_MAX_AGE_HOURS: Number(process.env.SESSION_MAX_AGE_HOURS) || 12,
  sessionsDir: process.env.SESSIONS_DIR || require('path').join(__dirname, '..', 'data', 'sessions'),

  // Database
  db: {
    user: process.env.DB_USER || '',
    password: process.env.DB_PASSWORD || '',
    server: process.env.DB_SERVER || 'localhost',
    database: process.env.DB_NAME || '',
    port: process.env.DB_PORT ? Number(process.env.DB_PORT) : undefined,
    instanceName: process.env.DB_INSTANCE || undefined,
    trustServerCertificate: process.env.DB_TRUST_CERT !== 'false',
    encrypt: process.env.DB_ENCRYPT === 'true',
  },

  /* ── Where an account comes from ──────────────────────────────────────
     'sql'   — the SQL Server login IS the account. No local passwords.
     'local' — data/users.json only. Used by the sample server, which has no
               database to authenticate against.
     'both'  — (default) try SQL Server first, fall back to users.json.

     'both' is the default because it is the only value that cannot lock
     anyone out: a deployment with a database gets one credential for
     everything, and the accounts that already exist in users.json keep
     working until they are retired. */
  AUTH_MODE: (process.env.AUTH_MODE || 'both').toLowerCase(),

  /* Sign-in tries to open a real connection to check the credential, so the
     usual 15s connect timeout would make a failed sign-in feel broken.
     Shorter here, and only here — queries keep the full timeout. */
  loginProbeTimeoutMs: Number(process.env.LOGIN_PROBE_TIMEOUT_MS) || 8000,

  usersFile: process.env.USERS_FILE || require('path').join(__dirname, '..', 'data', 'users.json'),
  uploadsDir: process.env.UPLOADS_DIR || require('path').join(__dirname, '..', 'data', 'uploads'),
  workspaceFile: process.env.WORKSPACE_FILE || require('path').join(__dirname, '..', 'data', 'workspace.json'),
  reportsFile: process.env.REPORTS_FILE || require('path').join(__dirname, '..', 'data', 'reports.json'),
  userPoolIdleMinutes: parseInt(process.env.USER_POOL_IDLE_MINUTES || '30', 10),
  workspacesFile: process.env.WORKSPACES_FILE || require('path').join(__dirname, '..', 'data', 'workspaces.json'),
  metadataFile: process.env.METADATA_FILE || require('path').join(__dirname, '..', 'data', 'metadata.json'),

  // Python compute sidecar (see pyservice/) — optional. The app works fully
  // without it; it just means large joins/pivots run in the browser instead.
  pyserviceUrl: process.env.PYSERVICE_URL || 'http://localhost:8001',
  internalSidecarSecret: process.env.INTERNAL_SIDECAR_SECRET || null,
};

// ── Fail loudly at startup instead of at the first request ─────────────────
function validate() {
  const problems = [];

  if (!env.SESSION_SECRET) {
    problems.push(
      'SESSION_SECRET is not set. Sessions would be signed with a made-up ' +
      'value that changes on every restart, logging everyone out each time ' +
      'you redeploy. Generate one with:\n' +
      "      node -e \"console.log(require('crypto').randomBytes(32).toString('hex'))\"\n" +
      '      and put it in your .env as SESSION_SECRET=...'
    );
  }

  if (!env.db.database) {
    problems.push('DB_NAME is not set. Copy .env.example to .env and fill in your database settings.');
  }

  if (!['sql', 'local', 'both'].includes(env.AUTH_MODE)) {
    problems.push(`AUTH_MODE is "${env.AUTH_MODE}". It must be sql, local or both.`);
  }

  if (env.AUTH_MODE === 'sql' && !env.db.database) {
    problems.push(
      'AUTH_MODE=sql means SQL Server is the only account store, but DB_NAME ' +
      'is not set, so nobody could sign in. Set DB_NAME, or use AUTH_MODE=both.'
    );
  }

  if (env.db.instanceName && env.db.port) {
    problems.push('DB_INSTANCE and DB_PORT are both set — use one or the other.');
  }

  return problems;
}

module.exports = { env, validate };
