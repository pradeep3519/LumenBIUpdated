/* ===========================================================================
   scripts/e2e-model-relationships.js

   Since 2026-08-22 a relationship no longer materialises a combined table.
   Tables stay separate and a visual joins across them on demand — so the
   thing that has to be true is not "a table was created" but "the numbers a
   joined visual shows are right".

   That can only be checked at runtime, which is what this does: it defines
   real relationships over the sample data, builds a visual whose measure and
   category live in different tables, and compares every total against an
   answer computed independently in the test. It also pins the parts that are
   easy to get quietly wrong — the fact table must be the join base (or every
   total is multiplied), a shared column name must resolve to the table that
   was asked for, and a genuinely unrelated table must still be refused.

   Run:  node scripts/e2e-model-relationships.js    (expects a server running)
   Env:  PIVOT_BASE, PIVOT_USER, PIVOT_PASS, CHROMIUM_PATH
   =========================================================================== */

const { chromium } = require('playwright');
const BASE = process.env.PIVOT_BASE || process.env.PIVOT_URL || 'http://localhost:3111';
let fails = 0;
const check = (label, cond, detail) => {
  if (cond) console.log('  ok    ' + label);
  else { fails++; console.log('  FAIL  ' + label + (detail ? '\n        ' + detail : '')); }
};

