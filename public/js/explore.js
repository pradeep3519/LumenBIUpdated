// ── Explore ───────────────────────────────────────────────────────────────
// Guided analysis: pick a measure, a dimension and a period, and read the
// answer. No canvas, no field wells, no formatting pane.
//
// Correctness rule this screen follows: every number on it goes through
// cellValueFor() — the same function the Pivot Builder, the Report canvas
// and the Matrix visual use. Explore therefore cannot disagree with a report
// built on the same fields, which is the whole point of having it.
//
// What changed (Oct 2026), and why:
//   • Ask data used to ignore the question. It printed the same paragraph
//     with the question pasted in front of it. Now the question is parsed
//     against this table's own columns and values — measure, dimension,
//     members, period, aggregation, and what kind of answer is wanted — and
//     the WHOLE PAGE is re-pointed at it. What it understood is shown as
//     chips, so a misreading is visible and one click to undo.
//   • Nothing on the page was clickable. Bars, contributor rows, trend points
//     and the suggested dimensions now filter or drill, and every active
//     filter shows as a removable chip.
//   • Summing everything was wrong for half the columns. 12 months of NAV
//     added together is not a NAV, and twelve monthly AUM snapshots added
//     together is twelve times the AUM. Each measure now has an aggregation —
//     Sum, Average or Latest (the most recent period's value) — defaulted from
//     what the column is, and switchable.
//   • "Save as report" added a page object that was never attached to the
//     report, so nothing happened. It now builds a NEW report (never
//     overwriting the one that was open) with the same filters and period,
//     so the report shows the same numbers Explore did.

let exploreMode = 'trend';
let exploreMeasure = null;
let exploreDimension = null;
let explorePeriod = 'last12';           // 'last12' | 'ytd' | 'lastq' | 'all' | 'custom' | 'lastN:6' | 'year:2025' | 'month:2026-03'
let exploreCustomRange = null;
let exploreAggMode = null;              // null = default for the measure; else 'sum' | 'avg' | 'latest' | 'count'
let exploreFilters = [];                // [{ field, value }] — equality, AND across fields, OR within one field
let exploreTopN = null;                 // { n, dir: 'top'|'bottom' } from a question
let exploreLastAsk = null;              // { q, interp } — the question the page is currently answering
let exploreTrendChart = null, exploreBreakChart = null, exploreAskChart = null;
let exploreLastCalc = '';

const EXPLORE_PERIODS = [
  { id: 'last12', label: 'Last 12 months', months: 12 },
  { id: 'ytd', label: 'Year to date', months: null },
  { id: 'lastq', label: 'Last quarter', months: 3 },
  { id: 'all', label: 'All time', months: null },
  { id: 'custom', label: 'Custom range', months: null },
];
const EXPLORE_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// ── Field discovery ──────────────────────────────────────────────────────
// Years, months and ids are stored as numbers but nobody averages them, so
// they are not offered as measures (lmAskFieldCandidates, home.js, the same
// rule Home and Overview use). Years and months are offered as dimensions
// instead, where they make sense. A table with no other number keeps the
// full list, so the screen is never left with nothing to pick.
const exploreFields = () => (typeof fields !== 'undefined' && fields ? fields : {});
const exploreTimeish = c => /^(year|month|day|quarter|week|yearmonth|monthnum|period)$/i.test(String(c).replace(/[\s_]/g, ''));
const exploreMeasures = () => {
  const all = exploreFields().numeric || [];
  if (typeof lmAskFieldCandidates !== 'function') return all;
  const kept = lmAskFieldCandidates(all, []).nums;
  return kept.length ? kept : all;
};
const exploreDimensions = () => {
  const f = exploreFields();
  const dims = f.dimensions || [];
  const moved = exploreMeasures().length < (f.numeric || []).length
    ? (f.numeric || []).filter(c => exploreTimeish(c) && !dims.includes(c)) : [];
  return dims.concat(moved);
};
const exploreBaseRows = () => (typeof rawData !== 'undefined' && rawData ? rawData : []);

// A date column is one whose values are written in a recognisable date
// format — detected, not declared, because a customer's warehouse and the
// sample tables will not agree on a naming convention.
//
// This deliberately does NOT use `new Date(v)` as the test. V8's fallback
// date parser is extremely lenient: `new Date("HF-001")` returns 1 January
// 2001, so a fund-code column was being detected as the date axis and the
// whole trend was plotted against invented years. Only these shapes count.
const EXPLORE_DATE_PATTERNS = [
  /^\d{4}-\d{1,2}(-\d{1,2})?([T ]|$)/,          // 2026-01-04, 2026-01
  /^\d{4}\/\d{1,2}\/\d{1,2}/,                   // 2026/01/04
  /^\d{1,2}\/\d{1,2}\/\d{4}/,                   // 04/01/2026
  /^\d{1,2}[ -][A-Za-z]{3,9}[ -]\d{4}/,         // 4 Jan 2026
  /^[A-Za-z]{3,9} \d{1,2},? \d{4}/,             // Jan 4, 2026
];

function exploreLooksLikeDate(v) {
  if (v instanceof Date) return !isNaN(v.getTime());
  if (typeof v !== 'string') return false;               // never guess at a number
  return EXPLORE_DATE_PATTERNS.some(re => re.test(v.trim()));
}

let exploreDateColCache = { rows: null, col: null };
function exploreDateColumn() {
  const rows = exploreBaseRows();
  if (!rows.length) return null;
  if (exploreDateColCache.rows === rows) return exploreDateColCache.col;
  const cands = exploreDimensions().concat(Object.keys(rows[0]));
  const sample = rows.slice(0, 60);
  let found = null;
  for (const c of cands) {
    let hits = 0, seen = 0;
    for (const r of sample) {
      const v = r[c];
      if (v === null || v === undefined || v === '') continue;
      seen++;
      if (exploreLooksLikeDate(v)) hits++;
    }
    // Nearly every non-empty value has to be a date, not merely most of them.
    if (seen >= 5 && hits / seen >= 0.9) { found = c; break; }
  }
  exploreDateColCache = { rows, col: found };
  return found;
}

function exploreParseDate(v) {
  if (!exploreLooksLikeDate(v)) return null;
  // A bare 2026-03-01 is parsed as UTC midnight by the spec, which is the
  // previous evening west of Greenwich — and the previous MONTH on the 1st.
  // Building it from its parts keeps a monthly snapshot in its own month.
  const m = typeof v === 'string' && /^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?/.exec(v.trim());
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3] || 1));
  const d = v instanceof Date ? v : new Date(v);
  return isNaN(d.getTime()) ? null : d;
}

// Month index: a single integer per calendar month, so windows are simple
// integer ranges and "the month before" is just minus one.
const exploreMonthIdx = d => d.getFullYear() * 12 + d.getMonth();
const exploreIdxLabel = i => EXPLORE_MONTHS[((i % 12) + 12) % 12] + ' ' + Math.floor(i / 12);
const exploreIdxKey = i => Math.floor(i / 12) + '-' + String((i % 12) + 1).padStart(2, '0');

function exploreRowIdx(r, dateCol) {
  const d = exploreParseDate(r[dateCol]);
  return d ? exploreMonthIdx(d) : null;
}

// ── Aggregation ──────────────────────────────────────────────────────────
// What a column IS decides how it adds up. A rate, a price or a per-unit value
// averages; a balance carried month to month (AUM, market value) is read at
// the latest period, because adding twelve snapshots counts the same money
// twelve times; a flow (fees, trades, sales) sums.
function exploreDefaultAgg(m) {
  if (!m) return 'sum';
  if (/pct|percent|rate|ratio|return|yield|price|\bnav\b|^nav|score|margin|avg|average|volatility/i.test(m)) return 'avg';
  if (/aum|balance|outstanding|marketvalue|market_value|holding|position|headcount|inventory|equity|capital|currentvalue/i.test(m)
      && exploreDateColumn()) return 'latest';
  return 'sum';
}
const exploreEffAgg = () => {
  const a = exploreAggMode || exploreDefaultAgg(exploreMeasure);
  return a === 'latest' && !exploreDateColumn() ? 'sum' : a;
};
const EXPLORE_AGG_LABEL = { sum: 'Total', avg: 'Average', latest: 'Latest', count: 'Count of' };

// Everything numeric on this screen funnels through here.
function exploreAgg(rows, agg) {
  if (!exploreMeasure || typeof cellValueFor !== 'function') return 0;
  const a = agg || exploreEffAgg();
  let use = rows;
  // The same rule the Report's "Latest" uses (pivot-builder.js), so an
  // answer opened as a report shows the same numbers.
  if (a === 'latest') use = latestPeriodRows(rows, exploreDateColumn());
  const spec = { name: exploreMeasure, agg: a === 'latest' ? 'sum' : a };
  const v = cellValueFor(spec, use, use.map(r => r[exploreMeasure]));
  return typeof v === 'number' ? v : Number(String(v).replace('%', '')) || 0;
}

// ── Row scoping ──────────────────────────────────────────────────────────
// Report-level filters, then this page's filters, then the period. The
// prior window is the immediately preceding one of the same length (the
// prior year for a calendar year), which is what every "vs prior" compares to.
function exploreApplyFilters(rows, skipField) {
  if (!exploreFilters.length) return rows;
  const byField = new Map();
  exploreFilters.forEach(f => {
    if (f.field === skipField) return;
    if (!byField.has(f.field)) byField.set(f.field, new Set());
    byField.get(f.field).add(String(f.value));
  });
  if (!byField.size) return rows;
  return rows.filter(r => [...byField].every(([field, vals]) => vals.has(String(r[field]))));
}

function exploreWindow() {
  const dc = exploreDateColumn();
  if (!dc) return null;
  let min = Infinity, max = -Infinity;
  exploreBaseRows().forEach(r => {
    const i = exploreRowIdx(r, dc);
    if (i === null) return;
    if (i < min) min = i;
    if (i > max) max = i;
  });
  if (!isFinite(max)) return null;

  let lo, hi = max, plo, phi;
  const p = explorePeriod;
  if (p === 'ytd') {
    lo = Math.floor(max / 12) * 12;
    plo = lo - 12; phi = max - 12;
  } else if (p === 'all') {
    lo = min; plo = phi = null;
  } else if (p === 'custom' && exploreCustomRange) {
    const d = exploreParseDate(exploreCustomRange.from);
    lo = d ? exploreMonthIdx(d) : max - 11;
  } else if (p.startsWith('year:')) {
    const y = Number(p.slice(5));
    lo = y * 12; hi = Math.min(max, y * 12 + 11);
    plo = lo - 12; phi = hi - 12;
  } else if (p.startsWith('month:')) {
    const [y, m] = p.slice(6).split('-').map(Number);
    lo = hi = y * 12 + (m - 1);
    plo = phi = lo - 1;
  } else {
    const n = p.startsWith('lastN:') ? Math.max(1, Number(p.slice(6)) || 12)
      : (EXPLORE_PERIODS.find(x => x.id === p) || EXPLORE_PERIODS[0]).months || 12;
    lo = max - n + 1;
  }
  if (plo === undefined) { const len = hi - lo + 1; plo = lo - len; phi = lo - 1; }
  return { dc, lo, hi, plo, phi, min, max };
}

