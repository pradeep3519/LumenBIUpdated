/* ===========================================================================
   scripts/test-encoding.js — every tracked text file is valid UTF-8.

   Two files had a single Windows-1252 byte each (an em dash in boot.js, a
   bullet in server-sample-data.js), almost certainly from a paste on
   Windows. The page is served as UTF-8, so users saw "�" in a warning
   toast, and the sample server's start-up log showed it too. Cheap to check,
   easy to reintroduce, so it is checked.

   Run:  node scripts/test-encoding.js
   =========================================================================== */

const { execFileSync } = require('child_process');
const fs = require('fs');

const TEXT = /\.(js|mjs|cjs|html|css|md|json|sql|py|txt|yml|yaml)$/i;
const files = execFileSync('git', ['ls-files'], { encoding: 'utf8' }).split('\n').filter(f => TEXT.test(f));
const decoder = new TextDecoder('utf-8', { fatal: true });

const bad = [];
for (const f of files) {
  if (!fs.existsSync(f)) continue;
  const buf = fs.readFileSync(f);
  try { decoder.decode(buf); }
  catch (e) {
    // Find the first offending byte and report its line, for a quick fix.
    let line = 1;
    for (let i = 0; i < buf.length; i++) {
      if (buf[i] === 10) line++;
      const b = buf[i];
      const len = b < 0x80 ? 1 : (b & 0xe0) === 0xc0 ? 2 : (b & 0xf0) === 0xe0 ? 3 : (b & 0xf8) === 0xf0 ? 4 : 0;
      if (!len) { bad.push(`${f}:${line} byte 0x${b.toString(16)}`); break; }
      let ok = true;
      for (let k = 1; k < len; k++) if ((buf[i + k] & 0xc0) !== 0x80) ok = false;
      if (!ok) { bad.push(`${f}:${line} byte 0x${b.toString(16)}`); break; }
      i += len - 1;
    }
  }
}

if (bad.length) {
  console.log('*** FAIL ***  files that are not valid UTF-8:');
  bad.forEach(b => console.log('    ' + b));
  process.exit(1);
}
console.log(`PASS  ${files.length} tracked text files are valid UTF-8`);
