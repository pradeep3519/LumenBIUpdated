/* ===========================================================================
   scripts/e2e-dax-editor.js

   The formula editor. Most of what makes DAX writable is knowing what can go
   where, so most of what is checked here is that the suggestions are
   CONTEXT AWARE: a table after SUMX(, a column after SUM(, only that table's
   columns after Table[, measures after a bare [. Plus Tab completion, the
   bracket it inserts and where the caret lands, the parameter hint, and the
   live validity report.

   It also walks the function catalogue against the engine's own list and
   fails if they disagree — the editor must never offer a function that
   cannot run, and a function that runs should not be invisible.

   Run:  node scripts/e2e-dax-editor.js     (expects a server running)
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
    measures = [{ id: 'm1', name: 'Market Value', lang: 'dax',
      expression: "SUM('" + daxTableNames().byKey['sample:Holdings'] + "'[MarketValue])" }];
    invalidateDaxModel();
  });
  consoleErrors.length = 0;

  console.log('\nThe function catalogue matches the engine\n');
  const catalogue = await page.evaluate(() => {
    const implemented = new Set(DaxEval.supportedFunctions());
    const documented = new Set(DaxFunctions.list.map(f => f.name));
    return {
      undocumented: [...implemented].filter(n => !documented.has(n)),
      unimplemented: [...documented].filter(n => !implemented.has(n)),
      count: documented.size,
    };
  });
  // The editor must never offer a function the engine cannot run, and a
  // function the engine can run should not be invisible in the editor.
  check('every documented function is implemented',
    catalogue.unimplemented.length === 0, JSON.stringify(catalogue.unimplemented));
  check('every implemented function is documented',
    catalogue.undocumented.length === 0, JSON.stringify(catalogue.undocumented));
  check('every entry has a signature and a description', await page.evaluate(() =>
    DaxFunctions.list.every(f => f.args && f.desc && f.desc.length > 20)));

  console.log('\nWorking out where the caret is\n');
  const ctx = await page.evaluate(() => ({
    top: daxCallContext('SUM', 3),
    firstArg: daxCallContext('SUMX(', 5),
    secondArg: daxCallContext('SUMX(Sales, ', 12),
    nested: daxCallContext('CALCULATE(SUM(Sales[Amount]), FILTER(', 37),
    // A bracket inside a text value must not be counted as a bracket.
    inString: daxCallContext('IF(x = "a(b", ', 14),
    stringItself: daxCallContext('IF(x = "abc', 11),
    afterClose: daxCallContext('SUM(Sales[Amount]) + ', 21),
  }));
  check('at the top level there is no enclosing call', ctx.top.fn === null, JSON.stringify(ctx.top));
  check('inside a call the function is identified', ctx.firstArg.fn === 'SUMX', JSON.stringify(ctx.firstArg));
  check('the argument index advances past a comma',
    ctx.secondArg.fn === 'SUMX' && ctx.secondArg.argIndex === 1, JSON.stringify(ctx.secondArg));
  check('a nested call is found, not the outer one',
    ctx.nested.fn === 'FILTER' && ctx.nested.argIndex === 0, JSON.stringify(ctx.nested));
  check('a bracket inside a text value is not counted',
    ctx.inString.fn === 'IF' && ctx.inString.argIndex === 1, JSON.stringify(ctx.inString));
  check('a caret inside a text value suggests nothing',
    ctx.stringItself.inString === true, JSON.stringify(ctx.stringItself));
  check('a closed call is left behind', ctx.afterClose.fn === null, JSON.stringify(ctx.afterClose));

  console.log('\nSuggestions are context aware\n');
  const suggest = await page.evaluate(() => {
    const holdings = daxTableNames().byKey['sample:Holdings'];
    const q = daxQuoteTable(holdings);
    const kinds = s => [...new Set(s.items.map(i => i.kind))];
    const first = s => s.items[0] && s.items[0].kind;

    const afterSumx = daxSuggestions('SUMX(', 5);
    const afterSum = daxSuggestions('SUM(', 4);
    const qualified = daxSuggestions('SUM(' + q + '[', 4 + q.length + 1);
    const bare = daxSuggestions('SUM(' + q + '[MarketValue]) + [', ('SUM(' + q + '[MarketValue]) + [').length);
    const typing = daxSuggestions('CALC', 4);
    const fuzzy = daxSuggestions('cntr', 4);

    return {
      holdings,
      sumxFirst: first(afterSumx),
      sumxHasTable: afterSumx.items.some(i => i.kind === 'table'),
      sumFirst: first(afterSum),
      qualifiedKinds: kinds(qualified),
      qualifiedTables: [...new Set(qualified.items.map(i => i.detail))],
      qualifiedHasForeign: qualified.items.some(i => i.detail && i.detail !== holdings),
      bareFirst: first(bare),
      bareHasMeasure: bare.items.some(i => i.kind === 'measure' && i.label === 'Market Value'),
      typingTop: afterTop(typing),
      fuzzyTop: afterTop(fuzzy),
    };
    function afterTop(s) { return s.items[0] && s.items[0].label; }
  });

  check('after SUMX( a table is offered first', suggest.sumxFirst === 'table' && suggest.sumxHasTable,
    JSON.stringify(suggest));
  check('after SUM( a column is offered first', suggest.sumFirst === 'column', suggest.sumFirst);
  check('after Table[ only that table\'s columns are offered',
    suggest.qualifiedKinds.length === 1 && suggest.qualifiedKinds[0] === 'column'
      && !suggest.qualifiedHasForeign,
    JSON.stringify({ kinds: suggest.qualifiedKinds, tables: suggest.qualifiedTables }));
  check('a bare [ offers measures first', suggest.bareFirst === 'measure' && suggest.bareHasMeasure,
    JSON.stringify(suggest));
  check('typing a prefix ranks the exact function first', suggest.typingTop === 'CALCULATE',
    suggest.typingTop);
  check('a subsequence still finds the function', suggest.fuzzyTop === 'COUNTROWS', suggest.fuzzyTop);

  console.log('\nThe editor in the measure dialog\n');
  await page.evaluate(() => { if (typeof openMeasureModal === 'function') openMeasureModal(); });
  await page.waitForTimeout(600);

  const attached = await page.evaluate(() => {
    const el = document.getElementById('measureExprInput');
    return {
      isTextarea: el.tagName === 'TEXTAREA',
      hasEditor: !!el._daxEditor,
      // Scoped to THIS editor: the calculated-column panel has one of its
      // own, and it sits earlier in the document.
      hasPopup: !!(el._daxEditor && el._daxEditor.popup),
      hasHint: !!(el._daxEditor && el._daxEditor.hint),
      hasStatus: !!(el._daxEditor && el._daxEditor.status),
    };
  });
  check('the formula bar is multi-line', attached.isTextarea, JSON.stringify(attached));
  check('the editor is attached with its popup, hint and status',
    attached.hasEditor && attached.hasPopup && attached.hasHint && attached.hasStatus,
    JSON.stringify(attached));

  // Type, and check the popup actually appears.
  await page.click('#measureExprInput');
  await page.type('#measureExprInput', 'SUMX', { delay: 30 });
  await page.waitForTimeout(300);
  const popup = await page.evaluate(() => {
    const p = document.getElementById('measureExprInput')._daxEditor.popup;
    return {
      visible: p.style.display !== 'none',
      first: (p.querySelector('.dax-item.active .dax-label') || {}).textContent,
      count: p.querySelectorAll('.dax-item').length,
      desc: (p.querySelector('.dax-desc') || {}).textContent,
    };
  });
  check('typing opens the suggestion list', popup.visible && popup.count > 0, JSON.stringify(popup));
  check('the best match is highlighted', popup.first === 'SUMX', popup.first);
  check('the highlighted entry shows its signature and description',
    /SUMX\(/.test(popup.desc || '') && /row/i.test(popup.desc || ''), popup.desc);

  // Tab accepts, and the brackets are inserted with the caret between them.
  await page.keyboard.press('Tab');
  await page.waitForTimeout(300);
  const accepted = await page.evaluate(() => {
    const el = document.getElementById('measureExprInput');
    return { value: el.value, caret: el.selectionStart,
      hint: el._daxEditor.hint.textContent,
      popupOpen: el._daxEditor.popup.style.display !== 'none' };
  });
  check('Tab completes the function', accepted.value === 'SUMX()', JSON.stringify(accepted));
  check('the caret lands between the brackets', accepted.caret === 5, String(accepted.caret));
  check('the popup closes after accepting', accepted.popupOpen === false);
  check('the parameter hint appears, with the current argument marked',
    /SUMX/.test(accepted.hint || '') && /table/i.test(accepted.hint || ''), accepted.hint);

  // Continue: pick the table, then a column inside its brackets.
  const flow = await page.evaluate(async () => {
    const el = document.getElementById('measureExprInput');
    const ed = el._daxEditor;
    const holdings = daxTableNames().byKey['sample:Holdings'];

    el.value = 'SUMX(H';
    el.selectionStart = el.selectionEnd = 6;
    ed.refresh();
    const tableShown = ed.items.length && ed.items.some(i => i.kind === 'table');
    // Choose the Holdings table from the list.
    ed.active = ed.items.findIndex(i => i.kind === 'table' && i.label === holdings);
    const found = ed.active >= 0;
    if (found) ed.accept();
    const afterTable = el.value;

    // Now a column, qualified by that table.
    el.value = afterTable + '[Mark';
    el.selectionStart = el.selectionEnd = el.value.length;
    ed.refresh();
    const colOnly = ed.items.length > 0 && ed.items.every(i => i.kind === 'column');
    ed.active = ed.items.findIndex(i => i.label === 'MarketValue');
    const colFound = ed.active >= 0;
    if (colFound) ed.accept();

    return { tableShown, found, afterTable, colOnly, colFound, final: el.value, caret: el.selectionStart };
  });
  check('the table list filters as you type its name', flow.tableShown && flow.found,
    JSON.stringify(flow));
  check('accepting a table quotes it when the name needs quoting',
    /^SUMX\('.*'$|^SUMX\([A-Za-z_][A-Za-z0-9_]*$/.test(flow.afterTable), flow.afterTable);
  check('inside the brackets only that table\'s columns are offered', flow.colOnly, JSON.stringify(flow));
  check('accepting a column closes the bracket',
    flow.colFound && /\[MarketValue\]$/.test(flow.final), flow.final);

  console.log('\nLive validity while typing\n');
  const validity = await page.evaluate(async () => {
    const el = document.getElementById('measureExprInput');
    const ed = el._daxEditor;
    const q = daxQuoteTable(daxTableNames().byKey['sample:Holdings']);

    el.value = 'SUM(' + q + '[MarketValue])';
    ed.checkNow();
    const good = { text: ed.status.textContent, cls: ed.status.className };

    el.value = 'SUM(' + q + '[Nope])';
    ed.checkNow();
    const badCol = { text: ed.status.textContent, cls: ed.status.className };

    el.value = 'TOTALYTD(1)';
    ed.checkNow();
    const badFn = { text: ed.status.textContent, cls: ed.status.className };

    return { good, badCol, badFn };
  });
  check('a valid formula reports as valid while typing',
    /ok/.test(validity.good.cls), JSON.stringify(validity.good));
  check('an unknown column is reported immediately, by name',
    /bad/.test(validity.badCol.cls) && /Nope/.test(validity.badCol.text), JSON.stringify(validity.badCol));
  check('an unsupported function is reported with the supported list',
    /bad/.test(validity.badFn.cls) && /TOTALYTD/.test(validity.badFn.text)
      && /SUMX/.test(validity.badFn.text), validity.badFn.text.slice(0, 90));

  console.log('\nKeyboard\n');
  const keys = await page.evaluate(async () => {
    const el = document.getElementById('measureExprInput');
    const ed = el._daxEditor;
    el.value = 'C';
    el.selectionStart = el.selectionEnd = 1;
    ed.refresh();
    const firstLabel = ed.items[0].label;
    ed.move(1);
    const afterDown = ed.items[ed.active].label;
    ed.move(-1);
    const backUp = ed.items[ed.active].label;
    ed.close();
    return { firstLabel, afterDown, backUp, open: ed.open };
  });
  check('arrow keys move the highlight', keys.afterDown !== keys.firstLabel, JSON.stringify(keys));
  check('and move it back', keys.backUp === keys.firstLabel, JSON.stringify(keys));
  check('Escape closes the list', keys.open === false);

  await page.screenshot({ path: require('path').join(__dirname, '..', 'docs', 'lumen', 'dax-editor.png') });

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