function explorePeriodLabel() {
  const p = explorePeriod;
  const def = EXPLORE_PERIODS.find(x => x.id === p);
  if (def && p !== 'custom') return def.label;
  if (p.startsWith('lastN:')) return `Last ${p.slice(6)} months`;
  if (p.startsWith('year:')) return p.slice(5);
  if (p.startsWith('month:')) { const [y, m] = p.slice(6).split('-'); return EXPLORE_MONTHS[Number(m) - 1] + ' ' + y; }
  if (p === 'custom' && exploreCustomRange) return 'Since ' + exploreCustomRange.from;
  return 'Custom range';
}
const explorePeriodIsDefault = () => explorePeriod === 'last12';

function exploreRows(previous, skipField) {
  let rows = exploreBaseRows();
  if (typeof applyAllFilters === 'function') { try { rows = applyAllFilters(rows); } catch (e) { /* keep unfiltered */ } }
  rows = exploreApplyFilters(rows, skipField);
  const w = exploreWindow();
  if (!w) return previous ? [] : rows;
  const lo = previous ? w.plo : w.lo, hi = previous ? w.phi : w.hi;
  if (lo === null || lo === undefined) return [];
  return rows.filter(r => {
    const i = exploreRowIdx(r, w.dc);
    return i !== null && i >= lo && i <= hi;
  });
}

function exploreGroup(rows, dim) {
  const map = new Map();
  rows.forEach(r => {
    const k = r[dim] === null || r[dim] === undefined || r[dim] === '' ? '(blank)' : String(r[dim]);
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(r);
  });
  return [...map.entries()].map(([k, rs]) => ({ key: k, rows: rs, value: exploreAgg(rs) }));
}

function exploreMonthly(rows) {
  const dc = exploreDateColumn();
  if (!dc) return [];
  const map = new Map();
  rows.forEach(r => {
    const i = exploreRowIdx(r, dc);
    if (i === null) return;
    if (!map.has(i)) map.set(i, []);
    map.get(i).push(r);
  });
  return [...map.entries()].sort((a, b) => a[0] - b[0])
    .map(([i, rs]) => ({ idx: i, key: exploreIdxKey(i), rows: rs, value: exploreAgg(rs) }));
}

function exploreFmt(n) {
  if (!isFinite(n)) return '—';
  const pct = /pct|percent/i.test(exploreMeasure || '');
  const a = Math.abs(n);
  let s;
  if (a >= 1e9) s = (n / 1e9).toFixed(2) + 'B';
  else if (a >= 1e6) s = (n / 1e6).toFixed(2) + 'M';
  else if (a >= 1e4) s = (n / 1e3).toFixed(1) + 'k';
  else s = (Math.round(n * 100) / 100).toLocaleString(undefined, { maximumFractionDigits: 2 });
  return pct ? s + '%' : s;
}

// A change in a percentage column is stated in points: a return going from
// 0.86% to 0.70% "fell 18.4%" is true arithmetic and misleading reading.
function exploreMoveTxt(now, before) {
  if (/pct|percent|rate/i.test(exploreMeasure || '')) return Math.abs(now - before).toFixed(2) + ' pts';
  const d = exploreDelta(now, before);
  return d === null ? '—' : Math.abs(d).toFixed(1) + '%';
}
const exploreDelta = (now, before) => (before ? ((now - before) / Math.abs(before)) * 100 : null);
const exploreIsOn = (field, value) => exploreFilters.some(f => f.field === field && String(f.value) === String(value));

function exploreToggleFilter(field, value) {
  if (exploreIsOn(field, value)) exploreFilters = exploreFilters.filter(f => !(f.field === field && String(f.value) === String(value)));
  else exploreFilters.push({ field, value: String(value) });
  renderExplore();
}

// A change made by hand means the page is no longer answering the question
// that was typed, so the answer must stop claiming to.
function exploreManual(fn) {
  return (...args) => { exploreLastAsk = null; exploreTopN = null; fn(...args); };
}

// ── Defaults ─────────────────────────────────────────────────────────────
// Defaults matter more here than anywhere else in the app: Explore opens
// with a choice already made, and a bad one makes the whole screen look
// broken. Two rules, both about what a column IS rather than what it is
// called:
//   - a measure should be something worth summing. Year, IDs and codes are
//     stored as numbers but summing them is meaningless, so they go last.
//   - a dimension should have few enough members to read. A key column with
//     one value per row produces a bar chart of 540 identical bars.
function exploreDefaultMeasure(ms) {
  const rows = exploreBaseRows().slice(0, 200);
  const score = c => {
    let s = 0;
    if (/(^|_)(id|key|code|no|num)$/i.test(c) || /[a-z](Id|ID|Key|KEY|Code|CODE)$/.test(c)) s -= 100;
    if (/year|month|day|qtr|quarter|week/i.test(c)) s -= 80;
    if (/amount|value|total|sum|revenue|sales|aum|nav|price|cost|qty|quantity|fee|pnl|profit/i.test(c)) s += 40;
    // Integers spanning a narrow, calendar-like range are almost always keys.
    const vals = rows.map(r => Number(r[c])).filter(n => !isNaN(n));
    if (vals.length) {
      const distinct = new Set(vals).size;
      const allInt = vals.every(v => Number.isInteger(v));
      if (allInt && distinct <= 12) s -= 40;
      if (distinct === vals.length) s -= 30;
      if (!allInt) s += 15;
    }
    return s;
  };
  return [...ms].sort((a, b) => score(b) - score(a))[0] || null;
}

function exploreDefaultDimension(ds) {
  const rows = exploreBaseRows();
  const dateCol = exploreDateColumn();
  const scored = ds.filter(d => d !== dateCol).map(d => {
    const distinct = new Set(rows.slice(0, 2000).map(r => r[d])).size;
    // 3-25 members reads well on a bar chart; outside that, penalise by how
    // far away it is rather than excluding it, so something is always picked.
    const ideal = distinct >= 3 && distinct <= 25 ? 0 : Math.abs(distinct - 12);
    // Key-ish columns lose even on a tie: FundID and FundName often have the
    // same member count, and the name is the one a person can read.
    const keyish = /(^|_)(id|key|code)$/i.test(d) || /[a-z](Id|ID|Key|KEY|Code|CODE|No|Num)$/.test(d);
    return { d, distinct, penalty: ideal + (keyish ? 500 : 0) };
  }).sort((a, b) => a.penalty - b.penalty);
  return scored.length ? scored[0].d : (ds[0] || null);
}

// ── Render ───────────────────────────────────────────────────────────────
function renderExplore() {
  const ms = exploreMeasures(), ds = exploreDimensions();
  if (!exploreMeasure || !ms.includes(exploreMeasure)) exploreMeasure = exploreDefaultMeasure(ms);
  if (!exploreDimension || !ds.includes(exploreDimension)) exploreDimension = exploreDefaultDimension(ds);
  // Filters on columns this table does not have (after a table switch) go.
  const cols = exploreBaseRows().length ? Object.keys(exploreBaseRows()[0]) : [];
  exploreFilters = exploreFilters.filter(f => cols.includes(f.field));

  exploreRenderPicker();

  const sub = document.getElementById('exploreSub');
  if (sub) {
    sub.textContent = exploreMeasure
      ? `${lmTableLabel(typeof currentTable !== 'undefined' ? currentTable : null)} · ${EXPLORE_AGG_LABEL[exploreEffAgg()]} ${exploreMeasure} by ${exploreDimension || '—'} · ${explorePeriodLabel()}`
      : 'Load a table with a numeric column to explore it';
  }

  if (!exploreMeasure) {
    exploreShowEmpty('This table has no numeric column, so there is nothing to measure yet. '
      + 'Open Data and mark a column as a measure, or pick a different table.');
    return;
  }

  const rows = exploreRows(false);
  const prev = exploreRows(true);
  exploreRenderFilterBar();
  exploreRenderKpis(rows, prev);
  exploreRenderTrend(rows);
  exploreRenderBreakdown();
  exploreRenderSide();
  exploreAnswer();
  if (typeof lmRefreshChrome === 'function') lmRefreshChrome();
}

function exploreShowEmpty(msg) {
  const k = document.getElementById('exploreKpis');
  if (k) k.innerHTML = '';
  ['exploreContrib'].forEach(id => { const el = document.getElementById(id); if (el) el.innerHTML = `<div class="lm-empty">${escHtml(msg)}</div>`; });
  [exploreTrendChart, exploreBreakChart, exploreAskChart].forEach(inst => { if (inst) inst.destroy(); });
  exploreTrendChart = exploreBreakChart = exploreAskChart = null;
  const a = document.getElementById('exploreAnalysis');
  if (a) a.textContent = msg;
}

