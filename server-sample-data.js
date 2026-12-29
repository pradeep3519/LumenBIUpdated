const express = require('express');
const cors = require('cors');
const { apiNotFound, errorHandler } = require('./middleware/errors');
const path = require('path');

const { env, validate } = require('./config/env');
const { sessionMiddleware, applyProxySettings, requireAuth, router: authRoutes } = require('./middleware/auth');
const { hasAnyUsers } = require('./services/users');
const uploadRoutes = require('./routes/upload');
const internalRoutes = require('./routes/internal');
const computeRoutes = require('./routes/compute');
const workspacesRoutes = require('./routes/workspaces');
const reportsRoutes = require('./routes/reports');

// Sample mode has no database at all, so SQL Server cannot be the account
// store here. Forcing local auth is what stops every sign-in paying a connect
// timeout against a server that is not there before falling back.
env.AUTH_MODE = 'local';

const envProblems = validate().filter(p => !p.startsWith('DB_NAME')); // no DB needed in sample mode
if (envProblems.length) {
  console.log('\n⚠️  Configuration problems:\n');
  envProblems.forEach(p => console.log('   • ' + p));
  console.log('');
}
// Same start-up step server.js runs: a fresh install gets one "General"
// workspace owned by the first admin, so there is somewhere to save a report.
// Until 2026-12-21 sample mode got that workspace from data/workspaces.json
// being committed to git; that file is live state and is no longer tracked.
try {
  const all = require('./services/users').listUsernames();
  const admin = (all.find(u => u.role === 'admin') || all[0] || {}).username;
  const created = require('./services/workspaces').ensureDefaultWorkspace(all.map(u => u.username), admin, false);
  if (created) console.log(`Created default workspace "${created.name}" for ${admin || 'system'}.\n`);
  require('./services/tableAccess').migrateUnassignedUploads();
} catch (e) {
  console.error('[workspaces] setup failed:', e.message);
}
if (!hasAnyUsers()) {
  console.log('⚠️  No users are set up yet. Nobody can log in until you run:  npm run adduser\n');
}
if (!env.internalSidecarSecret) {
  console.log('ℹ️  INTERNAL_SIDECAR_SECRET is not set — the optional Python compute sidecar');
  console.log('    (pyservice/) won\'t be able to read data even if it\'s running. Harmless to');
  console.log('    leave unset if you\'re not using it.\n');
}

const app = express();
applyProxySettings(app);
app.use(cors());
app.use(express.json());
app.use(sessionMiddleware());
// Never let the browser cache anything here — during development you'll be
// replacing index.html repeatedly, and a stale cached copy would make a real
// fix look like it "isn't working" even after you've saved the new file.
app.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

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

app.use(requireAuth);
app.use(express.static(path.join(__dirname, 'public')));
app.use(uploadRoutes);
// Workspaces, membership and workspace-scoped reports are file-backed, so
// they behave here exactly as they do against SQL Server. Mounting them makes
// sample mode a faithful stand-in for the real deployment — which is what
// makes it usable as a verification environment. scripts/test-governance.js
// needs these routes; before this it could only run against a live database.
//
// routes/aggregate.js is deliberately NOT mounted here: server-side GROUP BY
// needs a database by definition, and its capability endpoint already tells
// the frontend it is unavailable, so the in-browser engine is used instead.
app.use(workspacesRoutes);
app.use(reportsRoutes);
app.use(computeRoutes);
// The frontend asks this before every Report render to choose an engine.
// Answer it plainly: there is no database here, so the browser aggregates.
// (Unmounted, it used to get index.html back with a 200.)
app.get('/api/aggregate/capability', (req, res) => {
  res.json({ available: false, perUserConnection: false, identity: null });
});

// ═══════════════════════════════════════════════════════════════════════════
// SAMPLE HEDGE FUND DATA
//
// Generated with a SEEDED random number generator, so the numbers are
// identical on every restart. That matters: you can hand a report to your
// client, restart the server, and the figures still match.
//
// The tables are deliberately DENORMALISED (FundName repeats inside Holdings,
// Transactions, etc. rather than only living in Funds). This app analyses one
// table at a time and has no join engine, so each table has to carry the
// dimensions you'd want to slice by. This is also how you'd shape a reporting
// VIEW in SQL Server anyway — the joins happen once in the view, and the
// reporting layer reads something flat and fast.
// ═══════════════════════════════════════════════════════════════════════════

