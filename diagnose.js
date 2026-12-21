/* ===========================================================================
   DIAGNOSE — why isn't http://localhost:3000 working?

   Put this file in the SAME folder as server.js, then run:

       node diagnose.js

   Uses only built-in Node modules, so it works even if npm install failed.
   =========================================================================== */

const fs = require('fs');
const path = require('path');
const net = require('net');
const http = require('http');
const { spawn } = require('child_process');

const problems = [];
const warnings = [];
const ok = [];

let serverNeedsMssql = false;
let sampleServer = null;
const here = process.cwd();
console.log('\n─────────────────────────────────────────────');
console.log(' Pivot Reporter — setup diagnostic');
console.log('─────────────────────────────────────────────');
console.log(' Folder :', here);
console.log(' Node   :', process.version);

const major = Number(process.version.slice(1).split('.')[0]);
if (major < 16) problems.push(`Node ${process.version} is too old. Install Node 18 or newer from nodejs.org.`);
else ok.push(`Node ${process.version}`);

// ── 1. Required files ──────────────────────────────────────────────────────
console.log('\n[1] Checking files...');
const listing = fs.readdirSync(here);

function findLike(name) {
  // Windows hides known extensions, so a file saved from a browser often ends
  // up as "server.js.txt" or "server (1).js" while LOOKING correct in Explorer.
  const base = name.replace(/\.[^.]+$/, '');
  return listing.filter(f => f !== name && f.toLowerCase().startsWith(base.toLowerCase()));
}

if (!fs.existsSync(path.join(here, 'server.js'))) {
  problems.push('server.js is NOT in this folder.');
  const near = findLike('server.js');
  if (near.length) problems.push(`  Found similar file(s): ${near.join(', ')} — rename to exactly "server.js".`);
  const parentHas = fs.existsSync(path.join(here, '..', 'server.js'));
  if (parentHas) problems.push('  server.js exists in the PARENT folder — you may be running from the wrong directory.');
} else {
  ok.push('server.js found');
  const src = fs.readFileSync(path.join(here, 'server.js'), 'utf8');
  if (!src.includes('express')) warnings.push('server.js does not mention express — is it really the right file?');
  if (src.includes("require('mssql')")) {
    serverNeedsMssql = true;
    if (src.includes('YOUR_PASSWORD_HERE')) {
      warnings.push('server.js still has the placeholder password. Fill in dbConfig, or use the sample-data server.');
    }
  }
}

if (fs.existsSync(path.join(here, 'server-sample-data.js'))) {
  ok.push('server-sample-data.js found (no-database version)');
  sampleServer = 'server-sample-data.js';
}

const publicDir = path.join(here, 'public');
if (!fs.existsSync(publicDir)) {
  problems.push('The "public" folder is missing. index.html and calc-engine.js must live inside it.');
} else {
  ok.push('public/ folder found');
  const pubListing = fs.readdirSync(publicDir);
  ['index.html', 'calc-engine.js'].forEach(f => {
    if (!pubListing.includes(f)) {
      problems.push(`public/${f} is missing.`);
      const near = pubListing.filter(x => x.toLowerCase().startsWith(f.replace(/\.[^.]+$/, '').toLowerCase()) && x !== f);
      if (near.length) problems.push(`  Found similar: ${near.join(', ')} — rename to exactly "${f}".`);
      if (listing.includes(f)) problems.push(`  "${f}" is in the project root — it needs to be inside public/.`);
    } else {
      ok.push(`public/${f} found`);
    }
  });

  const idx = path.join(publicDir, 'index.html');
  if (fs.existsSync(idx)) {
    const html = fs.readFileSync(idx, 'utf8');
    if (!html.includes('calc-engine.js')) warnings.push('public/index.html does not load calc-engine.js — it may be an older copy.');
    if (!html.includes('tableSelect')) warnings.push('public/index.html has no table selector — it may be an older copy.');
  }
}

// ── 2. Dependencies ────────────────────────────────────────────────────────
console.log('[2] Checking dependencies...');
const nm = path.join(here, 'node_modules');
if (!fs.existsSync(nm)) {
  problems.push('node_modules is missing. Run:  npm install express cors');
} else {
  if (serverNeedsMssql && !fs.existsSync(path.join(nm, 'mssql'))) {
    warnings.push('server.js uses SQL Server but the "mssql" package is not installed.');
    warnings.push('  Either run:  npm install mssql');
    warnings.push('  Or use the no-database version:  npm run start:sample');
  }
  ['express', 'cors'].forEach(dep => {
    if (!fs.existsSync(path.join(nm, dep))) problems.push(`Missing dependency "${dep}". Run:  npm install ${dep}`);
    else {
      let v = '';
      try { v = ' v' + JSON.parse(fs.readFileSync(path.join(nm, dep, 'package.json'), 'utf8')).version; } catch (e) {}
      ok.push(`${dep}${v}`);
    }
  });
}