function exploreRenderPicker() {
  const host = document.getElementById('explorePicker');
  if (!host) return;
  const sigma = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M18 4H6l7 8-7 8h12"/></svg>';
  const layers = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 22 8 12 14 2 8 12 2"/><polyline points="2 16 12 22 22 16"/></svg>';
  const cal = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="17" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="16" y1="2" x2="16" y2="6"/></svg>';

  const ms = exploreMeasures(), ds = exploreDimensions();
  const agg = exploreEffAgg();
  const aggs = [['sum', 'Sum'], ['avg', 'Avg'], ['latest', 'Latest'], ['count', 'Count']]
    .filter(([k]) => k !== 'latest' || exploreDateColumn());
  // A period picked by a question ("in March", "2025") is not one of the
  // fixed buttons, so it gets its own active row rather than lighting none.
  const extraPeriod = !EXPLORE_PERIODS.some(p => p.id === explorePeriod)
    ? `<button class="on" data-p="${escAttr(explorePeriod)}">${cal}${escHtml(explorePeriodLabel())}</button>` : '';

  host.innerHTML = `<div class="h">What do you want to see?</div>
    <div class="grp">Measure</div>
    ${ms.length ? ms.slice(0, 12).map(m => `<button class="measure${m === exploreMeasure ? ' on' : ''}" data-m="${escAttr(m)}">${sigma}${escHtml(m)}</button>`).join('')
      : '<div class="lm-empty" style="padding:10px 0;">No numeric columns</div>'}
    <div class="lm-xagg" title="How the measure adds up. Latest reads the most recent period, for balances like AUM.">
      ${aggs.map(([k, l]) => `<button data-a="${k}" class="${k === agg ? 'on' : ''}">${l}</button>`).join('')}
    </div>
    <div class="grp">Dimension</div>
    ${ds.length ? ds.slice(0, 14).map(d => `<button class="${d === exploreDimension ? 'on' : ''}" data-d="${escAttr(d)}">${layers}${escHtml(d)}</button>`).join('')
      : '<div class="lm-empty" style="padding:10px 0;">No dimension columns</div>'}
    <div class="grp">Time period</div>
    ${extraPeriod}
    ${EXPLORE_PERIODS.map(p => `<button class="${p.id === explorePeriod ? 'on' : ''}" data-p="${p.id}">${cal}${p.label}</button>`).join('')}`;

  host.querySelectorAll('[data-m]').forEach(b => b.addEventListener('click', exploreManual(() => {
    exploreMeasure = b.dataset.m; exploreAggMode = null; renderExplore();
  })));
  host.querySelectorAll('[data-a]').forEach(b => b.addEventListener('click', exploreManual(() => {
    exploreAggMode = b.dataset.a; renderExplore();
  })));
  host.querySelectorAll('[data-d]').forEach(b => b.addEventListener('click', exploreManual(() => {
    exploreDimension = b.dataset.d; renderExplore();
  })));
  host.querySelectorAll('[data-p]').forEach(b => b.addEventListener('click', exploreManual(() => {
    const prior = explorePeriod;
    explorePeriod = b.dataset.p;
    if (explorePeriod === 'custom') {
      const from = prompt('Start date (YYYY-MM-DD)', exploreCustomRange ? exploreCustomRange.from : '');
      if (!from) { explorePeriod = prior; } else exploreCustomRange = { from };
    }
    renderExplore();
  })));
}

// Active filters and a non-default period, each removable in one click.
function exploreRenderFilterBar() {
  const host = document.getElementById('exploreFilterBar');
  if (!host) return;
  const chips = [];
  const byField = new Map();
  exploreFilters.forEach(f => { if (!byField.has(f.field)) byField.set(f.field, []); byField.get(f.field).push(f.value); });
  byField.forEach((vals, field) => vals.forEach(v => chips.push(
    `<span class="lm-xchip"><b>${escHtml(field)}</b> ${escHtml(v)}<button data-rm-f="${escAttr(field)}" data-rm-v="${escAttr(v)}" title="Remove this filter">×</button></span>`)));
  if (!explorePeriodIsDefault()) {
    chips.push(`<span class="lm-xchip"><b>Period</b> ${escHtml(explorePeriodLabel())}<button data-rm-p="1" title="Back to the last 12 months">×</button></span>`);
  }
  if (exploreTopN) {
    chips.push(`<span class="lm-xchip"><b>${exploreTopN.dir === 'bottom' ? 'Bottom' : 'Top'}</b> ${exploreTopN.n}<button data-rm-n="1" title="Show every member">×</button></span>`);
  }
  host.style.display = chips.length ? '' : 'none';
  host.innerHTML = chips.length
    ? chips.join('') + '<button class="lm-xclear" id="exploreClearAll">Clear all</button>'
    : '';
  host.querySelectorAll('[data-rm-f]').forEach(b => b.addEventListener('click', () => exploreToggleFilter(b.dataset.rmF, b.dataset.rmV)));
  host.querySelectorAll('[data-rm-p]').forEach(b => b.addEventListener('click', () => { explorePeriod = 'last12'; renderExplore(); }));
  host.querySelectorAll('[data-rm-n]').forEach(b => b.addEventListener('click', () => { exploreTopN = null; renderExplore(); }));
  const clr = document.getElementById('exploreClearAll');
  if (clr) clr.addEventListener('click', exploreManual(() => { exploreFilters = []; explorePeriod = 'last12'; renderExplore(); }));
}

function exploreRenderKpis(rows, prev) {
  const host = document.getElementById('exploreKpis');
  if (!host) return;
  const total = exploreAgg(rows);
  const prevTotal = exploreAgg(prev);
  const d = exploreDelta(total, prevTotal);

  const months = exploreMonthly(rows);
  const best = months.length ? months.reduce((a, b) => (b.value > a.value ? b : a)) : null;
  // Weakest is judged among ALL members of the dimension, not just a
  // filtered one — otherwise filtering to a fund makes it "the weakest".
  const all = exploreDimension ? exploreGroup(exploreRows(false, exploreDimension), exploreDimension) : [];
  const prevMap = new Map((exploreDimension ? exploreGroup(exploreRows(true, exploreDimension), exploreDimension) : []).map(g => [g.key, g.value]));
  const weakest = all.length
    ? all.map(g => ({ ...g, chg: exploreDelta(g.value, prevMap.get(g.key) || 0) }))
        .filter(g => g.chg !== null).sort((a, b) => a.chg - b.chg)[0] || null
    : null;

  // Volatility: coefficient of variation of the monthly series. Stated as a
  // sigma so the reader can see it is dispersion, not a rating.
  let cv = null;
  if (months.length > 2) {
    const vals = months.map(m => m.value);
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    const sd = Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length);
    cv = mean ? (sd / Math.abs(mean)) * 100 : null;
  }
  const vol = cv === null ? '—' : cv < 12 ? 'Low' : cv < 30 ? 'Moderate' : 'High';

  const kpi = (l, v, det, cls, attrs) => `<div class="lm-kpi${attrs ? ' lm-kpi-click' : ''}" ${attrs || ''}><div class="l">${escHtml(l)}</div>
    <div class="v" title="${escAttr(v)}">${escHtml(v)}</div><div class="d ${cls || ''}">${det}</div></div>`;

  const agg = exploreEffAgg();
  const head = agg === 'latest' && months.length ? `${exploreIdxLabel(months[months.length - 1].idx)}` : '';
  host.innerHTML =
    kpi(`${EXPLORE_AGG_LABEL[agg]} ${exploreMeasure}`, exploreFmt(total),
      (d === null ? 'no prior period to compare' : `${d >= 0 ? '+' : '-'}${exploreMoveTxt(total, prevTotal)} vs prior period`) + (head ? ` · ${head}` : ''),
      d === null ? '' : d >= 0 ? 'up' : 'down')
    + kpi('Best month', best ? exploreIdxLabel(best.idx) : '—', best ? exploreFmt(best.value) : 'no dated rows', '',
      best && months.length > 1 ? `data-month="${best.key}" title="Show only this month"` : '')
    + kpi(`Weakest ${exploreDimension || 'group'}`, weakest ? weakest.key : '—',
      weakest ? `${weakest.chg >= 0 ? '+' : ''}${weakest.chg.toFixed(1)}% vs prior` : 'no prior period',
      weakest && weakest.chg < 0 ? 'down' : 'up',
      weakest ? `data-member="${escAttr(weakest.key)}" title="Filter to ${escAttr(weakest.key)}"` : '')
    + kpi('Volatility', vol, cv === null ? 'needs 3+ months' : `σ ${cv.toFixed(1)}% month to month`);

  host.querySelectorAll('[data-month]').forEach(el => el.addEventListener('click', () => { explorePeriod = 'month:' + el.dataset.month; renderExplore(); }));
  host.querySelectorAll('[data-member]').forEach(el => el.addEventListener('click', () => exploreToggleFilter(exploreDimension, el.dataset.member)));
}

function exploreChart(canvasId, existing, type, labels, datasets, opts) {
  const canvas = document.getElementById(canvasId);
  if (!canvas) return existing;
  if (existing) existing.destroy();
  if (typeof Chart === 'undefined') return null;
  const grid = getComputedStyle(document.documentElement).getPropertyValue('--border').trim();
  const text = getComputedStyle(document.documentElement).getPropertyValue('--muted').trim();
  const o = Object.assign({}, opts || {});
  const click = o.onClick;
  const tick = v => exploreAxis(v);
  const base = {
    responsive: true, maintainAspectRatio: false,
    plugins: {
      legend: { display: datasets.length > 1 && type !== 'doughnut', labels: { color: text, boxWidth: 10, font: { size: 11 } } },
      tooltip: { callbacks: { label: c => ` ${c.dataset.label || ''}: ${exploreFmt(c.parsed.y !== undefined && type !== 'doughnut' ? (o.indexAxis === 'y' ? c.parsed.x : c.parsed.y) : c.parsed)}` } },
    },
    scales: type === 'doughnut' || type === 'pie' ? {} : (() => {
      // Only the VALUE axis gets the compact formatter. Setting `callback`
      // to undefined on the category axis is not "use the default" to
      // Chart.js — it replaces the default, and the labels became 0, 1, 2…
      const cat = { color: text, font: { size: 10.5 }, maxRotation: 0, autoSkip: true };
      const val = { color: text, font: { size: 10.5 }, callback: tick };
      const h = o.indexAxis === 'y';
      return {
        x: { grid: { color: grid, display: h }, ticks: h ? val : cat },
        y: { grid: { color: grid, display: !h }, ticks: h ? cat : val, beginAtZero: o.beginAtZero !== false },
      };
    })(),
    onHover: (e, els) => { if (click) e.native.target.style.cursor = els.length ? 'pointer' : 'default'; },
    // Deferred: the click re-renders the page, which destroys this chart, and
    // Chart.js is still inside its own event handler at this point.
    onClick: (e, els) => { if (click && els.length) { const i = els[0].index; setTimeout(() => click(i), 0); } },
  };
  delete o.onClick; delete o.beginAtZero;
  return new Chart(canvas.getContext('2d'), { type, data: { labels, datasets }, options: Object.assign(base, o) });
}
// Axis ticks in the same compact form as the numbers on the page, and not a
// category label read as a number (horizontal bars pass the label index).
function exploreAxis(v) {
  if (typeof v !== 'number') return v;
  const a = Math.abs(v);
  const trim = x => String(Number(x.toFixed(2)));
  if (a >= 1e9) return trim(v / 1e9) + 'B';
  if (a >= 1e6) return trim(v / 1e6) + 'M';
  if (a >= 1e3) return trim(v / 1e3) + 'k';
  return trim(v);
}

const exploreColor = n => getComputedStyle(document.documentElement).getPropertyValue('--chart-' + n).trim();
const exploreMuted = c => 'color-mix(in oklab, ' + c + ' 28%, transparent)';

