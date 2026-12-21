/* ===========================================================================
   TEST-DB — find out exactly why the SQL Server connection times out

   Put this next to server.js and run:

       node test-db.js

   It works from the outside in: first plain networking, then the SQL Server
   Browser service, then a real login. Whichever step fails first is your
   actual problem — everything after it is noise.
   =========================================================================== */

const dgram = require('dgram');
const net = require('net');

// ── EDIT THESE TO MATCH server.js ──────────────────────────────────────────
const USER = 'pivotapp';
const PASSWORD = '949449';
const DATABASE = 'HedgeFundDemo';
const HOST = 'localhost';
const INSTANCE = 'SQLEXPRESS';   // set to '' if you installed a default instance
// ───────────────────────────────────────────────────────────────────────────

const line = () => console.log('─'.repeat(60));

// Step 1: ask the SQL Server Browser service what instances exist.
// This is the single most useful test. The Browser listens on UDP 1434 and
// replies with every instance and the TCP port it's actually listening on.
// If this answers, named-instance connections can work. If it doesn't, they
// can't -- regardless of how correct your connection string is.
function askBrowser() {
  return new Promise(resolve => {
    const sock = dgram.createSocket('udp4');
    let done = false;
    const finish = (result) => { if (done) return; done = true; try { sock.close(); } catch (e) {} resolve(result); };

    sock.on('message', msg => {
      // Reply: 0x05, 2-byte length, then a semicolon-delimited string
      const text = msg.slice(3).toString('utf8');
      const instances = text.split(';;').filter(Boolean).map(chunk => {
        const parts = chunk.split(';');
        const kv = {};
        for (let i = 0; i < parts.length - 1; i += 2) kv[parts[i]] = parts[i + 1];
        return kv;
      });
      finish({ ok: true, instances });
    });
    sock.on('error', e => finish({ ok: false, reason: e.code || e.message }));
    sock.send(Buffer.from([0x02]), 1434, HOST, err => { if (err) finish({ ok: false, reason: err.code || err.message }); });
    setTimeout(() => finish({ ok: false, reason: 'no reply within 3s' }), 3000);
  });
}

function tcpTest(port, host = HOST) {
  return new Promise(resolve => {
    const sock = new net.Socket();
    let done = false;
    const finish = r => { if (done) return; done = true; sock.destroy(); resolve(r); };
    sock.setTimeout(3000);
    sock.once('connect', () => finish({ ok: true }));
    sock.once('timeout', () => finish({ ok: false, reason: 'timed out (usually a firewall, or nothing listening)' }));
    sock.once('error', e => finish({ ok: false, reason: e.code === 'ECONNREFUSED' ? 'connection refused (nothing listening on this port)' : (e.code || e.message) }));
    sock.connect(port, host);
  });
}

async function tryLogin(label, config) {
  let sql;
  try { sql = require('mssql'); }
  catch (e) { return { skipped: true, reason: 'mssql is not installed here' }; }
  try {
    const pool = new sql.ConnectionPool({ ...config, connectionTimeout: 8000, requestTimeout: 8000 });
    await pool.connect();
    const r = await pool.request().query('SELECT @@VERSION AS v, DB_NAME() AS db');
    await pool.close();
    return { ok: true, version: String(r.recordset[0].v).split('\n')[0].trim(), db: r.recordset[0].db };
  } catch (e) {
    return { ok: false, reason: e.message };
  }
}

