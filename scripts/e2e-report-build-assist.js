/* ===========================================================================
   scripts/e2e-report-build-assist.js — help while building: drag feedback,
   dropping a field on empty canvas, starter suggestions, suggested types,
   and empty visuals that say what they need.

   Env:  PIVOT_URL / PIVOT_BASE, PIVOT_USER, PIVOT_PASS, CHROMIUM_PATH / PW_CHROME
   =========================================================================== */

const { chromium } = require('playwright');
const { selectTableAndWait } = require('./e2e-table');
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
  let acceptNext = false;
  page.on('dialog', d => { if (acceptNext) { acceptNext = false; d.accept(); } else d.dismiss(); });

  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await page.fill('#username', USER);
  await page.fill('#password', PASS);
  await Promise.all([page.waitForURL(u => !String(u).includes('login'), { timeout: 20000 }), page.click('button[type=submit]')]);
  await page.waitForFunction(() => typeof rawData !== 'undefined' && rawData.length > 0, null, { timeout: 30000 });
  await selectTableAndWait(page, 'sample:FundPerformance');
  // Pinned: the checks drop onto the canvas and wells, which the floating
  // panes would cover.
  await page.evaluate(() => { lmGoto('report'); lmSetRailPinned(true); lmSetRailCollapsed(false); newReport({ quiet: true }); lmSetRailTab('paneViz'); });
  await page.waitForTimeout(700);
  const visuals = () => page.evaluate(() => currentPage().visuals.map(v => ({ id: v.id, type: v.type, rows: v.rows, values: v.values.map(x => x.name), x: v.x, y: v.y, w: v.w, h: v.h, title: v.title })));
  const reset = async () => { acceptNext = true; await page.evaluate(() => { newReport({ quiet: true }); renderReportCanvas(); renderPropertiesPanel(); }); await page.waitForTimeout(500); };

  console.log('\nAn empty page\n');
  const ideas = await page.$$eval('.rba-idea', bs => bs.map(b => b.querySelector('.rba-idea-title').textContent + ' | ' + b.querySelector('.rba-idea-type').textContent));
  check('an empty page offers starter visuals built from this table', ideas.length >= 3, ideas);
  check('...led by an amount people add up (AUM), not a price', /^Total AUM \| Card/.test(ideas[0] || ''), ideas[0]);
  check('...and never splits by a time field as a category', !ideas.some(i => / by (Quarter|Date|Month|Year)\b/.test(i.split(' | ')[0]) && !/ over /.test(i)), ideas);
  await page.click('.rba-idea:nth-child(2)');
  await page.waitForTimeout(800);
  let vs = await visuals();
  check('clicking one adds it with its fields', vs.length === 1 && vs[0].rows.length === 1 && vs[0].values[0] === 'AUM', vs);
  check('...and it draws', await page.evaluate(id => !!document.querySelector(`#rptVisualBody-${id} svg`), vs[0].id));
  await reset();

  await page.click('[data-rba="starter"]');
  await page.waitForTimeout(1500);
  vs = await visuals();
  // The page is the sheet now: starters wrap at its width, not the window's.
  const wrapW = await page.evaluate(() => rptPageSize(currentPage()).w);
  const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  const clashes = vs.flatMap((a, i) => vs.slice(i + 1).filter(b => overlap(a, b)).map(b => a.title + ' x ' + b.title));
  check(`"Add all" builds a starter page of ${ideas.length} visuals`, vs.length === ideas.length, vs.map(v => v.title));
  check('...laid out without overlaps', clashes.length === 0, clashes);
  check('...within the page width', vs.every(v => v.x + v.w <= wrapW + 2), { wrapW, right: vs.map(v => v.x + v.w) });
  const donut = vs.find(v => v.type === 'donut');
  if (donut) {
    const fit = await page.evaluate(id => {
      const svg = document.querySelector(`#rptVisualBody-${id} svg`);
      const t = [...svg.querySelectorAll('text')].find(x => x.getAttribute('font-weight') === '600');
      const ring = [...svg.querySelectorAll('.bk-slice')].map(p => p.getBBox());
      // The whole ring's width (union of the slices), not one slice's.
      const outer = Math.max(...ring.map(b => b.x + b.width)) - Math.min(...ring.map(b => b.x));
      return { text: t.getBBox().width, hole: outer * 0.62, label: t.firstChild.nodeValue };
    }, donut.id);
    check('the donut\u2019s total fits inside its hole', fit.text <= fit.hole, fit);
  }
  await reset();

  console.log('\nDragging a field\n');
  const fieldRow = name => page.locator(`#rptFieldsTree [draggable="true"]:has(.fr-name:text-is("${name}"))`).first();
  const canvasPoint = await page.evaluate(() => { const r = document.querySelector('#pivotViewWrap .rpt-canvas-wrap').getBoundingClientRect(); return { x: r.left + 300, y: r.top + 200 }; });
  await page.evaluate(() => { const b = document.querySelector('[data-rba="blank"]'); });
  // Drop at a point on the page itself; the page sits inside a grey gutter
  // and is scaled, so its own coordinates are the screen offset / zoom.
  await fieldRow('AUM').dragTo(page.locator('#reportCanvas'), { targetPosition: { x: 300, y: 200 } });
  await page.waitForTimeout(800);
  const dz = await page.evaluate(() => lmCanvasZoom);
  vs = await visuals();
  check('dropping a number on empty canvas makes a card of it', vs.length === 1 && vs[0].type === 'card' && vs[0].values[0] === 'AUM', vs);
  check('...where it was dropped', vs[0] && Math.abs(vs[0].x - 300 / dz) < 40 && Math.abs(vs[0].y - 200 / dz) < 40, vs[0] && [vs[0].x, vs[0].y, 300 / dz, 200 / dz]);
  await fieldRow('Strategy').dragTo(page.locator('#reportCanvas'), { targetPosition: { x: 40, y: 260 } });
  await page.waitForTimeout(800);
  vs = await visuals();
  check('dropping a category makes a table of it', vs.length === 2 && vs[1].type === 'table' && vs[1].rows[0] === 'Strategy', vs);

  // Mid-drag: start a real drag and stop over the table.
  // The Fields list can be shorter than the table's columns (it is on a
  // 900px window under the tabbed ribbon), so bring the row into view first.
  await fieldRow('NAV').scrollIntoViewIfNeeded();
  const src = await fieldRow('NAV').boundingBox();
  const tgt = await page.locator(`.rpt-visual[data-id="${vs[1].id}"]`).boundingBox();
  await page.mouse.move(src.x + 20, src.y + src.height / 2);
  await page.mouse.down();
  await page.mouse.move(src.x + 40, src.y + 10, { steps: 3 });
  await page.mouse.move(tgt.x + tgt.width / 2, tgt.y + tgt.height / 2, { steps: 8 });
  await page.waitForTimeout(200);
  const mid = await page.evaluate(id => ({
    body: document.body.classList.contains('rpt-dragging-field'),
    hint: document.querySelector(`.rpt-visual[data-id="${id}"]`).dataset.dropHint,
    well: getComputedStyle(document.querySelector('.pbi-well') || document.body).outlineStyle,
  }), vs[1].id);
  await page.mouse.up();
  await page.waitForTimeout(600);
  check('while a field is dragged, the places it can go are outlined', mid.body && (mid.well === 'dashed' || !(await page.$('.pbi-well'))), mid);
  check('...and a visual says which well it will land in', /^Add NAV to /.test(mid.hint || ''), mid.hint);
  vs = await visuals();
  check('dropping it there adds it to that visual', vs[1].values.includes('NAV'), vs[1]);
  check('the outlines go away after the drop', await page.evaluate(() => !document.body.classList.contains('rpt-dragging-field')));

  console.log('\nSuggested types\n');
  await page.evaluate(id => { selectedVisualIds = [id]; applyCanvasSelection(); switchReportPropsTab('build'); renderPropertiesPanel(); }, vs[1].id);
  const sug = await page.$$eval('.rba-suggest-row button', bs => bs.map(b => b.dataset.type));
  check('a table with a category and a number is offered chart types for them', sug.includes('column') && !sug.includes('table'), sug);
  await page.click('.rba-suggest-row button[data-type="column"]');
  await page.waitForTimeout(600);
  check('clicking a suggestion changes the visual\u2019s type and keeps its fields', await page.evaluate(id => { const v = findVisual(id); return v.type === 'column' && v.rows[0] === 'Strategy'; }, vs[1].id));
  const dateSug = await page.evaluate(() => { const v = { type: 'column', rows: ['Date'], cols: [], values: [{ name: 'AUM' }] }; return rbaSuggestTypes(v).map(s => s[0]); });
  check('a time field suggests a line chart first', dateSug[0] === 'line', dateSug);

  console.log('\nAn empty visual\n');
  await page.evaluate(() => { addReportVisual('column'); const v = currentPage().visuals.at(-1); Object.assign(v, { x: 600, y: 360, w: 360, h: 240, rows: [], values: [] }); selectedVisualIds = [v.id]; renderReportCanvas(); renderPropertiesPanel(); });
  await page.waitForTimeout(600);
  const empty = await page.evaluate(() => { const id = currentPage().visuals.at(-1).id; const b = document.getElementById('rptVisualBody-' + id); return { id, text: b.innerText, buttons: [...b.querySelectorAll('[data-well]')].map(x => x.textContent) }; });
  check('an empty chart says what it needs', /needs X Axis and Y Axis/.test(empty.text), empty.text);
  check('...with a button for each', JSON.stringify(empty.buttons) === '["Add X Axis","Add Y Axis"]', empty.buttons);
  await page.click(`#rptVisualBody-${empty.id} [data-well="values"]`);
  await page.waitForSelector('.lm-field-picker');
  await page.click('.lm-field-picker .fp-item:has(.fp-name:text-is("AUM"))');
  await page.waitForTimeout(500);
  const after = await page.evaluate(id => ({ values: findVisual(id).values.map(x => x.name), text: document.getElementById('rptVisualBody-' + id).innerText }), empty.id);
  check('the button opens the field picker for that well and adds the field', after.values[0] === 'AUM' && /needs X Axis\./.test(after.text), after);
  await page.evaluate(() => { markWorkspaceSaved(); setReportMode('view'); });
  await page.waitForTimeout(500);
  const readerEmpty = await page.evaluate(id => ({ text: document.getElementById('rptVisualBody-' + id).innerText, buttons: document.querySelectorAll(`#rptVisualBody-${id} button`).length }), empty.id);
  check('readers see "No data to show yet", with no buttons', /No data to show yet/.test(readerEmpty.text) && readerEmpty.buttons === 0, readerEmpty);
  await page.evaluate(() => setReportMode('edit'));

  check('no uncaught page errors', errors.length === 0, errors);
  await reset();
  await browser.close();
  console.log(fails ? `\n${fails} FAILURE${fails === 1 ? '' : 'S'}\n` : '\nAll browser checks passed.\n');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