function exploreRenderTrend(rows) {
  const months = exploreMonthly(rows);
  const title = document.getElementById('exploreTrendTitle');
  const chip = document.getElementById('exploreTrendChip');
  if (title) title.textContent = `Trend — ${EXPLORE_AGG_LABEL[exploreEffAgg()].replace('Latest', '')} ${exploreMeasure} by month`.replace(/\s+/g, ' ');
  if (chip) chip.textContent = months.length ? `${months.length} period${months.length === 1 ? '' : 's'} · click a point to focus` : 'no date column';

  const box = document.getElementById('exploreTrendChart');
  const holder = box && box.parentElement;
  const empty = holder && holder.querySelector('.lm-empty');
  if (empty) empty.remove();
  if (!months.length) {
    if (exploreTrendChart) { exploreTrendChart.destroy(); exploreTrendChart = null; }
    if (holder) holder.insertAdjacentHTML('beforeend', '<div class="lm-empty" style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;">'
      + (exploreDateColumn() ? 'No rows in this period with the current filters.' : 'No date column detected in this table, so there is no trend to plot.') + '</div>');
    return;
  }
  // A single month still deserves context: show the surrounding year and
  // mark the focused month, instead of a lonely dot.
  let series = months, focus = null;
  if (months.length === 1 && explorePeriod.startsWith('month:')) {
    const saved = explorePeriod; explorePeriod = 'last12';
    const wide = exploreMonthly(exploreRows(false));
    explorePeriod = saved;
    if (wide.length > 1) { focus = months[0].idx; series = wide.filter(m => m.idx <= focus && m.idx > focus - 12); }
  }
  const labels = series.map(m => EXPLORE_MONTHS[((m.idx % 12) + 12) % 12] + (series.length > 12 ? ' ' + String(Math.floor(m.idx / 12)).slice(2) : ''));
  const c1 = exploreColor(1);
  exploreTrendChart = exploreChart('exploreTrendChart', exploreTrendChart, 'line', labels, [{
    label: exploreMeasure, data: series.map(m => m.value),
    borderColor: c1, backgroundColor: 'color-mix(in oklab, ' + c1 + ' 14%, transparent)',
    fill: true, tension: 0.32, borderWidth: 2,
    pointRadius: series.map(m => (m.idx === focus ? 5 : 2.5)), pointHoverRadius: 6,
    pointBackgroundColor: series.map(m => (m.idx === focus ? exploreColor(6) : c1)),
  }], {
    beginAtZero: false,
    onClick: i => { explorePeriod = 'month:' + series[i].key; renderExplore(); },
  });
}

// The breakdown is drawn from rows that IGNORE filters on its own dimension,
// so selecting a bar highlights it instead of collapsing the chart to one bar.
function exploreRenderBreakdown() {
  const title = document.getElementById('exploreBreakTitle');
  if (title) {
    const tn = exploreTopN ? `${exploreTopN.dir === 'bottom' ? 'Bottom' : 'Top'} ${exploreTopN.n} ` : '';
    title.textContent = `${tn}${exploreMeasure} by ${exploreDimension || '—'}`;
  }
  const hint = document.getElementById('exploreBreakHint');
  if (hint) hint.textContent = exploreDimension ? 'click a bar to filter' : '';
  if (!exploreDimension) { if (exploreBreakChart) { exploreBreakChart.destroy(); exploreBreakChart = null; } return; }

  let groups = exploreGroup(exploreRows(false, exploreDimension), exploreDimension).sort((a, b) => b.value - a.value);
  if (exploreTopN) groups = exploreTopN.dir === 'bottom' ? groups.slice(-exploreTopN.n).reverse() : groups.slice(0, exploreTopN.n);
  else groups = groups.slice(0, 12);
  const anyOn = groups.some(g => exploreIsOn(exploreDimension, g.key));
  const pie = exploreMode === 'breakdown' && !exploreTopN && groups.length <= 6;
  const colors = groups.map((g, i) => {
    const c = pie ? exploreColor((i % 6) + 1) : exploreColor(1);
    return anyOn && !exploreIsOn(exploreDimension, g.key) ? exploreMuted(c) : c;
  });
  // Long member names read better along a horizontal bar.
  const horizontal = !pie && groups.some(g => g.key.length > 12);
  exploreBreakChart = exploreChart('exploreBreakChart', exploreBreakChart,
    pie ? 'doughnut' : 'bar',
    groups.map(g => g.key),
    [{ label: exploreMeasure, data: groups.map(g => g.value), backgroundColor: colors, borderWidth: 0, borderRadius: pie ? 0 : 2 }],
    Object.assign(horizontal ? { indexAxis: 'y' } : {}, pie ? { plugins: { legend: { display: true, position: 'right', labels: { boxWidth: 10, font: { size: 11 } } } } } : {}, {
      onClick: i => exploreToggleFilter(exploreDimension, groups[i].key),
    }));
}

// The right-hand card under the trend: its content follows the analysis mode.
function exploreRenderSide() {
  const head = document.getElementById('exploreSideTitle');
  const titles = { trend: 'Top & bottom contributors', contributors: 'Top & bottom contributors', breakdown: 'Share of total', compare: 'Period over period', outliers: 'Unusual members' };
  if (head) head.textContent = titles[exploreMode] || titles.trend;
  const rows = exploreRows(false, exploreDimension), prev = exploreRows(true, exploreDimension);
  if (exploreMode === 'outliers') return exploreShowOutliers(rows);
  if (exploreMode === 'compare') return exploreShowCompare(rows, prev);
  if (exploreMode === 'breakdown') return exploreShowShare(rows);
  return exploreRenderContributors(rows, prev);
}

function exploreWireMembers(host) {
  host.querySelectorAll('[data-member]').forEach(el => {
    if (exploreIsOn(exploreDimension, el.dataset.member)) el.classList.add('on');
    el.addEventListener('click', () => exploreToggleFilter(exploreDimension, el.dataset.member));
  });
}

function exploreRenderContributors(rows, prev) {
  const host = document.getElementById('exploreContrib');
  if (!host) return;
  if (!exploreDimension) { host.innerHTML = '<div class="lm-empty">Pick a dimension to see contributors.</div>'; return; }

  const now = exploreGroup(rows, exploreDimension);
  const before = new Map(exploreGroup(prev, exploreDimension).map(g => [g.key, g.value]));
  const deltas = now.map(g => ({ key: g.key, delta: g.value - (before.get(g.key) || 0), value: g.value }))
    .sort((a, b) => b.delta - a.delta);

  if (!deltas.length) { host.innerHTML = '<div class="lm-empty">No rows in this period.</div>'; return; }
  if (!prev.length) {
    host.innerHTML = '<div class="lm-empty">No prior period in this data, so contribution to change cannot be computed. '
      + 'Showing the largest groups instead.</div>'
      + now.sort((a, b) => b.value - a.value).slice(0, 5).map(g => `<div class="lm-contrib" data-member="${escAttr(g.key)}">
        <span class="nm">${escHtml(g.key)}</span><span class="val">${escHtml(exploreFmt(g.value))}</span></div>`).join('');
    exploreWireMembers(host);
    return;
  }

  const up = '<svg class="arr up" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><line x1="7" y1="17" x2="17" y2="7"/><polyline points="9 7 17 7 17 15"/></svg>';
  const down = '<svg class="arr down" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><line x1="7" y1="7" x2="17" y2="17"/><polyline points="17 9 17 17 9 17"/></svg>';
  const pick = deltas.length <= 6 ? deltas : deltas.slice(0, 3).concat(deltas.slice(-3));

  host.innerHTML = pick.map(d => `<div class="lm-contrib" data-member="${escAttr(d.key)}" title="Click to filter to ${escAttr(d.key)}">
    ${d.delta >= 0 ? up : down}
    <span class="nm">${escHtml(d.key)}</span>
    <span class="val ${d.delta >= 0 ? 'up' : 'down'}">${d.delta >= 0 ? '+' : '-'}${escHtml(exploreFmt(Math.abs(d.delta)))}</span>
  </div>`).join('');
  exploreWireMembers(host);
}

function exploreShowShare(rows) {
  const host = document.getElementById('exploreContrib');
  if (!host || !exploreDimension) return;
  const groups = exploreGroup(rows, exploreDimension).sort((a, b) => b.value - a.value);
  const total = groups.reduce((a, g) => a + g.value, 0);
  if (exploreEffAgg() === 'avg' || !total) {
    host.innerHTML = '<div class="lm-empty">A share of total needs a measure that adds up. Switch the measure to Sum or Latest.</div>';
    return;
  }
  host.innerHTML = groups.slice(0, 10).map(g => {
    const pct = g.value / total * 100;
    return `<div class="lm-contrib" data-member="${escAttr(g.key)}">
      <span class="nm">${escHtml(g.key)}</span>
      <span class="lm-xbar"><i style="width:${Math.max(2, pct).toFixed(1)}%"></i></span>
      <span class="val" style="min-width:48px;text-align:right;">${pct.toFixed(1)}%</span></div>`;
  }).join('');
  exploreWireMembers(host);
}

// Outliers: members more than two standard deviations from the mean of the
// group values. Stated with the threshold so it can be argued with.
function exploreShowOutliers(rows) {
  const host = document.getElementById('exploreContrib');
  if (!host || !exploreDimension) return;
  const groups = exploreGroup(rows, exploreDimension);
  if (groups.length < 4) { host.innerHTML = '<div class="lm-empty">Too few groups to call anything an outlier.</div>'; return; }
  const vals = groups.map(g => g.value);
  const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
  const sd = Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length);
  const scored = groups.map(g => ({ ...g, z: sd ? (g.value - mean) / sd : 0 })).sort((a, b) => Math.abs(b.z) - Math.abs(a.z));
  const out = scored.filter(g => Math.abs(g.z) >= 2);
  host.innerHTML = `<div style="padding:8px 12px;font-size:11px;color:var(--muted);">
      mean ${escHtml(exploreFmt(mean))} · σ ${escHtml(exploreFmt(sd))} · flagged at |z| ≥ 2</div>`
    + (out.length ? out : scored.slice(0, 3)).map(g => `<div class="lm-contrib" data-member="${escAttr(g.key)}">
        <span class="nm">${escHtml(g.key)}</span>
        <span class="val ${g.z >= 0 ? 'up' : 'down'}">z ${g.z.toFixed(2)} · ${escHtml(exploreFmt(g.value))}</span></div>`).join('')
    + (out.length ? '' : '<div class="lm-empty">Nothing is more than two standard deviations from the mean — the three furthest are shown.</div>');
  exploreWireMembers(host);
}

