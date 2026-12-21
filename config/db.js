/* ===========================================================================
   config/db.js — SQL Server connection pool.
   =========================================================================== */

const sql = require('mssql');
const { env } = require('./env');

const dbConfig = {
  user: env.db.user,
  password: env.db.password,
  server: env.db.server,
  database: env.db.database,
  port: env.db.port,
  options: {
    instanceName: env.db.instanceName,
    trustServerCertificate: env.db.trustServerCertificate,
    encrypt: env.db.encrypt,
  },
};

// Same class of mistake this app used to silently swallow: a lost backslash
// in a named instance turns into a hostname that never existed, and the
// resulting DNS failure gives no hint about what actually went wrong.
function checkConfig() {
  const problems = [];
  const srv = String(dbConfig.server || '');

  const mangled = /^(.+?)(SQLEXPRESS|MSSQLSERVER|SQLSERVER)$/i.exec(srv);
  if (mangled && !srv.includes('\\')) {
    problems.push(
      `DB_SERVER: '${srv}' looks like a lost backslash. In an env file you ` +
      `don't need to escape it — set DB_SERVER=${mangled[1]}\\${mangled[2]} directly, ` +
      `or use DB_INSTANCE=${mangled[2]} with DB_SERVER=${mangled[1]}.`
    );
  }
  if (dbConfig.options.instanceName && dbConfig.port) {
    problems.push('DB_INSTANCE and DB_PORT are both set — remove one.');
  }
  return problems;
}

let poolPromise = null;
function getPool() {
  poolPromise = poolPromise || sql.connect(dbConfig);
  return poolPromise;
}

// Lets an admin force a reconnect (e.g. after fixing credentials) without
// restarting the whole process.
function resetPool() {
  poolPromise = null;
}

module.exports = { dbConfig, checkConfig, getPool, resetPool, sql };