(async () => {
  console.log('');
  line();
  console.log(' SQL Server connection diagnostic');
  line();
  console.log(` Host     : ${HOST}`);
  console.log(` Instance : ${INSTANCE || '(default instance)'}`);
  console.log(` Database : ${DATABASE}`);
  console.log(` Login    : ${USER}`);
  console.log('');

  // ── 1. Browser service ───────────────────────────────────────────────────
  console.log('[1] Asking the SQL Server Browser service (UDP 1434)...');
  const browser = await askBrowser();
  let discoveredPort = null;

  if (browser.ok && browser.instances.length) {
    console.log(`    Browser replied. Instances on this machine:`);
    browser.instances.forEach(i => {
      console.log(`      • ${i.InstanceName || '(unnamed)'}  version ${i.Version || '?'}  tcp port ${i.tcp || 'NOT ENABLED'}`);
      if (INSTANCE && i.InstanceName && i.InstanceName.toUpperCase() === INSTANCE.toUpperCase() && i.tcp) {
        discoveredPort = Number(i.tcp);
      }
    });
    const names = browser.instances.map(i => i.InstanceName).filter(Boolean);
    if (INSTANCE && !names.some(n => n.toUpperCase() === INSTANCE.toUpperCase())) {
      console.log(`\n    >>> "${INSTANCE}" is NOT in that list. Your instance is actually named: ${names.join(', ') || '(none)'}`);
      console.log(`    >>> Fix: change server.js to use the real name above.`);
    }
    if (INSTANCE && !discoveredPort) {
      const match = browser.instances.find(i => (i.InstanceName || '').toUpperCase() === INSTANCE.toUpperCase());
      if (match && !match.tcp) {
        console.log(`\n    >>> "${INSTANCE}" exists but has NO TCP PORT — TCP/IP is disabled for it.`);
        console.log(`    >>> This alone will cause the exact timeout you are seeing.`);
      }
    }
  } else {
    console.log(`    No reply (${browser.reason}).`);
    console.log('');
    console.log('    The SQL Server Browser service is not running or is blocked.');
    console.log('    A named instance like ' + HOST + '\\' + (INSTANCE || 'X') + ' CANNOT be resolved without it,');
    console.log('    which produces exactly the timeout you are getting.');
    console.log('');
    console.log('    Fix (Windows):');
    console.log('      1. Press Win+R, type  services.msc  , Enter');
    console.log('      2. Find "SQL Server Browser"');
    console.log('      3. Right-click > Properties > Startup type: Automatic > Apply');
    console.log('      4. Right-click > Start');
  }

  // ── 2. Raw TCP ───────────────────────────────────────────────────────────
  console.log('\n[2] Testing raw TCP...');
  const p1433 = await tcpTest(1433);
  console.log(`    port 1433 (default instance) : ${p1433.ok ? 'OPEN' : 'closed — ' + p1433.reason}`);
  if (discoveredPort) {
    const pd = await tcpTest(discoveredPort);
    console.log(`    port ${discoveredPort} (${INSTANCE})       : ${pd.ok ? 'OPEN' : 'closed — ' + pd.reason}`);
  }

  // ── 3. Real logins ───────────────────────────────────────────────────────
  console.log('\n[3] Trying to actually log in...');
  const base = { user: USER, password: PASSWORD, database: DATABASE, options: { trustServerCertificate: true, encrypt: false } };

  const attempts = [];
  if (INSTANCE) attempts.push(['named instance via Browser', { ...base, server: HOST, options: { ...base.options, instanceName: INSTANCE } }]);
  if (discoveredPort) attempts.push([`fixed port ${discoveredPort}`, { ...base, server: HOST, port: discoveredPort }]);
  attempts.push(['port 1433', { ...base, server: HOST, port: 1433 }]);

  let winner = null;
  for (const [label, cfg] of attempts) {
    const r = await tryLogin(label, cfg);
    if (r.skipped) { console.log(`    ${label.padEnd(28)} skipped (${r.reason})`); continue; }
    if (r.ok) {
      console.log(`    ${label.padEnd(28)} SUCCESS — connected to database "${r.db}"`);
      console.log(`         ${r.version}`);
      if (!winner) winner = { label, cfg };
    } else {
      console.log(`    ${label.padEnd(28)} failed — ${r.reason.split('\n')[0].slice(0, 90)}`);
    }
  }

  // ── Verdict ──────────────────────────────────────────────────────────────
  console.log('');
  line();
  console.log(' VERDICT');
  line();

  if (winner) {
    const c = winner.cfg;
    console.log(` Working configuration: ${winner.label}`);
    console.log('\n Paste this into server.js, replacing dbConfig:\n');
    console.log('const dbConfig = {');
    console.log(`  user: '${USER}',`);
    console.log(`  password: '${PASSWORD}',`);
    console.log(`  server: '${c.server}',`);
    if (c.port) console.log(`  port: ${c.port},`);
    console.log(`  database: '${DATABASE}',`);
    console.log('  options: {');
    if (c.options.instanceName) console.log(`    instanceName: '${c.options.instanceName}',`);
    console.log('    trustServerCertificate: true,');
    console.log('    encrypt: false');
    console.log('  }');
    console.log('};');
    if (c.port) {
      console.log('\n A fixed port is the more reliable option — it does not depend on');
      console.log(' the SQL Server Browser service being up.');
    }
  } else {
    console.log(' Nothing connected. Work through these in order:\n');
    console.log(' 1. TCP/IP is disabled by default on SQL Server Express. Enable it:');
    console.log('      Start > "SQL Server 2022 Configuration Manager"');
    console.log('      > SQL Server Network Configuration');
    console.log(`      > Protocols for ${INSTANCE || 'MSSQLSERVER'}`);
    console.log('      > right-click TCP/IP > Enable');
    console.log('      Then: SQL Server Services > right-click your instance > Restart');
    console.log('');
    console.log(' 2. Start the SQL Server Browser service (services.msc), set it to Automatic.');
    console.log('');
    console.log(' 3. Confirm SQL logins are allowed:');
    console.log('      SSMS > right-click the server > Properties > Security');
    console.log('      > "SQL Server and Windows Authentication mode" > OK > RESTART the service');
    console.log('      (the restart is required — changing the setting alone does nothing)');
    console.log('');
    console.log(' 4. Simplest alternative: give the instance a fixed port.');
    console.log('      Configuration Manager > Protocols > TCP/IP > Properties > IP Addresses tab');
    console.log('      > scroll to IPAll > clear "TCP Dynamic Ports" > set "TCP Port" to 1433');
    console.log('      > OK > restart the SQL Server service');
    console.log('      Then use  server: \'localhost\', port: 1433  with no instanceName.');
  }
  console.log('');
})();