function exploreShowCompare(rows, prev) {
  const host = document.getElementById('exploreContrib');
  if (!host || !exploreDimension) return;
  const now = exploreGroup(rows, exploreDimension);
  const before = new Map(exploreGroup(prev, exploreDimension).map(g => [g.key, g.value]));
  host.innerHTML = now.sort((a, b) => b.value - a.value).slice(0, 8).map(g => {
    const b = before.get(g.key) || 0;
    const pct = exploreDelta(g.value, b);
    return `<div class="lm-contrib" data-member="${escAttr(g.key)}">
      <span class="nm">${escHtml(g.key)}</span>
      <span class="val">${escHtml(exploreFmt(b))} → ${escHtml(exploreFmt(g.value))}</span>
      <span class="val ${pct === null || pct >= 0 ? 'up' : 'down'}" style="min-width:56px;text-align:right;">${pct === null ? 'new' : (pct >= 0 ? '+' : '') + pct.toFixed(1) + '%'}</span>
    </div>`;
  }).join('');
  exploreWireMembers(host);
}

function setExploreMode(mode) {
  exploreMode = mode;
  renderExplore();
}

// ── Ask data: understanding the question ─────────────────────────────────
// Deliberately rule-based, not an LLM call. Table and column names have not
// been cleared to leave this deployment, and a wrong number stated fluently
// is worse than no answer. The question is matched against THIS table's
// column names and member values, nothing else, and everything it
// understood is shown back so it can be corrected.
const exploreWords = s => String(s).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
  .toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
const exploreStem = w => w.replace(/(ies)$/, 'y').replace(/(?<=[a-z]{3})(es|s)$/, '');
const EXPLORE_SYNONYMS = {
  asset: 'aum', aum: 'aum', fee: 'fee', return: 'return', perf: 'return', performance: 'return',
  percent: 'pct', percentage: 'pct', benchmark: 'benchmark', excess: 'excess', alpha: 'excess',
  revenue: 'amount', sale: 'amount', money: 'amount', value: 'value', price: 'price',
};
const EXPLORE_STOP = new Set(['the', 'and', 'for', 'with', 'what', 'which', 'show', 'me', 'by', 'per', 'in', 'of', 'to', 'is',
  'was', 'were', 'did', 'does', 'do', 'a', 'an', 'how', 'why', 'on', 'over', 'last', 'this', 'month', 'year', 'all', 'my', 'our',
  'top', 'bottom', 'vs', 'versus', 'compare', 'than', 'are', 'it', 'its', 'from', 'between', 'each', 'every', 'total', 'average']);

function exploreInterpret(question) {
  const q = ' ' + String(question).toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, ' ') + ' ';
  const qStems = new Set(exploreWords(q).map(exploreStem).map(w => EXPLORE_SYNONYMS[w] || w));
  const out = { measure: null, dimension: null, agg: null, period: null, filters: [], topN: null, mode: null, intent: null, compare: null, notes: [] };
  const rows = exploreBaseRows();
  const dateCol = exploreDateColumn();
  const used = new Set();   // stems claimed by a column, so a filter value can't reuse them

  // Measure: the numeric column whose name words appear in the question.
  let bestM = null, bestS = 0;
  exploreMeasures().forEach(m => {
    const ws = exploreWords(m).map(exploreStem).map(w => EXPLORE_SYNONYMS[w] || w);
    const hit = ws.filter(w => qStems.has(w) && !EXPLORE_STOP.has(w)).length;
    if (!hit) return;
    const s = hit + hit / ws.length + (q.includes(' ' + m.toLowerCase() + ' ') ? 3 : 0);
    if (s > bestS) { bestS = s; bestM = m; }
  });
  if (bestM) { out.measure = bestM; exploreWords(bestM).forEach(w => used.add(exploreStem(w))); }

  // Dimension: "by / per / across / for each / which / top N" followed by a column.
  const dims = exploreDimensions().filter(d => d !== dateCol);
  const dimScore = phrase => {
    const ps = exploreWords(phrase).map(exploreStem);
    let best = null, bs = 0;
    dims.forEach(d => {
      const ws = exploreWords(d).map(exploreStem);
      const hit = ws.filter(w => ps.includes(w)).length;
      const keyish = /(^|_)(id|key|code)$/i.test(d) || /[a-z](Id|ID|Key|Code)$/.test(d);
      const s = hit ? hit + hit / ws.length - (keyish ? 0.6 : 0) : 0;
      if (s > bs) { bs = s; best = d; }
    });
    return best;
  };
  // Every candidate phrase is tried, in order, until one names a dimension:
  // in "Top 3 FundName by AUM" the "by" phrase names the measure, not the
  // dimension, so stopping at the first pattern would miss it.
  const dimPatterns = [
    /\b(?:by|per|across|for each|each|every|among)\s+([a-z][a-z /-]{2,30})/g,
    /\b(?:which|what)\s+([a-z][a-z /-]{2,30})/g,
    /\b(?:top|bottom|best|worst|highest|lowest)\s+(?:\d+\s+)?([a-z][a-z /-]{2,30})/g,
  ];
  for (const re of dimPatterns) {
    let m2;
    while (!out.dimension && (m2 = re.exec(q))) {
      out.dimension = dimScore(m2[1].split(/\b(?:by|in|for|with|over|during|since|vs|versus|and|has|had|is|was)\b/)[0]);
    }
    if (out.dimension) break;
  }
  if (out.dimension) exploreWords(out.dimension).forEach(w => used.add(exploreStem(w)));

  // Members: a value that appears in the question, in full or by its first
  // distinctive word ("Arcline" for "Arcline Long/Short").
  const found = [];
  exploreDimensions().filter(d => d !== dateCol).forEach(d => {
    const vals = [...new Set(rows.map(r => r[d]).filter(v => v !== null && v !== undefined && v !== ''))].map(String);
    if (!vals.length || vals.length > 400) return;
    const firstWords = new Map();
    vals.forEach(v => { const fw = exploreWords(v)[0]; if (fw) firstWords.set(fw, (firstWords.get(fw) || 0) + 1); });
    vals.forEach(v => {
      const lv = v.toLowerCase();
      if (lv.length >= 2 && new RegExp('(^|[^a-z0-9])' + lv.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&') + '([^a-z0-9]|$)').test(q)) {
        found.push({ field: d, value: v, len: lv.length, full: true });
        return;
      }
      const fw = exploreWords(v)[0];
      if (fw && fw.length >= 5 && firstWords.get(fw) === 1 && !used.has(exploreStem(fw)) && !EXPLORE_STOP.has(fw)
          && new RegExp('\\b' + fw + '\\b').test(q)) {
        found.push({ field: d, value: v, len: fw.length, full: false });
      }
    });
  });
  // Longest match wins where two overlap ("Global Macro" the strategy inside
  // "Meridian Global Macro" the fund is the strategy only if the fund's
  // distinctive word is absent).
  found.sort((a, b) => b.len - a.len);
  const taken = [];
  found.forEach(f => {
    const lv = f.full ? f.value.toLowerCase() : exploreWords(f.value)[0];
    if (taken.some(t => t.includes(lv))) return;
    taken.push(lv);
    out.filters.push({ field: f.field, value: f.value });
  });

  // Aggregation words.
  if (/\b(average|avg|mean)\b/.test(q)) out.agg = 'avg';
  else if (/\b(how many|count|number of)\b/.test(q)) out.agg = 'count';
  else if (/\b(latest|current|currently|right now|as of)\b/.test(q)) out.agg = 'latest';
  else if (/\b(total|sum|overall)\b/.test(q)) out.agg = 'sum';

  // Period.
  const monthRe = /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b(?:\s+(?:of\s+)?(20\d\d))?/;
  const w = exploreWindow();
  let mm;
  if ((mm = /\blast\s+(\d{1,2})\s+months?\b/.exec(q))) out.period = 'lastN:' + mm[1];
  else if ((mm = /\blast\s+(\d)\s+years?\b/.exec(q))) out.period = 'lastN:' + (Number(mm[1]) * 12);
  else if (/\b(ytd|year to date|this year)\b/.test(q)) out.period = 'ytd';
  else if (/\b(last|this|past|previous) quarter\b|\blast 3 months\b|\bqoq\b/.test(q)) out.period = 'lastq';
  else if (/\b(past year|last 12 months|last twelve months|trailing 12)\b/.test(q)) out.period = 'last12';
  else if (/\b(all time|ever|since inception|whole history|all data|full history)\b/.test(q)) out.period = 'all';
  else if (w && (mm = monthRe.exec(q)) && (mm[1] !== 'may' || mm[2])) {   // "may" only with a year: it is also a verb
    const mi = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].indexOf(mm[1].slice(0, 3));
    let y = mm[2] ? Number(mm[2]) : Math.floor(w.max / 12);
    if (!mm[2] && y * 12 + mi > w.max) y -= 1;          // "March" = the most recent March in the data
    out.period = 'month:' + y + '-' + String(mi + 1).padStart(2, '0');
  } else if (/\blast year\b/.test(q) && w) out.period = 'year:' + (Math.floor(w.max / 12) - 1);
  else if ((mm = /\b(?:in|for|during)?\s*(20\d\d)\b/.exec(q))) out.period = 'year:' + mm[1];

  // What kind of answer. Read from the question MINUS the measure's own
  // name, or "monthly return" would always ask for a monthly trend.
  let qi = q;
  if (out.measure) exploreWords(out.measure).forEach(wd => { qi = qi.replace(new RegExp('\\b' + wd + '\\b', 'g'), ' '); });
  const tn = /\b(top|bottom|highest|lowest|best|worst|largest|smallest|biggest|most|least)\b(?:\s+(\d{1,2}))?/.exec(qi);
  if (/\b(outliers?|unusual|anomal\w*|abnormal|stand out|stands out|odd)\b/.test(qi) || /unusually/.test(qi)) out.intent = 'outliers';
  else if (/\b(vs\.?|versus|compare|compared|comparison|against)\b/.test(qi) || out.filters.filter(f => f.field === (out.filters[0] || {}).field).length >= 2) out.intent = 'compare';
  else if (tn) out.intent = 'rank';
  else if (/\b(why|drive|drove|driver|drivers|contribut\w*|cause\w*|explain|fell|fall|drop\w*|declin\w*|decreas\w*|rose|rise|increas\w*|grew|change\w*|moved?|movement)\b/.test(qi)) out.intent = 'why';
  else if (/\b(trend|over time|monthly|by month|per month|history|trajectory|growth|grow|growing)\b/.test(qi)) out.intent = 'trend';
  else if (/\b(share|mix|split|breakdown|break down|composition|proportion|distribution|percent of)\b/.test(qi)) out.intent = 'share';

  if (out.intent === 'rank') {
    const dir = /bottom|lowest|worst|smallest|least/.test(tn[1]) ? 'bottom' : 'top';
    const n = tn[2] ? Number(tn[2]) : (/\b(which|what|who)\b/.test(qi) && !/\b(which|what) (are|were)\b/.test(qi) ? 1 : 5);
    out.topN = { n: Math.max(1, Math.min(20, n)), dir };
  }
  if (out.intent === 'compare') {
    const field = (out.filters[0] || {}).field;
    const same = out.filters.filter(f => f.field === field);
    if (same.length >= 2) {
      const pos = v => { const i = q.indexOf(v.toLowerCase()); return i >= 0 ? i : q.indexOf(exploreWords(v)[0]); };
      out.compare = { field, values: same.map(f => f.value).sort((a, b) => pos(a) - pos(b)) };
      out.dimension = field;
      out.filters = out.filters.filter(f => f.field !== field);
    }
  }
  // "Which fund..." with a member of another field named: rank within it.
  if (out.intent && out.intent !== 'compare' && out.dimension) {
    out.filters = out.filters.filter(f => f.field !== out.dimension || out.intent === 'why' || out.intent === 'trend');
  }
  out.claim = /\b(fell|fall|drop\w*|declin\w*|decreas\w*|down)\b/.test(qi) ? 'down'
    : /\b(rose|rise|increas\w*|grew|grow|up)\b/.test(qi) ? 'up' : null;
  out.mode = { outliers: 'outliers', compare: 'compare', rank: 'breakdown', why: 'contributors', trend: 'trend', share: 'breakdown' }[out.intent] || null;
  out.understood = !!(out.measure || out.dimension || out.filters.length || out.period || out.agg || out.intent);
  return out;
}