function mulberry32(seed) {
  return function () {
    seed |= 0; seed = seed + 0x6D2B79F5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(20260730);
const pick = arr => arr[Math.floor(rand() * arr.length)];
const between = (lo, hi) => lo + rand() * (hi - lo);
const round2 = n => Math.round(n * 100) / 100;

const MONTH_NAMES = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const iso = d => d.toISOString().slice(0, 10);
const quarterOf = m => 'Q' + (Math.floor(m / 3) + 1);

// ── 1. FUNDS ────────────────────────────────────────────────────────────────
const FUND_DEFS = [
  { FundID: 'HF-001', FundName: 'Meridian Global Macro',   Strategy: 'Global Macro',      Manager: 'A. Kaur',      InceptionDate: '2019-04-01', BaseCurrency: 'USD', drift: 0.0075, vol: 0.030 },
  { FundID: 'HF-002', FundName: 'Arcline Long/Short',      Strategy: 'Long/Short Equity', Manager: 'D. Okonkwo',   InceptionDate: '2018-01-15', BaseCurrency: 'USD', drift: 0.0090, vol: 0.038 },
  { FundID: 'HF-003', FundName: 'Kestrel Event Driven',    Strategy: 'Event Driven',      Manager: 'M. Ferreira',  InceptionDate: '2020-09-01', BaseCurrency: 'USD', drift: 0.0060, vol: 0.025 },
  { FundID: 'HF-004', FundName: 'Northwind Credit Opps',   Strategy: 'Credit',            Manager: 'S. Bhatt',     InceptionDate: '2017-06-01', BaseCurrency: 'EUR', drift: 0.0045, vol: 0.016 },
  { FundID: 'HF-005', FundName: 'Vantage Quant Systematic',Strategy: 'Quantitative',      Manager: 'L. Tanaka',    InceptionDate: '2021-02-01', BaseCurrency: 'USD', drift: 0.0082, vol: 0.033 },
  { FundID: 'HF-006', FundName: 'Silverbrook Multi-Strat', Strategy: 'Multi-Strategy',    Manager: 'R. Feld',      InceptionDate: '2016-11-01', BaseCurrency: 'GBP', drift: 0.0055, vol: 0.021 },
];

const Funds = FUND_DEFS.map(f => ({
  FundID: f.FundID,
  FundName: f.FundName,
  Strategy: f.Strategy,
  Manager: f.Manager,
  InceptionDate: f.InceptionDate,
  InceptionYear: Number(f.InceptionDate.slice(0, 4)),
  BaseCurrency: f.BaseCurrency,
  ManagementFeePct: round2(between(1.0, 2.0)),
  PerformanceFeePct: round2(between(15, 20)),
  TargetVolatilityPct: round2(f.vol * Math.sqrt(12) * 100),
}));

// ── 2. FUND PERFORMANCE (monthly NAV / AUM series) ─────────────────────────
// 30 months of history: Feb 2024 through Jul 2026.
const FundPerformance = [];
FUND_DEFS.forEach(f => {
  let nav = 100;
  let aum = between(180e6, 950e6);
  for (let i = 0; i < 30; i++) {
    const d = new Date(Date.UTC(2024, 1 + i, 1));
    const y = d.getUTCFullYear();
    const m = d.getUTCMonth();
    // Random walk: strategy drift plus noise, so each fund has its own character.
    const monthlyReturn = f.drift + (rand() - 0.5) * f.vol * 2;
    const benchReturn = 0.0055 + (rand() - 0.5) * 0.035;
    nav = nav * (1 + monthlyReturn);
    // Flows loosely track performance, as they do in reality.
    aum = aum * (1 + monthlyReturn) * (1 + (rand() - 0.45) * 0.02);
    FundPerformance.push({
      FundID: f.FundID,
      FundName: f.FundName,
      Strategy: f.Strategy,
      Manager: f.Manager,
      Date: iso(d),
      Year: y,
      Quarter: quarterOf(m),
      MonthName: MONTH_NAMES[m],
      YearMonth: `${y}-${String(m + 1).padStart(2, '0')}`,
      NAV: round2(nav),
      AUM: Math.round(aum),
      MonthlyReturnPct: round2(monthlyReturn * 100),
      BenchmarkReturnPct: round2(benchReturn * 100),
      ExcessReturnPct: round2((monthlyReturn - benchReturn) * 100),
      ManagementFeeAccrued: Math.round(aum * 0.015 / 12),
    });
  }
});

// ── 3. HOLDINGS (quarterly position snapshots) ─────────────────────────────
const SECURITIES = [
  { Ticker: 'AAPL',  Company: 'Apple Inc.',            Sector: 'Technology',       AssetClass: 'Equity',      Region: 'North America', Country: 'United States' },
  { Ticker: 'MSFT',  Company: 'Microsoft Corp.',       Sector: 'Technology',       AssetClass: 'Equity',      Region: 'North America', Country: 'United States' },
  { Ticker: 'NVDA',  Company: 'NVIDIA Corp.',          Sector: 'Technology',       AssetClass: 'Equity',      Region: 'North America', Country: 'United States' },
  { Ticker: 'JPM',   Company: 'JPMorgan Chase',        Sector: 'Financials',       AssetClass: 'Equity',      Region: 'North America', Country: 'United States' },
  { Ticker: 'HSBA',  Company: 'HSBC Holdings',         Sector: 'Financials',       AssetClass: 'Equity',      Region: 'Europe', Country: 'United Kingdom' },
  { Ticker: 'NESN',  Company: 'Nestle SA',             Sector: 'Consumer Staples', AssetClass: 'Equity',      Region: 'Europe', Country: 'Switzerland' },
  { Ticker: 'ASML',  Company: 'ASML Holding',          Sector: 'Technology',       AssetClass: 'Equity',      Region: 'Europe', Country: 'Netherlands' },
  { Ticker: 'TSM',   Company: 'Taiwan Semiconductor',  Sector: 'Technology',       AssetClass: 'Equity',      Region: 'Asia Pacific', Country: 'Taiwan' },
  { Ticker: '7203',  Company: 'Toyota Motor Corp.',    Sector: 'Consumer Disc.',   AssetClass: 'Equity',      Region: 'Asia Pacific', Country: 'Japan' },
  { Ticker: 'XOM',   Company: 'Exxon Mobil',           Sector: 'Energy',           AssetClass: 'Equity',      Region: 'North America', Country: 'United States' },
  { Ticker: 'UST10', Company: 'US Treasury 10Y',       Sector: 'Government',       AssetClass: 'Fixed Income',Region: 'North America', Country: 'United States' },
  { Ticker: 'BUND10',Company: 'German Bund 10Y',       Sector: 'Government',       AssetClass: 'Fixed Income',Region: 'Europe', Country: 'Germany' },
  { Ticker: 'HYG',   Company: 'High Yield Corp Credit',Sector: 'Corporate Credit', AssetClass: 'Fixed Income',Region: 'North America', Country: 'United States' },
  { Ticker: 'GLD',   Company: 'Gold Bullion',          Sector: 'Precious Metals',  AssetClass: 'Commodity',   Region: 'Global', Country: 'Global' },
  { Ticker: 'WTI',   Company: 'WTI Crude Futures',     Sector: 'Energy',           AssetClass: 'Commodity',   Region: 'Global', Country: 'Global' },
];

const Holdings = [];
const QUARTER_ENDS = [
  '2024-03-31','2024-06-30','2024-09-30','2024-12-31',
  '2025-03-31','2025-06-30','2025-09-30','2025-12-31',
  '2026-03-31','2026-06-30',
];
FUND_DEFS.forEach(f => {
  QUARTER_ENDS.forEach(dateStr => {
    const d = new Date(dateStr + 'T00:00:00Z');
    // Each fund holds a stable-ish subset of the universe.
    const count = 6 + Math.floor(rand() * 5);
    const chosen = [];
    while (chosen.length < count) {
      const s = pick(SECURITIES);
      if (!chosen.includes(s)) chosen.push(s);
    }
    chosen.forEach(sec => {
      const quantity = Math.round(between(2000, 90000));
      const costBasis = round2(between(20, 480));
      const marketPrice = round2(costBasis * between(0.72, 1.45));
      const marketValue = Math.round(quantity * marketPrice);
      const cost = Math.round(quantity * costBasis);
      Holdings.push({
        FundID: f.FundID,
        FundName: f.FundName,
        Strategy: f.Strategy,
        Date: dateStr,
        Year: d.getUTCFullYear(),
        Quarter: quarterOf(d.getUTCMonth()),
        Ticker: sec.Ticker,
        Company: sec.Company,
        Sector: sec.Sector,
        AssetClass: sec.AssetClass,
        Region: sec.Region,
        // Where the issuer is based (a country, or Global for commodities),
        // so the Map visual has something real to show in sample mode.
        Country: sec.Country,
        Quantity: quantity,
        CostBasis: costBasis,
        MarketPrice: marketPrice,
        CostValue: cost,
        MarketValue: marketValue,
        UnrealizedPnL: marketValue - cost,
        UnrealizedPnLPct: round2(((marketValue - cost) / cost) * 100),
      });
    });
  });
});

// ── 4. TRANSACTIONS (individual trades) ────────────────────────────────────
const Transactions = [];
let tradeSeq = 1000;
FUND_DEFS.forEach(f => {
  for (let i = 0; i < 90; i++) {
    const monthOffset = Math.floor(rand() * 30);
    const d = new Date(Date.UTC(2024, 1 + monthOffset, 1 + Math.floor(rand() * 27)));
    const sec = pick(SECURITIES);
    const side = rand() > 0.45 ? 'Buy' : 'Sell';
    const quantity = Math.round(between(500, 25000));
    const price = round2(between(20, 480));
    const gross = Math.round(quantity * price);
    const commission = Math.round(gross * between(0.0004, 0.0022));
    Transactions.push({
      TradeID: 'T-' + (tradeSeq++),
      FundID: f.FundID,
      FundName: f.FundName,
      Strategy: f.Strategy,
      Trader: pick(['J. Alvarez','P. Nwosu','C. Lindqvist','H. Iyer','B. Moreau']),
      Date: iso(d),
      Year: d.getUTCFullYear(),
      Quarter: quarterOf(d.getUTCMonth()),
      MonthName: MONTH_NAMES[d.getUTCMonth()],
      YearMonth: `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`,
      Ticker: sec.Ticker,
      Sector: sec.Sector,
      AssetClass: sec.AssetClass,
      Region: sec.Region,
      Side: side,
      Quantity: quantity,
      Price: price,
      GrossAmount: gross,
      Commission: commission,
      NetAmount: side === 'Buy' ? gross + commission : gross - commission,
    });
  }
});
Transactions.sort((a, b) => a.Date.localeCompare(b.Date));

// ── 5. INVESTORS (subscriptions per fund) ──────────────────────────────────
const INVESTOR_NAMES = [
  'Cedar Ridge Pension','Alpine Endowment','Thornbury Family Office','Blackthorn Insurance',
  'Halden University Trust','Corvus Fund of Funds','Marlow Sovereign Fund','Ridgeway Foundation',
  'Osprey Capital Partners','Linden Wealth Advisors','Fairbanks Retirement Board','Sable Trust Co.',
];
const Investors = [];
let invSeq = 500;
INVESTOR_NAMES.forEach(name => {
  const fundCount = 1 + Math.floor(rand() * 3);
  const used = [];
  for (let i = 0; i < fundCount; i++) {
    let f = pick(FUND_DEFS);
    let guard = 0;
    while (used.includes(f.FundID) && guard++ < 10) f = pick(FUND_DEFS);
    used.push(f.FundID);
    const committed = Math.round(between(5e6, 120e6) / 1e5) * 1e5;
    const contributed = Math.round(committed * between(0.55, 1.0) / 1e5) * 1e5;
    const currentValue = Math.round(contributed * between(0.88, 1.65));
    const d = new Date(Date.UTC(2024, Math.floor(rand() * 24), 1 + Math.floor(rand() * 27)));
    Investors.push({
      InvestorID: 'INV-' + (invSeq++),
      InvestorName: name,
      InvestorType: pick(['Pension Fund','Endowment','Family Office','Insurance','Fund of Funds','Sovereign Wealth']),
      Region: pick(['North America','Europe','Asia Pacific','Middle East']),
      FundID: f.FundID,
      FundName: f.FundName,
      Strategy: f.Strategy,
      CommitmentDate: iso(d),
      Year: d.getUTCFullYear(),
      Quarter: quarterOf(d.getUTCMonth()),
      CommittedCapital: committed,
      ContributedCapital: contributed,
      UnfundedCommitment: committed - contributed,
      CurrentValue: currentValue,
      NetGain: currentValue - contributed,
      NetGainPct: round2(((currentValue - contributed) / contributed) * 100),
    });
  }
});

// ── Table registry ──────────────────────────────────────────────────────────
// Numeric vs. dimension is now auto-detected from the generated rows — the
// same technique services/uploads.js uses for a CSV — rather than declared
// by hand. One real trade-off worth knowing: a column like "InceptionYear"
// IS numeric data, so auto-detection classifies it as a measure even though
// summing years is meaningless. SQL Server's own column types have exactly
// the same blind spot (an int is an int, whether it's an amount or a year).
// Rather than special-case "year" by name, that's what the metadata admin
// panel's per-column override is for — fix it once, same as you would for
// a live SQL table.
function inferColumnTypes(rows) {
  if (!rows.length) return { numeric: [], dimensions: [] };
  const cols = Object.keys(rows[0]);
  const numeric = cols.filter(c => rows.every(r => r[c] === null || typeof r[c] === 'number'));
  return { numeric, dimensions: cols.filter(c => !numeric.includes(c)) };
}

const TABLES = {
  FundPerformance: {
    label: 'Fund Performance (monthly NAV)',
    description: 'Monthly NAV, AUM and returns per fund — 30 months, Feb 2024 to Jul 2026.',
    rows: FundPerformance,
  },
  Holdings: {
    label: 'Holdings (quarterly positions)',
    description: 'Position-level snapshots at each quarter end, with cost, market value and unrealised P&L.',
    rows: Holdings,
  },
  Transactions: {
    label: 'Transactions (trades)',
    description: 'Individual buy/sell trades with quantity, price, commission and net amount.',
    rows: Transactions,
  },
  Investors: {
    label: 'Investors (subscriptions)',
    description: 'Investor commitments per fund, contributed capital and current value.',
    rows: Investors,
  },
  Funds: {
    label: 'Funds (reference)',
    description: 'One row per fund — strategy, manager, inception and fee terms.',
    rows: Funds,
  },
};

// ── APIs ────────────────────────────────────────────────────────────────────
// Sample mode now runs through the exact same routes/api.js, routes/metadata.js
// and services/uploads.js that a real SQL Server deployment uses — the only
// thing specific to this file is registering the seeded rows as tables.
const metadataStore = require('./services/metadataStore');
const sampleData = require('./services/sampleData');
const uploads = require('./services/uploads');
const apiRoutes = require('./routes/api');
const metadataRoutes = require('./routes/metadata');
app.use(apiRoutes);
app.use(metadataRoutes);

// Unknown /api/ paths answer 404 JSON; everything else is client-side view
// routing and gets the app shell. Thrown errors end in errorHandler.
app.use(apiNotFound);
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});
app.use(errorHandler);

async function startSampleServer() {
  await metadataStore.initFileBackendOnly();
  for (const [key, t] of Object.entries(TABLES)) {
    sampleData.registerTable(key, t.rows);
    const { numeric, dimensions } = inferColumnTypes(t.rows);
    const columns = [
      ...numeric.map((name, i) => ({ name, inferredKind: 'numeric', ordinal: i })),
      ...dimensions.map((name, i) => ({ name, inferredKind: 'dimension', ordinal: numeric.length + i })),
    ];
    await metadataStore.registerSampleTable({ key, label: t.label, columns });
  }
  await uploads.reconcileWithMetadataStore();
  const total = Object.values(TABLES).reduce((a, t) => a + t.rows.length, 0);
  app.listen(env.PORT, () => {
    console.log(`\nPivot Reporter running at http://localhost:${env.PORT}`);
    console.log(`    ${Object.keys(TABLES).length} tables, ${total} rows of sample hedge fund data\n`);
    Object.entries(TABLES).forEach(([k, t]) => console.log(`    \u2022 ${k.padEnd(17)} ${String(t.rows.length).padStart(5)} rows`));
    console.log('');
  });
}

startSampleServer().catch(e => { console.error('[startup] sample initialization failed:', e); process.exitCode = 1; });