(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || process.env.PW_CHROME || undefined });
  const page = await b.newPage({ viewport: { width: 1600, height: 950 } });
  const consoleErrors = [];
  page.on('console', m => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  page.on('pageerror', e => consoleErrors.push('pageerror: ' + e.message));

  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await page.fill('#username', process.env.PIVOT_USER || 'e2etest');
  await page.fill('#password', process.env.PIVOT_PASS || 'e2etest123');
  await page.click('button[type=submit]');
  await page.waitForURL(u => !String(u).includes('login'), { timeout: 20000 });
  await page.waitForTimeout(2500);
  await page.evaluate(async () => { currentTable = 'sample:Holdings'; await boot(); });
  await page.waitForTimeout(1500);
  consoleErrors.length = 0;

  console.log('\nThe combined table is gone\n');
  const picker = await page.evaluate(() => {
    const sel = document.getElementById('tableSelect');
    return {
      groups: [...sel.querySelectorAll('optgroup')].map(g => g.label),
      values: [...sel.querySelectorAll('option')].map(o => o.value),
    };
  });
  check('no "Model" combined entry in the table picker',
    !picker.groups.includes('Model') && !picker.values.includes('model'), JSON.stringify(picker));
  check('the real tables are all still listed separately',
    picker.values.filter(v => v.startsWith('sample:')).length >= 4, JSON.stringify(picker.values));

  console.log('\nRelating two tables\n');
  // Holdings is the fact (many rows, has FundID); Funds is the dimension
  // (one row per fund, carries FundName / Strategy).
  const rel = await page.evaluate(async () => {
    await fetchTableForModel('sample:Holdings');
    await fetchTableForModel('sample:Funds');
    modelCards = [
      { table: 'sample:Holdings', x: 0, y: 0 },
      { table: 'sample:Funds', x: 250, y: 0 },
    ];
    relationships = [];
    const realFetchApi = fetchApi;
    fetchApi = async url => url === '/api/metadata/relationships'
      ? { relationships: [{
          from: { table: 'sample:Holdings', column: 'FundID' },
          to: { table: 'sample:Funds', column: 'FundID' },
          source: 'discovered',
        }] }
      : realFetchApi(url);
    await lmAutodetectRelationships();
    fetchApi = realFetchApi;
    invalidateModelJoins();
    return {
      holdings: tableCache['sample:Holdings'].rows.length,
      funds: tableCache['sample:Funds'].rows.length,
      relationshipCount: relationships.length,
      joinColumn: relationships[0]?.clauses?.[0]?.fromCol,
      related: tablesAreRelated(['sample:Holdings', 'sample:Funds']),
      unrelated: tablesAreRelated(['sample:Holdings', 'sample:Investors']),
    };
  });
  check('autodetect uses the SQL-discovered key for tables on the canvas',
    rel.relationshipCount === 1 && rel.joinColumn === 'FundID', JSON.stringify(rel));
  check('the two tables read as related', rel.related === true, JSON.stringify(rel));
  check('an unrelated pair still reads as unrelated', rel.unrelated === false, JSON.stringify(rel));

  const plan = await page.evaluate(() => modelPlan(['sample:Funds', 'sample:Holdings']));
  check('the plan starts from the fact table, not the dimension',
    plan.base === 'sample:Holdings', JSON.stringify(plan));
  check('the plan is one join', plan.ok && plan.edges.length === 1, JSON.stringify(plan));

  console.log('\nA visual across two tables\n');
  await page.evaluate(() => lmGoto('report'));
  await page.waitForTimeout(900);

  const built = await page.evaluate(async () => {
    addReportVisual('column');
    await new Promise(r => setTimeout(r, 300));
    const v = currentPage().visuals[0];
    v.tableKey = 'sample:Holdings';
    v.title = 'Market value by strategy';
    // The measure is on the fact table…
    addFieldToVisualDefaultWell(v, { field: 'MarketValue', isMeasure: false, table: 'sample:Holdings' });
    // …and the category is on the dimension. This is the whole point.
    const accepted = addFieldToVisualDefaultWell(v, { field: 'Strategy', isMeasure: false, table: 'sample:Funds' });
    selectVisual(v.id);
    await new Promise(r => setTimeout(r, 400));
    return {
      accepted,
      rows: v.rows.slice(),
      values: v.values.map(x => x.name),
      fieldTables: Object.assign({}, v.fieldTables),
      tables: visualTables(v),
      multi: visualIsMultiTable(v),
    };
  });
  check('a field from a related table is accepted', built.accepted === true, JSON.stringify(built));
  check('the dimension lands on an axis and the measure in Values',
    built.rows.includes('Strategy') && built.values.includes('MarketValue'), JSON.stringify(built));
  check('the visual records which table each field came from',
    built.fieldTables.Strategy === 'sample:Funds' && built.fieldTables.MarketValue === 'sample:Holdings',
    JSON.stringify(built.fieldTables));
  check('the visual is recognised as spanning two tables',
    built.multi && built.tables.length === 2, JSON.stringify(built.tables));

  // Wait for the join, then check the numbers against a hand-computed answer.
  const numbers = await page.evaluate(async () => {
    const v = currentPage().visuals[0];
    for (let i = 0; i < 40; i++) {
      const s = tileSourceRows(v);
      if (s.ready) break;
      await new Promise(r => setTimeout(r, 100));
    }
    const src = tileSourceRows(v);
    const chart = computeTileChartData(v, src.rows);

    // The same answer worked out independently: map FundID -> Strategy from
    // the dimension, then sum MarketValue per strategy over the fact rows.
    const strategyOf = {};
    tableCache['sample:Funds'].rows.forEach(r => { strategyOf[String(r.FundID)] = r.Strategy; });
    const expect = {};
    tableCache['sample:Holdings'].rows.forEach(r => {
      const k = strategyOf[String(r.FundID)];
      expect[k] = (expect[k] || 0) + (Number(r.MarketValue) || 0);
    });

    const got = {};
    chart.labels.forEach((l, i) => { got[l] = chart.datasets[0].data[i]; });

    return {
      joined: !!src.joined,
      joinedRowCount: src.rows.length,
      factRowCount: tableCache['sample:Holdings'].rows.length,
      labels: chart.labels,
      matches: Object.keys(expect).every(k => Math.abs((got[k] || 0) - expect[k]) < 0.01),
      sampleExpected: expect[chart.labels[0]],
      sampleGot: got[chart.labels[0]],
      hasStrategyColumn: Object.prototype.hasOwnProperty.call(src.rows[0] || {}, 'Strategy'),
    };
  });
  check('the rows really are joined', numbers.joined === true, JSON.stringify(numbers));
  check('the join keeps the fact grain — no row multiplication',
    numbers.joinedRowCount === numbers.factRowCount, JSON.stringify(numbers));
  check('the dimension column arrives under its own plain name',
    numbers.hasStrategyColumn, JSON.stringify(numbers));
  check('the visual groups by the dimension', numbers.labels.length > 1, JSON.stringify(numbers.labels));
  check('every total matches an independently computed answer',
    numbers.matches, JSON.stringify(numbers));

  console.log('\nTop N over a joined visual\n');
  // "Top 10 sales by product" — the shape the whole feature exists for: a
  // measure on the fact, a category on the dimension, ranked.
  const topn = await page.evaluate(async () => {
    const v = currentPage().visuals[0];
    const field = v.rows[0];
    fltAddField('visual', field);
    const state = fltScopeState('visual');
    state.meta[field].mode = 'topn';
    state.meta[field].n = 2;
    state.meta[field].by = 'MarketValue';
    state.meta[field].dir = 'top';
    await new Promise(r => setTimeout(r, 400));

    const src = tileSourceRows(v);
    const out = applyReportScopedFilters(src.rows, v);
    const kept = [...new Set(out.map(r => String(r[field])))];

    // Independently: the two strategies with the largest total.
    const totals = {};
    src.rows.forEach(r => {
      const k = String(r[field]);
      totals[k] = (totals[k] || 0) + (Number(r.MarketValue) || 0);
    });
    const expect = Object.entries(totals).sort((a, b) => b[1] - a[1]).slice(0, 2).map(e => e[0]);
    return { kept: kept.sort(), expect: expect.sort(), all: Object.keys(totals).length };
  });
  check('Top N ranks the joined dimension, not the raw fact rows',
    topn.all > 2 && JSON.stringify(topn.kept) === JSON.stringify(topn.expect), JSON.stringify(topn));
  await page.evaluate(() => fltClearAllFilters());

  console.log('\nThree tables, two hops\n');
  // Transactions and Investors are not related to each other; both relate to
  // Funds. A visual using all three has to route through the middle table.
  const chain = await page.evaluate(async () => {
    await fetchTableForModel('sample:Transactions');
    await fetchTableForModel('sample:Investors');
    relationships.push(
      { id: 'r2', fromTable: 'sample:Transactions', toTable: 'sample:Funds',
        clauses: [{ fromCol: 'FundID', toCol: 'FundID' }], type: 'left', active: true },
      { id: 'r3', fromTable: 'sample:Investors', toTable: 'sample:Funds',
        clauses: [{ fromCol: 'FundID', toCol: 'FundID' }], type: 'left', active: true });
    invalidateModelJoins();
    const direct = tablesAreRelated(['sample:Transactions', 'sample:Investors']);
    const plan = modelPlan(['sample:Transactions', 'sample:Investors']);
    return { direct, base: plan.base, hops: plan.edges.length, ok: plan.ok, tables: plan.tables.length };
  });
  check('two tables joined only through a third still read as related', chain.direct === true, JSON.stringify(chain));
  check('the plan routes through the middle table', chain.ok && chain.hops === 2 && chain.tables === 3,
    JSON.stringify(chain));

  console.log('\nA name in two tables keeps the meaning that was asked for\n');
  const clash = await page.evaluate(async () => {
    const a = availableTables.find(t => t.key === 'sample:Holdings');
    const bTab = availableTables.find(t => t.key === 'sample:Funds');
    const aCols = [...(a.numeric || []), ...(a.dimensions || [])];
    const bCols = [...(bTab.numeric || []), ...(bTab.dimensions || [])];
    const shared = bCols.find(c => aCols.includes(c) && c !== 'FundID');
    if (!shared) return { skipped: true };

    const spec = {
      id: 'clash', type: 'table', tableKey: 'sample:Holdings',
      rows: [shared], cols: [], values: [{ name: 'MarketValue', agg: 'sum' }],
      // Explicitly the DIMENSION's copy of the shared name.
      fieldTables: { [shared]: 'sample:Funds', MarketValue: 'sample:Holdings' },
      viz: JSON.parse(JSON.stringify(DEFAULT_VIZ)), filters: {},
    };
    for (let i = 0; i < 40; i++) { if (tileSourceRows(spec).ready) break; await new Promise(r => setTimeout(r, 100)); }
    const src = tileSourceRows(spec);
    const row0 = src.rows[0] || {};

    // The value under the plain name must be the dimension's, i.e. it must
    // match what the Funds row for that FundID says.
    const fundOf = {};
    tableCache['sample:Funds'].rows.forEach(r => { fundOf[String(r.FundID)] = r[shared]; });
    const correct = src.rows.every(r => String(r[shared]) === String(fundOf[String(r.FundID)]));
    return {
      shared,
      hasPlainName: Object.prototype.hasOwnProperty.call(row0, shared),
      qualifiedOther: Object.keys(row0).some(k => k.endsWith('.' + shared)),
      correct,
    };
  });
  if (clash.skipped) {
    console.log('  --    (no shared column name between these two tables to test)');
  } else {
    check('the requested table keeps the plain column name', clash.hasPlainName, JSON.stringify(clash));
    check('the other one is qualified rather than lost', clash.qualifiedOther, JSON.stringify(clash));
    check('and the plain name really holds the requested table\'s values', clash.correct, JSON.stringify(clash));
  }

  console.log('\nUnrelated tables are refused, not silently wrong\n');
  const refused = await page.evaluate(async () => {
    // The three-table section above deliberately related everything through
    // Funds, so put the model back to the single relationship this check is
    // about — otherwise it would be asserting that a related table is
    // unrelated, which is not the behaviour anyone wants.
    const saved = relationships.slice();
    relationships = relationships.filter(r => r.id === 'r1');
    invalidateModelJoins();

    selectVisual(null);
    addReportVisual('column');
    await new Promise(r => setTimeout(r, 300));
    const v = currentPage().visuals[currentPage().visuals.length - 1];
    v.tableKey = 'sample:Holdings';
    addFieldToVisualDefaultWell(v, { field: 'MarketValue', isMeasure: false, table: 'sample:Holdings' });
    const accepted = addFieldToVisualDefaultWell(v, { field: 'InvestorType', isMeasure: false, table: 'sample:Investors' });
    const out = { accepted, rows: v.rows.slice() };
    relationships = saved;
    invalidateModelJoins();
    return out;
  });
  check('a field from an unrelated table is refused',
    refused.accepted === false && !refused.rows.includes('InvestorType'), JSON.stringify(refused));

  console.log('\nEditing the model reaches the visuals\n');
  const rebuilt = await page.evaluate(async () => {
    const v = currentPage().visuals[0];
    const before = tileSourceRows(v).rows.length;
    // Deactivate the relationship: the visual must stop being able to resolve.
    relationships[0].active = false;
    invalidateModelCache();
    await new Promise(r => setTimeout(r, 400));
    const after = tileSourceRows(v);
    relationships[0].active = true;
    invalidateModelCache();
    await new Promise(r => setTimeout(r, 400));
    const restored = tileSourceRows(v);
    return { before, unrelatedNow: !!after.unrelated, restored: restored.rows.length };
  });
  check('turning the relationship off makes the visual say so',
    rebuilt.unrelatedNow === true, JSON.stringify(rebuilt));
  check('turning it back on restores the visual',
    rebuilt.restored === rebuilt.before && rebuilt.before > 0, JSON.stringify(rebuilt));

  console.log('\nA joined visual is never pushed down to SQL\n');
  const pushdown = await page.evaluate(() => {
    const v = currentPage().visuals[0];
    return { multi: visualIsMultiTable(v) };
  });
  check('the multi-table visual is flagged so the pushdown skips it', pushdown.multi === true);

  console.log('\nA join that duplicates rows is flagged\n');
  // The sound one-to-many visual from above has no warning.
  const sound = await page.evaluate(async () => {
    const v = currentPage().visuals[0];
    renderReportCanvas();
    await new Promise(r => setTimeout(r, 300));
    return { warn: !!document.querySelector(`.rpt-visual[data-id="${v.id}"] .rpt-visual-warn`), fanout: tileSourceRows(v).fanout };
  });
  check('a sound one-to-many join shows no warning', !sound.warn && Array.isArray(sound.fanout) && sound.fanout.length === 0, JSON.stringify(sound));

  // Holdings and Fund Performance both repeat FundID: joining them
  // multiplies every holding by every month of its fund.
  const mm = await page.evaluate(async () => {
    await fetchTableForModel('sample:FundPerformance');
    relationships.push({ id: 'relMM', fromTable: 'sample:Holdings', toTable: 'sample:FundPerformance',
      clauses: [{ fromCol: 'FundID', toCol: 'FundID' }], type: 'left', active: true });
    invalidateModelJoins();
    addReportVisual('column');
    const v = currentPage().visuals[currentPage().visuals.length - 1];
    v.tableKey = 'sample:Holdings';
    addFieldToVisualDefaultWell(v, { field: 'MarketValue', isMeasure: false, table: 'sample:Holdings' });
    addFieldToVisualDefaultWell(v, { field: 'Manager', isMeasure: false, table: 'sample:FundPerformance' });
    for (let i = 0; i < 40 && !tileSourceRows(v).ready; i++) await new Promise(r => setTimeout(r, 100));
    renderReportCanvas();
    await new Promise(r => setTimeout(r, 400));
    const warn = document.querySelector(`.rpt-visual[data-id="${v.id}"] .rpt-visual-warn`);
    const src = tileSourceRows(v);
    return { id: v.id, text: warn && warn.textContent, tip: warn && warn.title, fanout: src.fanout,
      holdings: tableCache['sample:Holdings'].rows.length, rows: src.rows.length };
  });
  check('the many-to-many visual says its totals may be inflated', mm.text === 'Totals may be inflated', JSON.stringify(mm));
  check('...and the fan-out is measured, not guessed',
    mm.fanout && mm.fanout.length === 1 && mm.fanout[0].before === mm.holdings && mm.fanout[0].after === mm.rows && mm.rows > mm.holdings,
    JSON.stringify(mm.fanout));
  check('...with the tables and row counts in the explanation',
    /Holdings/.test(mm.tip || '') && /Fund Performance/.test(mm.tip || '') && (mm.tip || '').includes(mm.holdings.toLocaleString()), mm.tip);

  const fixed = await page.evaluate(async id => {
    relationships = relationships.filter(r => r.id !== 'relMM');
    relationships.push({ id: 'relOK', fromTable: 'sample:Holdings', toTable: 'sample:FundPerformance',
      clauses: [{ fromCol: 'FundID', toCol: 'FundID' }, { fromCol: 'Date', toCol: 'Date' }], type: 'left', active: true });
    invalidateModelJoins();
    const v = findVisual(id);
    for (let i = 0; i < 40 && !tileSourceRows(v).ready; i++) await new Promise(r => setTimeout(r, 100));
    renderReportCanvas();
    await new Promise(r => setTimeout(r, 400));
    const out = { warn: !!document.querySelector(`.rpt-visual[data-id="${id}"] .rpt-visual-warn`), fanout: tileSourceRows(v).fanout };
    relationships = relationships.filter(r => r.id !== 'relOK');
    currentPage().visuals = currentPage().visuals.filter(x => x.id !== id);
    invalidateModelJoins();
    return out;
  }, mm.id);
  check('joining on a key that is unique on the far side clears the warning',
    !fixed.warn && Array.isArray(fixed.fanout) && fixed.fanout.length === 0, JSON.stringify(fixed));

  console.log('\nDashboard uses the same resolution\n');
  const dash = await page.evaluate(async () => {
    const spec = {
      id: 'tile-test', type: 'column', tableKey: 'sample:Holdings',
      rows: ['Strategy'], cols: [], values: [{ name: 'MarketValue', agg: 'sum' }],
      fieldTables: { Strategy: 'sample:Funds', MarketValue: 'sample:Holdings' },
      viz: JSON.parse(JSON.stringify(DEFAULT_VIZ)), filters: {},
    };
    for (let i = 0; i < 40; i++) {
      if (tileSourceRows(spec).ready) break;
      await new Promise(r => setTimeout(r, 100));
    }
    const src = tileSourceRows(spec);
    const chart = computeTileChartData(spec, src.rows);
    return { joined: !!src.joined, labels: chart ? chart.labels.length : 0 };
  });
  check('a dashboard tile resolves across the same relationship',
    dash.joined === true && dash.labels > 1, JSON.stringify(dash));

  const real = consoleErrors.filter(e =>
    !/favicon|net::ERR_/.test(e) &&
    !/SQLEXPRESS|Failed to connect|HTTP 500|Internal Server Error/.test(e));
  console.log('\nConsole\n');
  check('no uncaught console errors', real.length === 0, real.slice(0, 5).join('\n        '));

  console.log('\n' + (fails ? fails + ' FAILURES' : 'all checks passed') + '\n');
  await b.close();
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
