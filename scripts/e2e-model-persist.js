/* ===========================================================================
   scripts/e2e-model-persist.js — the whole model is saved with a report.

   Tables and relationships always were; measures, hierarchies, parameters
   and roles were not, so a visual using a DAX measure reopened with the
   measure gone. Checks: all four come back after save + reload + open; a
   visual built on a measure shows the same number after reopening; new ids
   do not collide with restored ones; a report saved before this keeps
   whatever is in memory rather than wiping it.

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
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => d.accept());
  const ready = () => page.waitForFunction(() => typeof rawData !== 'undefined' && rawData.length > 0, null, { timeout: 30000 });

  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await page.fill('#username', USER);
  await page.fill('#password', PASS);
  await Promise.all([page.waitForURL(u => !String(u).includes('login'), { timeout: 20000 }), page.click('button[type=submit]')]);
  await ready();

  const saved = await page.evaluate(async () => {
    lmGoto('report'); newReport({ quiet: true });
    const cols = Object.keys(rawData[0]);
    const num = cols.includes('AUM') ? 'AUM' : cols.find(c => typeof rawData[0][c] === 'number');
    const cat = cols.includes('Strategy') ? 'Strategy' : cols.find(c => typeof rawData[0][c] === 'string');
    const before = { m: measures.length, h: modelHierarchies.length };
    measures.push({ id: 'measure-' + (measureSeq++), name: 'Persist Total', lang: 'dax', expression: `SUM([${num}])`, homeTable: currentTable });
    modelHierarchies.push({ id: 'hier' + (modelHierSeq++), name: 'Persist Hier', table: currentTable, columns: [cat] });
    modelParameters.push({ id: 'param' + (modelParamSeq++), name: 'PersistParam', value: '7', description: 'kept' });
    modelRoles.push({ id: 'role' + (modelRoleSeq++), name: 'Persist Role', table: currentTable, field: cat, values: [String(rawData[0][cat])] });
    const m = measures[measures.length - 1];
    addReportVisual('card');
    const v = currentPage().visuals[0];
    v.values = [{ name: m.name, agg: 'measure', measureId: m.id }];
    renderReportCanvas();
    await new Promise(r => setTimeout(r, 400));
    const shown = document.querySelector(`.rpt-visual[data-id="${v.id}"]`).innerText.replace(/\s+/g, ' ');
    const total = rawData.reduce((s, r) => s + (Number(r[num]) || 0), 0);
    const digits = shown.replace(/[^\d]/g, '');
    currentReportName = 'model-persist-' + Date.now();
    const n = document.getElementById('reportNameInput'); if (n) n.value = currentReportName;
    await saveReport();
    return { id: currentReportId, shown, total, digits, visualId: v.id, mId: m.id, before, ids: { m: m.id, h: modelHierarchies[modelHierarchies.length - 1].id } };
  });
  check('the report saved', !!saved.id, saved);
  check('the measure card shows the real total before saving', saved.digits.includes(String(Math.round(saved.total))), saved);

  await page.reload();
  await ready();
  await page.waitForTimeout(800);
  const back = await page.evaluate(async ({ id, visualId }) => {
    // Clear what is in memory first, so only the saved report can bring it back.
    measures = []; modelHierarchies = []; modelParameters = []; modelRoles = [];
    await loadReport(id, { quiet: true });
    lmGoto('report'); renderReportCanvas();
    await new Promise(r => setTimeout(r, 600));
    const el = document.querySelector(`.rpt-visual[data-id="${visualId}"]`);
    return {
      measures: measures.map(m => m.name), hier: modelHierarchies.map(h => h.name + ':' + h.columns.join('>')),
      params: modelParameters.map(p => p.name + '=' + p.value), roles: modelRoles.map(r => r.name),
      shown: el ? el.innerText.replace(/\s+/g, ' ') : null,
      seq: { m: measureSeq, h: modelHierSeq },
    };
  }, saved);
  check('measures come back', back.measures.includes('Persist Total'), back.measures);
  check('hierarchies come back with their levels', back.hier.some(h => h.startsWith('Persist Hier:')), back.hier);
  check('parameters come back with their value', back.params.includes('PersistParam=7'), back.params);
  check('roles come back', back.roles.includes('Persist Role'), back.roles);
  check('the visual built on the measure shows the same number', back.shown === saved.shown && /\d/.test(saved.shown), { before: saved.shown, after: back.shown });
  const nextId = n => parseInt(String(n).replace(/\D/g, ''), 10);
  check('new ids start after the restored ones', back.seq.m > nextId(saved.ids.m) && back.seq.h > nextId(saved.ids.h), { seq: back.seq, ids: saved.ids });

  // A report saved before these were stored: its snapshot has no such keys.
  const legacy = await page.evaluate(() => {
    const snap = collectWorkspaceSnapshot();
    ['measures', 'modelHierarchies', 'modelParameters', 'modelRoles'].forEach(k => delete snap[k]);
    const keep = measures.length;
    applyModelExtrasSnapshot(snap);
    return { keep, now: measures.length };
  });
  check('an older report without them leaves the model in memory alone', legacy.now === legacy.keep && legacy.keep > 0, legacy);

  // A visual whose measure has gone says so, rather than printing 0.
  const lost = await page.evaluate(async visualId => {
    const keep = measures; measures = [];
    renderReportCanvas();
    await new Promise(r => setTimeout(r, 300));
    const el = document.querySelector(`.rpt-visual[data-id="${visualId}"]`);
    const msg = el && el.querySelector('.rpt-missing-measure');
    const out = { msg: msg ? msg.textContent : null };
    measures = keep; renderReportCanvas();
    return out;
  }, saved.visualId);
  check('a visual whose measure is missing names it instead of showing 0', lost.msg && lost.msg.includes('Persist Total'), lost);

  check('no uncaught page errors', errors.length === 0, errors);
  await page.evaluate(async id => {
    try { await fetch('/api/reports/' + id, { method: 'DELETE' }); } catch (e) { /* best effort */ }
    measures = measures.filter(m => m.name !== 'Persist Total');
    modelHierarchies = modelHierarchies.filter(h => h.name !== 'Persist Hier');
    modelParameters = modelParameters.filter(p => p.name !== 'PersistParam');
    modelRoles = modelRoles.filter(r => r.name !== 'Persist Role');
    markWorkspaceSaved(); newReport({ quiet: true });
  }, saved.id);
  await browser.close();
  console.log(fails ? `\n${fails} FAILURE${fails > 1 ? 'S' : ''}` : '\nAll browser checks passed.');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