// Applies a question to the page. Everything it touches is ordinary page
// state, so the picker, KPIs and charts all move with it.
function exploreAsk(question) {
  const q = String(question || '').trim();
  const input = document.getElementById('exploreAskInput');
  if (input && input.value !== q) input.value = q;
  if (!q) { exploreLastAsk = null; renderExplore(); return; }
  if (!exploreMeasures().length) { renderExplore(); return; }

  const it = exploreInterpret(q);
  if (!it.understood) {
    exploreLastAsk = { q, interp: it };
    renderExplore();
    return;
  }
  if (it.measure && it.measure !== exploreMeasure) { exploreMeasure = it.measure; exploreAggMode = null; }
  if (it.agg) exploreAggMode = it.agg;
  if (it.dimension) exploreDimension = it.dimension;
  exploreFilters = it.filters.slice();
  if (it.compare) it.compare.values.forEach(v => exploreFilters.push({ field: it.compare.field, value: v }));
  explorePeriod = it.period || (it.intent === 'trend' ? 'all' : 'last12');
  exploreTopN = it.topN;
  exploreMode = it.mode || 'trend';
  exploreLastAsk = { q, interp: it };
  renderExplore();
}

// ── Ask data: the answer ─────────────────────────────────────────────────
// Every sentence is generated from figures this page has already computed,
// and "Show calculation" prints the exact expression behind them.
function exploreAnswer() {
  const analysis = document.getElementById('exploreAnalysis');
  const dims = document.getElementById('exploreDims');
  const dimsHead = document.getElementById('exploreDimsHead');
  if (!analysis) return;
  if (!exploreMeasure) { analysis.textContent = 'Nothing to analyse yet.'; return; }

  const ask = exploreLastAsk;
  const it = ask ? ask.interp : null;
  const agg = exploreEffAgg();
  const M = (agg === 'avg' ? 'average ' : '') + exploreMeasure;
  const Mc = M[0].toUpperCase() + M.slice(1);
  const period = explorePeriodLabel();
  const rows = exploreRows(false), prev = exploreRows(true);
  const total = exploreAgg(rows), prevTotal = exploreAgg(prev);
  const d = exploreDelta(total, prevTotal);
  const scopeRows = exploreRows(false, exploreDimension), scopePrev = exploreRows(true, exploreDimension);
  const groups = exploreDimension ? exploreGroup(scopeRows, exploreDimension) : [];
  const beforeMap = new Map((exploreDimension ? exploreGroup(scopePrev, exploreDimension) : []).map(g => [g.key, g.value]));
  const moved = groups.map(g => ({ key: g.key, delta: g.value - (beforeMap.get(g.key) || 0), value: g.value }))
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
  const months = exploreMonthly(rows);
  const scope = exploreFilters.filter(f => f.field !== exploreDimension || !it || it.intent !== 'compare')
    .map(f => f.value).join(', ');
  const forScope = scope ? ` for ${scope}` : '';

  let text, chart = null;
  if (ask && !it.understood) {
    text = `I couldn't match "${ask.q}" to this table. I look for column names (${exploreMeasures().slice(0, 3).join(', ')}…), `
      + `member names (for example ${exploreSampleMember() || 'a fund name'}) and periods like "last 6 months", "2025" or "in March". `
      + 'Try one of the suggestions below.';
  } else if (!rows.length) {
    text = `No rows fall inside ${period.toLowerCase()}${forScope} once the current filters are applied.`;
  } else if (it && it.intent === 'rank' && exploreDimension) {
    const sorted = groups.slice().sort((a, b) => b.value - a.value);
    const pick = exploreTopN.dir === 'bottom' ? sorted.slice(-exploreTopN.n).reverse() : sorted.slice(0, exploreTopN.n);
    const sum = groups.reduce((a, g) => a + g.value, 0);
    const additive = agg !== 'avg' && sum;
    if (pick.length === 1) {
      const p = pick[0];
      const rank = exploreTopN.dir === 'bottom' ? 'lowest' : 'highest';
      text = `${p.key} has the ${rank} ${M}${forScope} in ${period.toLowerCase()}: ${exploreFmt(p.value)}`
        + (additive ? `, ${(p.value / sum * 100).toFixed(1)}% of the total.` : '.')
        + (sorted.length > 1 ? ` Next is ${(exploreTopN.dir === 'bottom' ? sorted[sorted.length - 2] : sorted[1]).key} at ${exploreFmt((exploreTopN.dir === 'bottom' ? sorted[sorted.length - 2] : sorted[1]).value)}.` : '');
    } else {
      text = `${exploreTopN.dir === 'bottom' ? 'Bottom' : 'Top'} ${pick.length} ${exploreDimension} by ${M}${forScope}, ${period.toLowerCase()}: `
        + pick.map((p, i) => `${i + 1}. ${p.key} (${exploreFmt(p.value)})`).join(', ') + '.'
        + (additive ? ` Together ${(pick.reduce((a, p) => a + p.value, 0) / sum * 100).toFixed(0)}% of the total.` : '');
    }
    chart = { type: 'bar', labels: pick.map(p => p.key), data: pick.map(p => p.value), colors: pick.map(() => exploreColor(1)) };
  } else if (it && it.intent === 'compare' && it.compare) {
    const vals = it.compare.values.map(v => ({ key: v, value: exploreAgg(exploreRows(false).filter(r => String(r[it.compare.field]) === v)),
      before: exploreAgg(exploreRows(true).filter(r => String(r[it.compare.field]) === v)) }));
    const [a, b] = vals;
    const diff = b && b.value ? (a.value - b.value) / Math.abs(b.value) * 100 : null;
    text = vals.map(v => `${v.key}: ${exploreFmt(v.value)}`).join(' vs ') + ` (${M}, ${period.toLowerCase()}).`
      + (diff !== null ? ` ${a.key} is ${Math.abs(diff).toFixed(1)}% ${diff >= 0 ? 'higher' : 'lower'} than ${b.key}.` : '')
      + vals.filter(v => v.before).map(v => { const c = exploreDelta(v.value, v.before); return ` ${v.key} ${c >= 0 ? 'rose' : 'fell'} ${Math.abs(c).toFixed(1)}% on the prior period.`; }).join('');
    chart = { type: 'bar', labels: vals.map(v => v.key), data: vals.map(v => v.value), colors: vals.map((_, i) => exploreColor((i % 6) + 1)) };
  } else if (it && it.intent === 'trend' && months.length > 1) {
    const first = months[0], last = months[months.length - 1];
    const peak = months.reduce((a, b) => (b.value > a.value ? b : a)), low = months.reduce((a, b) => (b.value < a.value ? b : a));
    const ch = exploreDelta(last.value, first.value);
    text = `${Mc}${forScope} went from ${exploreFmt(first.value)} in ${exploreIdxLabel(first.idx)} to ${exploreFmt(last.value)} in ${exploreIdxLabel(last.idx)}`
      + (ch !== null ? ` (${ch >= 0 ? '+' : ''}${ch.toFixed(1)}%).` : '.')
      + ` It peaked in ${exploreIdxLabel(peak.idx)} at ${exploreFmt(peak.value)} and was lowest in ${exploreIdxLabel(low.idx)} at ${exploreFmt(low.value)}.`;
    chart = { type: 'line', labels: months.map(m => exploreIdxLabel(m.idx)), data: months.map(m => m.value), colors: exploreColor(1) };
  } else if (it && it.intent === 'outliers' && exploreDimension) {
    const vals = groups.map(g => g.value);
    const mean = vals.reduce((a, b) => a + b, 0) / (vals.length || 1);
    const sd = Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / (vals.length || 1));
    const z = groups.map(g => ({ ...g, z: sd ? (g.value - mean) / sd : 0 })).sort((a, b) => Math.abs(b.z) - Math.abs(a.z));
    const out = z.filter(g => Math.abs(g.z) >= 2);
    text = out.length
      ? `${out.map(g => `${g.key} (${exploreFmt(g.value)}, z ${g.z.toFixed(1)})`).join(', ')} ${out.length === 1 ? 'stands' : 'stand'} out from the average ${exploreDimension} at ${exploreFmt(mean)}.`
      : `No ${exploreDimension} is more than two standard deviations from the average of ${exploreFmt(mean)}. The furthest is ${z[0] ? z[0].key + ' at ' + exploreFmt(z[0].value) : '—'}.`;
    chart = { type: 'bar', labels: z.slice(0, 6).map(g => g.key), data: z.slice(0, 6).map(g => g.value), colors: z.slice(0, 6).map(g => (Math.abs(g.z) >= 2 ? exploreColor(6) : exploreColor(1))) };
  } else if (it && it.intent === 'share' && exploreDimension && agg !== 'avg') {
    const sum = groups.reduce((a, g) => a + g.value, 0) || 1;
    const top = groups.slice().sort((a, b) => b.value - a.value).slice(0, 4);
    text = `${Mc}${forScope} in ${period.toLowerCase()} totals ${exploreFmt(sum)}. By ${exploreDimension}: `
      + top.map(g => `${g.key} ${(g.value / sum * 100).toFixed(1)}%`).join(', ') + (groups.length > 4 ? `, and ${groups.length - 4} more.` : '.');
    chart = { type: 'bar', labels: top.map(g => g.key), data: top.map(g => g.value / sum * 100), colors: top.map((_, i) => exploreColor((i % 6) + 1)), pct: true };
  } else if (d === null) {
    text = `${Mc}${forScope} is ${exploreFmt(total)} across ${rows.length.toLocaleString()} rows in ${period.toLowerCase()}. `
      + (groups.length ? `The largest ${exploreDimension} is ${groups.slice().sort((a, b) => b.value - a.value)[0].key}. ` : '')
      + 'There is no earlier period in this data to compare against.';
  } else {
    const top = moved[0], second = moved[1];
    const dir = d >= 0 ? 'rose' : 'fell';
    const pw = exploreWindow();
    const prevLabel = explorePeriod.startsWith('month:') ? exploreIdxLabel(pw.plo)
      : explorePeriod.startsWith('year:') ? String(Number(explorePeriod.slice(5)) - 1)
      : explorePeriod === 'ytd' ? 'the same months last year' : 'the prior period';
    // The question can carry a premise the data does not support ("why did it
    // fall" when it rose). Say so first, rather than explaining a fall that
    // did not happen.
    const claim = it && it.claim;
    const contra = claim && ((claim === 'down' && d > 0) || (claim === 'up' && d < 0));
    text = (contra ? `It didn't ${claim === 'down' ? 'fall' : 'rise'}. ` : '')
      + `${Mc}${forScope} ${dir} ${exploreMoveTxt(total, prevTotal)} in ${period} versus ${prevLabel}, to ${exploreFmt(total)}.`;
    // "Share of the movement" is only meaningful while the group moves are
    // roughly aligned. When they offset each other the net can be tiny and
    // the ratio explodes — 908% of a movement is arithmetic, not insight —
    // so past 100% the sentence states the offsetting instead of the share.
    const net = moved.reduce((a, m) => a + m.delta, 0);
    if (top && exploreDimension && agg !== 'avg') {
      const share = net ? (Math.abs(top.delta) / Math.abs(net)) * 100 : Infinity;
      if (isFinite(share) && share <= 100 && Math.sign(top.delta) === Math.sign(net)) {
        text += ` ${top.key} accounts for ${share.toFixed(0)}% of the movement (${top.delta >= 0 ? '+' : '-'}${exploreFmt(Math.abs(top.delta))}).`;
      } else {
        text += ` The net is small because the groups move against each other:`
          + ` ${top.key} alone ${top.delta >= 0 ? 'added' : 'removed'} ${exploreFmt(Math.abs(top.delta))}`
          + ` against a net change of ${net >= 0 ? '+' : '-'}${exploreFmt(Math.abs(net))}.`;
      }
    } else if (top && exploreDimension) {
      text += ` The biggest mover is ${top.key} (${top.delta >= 0 ? '+' : '-'}${exploreFmt(Math.abs(top.delta))}).`;
    }
    if (second && top && Math.sign(second.delta) !== Math.sign(top.delta)) {
      text += ` ${second.key} moved the other way, ${second.delta >= 0 ? 'adding' : 'removing'} ${exploreFmt(Math.abs(second.delta))}.`;
    }
    const top5 = moved.slice(0, 5);
    chart = { type: 'bar', labels: top5.map(m => m.key), data: top5.map(m => m.delta), colors: top5.map(m => (m.delta >= 0 ? exploreColor(5) : exploreColor(6))), label: 'Change' };
  }
  analysis.textContent = text;

  // What the question was understood as — or, with no question, places to
  // drill. Both are clickable.
  if (dims) {
    const chips = [];
    if (ask && it.understood) {
      if (dimsHead) dimsHead.textContent = 'Understood as';
      chips.push(`<span class="info"><b>Measure</b> ${escHtml(EXPLORE_AGG_LABEL[agg] + ' ' + exploreMeasure)}</span>`);
      if (exploreDimension) chips.push(`<span class="info"><b>By</b> ${escHtml(exploreDimension)}</span>`);
      chips.push(`<span class="info"><b>Period</b> ${escHtml(period)}</span>`);
      exploreFilters.forEach(f => chips.push(`<span class="info"><b>${escHtml(f.field)}</b> ${escHtml(f.value)}</span>`));
      if (exploreTopN) chips.push(`<span class="info"><b>${exploreTopN.dir === 'bottom' ? 'Bottom' : 'Top'}</b> ${exploreTopN.n}</span>`);
    } else {
      if (dimsHead) dimsHead.textContent = 'Drill into';
      moved.slice(0, 3).forEach(m => chips.push(`<span class="act${exploreIsOn(exploreDimension, m.key) ? ' on' : ''}" data-member="${escAttr(m.key)}" title="Filter to ${escAttr(m.key)}">${escHtml(exploreDimension)} = ${escHtml(m.key)}</span>`));
      if (!chips.length) chips.push('<span>no filters applied</span>');
    }
    dims.innerHTML = chips.join('');
    dims.querySelectorAll('[data-member]').forEach(el => el.addEventListener('click', () => exploreToggleFilter(exploreDimension, el.dataset.member)));
  }

  // Supporting visual: what the sentence is about.
  if (chart) {
    exploreAskChart = exploreChart('exploreAskChart', exploreAskChart, chart.type, chart.labels, [{
      label: chart.label || exploreMeasure, data: chart.data,
      backgroundColor: chart.colors, borderColor: chart.type === 'line' ? chart.colors : undefined,
      borderWidth: chart.type === 'line' ? 2 : 0, borderRadius: 2, pointRadius: 0, tension: 0.3,
    }], { plugins: { legend: { display: false } }, beginAtZero: chart.type !== 'line' });
  } else if (exploreAskChart) { exploreAskChart.destroy(); exploreAskChart = null; }

  exploreRenderSuggestions();

  const w = exploreWindow();
  const dc = exploreDateColumn();
  const aggSql = { sum: `SUM(${exploreMeasure})`, avg: `AVG(${exploreMeasure})`, count: `COUNT(${exploreMeasure})`, latest: `SUM(${exploreMeasure})` }[agg];
  const where = [];
  if (dc && w) where.push(agg === 'latest'
    ? `${dc} = <latest month in ${period}>`
    : `${dc} BETWEEN '${exploreIdxKey(w.lo)}-01' AND '${exploreIdxKey(w.hi)}-end'`);
  const byF = new Map();
  exploreFilters.forEach(f => { if (!byF.has(f.field)) byF.set(f.field, []); byF.get(f.field).push(`'${String(f.value).replace(/'/g, "''")}'`); });
  byF.forEach((v, f) => where.push(`${f} IN (${v.join(', ')})`));
  exploreLastCalc = [
    `-- ${EXPLORE_AGG_LABEL[agg]} ${exploreMeasure}, ${period}, grouped by ${exploreDimension || '(none)'}`,
    `SELECT ${exploreDimension || "'All'"} AS grp,`,
    `       ${aggSql} AS value`,
    `FROM   ${lmTableLabel(typeof currentTable !== 'undefined' ? currentTable : null)}`,
    where.length ? 'WHERE  ' + where.join('\n  AND  ') : '-- no date column: whole table',
    exploreDimension ? `GROUP BY ${exploreDimension}` : '',
    'ORDER BY value DESC;',
    '',
    `-- delta = value(this period) - value(prior period of equal length)`,
  ].filter(Boolean).join('\n');
  const src = document.getElementById('exploreCalcSrc');
  if (src) src.textContent = exploreLastCalc;
}

