/* ===========================================================================
   scripts/e2e-dax-columns.js

   Calculated columns, and the table a formula belongs to.

   A calculated column is not a measure with different plumbing. It is
   evaluated once per row OF ITS TABLE, in a row context, so a bare column
   reference is normal here and an error in a measure; and an aggregation
   inside one sees the whole table, because a row context filters nothing.
   Both of those are checked here against real numbers rather than asserted.

   The rest is what makes DAX writable in this app: the home table a measure
   or column belongs to, so an unqualified [Column] resolves somewhere
   definite; corrections for a formula that does not work (a misspelling, a
   column that lives in another table, a bare column in a measure); and
   rewrites for one that does (SUMX instead of SUM x SUM, DIVIDE instead of
   /, a qualified name instead of a bare one).

   Run:  node scripts/e2e-dax-columns.js    (expects a server running)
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
  await page.evaluate(async () => {
    await fetchTableForModel('sample:Holdings');
    await fetchTableForModel('sample:Funds');
    relationships = [{ id: 'r1', fromTable: 'sample:Holdings', toTable: 'sample:Funds',
      clauses: [{ fromCol: 'FundID', toCol: 'FundID' }], type: 'left', active: true }];
    daxColumns = [];
    measures = [];
    invalidateDaxModel();
  });
  consoleErrors.length = 0;

  console.log('\nA calculated column belongs to a table\n');
  const added = await page.evaluate(() => {
    const H = daxQuoteTable(daxTableNames().byKey['sample:Holdings']);
    const r = addDaxColumn({
      name: 'NetPnL', table: 'sample:Holdings',
      expression: H + '[MarketValue] - ' + H + '[CostValue]',
    });
    const rows = tableCache['sample:Holdings'].rows;
    const expected = rows.map(x => (Number(x.MarketValue) || 0) - (Number(x.CostValue) || 0));
    return {
      ok: r.ok, error: r.error,
      got: rows.slice(0, 5).map(x => x.NetPnL),
      expected: expected.slice(0, 5),
      allMatch: rows.every((x, i) => Math.abs((x.NetPnL || 0) - expected[i]) < 0.01),
      col: daxColumns[0] && { table: daxColumns[0].table, type: daxColumns[0].dataType, err: daxColumns[0].error },
    };
  });
  check('a DAX calculated column saves', added.ok === true, added.error);
  check('it is written onto every row of its own table', added.allMatch, JSON.stringify(added));
  check('it records the table it belongs to',
    added.col && added.col.table === 'sample:Holdings' && !added.col.err, JSON.stringify(added.col));
  check('its type is detected', added.col && added.col.type === 'number', JSON.stringify(added.col));

  const inFields = await page.evaluate(() => {
    const meta = availableTables.find(t => t.key === 'sample:Holdings');
    const other = availableTables.find(t => t.key === 'sample:Funds');
    return {
      onOwnTable: (meta.numeric || []).includes('NetPnL'),
      notOnOthers: !(other.numeric || []).includes('NetPnL') && !(other.dimensions || []).includes('NetPnL'),
    };
  });
  check('it appears in the Fields pane under its own table', inFields.onOwnTable, JSON.stringify(inFields));
  check('and not under any other table', inFields.notOnOthers, JSON.stringify(inFields));

  console.log('\nRow context, which is what makes it a column\n');
  // A bare column reference is the CURRENT ROW here, and an error in a
  // measure. That difference is the definition of the two things.
  const rowCtx = await page.evaluate(() => {
    const H = daxQuoteTable(daxTableNames().byKey['sample:Holdings']);
    const bare = daxValidate(H + '[MarketValue] * 2', { mode: 'column', homeTable: 'sample:Holdings' });
    const asMeasure = daxValidate(H + '[MarketValue] * 2', { mode: 'measure', homeTable: 'sample:Holdings' });
    // Unqualified, resolved through the home table.
    const unqualified = daxValidate('[MarketValue] * 2', { mode: 'column', homeTable: 'sample:Holdings' });
    return { bare: bare.valid, asMeasure: asMeasure.valid, asMeasureKind: asMeasure.kind,
             unqualified: unqualified.valid };
  });
  check('a bare column is valid in a calculated column', rowCtx.bare === true, JSON.stringify(rowCtx));
  check('the same formula is refused as a measure, by name',
    rowCtx.asMeasure === false && rowCtx.asMeasureKind === 'naked-column', JSON.stringify(rowCtx));
  check('an unqualified column resolves through the home table',
    rowCtx.unqualified === true, JSON.stringify(rowCtx));

  // An aggregation inside a calculated column sees the WHOLE table — a row
  // context filters nothing. This is the share-of-total idiom.
  const share = await page.evaluate(() => {
    const H = daxQuoteTable(daxTableNames().byKey['sample:Holdings']);
    const r = addDaxColumn({
      name: 'ShareOfTotal', table: 'sample:Holdings',
      expression: 'DIVIDE(' + H + '[MarketValue], SUM(' + H + '[MarketValue]))',
    });
    const rows = tableCache['sample:Holdings'].rows;
    const total = rows.reduce((a, x) => a + (Number(x.MarketValue) || 0), 0);
    const sum = rows.reduce((a, x) => a + (x.ShareOfTotal || 0), 0);
    return { ok: r.ok, error: r.error, sum,
      first: rows[0].ShareOfTotal, expectFirst: rows[0].MarketValue / total };
  });
  check('an aggregation inside a column sees the whole table',
    share.ok && Math.abs(share.first - share.expectFirst) < 1e-9, JSON.stringify(share));
  check('so the shares add up to 1', Math.abs(share.sum - 1) < 1e-9, String(share.sum));

  console.log('\nRELATED reaches the other table\n');
  const related = await page.evaluate(() => {
    const H = daxQuoteTable(daxTableNames().byKey['sample:Holdings']);
    const F = daxQuoteTable(daxTableNames().byKey['sample:Funds']);
    const r = addDaxColumn({
      name: 'FundStrategy', table: 'sample:Holdings',
      expression: 'RELATED(' + F + '[Strategy])',
    });
    const rows = tableCache['sample:Holdings'].rows;
    const strategyOf = {};
    tableCache['sample:Funds'].rows.forEach(x => { strategyOf[String(x.FundID)] = x.Strategy; });
    return {
      ok: r.ok, error: r.error,
      allMatch: rows.every(x => x.FundStrategy === strategyOf[String(x.FundID)]),
      sample: rows[0].FundStrategy,
      type: (daxColumns.find(c => c.name === 'FundStrategy') || {}).dataType,
    };
  });
  check('RELATED pulls a value from the related table', related.ok && related.allMatch,
    JSON.stringify(related));
  check('a text result is typed as text', related.type === 'text', related.type);

  console.log('\nOne column can build on another\n');
  const chained = await page.evaluate(() => {
    const H = daxQuoteTable(daxTableNames().byKey['sample:Holdings']);
    daxColumns = daxColumns.filter(c => c.name === 'NetPnL');
    const bb = addDaxColumn({ name: 'PnLDoubled', table: 'sample:Holdings',
      expression: H + '[NetPnL] * 2' });
    const a = addDaxColumn({ name: 'PnLBand', table: 'sample:Holdings',
      expression: 'IF(' + H + '[PnLDoubled] > 0, "up", "down")' });

    // Now put them in the WRONG order and recompute from scratch, which is what
    // a table reload does. Nothing but the dependency sort saves this.
    daxColumns.reverse();
    tableCache['sample:Holdings'].rows.forEach(r => {
      delete r.PnLDoubled; delete r.PnLBand;
    });
    applyDaxColumns('sample:Holdings');
    const rows = tableCache['sample:Holdings'].rows;
    return {
      a: a.ok, b: bb.ok,
      correct: rows.every(x => x.PnLDoubled === x.NetPnL * 2
        && x.PnLBand === (x.PnLDoubled > 0 ? 'up' : 'down')),
      errs: daxColumns.map(c => c.name + ':' + (c.error || 'ok')),
    };
  });
  check('a column may reference another column of the same table',
    chained.a && chained.b && chained.correct, JSON.stringify(chained));

  const cyclic = await page.evaluate(() => {
    const H = daxQuoteTable(daxTableNames().byKey['sample:Holdings']);
    daxColumns = [];
    addDaxColumn({ name: 'A', table: 'sample:Holdings', expression: H + '[NetPnL] + 1' });
    // Force a cycle past validation, which cannot see it on its own.
    daxColumns = [
      { id: 'c1', name: 'A', table: 'sample:Holdings', expression: H + '[B] + 1', lang: 'dax' },
      { id: 'c2', name: 'B', table: 'sample:Holdings', expression: H + '[A] + 1', lang: 'dax' },
    ];
    applyDaxColumns('sample:Holdings');
    return { errors: daxColumns.map(c => c.error).filter(Boolean) };
  });
  check('a cycle is reported rather than hanging',
    cyclic.errors.length > 0 && /refers to itself/.test(cyclic.errors[0]), JSON.stringify(cyclic));

  console.log('\nA measure belongs to a table too\n');
  const measureHome = await page.evaluate(() => {
    daxColumns = [];
    applyDaxColumns();
    const H = daxQuoteTable(daxTableNames().byKey['sample:Holdings']);
    measures = [
      { id: 'm1', name: 'Total Value', lang: 'dax', homeTable: 'sample:Holdings',
        expression: 'SUM([MarketValue])' },     // unqualified, on purpose
    ];
    invalidateDaxModel();
    const valid = daxValidate('SUM([MarketValue])', { mode: 'measure', homeTable: 'sample:Holdings' }).valid;
    const value = evaluateMeasure('m1', [], {});
    const expected = tableCache['sample:Holdings'].rows
      .reduce((a, x) => a + (Number(x.MarketValue) || 0), 0);
    return { valid, value, expected };
  });
  check('an unqualified column in a measure resolves to its home table',
    measureHome.valid === true, JSON.stringify(measureHome));
  check('and evaluates against that table',
    Math.abs(measureHome.value - measureHome.expected) < 0.01, JSON.stringify(measureHome));

  console.log('\nCorrections\n');
  const fixes = await page.evaluate(() => {
    const H = daxQuoteTable(daxTableNames().byKey['sample:Holdings']);
    const F = daxQuoteTable(daxTableNames().byKey['sample:Funds']);
    const run = (expr, opts) => {
      const r = daxValidate(expr, opts || {});
      return { r, fixes: daxCorrections(expr, r, opts || {}) };
    };

    const typo = run('SUM(' + H + '[MarketValu])');
    // ManagementFeePct is a Funds column and NOT a Holdings one — the
    // "you asked the wrong table" case, which is not a spelling mistake.
    const wrongTable = run('SUM(' + H + '[ManagementFeePct])');
    const naked = run(H + '[MarketValue] * 2', { mode: 'measure', homeTable: 'sample:Holdings' });
    const badFn = run('TOTALYTD(SUM(' + H + '[MarketValue]))');
    const nearFn = run('SUMM(' + H + '[MarketValue])');

    return {
      typo: typo.fixes.map(f => f.label),
      typoApplies: typo.fixes.length ? daxValidate(typo.fixes[0].expression).valid : false,
      wrongTable: wrongTable.fixes.map(f => f.label),
      wrongTableApplies: wrongTable.fixes.length
        ? daxValidate(wrongTable.fixes[0].expression).valid : false,
      naked: naked.fixes.map(f => f.label),
      nakedApplies: naked.fixes.length
        ? daxValidate(naked.fixes[0].expression, { mode: 'measure', homeTable: 'sample:Holdings' }).valid
        : false,
      badFn: badFn.fixes.map(f => f.label),
      nearFn: nearFn.fixes.map(f => f.label),
      nearFnApplies: nearFn.fixes.length ? daxValidate(nearFn.fixes[0].expression).valid : false,
    };
  });
  check('a misspelled column gets a "did you mean"',
    fixes.typo.some(l => /Did you mean/.test(l)), JSON.stringify(fixes.typo));
  check('and the suggestion actually validates', fixes.typoApplies === true);
  check('a column that lives in a DIFFERENT table is offered from there',
    fixes.wrongTable.some(l => /Funds/.test(l)), JSON.stringify(fixes.wrongTable));
  check('and that suggestion validates too', fixes.wrongTableApplies === true);
  check('a bare column in a measure is offered wrapped in an aggregation',
    fixes.naked.some(l => /^SUM\(/.test(l)), JSON.stringify(fixes.naked));
  check('and the wrapped version validates', fixes.nakedApplies === true);
  check('it also offers making it a calculated column instead',
    fixes.naked.some(l => /calculated column/i.test(l)), JSON.stringify(fixes.naked));
  check('an unsupported function explains why rather than guessing',
    fixes.badFn.some(l => /Time intelligence/i.test(l)), JSON.stringify(fixes.badFn));
  check('a near-miss function name is corrected',
    fixes.nearFn.some(l => /SUM/.test(l)) && fixes.nearFnApplies === true, JSON.stringify(fixes.nearFn));

  console.log('\nRewrites for a formula that already works\n');
  const rewrites = await page.evaluate(() => {
    const H = daxQuoteTable(daxTableNames().byKey['sample:Holdings']);
    const sumTimesSum = daxRewrites('SUM(' + H + '[Quantity]) * SUM(' + H + '[MarketPrice])');
    const division = daxRewrites('SUM(' + H + '[MarketValue]) / SUM(' + H + '[Quantity])');
    const unqualified = daxRewrites('SUM([MarketValue])', { homeTable: 'sample:Holdings' });

    // The SUMX rewrite must be a DIFFERENT number, or it would be cosmetic.
    const m = getDaxModel();
    const before = m.evaluate('SUM(' + H + '[Quantity]) * SUM(' + H + '[MarketPrice])');
    const after = sumTimesSum.length ? m.evaluate(sumTimesSum[0].expression) : null;

    return {
      sumx: sumTimesSum.map(r => r.label),
      sumxExpr: sumTimesSum[0] && sumTimesSum[0].expression,
      sumxImportant: sumTimesSum[0] && sumTimesSum[0].important,
      before, after,
      divide: division.map(r => r.label),
      divideExpr: division[0] && division[0].expression,
      qualify: unqualified.map(r => r.label),
      qualifyExpr: unqualified[0] && unqualified[0].expression,
      qualifyValid: unqualified[0] ? daxValidate(unqualified[0].expression).valid : false,
    };
  });
  check('SUM(a) * SUM(b) is offered as SUMX',
    rewrites.sumx.some(l => /SUMX/.test(l)) && /^SUMX\(/.test(rewrites.sumxExpr || ''),
    JSON.stringify(rewrites.sumx) + ' ' + rewrites.sumxExpr);
  check('and it is flagged as changing the answer, not the style',
    rewrites.sumxImportant === true);
  check('the two really do give different numbers',
    rewrites.before !== rewrites.after && rewrites.after != null,
    JSON.stringify({ before: rewrites.before, after: rewrites.after }));
  check('a division is offered as DIVIDE',
    rewrites.divide.some(l => /DIVIDE/.test(l)) && /^DIVIDE\(/.test(rewrites.divideExpr || ''),
    rewrites.divideExpr);
  check('an unqualified column is offered qualified',
    rewrites.qualify.length > 0 && rewrites.qualifyValid === true,
    JSON.stringify(rewrites.qualify) + ' ' + rewrites.qualifyExpr);

  console.log('\nThe editor shows them\n');
  await page.evaluate(() => { if (typeof lmGoto === 'function') lmGoto('data'); });
  await page.waitForTimeout(400);
  await page.evaluate(() => { if (typeof openMeasureModal === 'function') openMeasureModal(); });
  await page.waitForTimeout(500);

  const strip = await page.evaluate(async () => {
    const el = document.getElementById('measureExprInput');
    const ed = el._daxEditor;
    const H = daxQuoteTable(daxTableNames().byKey['sample:Holdings']);

    el.value = 'SUM(' + H + '[MarketValu])';
    ed.checkNow();
    await new Promise(r => setTimeout(r, 100));
    // Scoped to THIS editor's strip: the calculated-column panel has one too,
    // and it sits earlier in the document.
    const bad = {
      shown: ed.fixes.style.display !== 'none',
      head: (ed.fixes.querySelector('.dax-fixes-head') || {}).textContent,
      buttons: [...ed.fixes.querySelectorAll('.dax-fix')].map(b =>
        b.querySelector('.dax-fix-label').textContent),
    };

    // Click the first correction and confirm the box now holds valid DAX.
    ed.fixes.querySelector('.dax-fix').click();
    await new Promise(r => setTimeout(r, 150));
    const afterClick = { value: el.value, cls: ed.status.className };

    el.value = 'SUM(' + H + '[Quantity]) * SUM(' + H + '[MarketPrice])';
    ed.checkNow();
    await new Promise(r => setTimeout(r, 100));
    const good = {
      head: (ed.fixes.querySelector('.dax-fixes-head') || {}).textContent,
      buttons: [...ed.fixes.querySelectorAll('.dax-fix')].map(b =>
        b.querySelector('.dax-fix-label').textContent),
      important: !!ed.fixes.querySelector('.dax-fix.important'),
    };
    return { bad, afterClick, good };
  });
  check('a broken formula shows corrections', strip.bad.shown && strip.bad.buttons.length > 0,
    JSON.stringify(strip.bad));
  check('headed "Fix it"', /Fix it/.test(strip.bad.head || ''), strip.bad.head);
  check('clicking one applies it and the formula becomes valid',
    /ok/.test(strip.afterClick.cls), JSON.stringify(strip.afterClick));
  check('a working formula shows rewrites instead',
    /also write it/.test(strip.good.head || '') && strip.good.buttons.length > 0,
    JSON.stringify(strip.good));
  check('the answer-changing rewrite is marked', strip.good.important === true);

  console.log('\nThe calculated column panel\n');
  const panel = await page.evaluate(() => {
    if (typeof closeMeasureModal === 'function') closeMeasureModal();
    const expr = document.getElementById('calcColExpr');
    const table = document.getElementById('calcColTable');
    return {
      isTextarea: expr && expr.tagName === 'TEXTAREA',
      hasEditor: !!(expr && expr._daxEditor),
      mode: expr && expr._daxEditor && expr._daxEditor.mode,
      hasTablePicker: !!table && table.options.length > 1,
      homeFollowsPicker: expr && expr._daxEditor && expr._daxEditor.homeTable === table.value,
    };
  });
  check('the column formula box is multi-line with the editor attached',
    panel.isTextarea && panel.hasEditor, JSON.stringify(panel));
  check('it is in column mode, not measure mode', panel.mode === 'column', panel.mode);
  check('there is a table picker and the editor follows it',
    panel.hasTablePicker && panel.homeFollowsPicker, JSON.stringify(panel));

  const preview = await page.evaluate(async () => {
    const expr = document.getElementById('calcColExpr');
    const table = document.getElementById('calcColTable');
    table.value = 'sample:Holdings';
    expr._daxEditor.setContext('column', 'sample:Holdings');
    expr.value = '[MarketValue] - [CostValue]';
    renderDaxColumnPreview();
    await new Promise(r => setTimeout(r, 200));
    const host = document.getElementById('calcColPreview');
    return {
      shown: host.style.display !== 'none',
      rows: host.querySelectorAll('tr').length,
      head: (host.querySelector('.dax-preview-head') || {}).textContent,
    };
  });
  check('a live preview of the first rows is shown',
    preview.shown && preview.rows > 0, JSON.stringify(preview));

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
