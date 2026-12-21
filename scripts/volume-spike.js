/* ===========================================================================
   scripts/volume-spike.js — where does the current architecture break?

   Production is hedge fund data from the 1980s onward. The app currently
   ships WHOLE TABLES to the browser and does the pivot, transform and model
   work there. This measures the real cost of that at increasing scale so
   the decision to change it (or not) rests on numbers.

   Deliberately runs the ACTUAL shipped pivot code, pulled out of
   public/js/pivot-builder.js rather than reimplemented here — a spike that
   measures a convenient copy of the algorithm tells you nothing about the
   algorithm you ship.
   =========================================================================== */

const fs = require('fs');
const v8 = require('v8');

// ── Pull the real pivot internals out of the shipped file ────────────────
const src = fs.readFileSync(__dirname + '/../public/js/pivot-builder.js', 'utf8');
function extract(name) {
  const re = new RegExp(`function ${name}\\s*\\([^)]*\\)\\s*\\{`);
  const m = src.match(re);
  if (!m) throw new Error(`Could not find ${name} in pivot-builder.js`);
  let i = m.index + m[0].length, depth = 1;
  while (i < src.length && depth > 0) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') depth--;
    i++;
  }
  return src.slice(m.index, i);
}
const PIVOT_KEY_SEP = '\u0001';
eval(extract('pivotKeyOfRow'));
eval(extract('pivotKeyOfCombo'));
eval(extract('buildPivotIndex'));
eval(extract('getUniqueCombos'));
eval(extract('computeValue'));

// ── Hedge-fund-shaped synthetic data ─────────────────────────────────────
// Shape matters: wide rows with dates and strings serialize very differently
// from three numeric columns, and the real tables are wide.
const STRATEGIES = ['Global Macro', 'Long/Short Equity', 'Event Driven', 'Credit', 'Quantitative', 'Multi-Strategy'];
const MANAGERS = ['A. Kaur', 'B. Silva', 'C. Okafor', 'D. Chen', 'E. Rossi', 'F. Haddad'];
const SECTORS = ['Financials', 'Technology', 'Energy', 'Healthcare', 'Industrials', 'Utilities'];

function makeRows(n) {
  const rows = new Array(n);
  for (let i = 0; i < n; i++) {
    const year = 1980 + (i % 46);
    const month = (i % 12) + 1;
    rows[i] = {
      FundID: 'HF-' + String(i % 400).padStart(4, '0'),
      FundName: 'Fund ' + (i % 400),
      Strategy: STRATEGIES[i % STRATEGIES.length],
      Manager: MANAGERS[i % MANAGERS.length],
      Sector: SECTORS[i % SECTORS.length],
      Date: `${year}-${String(month).padStart(2, '0')}-01`,
      Year: year,
      Quarter: 'Q' + (Math.floor((month - 1) / 3) + 1),
      NAV: Math.round((100 + Math.sin(i) * 40) * 100) / 100,
      AUM: Math.round(1e8 + Math.cos(i) * 5e7),
      MonthlyReturnPct: Math.round(Math.sin(i * 1.7) * 800) / 100,
      BenchmarkReturnPct: Math.round(Math.cos(i * 1.3) * 600) / 100,
      ManagementFeeAccrued: Math.round(Math.abs(Math.sin(i)) * 250000),
    };
  }
  return rows;
}

const ms = t => `${t.toFixed(0)} ms`;
const mb = b => `${(b / 1024 / 1024).toFixed(1)} MB`;
const time = fn => { const t = process.hrtime.bigint(); const r = fn(); return [Number(process.hrtime.bigint() - t) / 1e6, r]; };

// Rough retained size of the row array once parsed into JS objects. This is
// the number that decides whether a browser tab survives, and it is always
// far larger than the wire payload.
function heapCost(fn) {
  global.gc && global.gc();
  const before = v8.getHeapStatistics().used_heap_size;
  const result = fn();
  global.gc && global.gc();
  const after = v8.getHeapStatistics().used_heap_size;
  return [after - before, result];
}