function exploreSampleMember() {
  const d = exploreDimension;
  const r = exploreBaseRows().find(x => x[d] !== null && x[d] !== undefined && x[d] !== '');
  return r ? String(r[d]) : null;
}

// Suggestions built from this table's real columns and members, so every one
// of them is guaranteed to be understood.
function exploreRenderSuggestions() {
  const host = document.getElementById('exploreSuggest');
  if (!host) return;
  const m = exploreMeasure, d = exploreDimension;
  if (!m) { host.innerHTML = ''; return; }
  const out = [];
  if (d) out.push(`Top 3 ${d} by ${m}`);
  const w = exploreWindow();
  if (w) {
    // A month that actually fell, so "why did it fall" has something to say.
    const series = (() => { const s = explorePeriod; explorePeriod = 'all'; const x = exploreMonthly(exploreRows(false)); explorePeriod = s; return x; })();
    let fell = null;
    for (let i = series.length - 1; i > 0; i--) if (series[i].value < series[i - 1].value) { fell = series[i]; break; }
    if (fell) out.push(`Why did ${m} fall in ${EXPLORE_MONTHS[((fell.idx % 12) + 12) % 12]} ${Math.floor(fell.idx / 12)}?`);
    out.push(`${m} trend over the last 6 months`);
  }
  if (d) {
    const top = exploreGroup(exploreRows(false, d), d).sort((a, b) => b.value - a.value);
    if (top.length >= 2) out.push(`Compare ${top[0].key} vs ${top[1].key}`);
    out.push(`Which ${d} is unusual?`);
  }
  host.innerHTML = out.slice(0, 4).map(s => `<button data-q="${escAttr(s)}">${escHtml(s)}</button>`).join('');
  host.querySelectorAll('[data-q]').forEach(b => b.addEventListener('click', () => exploreAsk(b.dataset.q)));
}