const pkgPath = path.join(here, 'package.json');
if (!fs.existsSync(pkgPath)) {
  warnings.push('No package.json — "npm start" will not work. Use:  node server.js');
} else {
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    if (!pkg.scripts || !pkg.scripts.start) warnings.push('package.json has no "start" script. Use:  node server.js');
    else ok.push('npm start script present');
  } catch (e) {
    problems.push('package.json is not valid JSON: ' + e.message);
  }
}

// ── 3. Port 3000 ───────────────────────────────────────────────────────────
console.log('[3] Checking port 3000...');

function checkPort() {
  return new Promise(resolve => {
    const srv = net.createServer();
    srv.once('error', err => resolve(err.code === 'EADDRINUSE' ? 'in-use' : 'error:' + err.code));
    srv.once('listening', () => srv.close(() => resolve('free')));
    srv.listen(3000, '127.0.0.1');
  });
}

function probe() {
  return new Promise(resolve => {
    const req = http.get({ host: 'localhost', port: 3000, path: '/api/tables', timeout: 3000 }, res => {
      let b = ''; res.on('data', c => b += c);
      res.on('end', () => resolve({ status: res.statusCode, body: b.slice(0, 300) }));
    });
    req.on('error', e => resolve({ error: e.code || e.message }));
    req.on('timeout', () => { req.destroy(); resolve({ error: 'TIMEOUT' }); });
  });
}

(async () => {
  const portState = await checkPort();

  if (portState === 'in-use') {
    const res = await probe();
    if (res.status === 200 && res.body.includes('tables')) {
      ok.push('Port 3000 is serving the app correctly RIGHT NOW');
      console.log('\n    A working server is already running. If your browser still shows nothing:');
      console.log('      • Close the tab completely and open a NEW one at http://localhost:3000');
      console.log('      • Try a different browser, or an incognito window');
      console.log('      • Check any VPN / proxy / antivirus web-shield');
    } else if (res.status) {
      problems.push(`Something IS on port 3000 but it is not this app (HTTP ${res.status}). Stop it, or change the port in server.js.`);
    } else {
      problems.push(`Port 3000 is occupied by another program (${res.error}). Close it, or change the port in server.js.`);
      console.log('\n    To find and stop it on Windows:');
      console.log('      netstat -ano | findstr :3000');
      console.log('      taskkill /PID <the number in the last column> /F');
    }
  } else if (portState === 'free') {
    ok.push('Port 3000 is free');
  } else {
    warnings.push('Could not test port 3000: ' + portState);
  }

  // ── 4. Try actually starting it ──────────────────────────────────────────
  if (!problems.length && portState === 'free') {
    // If server.js needs mssql and it isn't installed, testing it would only
    // produce a MODULE_NOT_FOUND wall of text. Test the sample server instead —
    // that still proves the front end and Node setup are sound.
    const mssqlMissing = serverNeedsMssql && !fs.existsSync(path.join(nm, 'mssql'));
    const target = (mssqlMissing && sampleServer) ? sampleServer : 'server.js';
    console.log(`[4] Starting ${target} to test it...`);
    if (target !== 'server.js') console.log('    (server.js needs mssql, which is not installed — testing the sample-data server)');
    const child = spawn(process.execPath, [target], { cwd: here });
    let out = '';
    child.stdout.on('data', d => out += d);
    child.stderr.on('data', d => out += d);

    await new Promise(r => setTimeout(r, 2500));
    const res = await probe();
    child.kill();

    if (res.status === 200) {
      ok.push(target + ' starts and answers requests correctly');
    } else {
      problems.push(target + ' started but did not answer. Output was:\n' + (out.trim() || '(no output)').split('\n').slice(0, 6).join('\n'));
    }
  } else if (portState !== 'free') {
    console.log('[4] Skipped starting server.js (port already in use)');
  } else {
    console.log('[4] Skipped starting server.js (fix the problems above first)');
  }

  // ── Report ───────────────────────────────────────────────────────────────
  console.log('\n─────────────────────────────────────────────');
  console.log(' RESULT');
  console.log('─────────────────────────────────────────────');
  ok.forEach(o => console.log('  OK       ' + o));
  warnings.forEach(w => console.log('  WARNING  ' + w));
  problems.forEach(p => console.log('  PROBLEM  ' + p));

  if (!problems.length && !warnings.length) {
    console.log('\n  Everything checks out. Start it with:  node server.js');
    console.log('  Then open http://localhost:3000 in a NEW browser tab.\n');
  } else if (!problems.length) {
    console.log('\n  No blocking problems. Start it with:  node server.js\n');
  } else {
    console.log('\n  Fix the PROBLEM lines above, then run this again.\n');
  }
})();
