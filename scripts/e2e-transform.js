/* ===========================================================================
   scripts/e2e-transform.js — Transform's applied steps are editable in
   place, with the columns each step can see.

   - A setting that names a column is a dropdown of the columns the steps
     before it produce; changing it replays the pipeline and the preview is
     what the raw rows say it should be.
   - Column lists (Remove columns, Group by) are checklists.
   - A column an earlier step removed is marked "not found" on a later step
     instead of being quietly replaced.
   - The query panel names the source table, never its key.
   - Merge Queries brings across only the columns you tick (dialog and
     properties panel), every row gets them, and the values are the ones a
     plain lookup gives. A merge saved without the setting brings all.

   Env:  PIVOT_URL / PIVOT_BASE, PIVOT_USER, PIVOT_PASS, CHROMIUM_PATH / PW_CHROME
   =========================================================================== */

const { chromium } = require('playwright');
const BASE = process.env.PIVOT_URL || process.env.PIVOT_BASE || 'http://localhost:3111';
const USER = process.env.PIVOT_USER || 'e2etest';
const PASS = process.env.PIVOT_PASS || 'e2etest123';

let fails = 0;
const check = (label, cond, detail) => {
  if (cond) console.log('  ok    ' + label);
  else { fails++; console.log('  FAIL  ' + label + (detail !== undefined ? '\n        ' + JSON.stringify(detail) : '')); }
};

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || process.env.PW_CHROME || undefined });
  const page = await browser.newPage({ viewport: { width: 1600, height: 950 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => d.accept());
  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await page.fill('#username', USER);
  await page.fill('#password', PASS);
  await Promise.all([page.waitForURL(u => !String(u).includes('login'), { timeout: 20000 }), page.click('button[type=submit]')]);
  await page.waitForFunction(() => typeof rawData !== 'undefined' && rawData.length > 0, null, { timeout: 30000 });

  const KEY = 'sample:FundPerformance';
  await page.evaluate(async key => {
    lmGoto('transform');
    while (transformQueries.length) deleteTransformQuery(transformQueries[0].id);
    addTransformQuery(key);
    for (let i = 0; i < 40 && !transformSourceCache[key]; i++) await new Promise(r => setTimeout(r, 100));
    addTransformStep('filter', { col: 'Strategy', op: 'equals', value: 'Credit' });
    addTransformStep('removeColumns', { cols: ['Manager'] });
    addTransformStep('sort', { col: 'Manager', dir: 'asc' });
    transformSelectedStepIndex = null; renderTransformAll();
  }, KEY);
  await page.waitForTimeout(500);

  console.log('\nThe query panel\n');
  const qp = await page.evaluate(key => ({ text: document.getElementById('tfStepProps').innerText, name: mdlName(key) }), KEY);
  check('the source table is shown by name, not by key', qp.text.includes(qp.name) && !qp.text.includes(KEY), qp.text);

  console.log('\nA column setting is a list of the columns the step sees\n');
  const step1 = await page.evaluate(() => {
    transformSelectedStepIndex = 0; renderTransformAll();
    const sel = document.getElementById('tfStepConfig_col');
    return { tag: sel && sel.tagName, options: sel ? [...sel.options].map(o => o.value) : [], value: sel && sel.value,
      cols: Object.keys(transformSourceCache['sample:FundPerformance'].rows[0]) };
  });
  check('Filter\'s column is a dropdown', step1.tag === 'SELECT', step1.tag);
  check('...offering exactly the source table\'s columns', JSON.stringify(step1.options) === JSON.stringify(step1.cols), step1.options);
  check('...with the current column selected', step1.value === 'Strategy', step1.value);

  // Change it to Manager = the first manager, and check the preview against the raw rows.
  const changed = await page.evaluate(async () => {
    const src = transformSourceCache['sample:FundPerformance'].rows;
    const mgr = String(src.find(r => r.Manager).Manager);
    const sel = document.getElementById('tfStepConfig_col');
    sel.value = 'Manager'; sel.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise(r => setTimeout(r, 300));
    const val = document.getElementById('tfStepConfig_value');
    val.value = mgr; val.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise(r => setTimeout(r, 300));
    const q = currentTransformQuery();
    return { cfg: q.steps[0].config, rows: runTransformPipeline(q, 0).rows.length,
      want: src.filter(r => String(r.Manager) === mgr).length };
  });
  check('changing the column is saved on the step', changed.cfg.col === 'Manager', changed.cfg);
  check('...and the step now keeps exactly the rows the raw data says', changed.rows === changed.want && changed.want > 0, changed);

  console.log('\nColumn lists are checklists\n');
  const list = await page.evaluate(async () => {
    transformSelectedStepIndex = 1; renderTransformAll();
    const box = document.querySelector('.tf-col-checks[data-key="cols"]');
    if (!box) return null;
    const ticked = () => [...box.querySelectorAll('input:checked')].map(i => i.value);
    const before = ticked();
    const strat = box.querySelector('input[value="Strategy"]');
    strat.checked = true; strat.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise(r => setTimeout(r, 300));
    const q = currentTransformQuery();
    return { before, after: q.steps[1].config.cols,
      gone: !Object.keys(runTransformPipeline(q, 1).rows[0]).some(c => c === 'Manager' || c === 'Strategy') };
  });
  check('Remove columns shows a checklist with Manager ticked', list && JSON.stringify(list.before) === '["Manager"]', list);
  check('ticking another keeps the first and adds it', list && JSON.stringify(list.after) === '["Manager","Strategy"]', list);
  check('...and both columns are gone after the step', list && list.gone, list);

  console.log('\nA column an earlier step removed\n');
  const later = await page.evaluate(() => {
    transformSelectedStepIndex = 2; renderTransformAll();
    const sel = document.getElementById('tfStepConfig_col');
    return { value: sel && sel.value, marked: !!(sel && sel.classList.contains('tf-missing')),
      note: (document.querySelector('.tf-missing-note') || {}).textContent || '',
      offersRemoved: sel ? [...sel.options].filter(o => !/not found/.test(o.textContent)).some(o => o.value === 'Manager') : null };
  });
  check('Sort on Manager, after Manager was removed, keeps the value and marks it', later.value === 'Manager' && later.marked, later);
  check('...says so in words', /not a column at this step/.test(later.note), later.note);
  check('...and does not offer the removed column as a choice', later.offersRemoved === false, later);

  console.log('\nMerge: choosing the columns that come across\n');
  const FUNDS = 'sample:Funds';
  const merge = await page.evaluate(async ([key, other]) => {
    while (transformQueries.length) deleteTransformQuery(transformQueries[0].id);
    addTransformQuery(key);
    for (let i = 0; i < 40 && !transformSourceCache[key]; i++) await new Promise(r => setTimeout(r, 100));
    let result0;
    // The dialog, driven as a person would.
    TRANSFORM_ACTIONS['Merge Queries']();
    const m = document.querySelector('.tf-dialog');
    const tsel = m.querySelector('#tfTable');
    tsel.value = other; tsel.dispatchEvent(new Event('change'));
    for (let i = 0; i < 50 && !m.querySelector('#tfExpand .tf-col-checks'); i++) await new Promise(r => setTimeout(r, 100));
    const lsel = m.querySelector('#tfLeft');
    lsel.value = 'FundID'; lsel.dispatchEvent(new Event('change'));
    const boxes = [...m.querySelectorAll('#tfExpand input')];
    result0 = { right: m.querySelector('#tfRight').value, allTicked: boxes.length > 0 && boxes.every(b => b.checked),
      offered: boxes.map(b => b.value), otherCols: Object.keys(transformSourceCache[other].rows[0]) };
    boxes.forEach(b => { b.checked = b.value === 'BaseCurrency'; });
    m.querySelector('[data-tf-ok]').click();
    await new Promise(r => setTimeout(r, 300));
    const q = currentTransformQuery();
    const step = q.steps[q.steps.length - 1];
    const rows = runTransformPipeline(q, q.steps.length - 1).rows;
    const srcCols = Object.keys(transformSourceCache[key].rows[0]);
    const lookup = new Map(transformSourceCache[other].rows.map(r => [r.FundID, r.BaseCurrency]));
    const result = { dialog: result0, cfg: JSON.parse(JSON.stringify(step.config)), rows: rows.length, srcRows: transformSourceCache[key].rows.length,
      cols: Object.keys(rows[0]), srcCols,
      valuesOk: rows.every(r => r.BaseCurrency === (lookup.has(r.FundID) ? lookup.get(r.FundID) : null)),
      sameColsEveryRow: rows.every(r => Object.keys(r).length === Object.keys(rows[0]).length) };
    renderTransformMCode();
    result.m = document.getElementById('tfMCode').textContent;
    // The properties panel offers the same choice.
    transformSelectedStepIndex = q.steps.length - 1; renderTransformAll();
    const box = document.querySelector('.tf-col-checks[data-key="expandCols"]');
    result.panelTicked = box ? [...box.querySelectorAll('input:checked')].map(i => i.value) : null;
    const strat = box && box.querySelector('input[value="Strategy"]');
    if (strat) { strat.checked = true; strat.dispatchEvent(new Event('change', { bubbles: true })); }
    await new Promise(r => setTimeout(r, 300));
    result.afterPanel = currentTransformQuery().steps[q.steps.length - 1].config.expandCols;
    const rows2 = runTransformPipeline(currentTransformQuery(), q.steps.length - 1).rows;
    result.colsAfterPanel = Object.keys(rows2[0]);
    // A merge saved before the setting existed: no expandCols, so all come.
    addTransformStep('mergeQueries', { tableKey: other, leftCol: 'FundID', rightCol: 'FundID', joinType: 'left' });
    const q2 = currentTransformQuery();
    const before = Object.keys(runTransformPipeline(q2, q2.steps.length - 2).rows[0]);
    const oldRows = runTransformPipeline(q2, q2.steps.length - 1).rows;
    result.oldAdds = Object.keys(oldRows[0]).length - before.length;
    return result;
  }, [KEY, FUNDS]);
  check('the dialog lists the other table\'s columns, all ticked', merge.dialog.allTicked && JSON.stringify(merge.dialog.offered) === JSON.stringify(merge.dialog.otherCols), merge.dialog);
  check('...and picks FundID on the other side to match this side', merge.dialog.right === 'FundID' && merge.cfg.rightCol === 'FundID', merge.cfg);
  check('the step saves only the ticked column', JSON.stringify(merge.cfg.expandCols) === '["BaseCurrency"]', merge.cfg);
  check('the result is the source columns plus BaseCurrency, nothing else',
    JSON.stringify(merge.cols) === JSON.stringify([...merge.srcCols, 'BaseCurrency']), merge.cols);
  check('a left merge keeps every source row', merge.rows === merge.srcRows, merge);
  check('every BaseCurrency is the one a plain lookup on FundID gives', merge.valuesOk);
  check('every row has the same columns', merge.sameColsEveryRow);
  check('the M is a merge followed by an expand of that column',
    /Table\.ExpandTableColumn\(Table\.NestedJoin\(/.test(merge.m) && /\{"BaseCurrency"\}/.test(merge.m), merge.m);
  check('the properties panel shows the same choice', JSON.stringify(merge.panelTicked) === '["BaseCurrency"]', merge.panelTicked);
  check('ticking Strategy there adds it to the step', JSON.stringify(merge.afterPanel) === '["BaseCurrency","Strategy"]', merge.afterPanel);
  check('...and it comes across, prefixed because this side has a Strategy too',
    merge.colsAfterPanel.includes('Funds.Strategy') && merge.colsAfterPanel.includes('BaseCurrency'), merge.colsAfterPanel);
  check('a merge saved without the setting still brings every column', merge.oldAdds > 5, merge.oldAdds);

  check('no uncaught page errors', errors.length === 0, errors);
  await page.evaluate(() => { while (transformQueries.length) deleteTransformQuery(transformQueries[0].id); });
  await browser.close();
  console.log(fails ? `\n${fails} FAILURE${fails === 1 ? '' : 'S'}\n` : '\nAll browser checks passed.\n');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
