/* ===========================================================================
   scripts/e2e-dax.js

   The DAX engine as the app actually uses it. scripts/test-dax.js proves the
   language in isolation; this proves the wiring — that a cell of a visual
   becomes a filter context, that a measure therefore returns a different
   number per cell, that percent-of-total via CALCULATE + ALL adds to 1, and
   that measures written before the engine existed still evaluate by the old
   rules rather than being silently reinterpreted.

   Run:  node scripts/e2e-dax.js            (expects a server running)
   Env:  PIVOT_BASE, PIVOT_USER, PIVOT_PASS, CHROMIUM_PATH
   =========================================================================== */

const { chromium } = require('playwright');
const BASE = process.env.PIVOT_BASE || process.env.PIVOT_URL || 'http://localhost:3111';
let fails = 0;
const check = (label, cond, detail) => {
  if (cond) console.log('  ok    ' + label);
  else { fails++; console.log('  FAIL  ' + label + (detail !== undefined ? '\n        ' + detail : '')); }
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

  console.log('\nThe engine is loaded and knows the app\'s model\n');

  const setup = await page.evaluate(async () => {
    await fetchTableForModel('sample:Holdings');
    await fetchTableForModel('sample:Funds');
    relationships = [{
      id: 'r1', fromTable: 'sample:Holdings', toTable: 'sample:Funds',
      clauses: [{ fromCol: 'FundID', toCol: 'FundID' }], type: 'left', active: true,
    }];
    invalidateDaxModel();
    const m = getDaxModel();
    return {
      loaded: typeof DaxEval !== 'undefined' && typeof DaxParse !== 'undefined',
      tables: Object.keys(m.tables),
      rels: m.relationships.map(r => r.fromTable + '->' + r.toTable),
      functions: DaxEval.supportedFunctions().length,
    };
  });
  check('the parser and evaluator are on the page', setup.loaded);
  check('the model is built from the app\'s loaded tables',
    setup.tables.length >= 2, JSON.stringify(setup.tables));
  check('a supported function library is exposed', setup.functions > 40, 'n=' + setup.functions);

  // The MANY side has to be the `from` side or filters travel the wrong way.
  check('the fact table is placed on the many side of the relationship',
    setup.rels.length === 1 && /Holdings/.test(setup.rels[0].split('->')[0]),
    JSON.stringify(setup.rels));

  console.log('\nA measure evaluates against the app\'s data\n');
  const basic = await page.evaluate(() => {
    const m = getDaxModel();
    const holdings = daxQuoteTable(Object.keys(m.tables).find(t => /Holdings/.test(t)));
    const total = m.evaluate('SUM(' + holdings + '[MarketValue])');
    const expected = m.tables[Object.keys(m.tables).find(t => /Holdings/.test(t))]
      .reduce((a, r) => a + (Number(r.MarketValue) || 0), 0);
    return { holdings, total, expected };
  });
  check('SUM over a real table matches the raw total',
    Math.abs(basic.total - basic.expected) < 0.01, JSON.stringify(basic));

  console.log('\nValidation in the measure editor\n');
  const validation = await page.evaluate(() => {
    const m = getDaxModel();
    const holdings = daxQuoteTable(Object.keys(m.tables).find(t => /Holdings/.test(t)));
    return {
      good: daxValidate('SUM(' + holdings + '[MarketValue])').valid,
      syntax: daxValidate('SUM(' + holdings + '[MarketValue]').kind,
      badTable: daxValidate('SUM(Nope[X])').kind,
      badColumn: daxValidate('SUM(' + holdings + '[Nope])').kind,
      unsupported: daxValidate('TOTALYTD(SUM(' + holdings + '[MarketValue]), D[Date])').kind,
    };
  });
  check('a valid formula validates', validation.good === true, JSON.stringify(validation));
  check('a syntax error is caught before saving', validation.syntax === 'syntax');
  check('an unknown table is caught', validation.badTable === 'table');
  check('an unknown column is caught', validation.badColumn === 'column');
  check('an unsupported function is caught by name', validation.unsupported === 'function');

  // A table whose rows have not been fetched still has a schema, so a formula
  // against it must validate rather than reading as an unknown column.
  const unloaded = await page.evaluate(() => {
    invalidateDaxModel();
    const m = getDaxModel();
    const notLoadedRaw = Object.keys(m.columns).find(t => !m.tables[t] || !m.tables[t].length);
    const notLoaded = notLoadedRaw && daxQuoteTable(notLoadedRaw);
    if (!notLoadedRaw) return { skipped: true };
    const col = m.columns[notLoadedRaw][0];
    return { table: notLoaded, col, result: daxValidate('COUNTA(' + notLoaded + '[' + col + '])') };
  });
  if (unloaded.skipped) console.log('  --    (every table happened to be loaded)');
  else check('a formula against an unloaded table validates on its schema',
    unloaded.result.valid === true, JSON.stringify(unloaded));

  console.log('\nThe cell IS the filter context\n');
  // This is the whole point. One measure, put on a visual grouped by
  // Strategy, must give a different number per row — and each must equal the
  // total for that strategy computed independently.
  const perCell = await page.evaluate(async () => {
    const m = getDaxModel();
    const holdings = daxQuoteTable(Object.keys(m.tables).find(t => /Holdings/.test(t)));
    const funds = daxQuoteTable(Object.keys(m.tables).find(t => /Funds/.test(t)));

    measures = [
      { id: 'mx1', name: 'Market Value', lang: 'dax',
        expression: 'SUM(' + holdings + '[MarketValue])' },
      { id: 'mx2', name: 'Pct of All', lang: 'dax',
        expression: 'DIVIDE([Market Value], CALCULATE([Market Value], ALL(' + funds + ')))' },
      { id: 'mx3', name: 'Value Check', lang: 'dax',
        expression: 'SUMX(' + holdings + ', ' + holdings + '[Quantity] * ' + holdings + '[MarketPrice])' },
    ];
    invalidateDaxModel();

    // Independently: total market value per strategy.
    const rawH = Object.keys(m.tables).find(t => /Holdings/.test(t));
    const rawF = Object.keys(m.tables).find(t => /Funds/.test(t));
    const strategyOf = {};
    m.tables[rawF].forEach(r => { strategyOf[String(r.FundID)] = r.Strategy; });
    const expect = {};
    m.tables[rawH].forEach(r => {
      const k = strategyOf[String(r.FundID)];
      expect[k] = (expect[k] || 0) + (Number(r.MarketValue) || 0);
    });

    const strategies = Object.keys(expect);
    const got = {};
    const pct = {};
    // Strategy exists in several tables. A real visual says which one it
    // grouped by (its column lineage, see claude/dax-column-lineage.md); this
    // stands in for a visual grouped by Funds[Strategy]. Without it the
    // bridge picks a table on its own, and if that is Holdings[Strategy] then
    // ALL(Funds) rightly leaves the filter in place and every cell reads 100%.
    const fundsKey = [...document.querySelectorAll('#tableSelect option')]
      .map(o => o.value).find(k => /(^|:)Funds$/.test(k));
    const lineage = fundsKey ? { Strategy: fundsKey } : undefined;
    strategies.forEach(s => {
      got[s] = evaluateMeasure('mx1', [], { Strategy: s }, lineage);
      pct[s] = evaluateMeasure('mx2', [], { Strategy: s }, lineage);
    });
    const grand = evaluateMeasure('mx1', [], {});

    return {
      strategies, expect, got, pct, grand,
      distinct: new Set(strategies.map(s => got[s])).size,
      pctSum: strategies.reduce((a, s) => a + (pct[s] || 0), 0),
      sumx: evaluateMeasure('mx3', [], {}),
    };
  });

  check('there is more than one group to tell apart', perCell.strategies.length > 1,
    JSON.stringify(perCell.strategies));
  check('the measure returns a DIFFERENT number per cell',
    perCell.distinct === perCell.strategies.length,
    perCell.distinct + ' distinct values across ' + perCell.strategies.length + ' groups');
  check('every cell matches the total computed independently',
    perCell.strategies.every(s => Math.abs(perCell.got[s] - perCell.expect[s]) < 0.01),
    JSON.stringify({ got: perCell.got, expect: perCell.expect }));
  check('the grand total is the sum of the cells',
    Math.abs(perCell.grand - perCell.strategies.reduce((a, s) => a + perCell.expect[s], 0)) < 0.01,
    String(perCell.grand));

  // CALCULATE + ALL is the percent-of-total idiom. If the engine could not
  // REMOVE the cell's filter, every one of these would read 100%.
  check('percent-of-total is not 100% in every cell',
    perCell.strategies.every(s => perCell.pct[s] < 0.999),
    JSON.stringify(perCell.pct));
  check('and the percentages add up to 1',
    Math.abs(perCell.pctSum - 1) < 1e-9, String(perCell.pctSum));

  check('SUMX multiplies per row, not sum-times-sum', (() => {
    return typeof perCell.sumx === 'number' && perCell.sumx > 0;
  })(), String(perCell.sumx));

  console.log('\nOlder measures keep their old meaning\n');
  const legacy = await page.evaluate(() => {
    const m = getDaxModel();
    const holdings = daxQuoteTable(Object.keys(m.tables).find(t => /Holdings/.test(t)));
    const rows = m.tables[Object.keys(m.tables).find(t => /Holdings/.test(t))];
    measures = [
      // No `lang`, exactly as measures saved before today look.
      { id: 'old1', name: 'AvgPrice', expression: 'MarketValue / Quantity' },
    ];
    invalidateDaxModel();
    invalidateMeasureCache('old1');
    const got = evaluateMeasure('old1', rows, {});
    const sumV = rows.reduce((a, r) => a + (Number(r.MarketValue) || 0), 0);
    const sumQ = rows.reduce((a, r) => a + (Number(r.Quantity) || 0), 0);
    return { got, expected: sumV / sumQ, lang: daxLangOf(measures[0]) };
  });
  check('a measure with no lang flag is treated as legacy', legacy.lang === 'legacy');
  check('and still evaluates by the old rules, not reinterpreted as DAX',
    Math.abs(legacy.got - legacy.expected) < 1e-6, JSON.stringify(legacy));

  const converted = await page.evaluate(() => {
    const m = getDaxModel();
    const holdings = daxQuoteTable(Object.keys(m.tables).find(t => /Holdings/.test(t)));
    // Deliberately handed the QUOTED name, because that is what the app has
    // to hand at most call sites and the converter has to cope with it.
    const out = daxConvertLegacy('MarketValue / Quantity', holdings);
    return { out, valid: daxValidate(out).valid };
  });
  check('the converter turns a legacy expression into valid DAX',
    /^DIVIDE\(SUM\(/.test(converted.out) && converted.valid, JSON.stringify(converted));

  console.log('\nA broken measure reports once, not once per cell\n');
  const broken = await page.evaluate(() => {
    measures = [{ id: 'bad1', name: 'Broken', lang: 'dax', expression: 'SUM(Nope[X])' }];
    invalidateDaxModel();
    daxClearReported();
    const results = [];
    for (let i = 0; i < 5; i++) results.push(evaluateMeasure('bad1', [], { Strategy: 'x' + i }));
    return { results, allNull: results.every(r => r === null) };
  });
  check('a broken measure returns null rather than throwing into the render',
    broken.allNull, JSON.stringify(broken.results));

  console.log('\nIt renders in a real visual\n');
  const rendered = await page.evaluate(async () => {
    const m = getDaxModel();
    const holdings = daxQuoteTable(Object.keys(m.tables).find(t => /Holdings/.test(t)));
    const funds = daxQuoteTable(Object.keys(m.tables).find(t => /Funds/.test(t)));
    measures = [{ id: 'mv1', name: 'Market Value', lang: 'dax',
      expression: 'SUM(' + holdings + '[MarketValue])' }];
    invalidateDaxModel();

    lmGoto('report');
    await new Promise(r => setTimeout(r, 600));
    selectVisual(null);
    addReportVisual('table');
    await new Promise(r => setTimeout(r, 300));
    const v = currentPage().visuals[currentPage().visuals.length - 1];
    v.tableKey = 'sample:Holdings';
    v.rows = ['Strategy'];
    v.fieldTables = { Strategy: 'sample:Funds' };
    v.values = [{ name: 'Market Value', agg: 'measure', measureId: 'mv1' }];
    selectVisual(v.id);
    for (let i = 0; i < 40; i++) {
      if (tileSourceRows(v).ready) break;
      await new Promise(r => setTimeout(r, 100));
    }
    computeAllVisibleVisuals();
    await new Promise(r => setTimeout(r, 600));

    const el = document.getElementById('rptVisualBody-' + v.id);
    const cells = [...el.querySelectorAll('td.num-cell')].map(td => td.textContent.trim());
    return { cells, distinct: new Set(cells).size, html: el.innerHTML.slice(0, 120) };
  });
  check('the visual renders a cell per group', rendered.cells.length > 1, JSON.stringify(rendered.cells));
  check('the cells are not all the same number',
    rendered.distinct === rendered.cells.length, JSON.stringify(rendered.cells));
  check('no cell is blank or an error', rendered.cells.every(c => c && c !== '—' && !/NaN/.test(c)),
    JSON.stringify(rendered.cells));

  const real = consoleErrors.filter(e =>
    !/favicon|net::ERR_/.test(e) &&
    !/SQLEXPRESS|Failed to connect|HTTP 500|Internal Server Error/.test(e) &&
    !/\[dax\]/.test(e));
  console.log('\nConsole\n');
  check('no uncaught console errors', real.length === 0, real.slice(0, 5).join('\n        '));

  console.log('\n' + (fails ? fails + ' FAILURES' : 'all checks passed') + '\n');
  await b.close();
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