// ── Save as report ───────────────────────────────────────────────────────
// Builds a NEW report from what is on screen. The old version made a page
// object and never attached it to the report, so nothing appeared; and had
// it worked, saving would have overwritten whatever report was open, since
// Save updates in place while the name is unchanged.
//
// The report reproduces Explore's numbers, not just its fields: the period
// and member filters travel as visual filters (the advanced kind, which is
// stored as plain data and survives a save), and the aggregation travels too.
// "Latest" has no report equivalent, so it becomes Sum with the date pinned
// to the last month — the same number by construction.
function exploreOpenAsReport(alsoSave) {
  if (!exploreMeasure) { showToast('Pick a measure first', 'info'); return; }
  if (typeof newVisualSpec !== 'function' || typeof newReport !== 'function') { lmGoto('report'); return; }

  // Capture everything before newReport() resets report state.
  const table = typeof currentTable !== 'undefined' ? currentTable : null;
  const agg = exploreEffAgg();
  const dc = exploreDateColumn();
  const w = exploreWindow();
  const rows = exploreRows(false);
  const numeric = exploreMeasures();
  const dim = exploreDimension;
  const period = explorePeriodLabel();
  const filters = exploreFilters.slice();
  const topN = exploreTopN ? { n: exploreTopN.n, dir: exploreTopN.dir } : null;

  const dateVals = (lo, hi) => {
    if (!dc || !w) return null;
    const set = new Set();
    exploreBaseRows().forEach(r => { const i = exploreRowIdx(r, dc); if (i !== null && i >= lo && i <= hi) set.add(String(r[dc])); });
    return [...set].sort();
  };
  const windowDates = w ? dateVals(w.lo, w.hi) : null;
  let lastIdx = -Infinity;
  if (dc) rows.forEach(r => { const i = exploreRowIdx(r, dc); if (i !== null && i > lastIdx) lastIdx = i; });
  if (windowDates && windowDates.length > 400) {
    showToast('That period has too many distinct dates to carry into a report filter — pick a shorter period first', 'warn');
    return;
  }

  const created = newReport({ quiet: true });
  if (!created) return;   // the person kept their unsaved report

  const memberAdv = {};
  const byField = new Map();
  filters.forEach(f => { if (!byField.has(f.field)) byField.set(f.field, []); byField.get(f.field).push(f.value); });
  byField.forEach((vals, field) => {
    const isNum = numeric.includes(field);
    memberAdv[field] = { mode: 'advanced', join: 'or', conds: vals.map(v => ({ op: isNum ? 'eq' : 'is', val: v })) };
  });
  const dateAdv = dates => (dc && dates && dates.length && !(explorePeriod === 'all' && dates === windowDates)
    ? { [dc]: { mode: 'advanced', join: 'or', conds: dates.map(v => ({ op: 'is', val: v })) } } : {});

  // "Latest" travels as itself (each member's own latest month inside the
  // period), not as a filter to the single latest date, which kept only the
  // members that happened to report on that one day.
  const isLatest = agg === 'latest';
  const pointDates = windowDates;
  const pointLabel = isLatest && isFinite(lastIdx) ? exploreIdxLabel(lastIdx) : period;
  // Top N / bottom N: the exact members Explore ranked, in its order.
  const ranked = dim ? exploreGroup(exploreRows(false, dim), dim)
    .filter(g => g.key !== '(blank)' && Number.isFinite(g.value))
    .sort((a, b) => (topN && topN.dir === 'bottom') ? a.value - b.value : b.value - a.value) : [];
  const topMembers = topN && dim ? ranked.slice(0, topN.n).map(g => g.key) : null;
  const sortDir = topN && topN.dir === 'bottom' ? 'asc' : 'desc';
  const scope = filters.length ? ' · ' + filters.map(f => f.value).join(', ') : '';
  const page = currentPage();
  page.name = `${exploreMeasure} by ${dim || 'month'}`;

  const mk = (type, x, y, wd, h, rowField, title, dates, ranking) => {
    const v = newVisualSpec(type, x, y);
    v.w = wd; v.h = h; v.title = title;
    v.tableKey = table;
    v.rows = rowField ? [rowField] : [];
    v.values = [isLatest ? { name: exploreMeasure, agg: 'latest', dateField: dc } : { name: exploreMeasure, agg }];
    v.advFilters = Object.assign({}, memberAdv, dateAdv(dates));
    if (ranking) {
      // Same members and order as the ranked answer.
      if (topMembers) v.advFilters[rowField] = { mode: 'advanced', join: 'or', conds: topMembers.map(k => ({ op: 'is', val: k })) };
      v.sort = { by: 'value', dir: sortDir };
    }
    // Explore shows compact figures (3.43B); a report visual defaults to the
    // full number, which would make the same figure look different.
    if (v.viz && v.viz.numbers) Object.assign(v.viz.numbers, { compact: true, decimals: 2, prefix: '',
      suffix: /pct|percent/i.test(exploreMeasure) ? '%' : '' });
    page.visuals.push(v);
    return v;
  };
  const label = `${EXPLORE_AGG_LABEL[agg]} ${exploreMeasure}`;
  const rankTitle = topMembers ? `${topN.dir === 'bottom' ? 'Bottom' : 'Top'} ${topMembers.length} ${dim} by ${label}` : `${label} by ${dim}`;
  mk('card', 16, 16, 300, 150, null, `${label} · ${pointLabel}${scope}`, pointDates);
  if (dim) mk('table', 16, 182, 300, 318, dim, `${topMembers ? rankTitle : dim + ' detail'} · ${period}${scope}`, pointDates, true);
  if (dc) mk('line', 332, 16, 932, 240, dc, `${label} by month · ${period}${scope}`, windowDates);
  if (dim) mk('bar', 332, 272, 932, 228, dim, `${rankTitle} · ${period}${scope}`, pointDates, true);

  const nameInput = document.getElementById('reportNameInput');
  if (nameInput) nameInput.value = `Explore — ${exploreMeasure} by ${dim || 'month'}`;
  if (typeof lmGoto === 'function') lmGoto('report');
  renderAllViews();
  if (typeof lmRefreshChrome === 'function') lmRefreshChrome();
  if (alsoSave && typeof openReportsModal === 'function') {
    openReportsModal();
    if (nameInput) { nameInput.focus(); nameInput.select(); }
    showToast('New report built from Explore — check the name and click Save', 'info');
  } else {
    showToast(`New report with ${page.visuals.length} visuals — Save it to keep it`, 'ok');
  }
}

// ── Export ───────────────────────────────────────────────────────────────
// The ribbon's Export used to call the Pivot Builder's exportExcel, which
// looked for a pivot table this page does not have. Explore exports its own
// figures: the same numbers the page shows, through the same functions.
function exploreExportExcel() {
  if (typeof exportLibsReady === 'function' && !exportLibsReady('xlsx')) return;
  if (!exploreMeasure) { showToast('Pick a measure first', 'info'); return; }
  const agg = exploreEffAgg();
  const rows = exploreRows(false), prev = exploreRows(true);
  const total = exploreAgg(rows), prevTotal = exploreAgg(prev);
  const filt = exploreFilters.map(f => `${f.field} = ${f.value}`).join('; ') || 'none';
  const wb = XLSX.utils.book_new();
  const n = x => (isFinite(x) ? Number(x) : null);

  const kpis = [...document.querySelectorAll('#exploreKpis .lm-kpi')].map(k => [
    (k.querySelector('.l') || {}).textContent || '', (k.querySelector('.v') || {}).textContent || '', (k.querySelector('.d') || {}).textContent || '']);
  const summary = [
    ['Explore export'], [],
    ['Table', lmTableLabel(typeof currentTable !== 'undefined' ? currentTable : null)],
    ['Measure', exploreMeasure], ['Aggregation', EXPLORE_AGG_LABEL[agg]], ['By', exploreDimension || ''],
    ['Period', explorePeriodLabel()], ['Filters', filt],
    ['Question', exploreLastAsk ? exploreLastAsk.q : ''],
    ['Answer', (document.getElementById('exploreAnalysis') || {}).textContent || ''],
    ['Exported', new Date().toLocaleString()], [],
    [`${EXPLORE_AGG_LABEL[agg]} ${exploreMeasure}`, n(total)], ['Prior period', prev.length ? n(prevTotal) : ''],
    ['Change', prev.length ? n(total - prevTotal) : ''], [],
    ['KPI', 'Value', 'Detail'], ...kpis,
  ];
  const s1 = XLSX.utils.aoa_to_sheet(summary);
  s1['!cols'] = [{ wch: 26 }, { wch: 60 }, { wch: 34 }];
  XLSX.utils.book_append_sheet(wb, s1, 'Summary');

  const months = exploreMonthly(rows);
  if (months.length) {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Month', `${EXPLORE_AGG_LABEL[agg]} ${exploreMeasure}`],
      ...months.map(m => [exploreIdxLabel(m.idx), n(m.value)])]), 'Trend');
  }
  if (exploreDimension) {
    const now = exploreGroup(exploreRows(false, exploreDimension), exploreDimension);
    const before = new Map(exploreGroup(exploreRows(true, exploreDimension), exploreDimension).map(g => [g.key, g.value]));
    const hasPrev = before.size > 0;
    const body = now.sort((a, b) => b.value - a.value).map(g => {
      const b = before.get(g.key);
      return [g.key, n(g.value), hasPrev ? n(b || 0) : '', hasPrev ? n(g.value - (b || 0)) : '',
        hasPrev && b ? n((g.value - b) / Math.abs(b)) : '', exploreIsOn(exploreDimension, g.key) ? 'yes' : ''];
    });
    const ws = XLSX.utils.aoa_to_sheet([[exploreDimension, explorePeriodLabel(), 'Prior period', 'Change', 'Change %', 'Selected'], ...body]);
    // Change % as a real percentage format, not 0.1234.
    body.forEach((r, i) => { const c = ws[XLSX.utils.encode_cell({ r: i + 1, c: 4 })]; if (c && typeof c.v === 'number') c.z = '0.0%'; });
    ws['!cols'] = [{ wch: 30 }, { wch: 16 }, { wch: 16 }, { wch: 14 }, { wch: 10 }, { wch: 9 }];
    XLSX.utils.book_append_sheet(wb, ws, exportSheetName(wb, 'By ' + exploreDimension));
  }
  // The rows behind it all, so any figure can be rebuilt by hand.
  const cap = 100000;
  const rs = XLSX.utils.json_to_sheet(rows.slice(0, cap));
  XLSX.utils.book_append_sheet(wb, rs, 'Rows');
  XLSX.writeFile(wb, `Explore - ${exportSafeName(exploreMeasure + ' by ' + (exploreDimension || 'month'))} ${exportStamp()}.xlsx`);
  showToast(rows.length > cap ? `Exported — Rows sheet capped at ${cap.toLocaleString()} of ${rows.length.toLocaleString()}` : 'Exported to Excel', 'ok');
}

async function exploreExportPDF() {
  if (typeof exportLibsReady === 'function' && !exportLibsReady('pdf')) return;
  const el = document.querySelector('#exploreViewWrap .lm-explore');
  if (!el) return;
  showToast('Rendering Explore…', 'info');
  try {
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    const shot = await exportCapture(el, { width: el.scrollWidth, height: el.scrollHeight });
    exportPdfPage(doc, shot, {
      title: `Explore — ${EXPLORE_AGG_LABEL[exploreEffAgg()]} ${exploreMeasure} by ${exploreDimension || 'month'}`,
      sub: `${explorePeriodLabel()} · ${new Date().toLocaleString()}`,
    }, true);
    doc.save(`Explore - ${exportSafeName(exploreMeasure + ' by ' + (exploreDimension || 'month'))} ${exportStamp()}.pdf`);
    showToast('PDF exported', 'ok');
  } catch (e) {
    console.error('[export] explore PDF', e);
    showToast('PDF export failed: ' + e.message, 'error');
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const on = (id, ev, fn) => { const el = document.getElementById(id); if (el) el.addEventListener(ev, fn); };
  on('exploreShowCalcBtn', 'click', () => {
    const src = document.getElementById('exploreCalcSrc');
    if (src) src.classList.toggle('open');
  });
  on('exploreOpenReport', 'click', () => exploreOpenAsReport(false));
  on('exploreAskInput', 'keydown', e => { if (e.key === 'Enter') exploreAsk(e.target.value); });
  on('exploreAskBtn', 'click', () => { const i = document.getElementById('exploreAskInput'); exploreAsk(i ? i.value : ''); });
});