console.log('Row shape: 13 columns (5 text, 2 date-ish, 6 numeric) — modelled on FundPerformance\n');
console.log('rows      | JSON wire | server stringify | browser parse | heap retained | pivot (6x46) | verdict');
console.log('----------|-----------|------------------|---------------|---------------|--------------|--------');

const SCALES = [10_000, 100_000, 500_000, 1_000_000, 2_000_000];
const findings = [];

for (const n of SCALES) {
  let rows;
  try {
    rows = makeRows(n);
  } catch (e) {
    console.log(`${String(n).padEnd(9)} | *** could not even allocate the rows: ${e.message}`);
    findings.push({ n, fatal: 'allocation' });
    break;
  }

  const [stringifyMs, json] = time(() => JSON.stringify(rows));
  const wireBytes = Buffer.byteLength(json);
  const [parseMs] = time(() => JSON.parse(json));
  const [heapBytes] = heapCost(() => JSON.parse(json));

  // The realistic worst-case pivot: Strategy x Year, which is exactly the
  // kind of thing someone builds first on this data.
  let pivotMs = null;
  try {
    [pivotMs] = time(() => {
      const idx = buildPivotIndex(rows, ['Strategy'], ['Year']);
      const rowCombos = getUniqueCombos(rows, ['Strategy']);
      const colCombos = getUniqueCombos(rows, ['Year']);
      let cells = 0;
      rowCombos.forEach(rc => {
        const byCol = idx.cellRows.get(pivotKeyOfCombo(rc)) || new Map();
        colCombos.forEach(cc => {
          const subset = byCol.get(pivotKeyOfCombo(cc)) || [];
          computeValue(subset.map(r => r.AUM), 'sum', null);
          cells++;
        });
      });
      return cells;
    });
  } catch (e) {
    pivotMs = NaN;
  }

  const total = stringifyMs + parseMs + pivotMs;
  const verdict = total < 1000 ? 'fine'
    : total < 3000 ? 'sluggish'
    : total < 10000 ? 'painful'
    : 'unusable';

  console.log(
    `${String(n).padEnd(9)} | ${mb(wireBytes).padEnd(9)} | ${ms(stringifyMs).padEnd(16)} | ${ms(parseMs).padEnd(13)} | ${mb(heapBytes).padEnd(13)} | ${ms(pivotMs).padEnd(12)} | ${verdict}`
  );
  findings.push({ n, wireBytes, stringifyMs, parseMs, heapBytes, pivotMs, total, verdict });
  rows = null;
}

// ── What server-side aggregation would replace this with ─────────────────
console.log('\n── The alternative: aggregate in SQL, ship only the result ──');
const rows1m = makeRows(1_000_000);
const strategies = new Set(rows1m.map(r => r.Strategy)).size;
const years = new Set(rows1m.map(r => r.Year)).size;
const resultCells = strategies * years;
const aggregatedPayload = JSON.stringify(
  Array.from({ length: resultCells }, (_, i) => ({ Strategy: STRATEGIES[i % 6], Year: 1980 + (i % 46), AUM: 1234567 }))
);
console.log(`Same Strategy x Year pivot over 1,000,000 rows:`);
console.log(`  today  — ship all rows to the browser : ${mb(Buffer.byteLength(JSON.stringify(rows1m)))}`);
console.log(`  instead— ship the aggregated result   : ${mb(Buffer.byteLength(aggregatedPayload))}  (${resultCells} cells)`);
const ratio = Buffer.byteLength(JSON.stringify(rows1m)) / Buffer.byteLength(aggregatedPayload);
console.log(`  reduction: ~${ratio.toFixed(0)}x less data over the wire\n`);

// ── Verdict ──────────────────────────────────────────────────────────────
const lastGood = [...findings].reverse().find(f => f.verdict === 'fine');
const firstBad = findings.find(f => f.verdict === 'painful' || f.verdict === 'unusable');
console.log('── Verdict ──');
if (lastGood) console.log(`Comfortable up to about ${lastGood.n.toLocaleString()} rows.`);
if (firstBad) console.log(`Degrades badly from about ${firstBad.n.toLocaleString()} rows (${firstBad.verdict}).`);
console.log('Note: these are Node numbers on a warm server. A browser tab is slower,');
console.log('holds the DOM as well, and will hit its heap ceiling sooner.');
