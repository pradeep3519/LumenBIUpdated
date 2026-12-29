/* ===========================================================================
   scripts/e2e-report-rail.js

   The Report workspace's authoring rail — Filters | Visualizations | Fields —
   driven in a real browser against a running server.

   These checks exist because the rail is where every report is actually
   built, and most of what it does is only true at runtime: which well a
   ticked field lands in, whether a Top-N filter really keeps N categories,
   whether the SQL pushdown steps aside for a filter it cannot express, and
   whether any of it is still reachable on a narrow screen.

   Run:  node scripts/e2e-report-rail.js       (expects a server running)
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

  // This sandbox has no SQL Server, and the default table is a SQL one, so
  // pin the session to sample data before anything is measured — otherwise
  // every row count below is zero for a reason that has nothing to do with
  // the rail.
  await page.evaluate(async () => {
    currentTable = 'sample:FundPerformance';
    await boot();
  });
  await page.waitForTimeout(1500);

  // Land on the Report workspace, on a new report. Start-up may have opened
  // the most recently saved one, and every check below assumes an empty page.
  await page.evaluate(() => { lmGoto('report'); newReport({ quiet: true }); });
  await page.waitForTimeout(1200);
  consoleErrors.length = 0;   // discard the failed SQL probes from start-up

  // One column since S1 (docs/AUDIT.md): Visualizations and Filters as tabs,
  // Fields always visible below. e2e-report-rail-layout.js covers the tabs,
  // divider, filter count and canvas share in detail.
  console.log('\nRight rail: one column\n');
  const rail = await page.evaluate(() => {
    const t = id => { const e = document.getElementById(id); return e ? e.getBoundingClientRect() : null; };
    return {
      tools: [...document.querySelectorAll('#rptToolStrip .lm-tool')].map(e => e.dataset.tool),
      viz: t('paneViz'), fields: t('paneFields'),
      railBox: t('pbiRail'),
      canvas: t('reportCanvas'),
      oldPane: !!document.getElementById('vizPane'),
      oldTabs: !!document.querySelector('.rpt-props-tabs'),
    };
  });
  check('the icon strip has Build, Format, Analytics, Interact, Filters and Fields',
    JSON.stringify(rail.tools) === JSON.stringify(['build', 'format', 'analytics', 'interactions', 'filters', 'fields']), JSON.stringify(rail.tools));
  check('Fields is its own full-height pane, beside the tools pane',
    rail.viz.height > 0 && rail.fields.height > rail.viz.height * 0.8 && rail.fields.x >= rail.viz.x + rail.viz.width - 2,
    JSON.stringify({ viz: rail.viz, fields: rail.fields }));
  check('the pane is 304px wide', Math.round(rail.railBox.width) === 304, rail.railBox.width);
  check('the old single tabbed properties pane is gone', !rail.oldPane && !rail.oldTabs);
  check('the rail is on the right of the canvas', rail.railBox.x > rail.canvas.x);

  console.log('\nAdd visual: no pop-up, a Table by default\n');
  // Visual is on the ribbon's Insert tab.
  await page.click('#lmRibbon-report .lm-rtab[data-lm-tab="Insert"]');
  await page.click('[data-lm-cmd="ins:0"]');
  await page.waitForTimeout(700);
  const added = await page.evaluate(() => ({
    menus: document.querySelectorAll('.rpt-add-visual-menu').length,
    count: currentPage().visuals.length,
    type: currentPage().visuals[0] && currentPage().visuals[0].type,
    selected: selectedVisualIds.length,
    galleryName: (document.getElementById('rptVizGalleryName') || {}).textContent,
  }));
  check('no pop-up menu opens', added.menus === 0, 'menus=' + added.menus);
  check('one visual is added and it is a Table', added.count === 1 && added.type === 'table', JSON.stringify(added));
  check('the new visual is selected', added.selected === 1);
  check('the pane names the current visual type', /Table/i.test(added.galleryName || ''), added.galleryName);

  console.log('\nGallery retypes in place\n');
  const galleryCount = await page.evaluate(() => document.querySelectorAll('#rptVizGallery .viz-chip').length);
  check('the compact gallery shows the common visuals', galleryCount >= 10 && galleryCount <= 16, 'chips=' + galleryCount);
  await page.click('#rptGalleryToggle');
  const allCount = await page.evaluate(() => document.querySelectorAll('#rptVizGallery .viz-chip').length);
  check('"All visuals" opens the whole gallery', allCount >= 25, 'chips=' + allCount);
  await page.click('#rptGalleryToggle');
  check('...and "Fewer" puts it back', await page.evaluate(() => document.querySelectorAll('#rptVizGallery .viz-chip').length) === galleryCount);
  await page.click('#rptVizGallery [data-report-viz-type="column"]');
  await page.waitForTimeout(500);
  const retyped = await page.evaluate(() => ({
    type: currentPage().visuals[0].type,
    count: currentPage().visuals.length,
    active: (document.querySelector('#rptVizGallery .viz-chip.active') || {}).getAttribute
      ? document.querySelector('#rptVizGallery .viz-chip.active').dataset.reportVizType : null,
  }));
  check('clicking a type retypes the selected visual', retyped.type === 'column' && retyped.count === 1, JSON.stringify(retyped));
  check('the gallery marks the active type', retyped.active === 'column', retyped.active);

  console.log('\nGallery adds when nothing is selected\n');
  await page.evaluate(() => selectVisual(null));
  await page.waitForTimeout(300);
  await page.click('#rptVizGallery [data-report-viz-type="pie"]');
  await page.waitForTimeout(500);
  const added2 = await page.evaluate(() => ({
    count: currentPage().visuals.length,
    last: currentPage().visuals[currentPage().visuals.length - 1].type,
    overlap: (() => {
      const [a, b] = currentPage().visuals;
      return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
    })(),
  }));
  check('with nothing selected, the gallery creates a visual', added2.count === 2 && added2.last === 'pie', JSON.stringify(added2));
  check('a new visual is placed clear of the existing one', !added2.overlap);

  console.log('\nFields pane\n');
  const tree = await page.evaluate(() => ({
    tables: document.querySelectorAll('#rptFieldsTree .pbi-table-node').length,
    boxes: document.querySelectorAll('#rptFieldsTree input[type=checkbox]').length,
    inRail: !!document.getElementById('paneFields').contains(document.getElementById('rptFieldsTree')),
  }));
  check('fields are grouped into collapsible tables', tree.tables >= 3, 'tables=' + tree.tables);
  check('each field has a checkbox', tree.boxes > 5, 'boxes=' + tree.boxes);
  check('the fields tree lives in the Fields pane', tree.inRail);

  // Tick a field into the selected visual.
  await page.evaluate(() => selectVisual(currentPage().visuals[0].id));
  await page.waitForTimeout(400);
  const ticked = await page.evaluate(async () => {
    // Both fields must come from ONE table node, or the visual's one-table
    // rule quite correctly refuses the second one. The tree repaints after
    // every tick, so it is re-queried rather than held across the two clicks.
    const pick = kind => {
      const node = [...document.querySelectorAll('#rptFieldsTree .pbi-table-node')]
        .find(n => n.dataset.key === 'sample:FundPerformance');
      return [...node.querySelectorAll('.pbi-field-row')]
        .find(r => r.querySelector('.fr-icon').dataset.kind === kind
                && !r.querySelector('input').checked);
    };
    pick('text').querySelector('input').click();
    await new Promise(r => setTimeout(r, 400));
    pick('number').querySelector('input').click();
    await new Promise(r => setTimeout(r, 400));
    const v = currentPage().visuals[0];
    return { rows: v.rows.slice(), values: v.values.map(x => x.name) };
  });
  check('a ticked text field lands in a dimension well', ticked.rows.length === 1, JSON.stringify(ticked));
  check('a ticked numeric field lands in Values', ticked.values.length === 1, JSON.stringify(ticked));

  // A field name can exist in several tables. Only the copy in the visual's
  // own table may show as used, or the tree implies the visual reads from
  // tables it cannot possibly be reading from.
  const scoping = await page.evaluate(() => {
    const v = currentPage().visuals[0];
    const used = v.rows[0];
    const nodes = [...document.querySelectorAll('#rptFieldsTree .pbi-table-node')];
    const withField = nodes.filter(n => [...n.querySelectorAll('.fr-name')].some(e => e.textContent === used));
    const tickedIn = withField.filter(n => [...n.querySelectorAll('.pbi-field-row')]
      .some(r => r.querySelector('.fr-name').textContent === used && r.querySelector('input').checked));
    return {
      field: used,
      tablesWithField: withField.length,
      tablesTicked: tickedIn.length,
      firstIsActive: nodes[0].querySelector('.pbi-table-head').classList.contains('active'),
    };
  });
  check('a name shared across tables is ticked in exactly one of them',
    scoping.tablesTicked === 1, JSON.stringify(scoping));
  check("the visual's own table is sorted to the top and marked",
    scoping.firstIsActive, JSON.stringify(scoping));

  // The two legacy filter bars were replaced by the Filters pane; they carry
  // the hidden attribute and must actually be hidden by it.
  const legacyBars = await page.evaluate(() => [...document.querySelectorAll('.report-filter-bar, .rpt-page-filter-bar')]
    .map(e => getComputedStyle(e).display));
  check('the old filter bars are gone from the screen',
    legacyBars.length > 0 && legacyBars.every(d => d === 'none'), JSON.stringify(legacyBars));

  const wells = await page.evaluate(() => ({
    labels: [...document.querySelectorAll('#rptPropsBody .pbi-well-label span:first-child')].map(e => e.textContent),
    items: document.querySelectorAll('#rptPropsBody .pbi-well-item').length,
    agg: (document.querySelector('#rptPropsBody .wi-agg') || {}).textContent,
  }));
  check('the wells are named for the visual type, and include Drill through',
    wells.labels.includes('X Axis') && wells.labels.includes('Legend') && wells.labels.includes('Drill through'),
    JSON.stringify(wells.labels));
  check('well entries show their aggregation', /Sum/i.test(wells.agg || ''), wells.agg);

  // The aggregation is changed from the badge that prints it — one click to
  // a menu of nothing but aggregations, rather than three clicks into a ⋮
  // menu shared with rename, reorder and remove.
  const aggBtn = '#rptPropsBody .pbi-well-item .wi-agg.editable';
  const aggBox = await page.evaluate(sel => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { w: Math.round(r.width), h: Math.round(r.height) };
  }, aggBtn);
  check('the aggregation badge is itself the control', !!aggBox, JSON.stringify(aggBox));
  check('the badge is big enough to hit', aggBox && aggBox.h >= 14 && aggBox.w >= 28, JSON.stringify(aggBox));

  await page.click(aggBtn);
  await page.waitForTimeout(400);
  const aggMenu = await page.evaluate(() => {
    const menu = document.querySelector('.lm-agg-menu');
    if (!menu) return null;
    const rows = [...menu.querySelectorAll('.lm-agg-item')];
    const r = rows[0].getBoundingClientRect();
    const box = menu.getBoundingClientRect();
    return {
      labels: rows.map(e => e.textContent.trim()),
      rowHeight: Math.round(r.height),
      head: (menu.querySelector('.lm-agg-menu-head') || {}).textContent,
      onScreen: box.left >= 0 && box.right <= window.innerWidth && box.top >= 0 && box.bottom <= window.innerHeight,
      checked: (menu.querySelector('.lm-agg-item.checked') || {}).textContent,
    };
  });
  check('it opens a menu of aggregations and nothing else',
    aggMenu && aggMenu.labels.length === 6 && !aggMenu.labels.some(t => /Remove|Rename|Move/.test(t)),
    JSON.stringify(aggMenu && aggMenu.labels));
  check('the rows are a comfortable size', aggMenu && aggMenu.rowHeight >= 24, JSON.stringify(aggMenu));
  check('the menu stays on screen', aggMenu && aggMenu.onScreen, JSON.stringify(aggMenu));
  check('the current aggregation is ticked', aggMenu && /Sum/.test(aggMenu.checked || ''), JSON.stringify(aggMenu));

  await page.evaluate(() => {
    [...document.querySelectorAll('.lm-agg-menu .lm-agg-item')].find(e => /Average/.test(e.textContent)).click();
  });
  await page.waitForTimeout(500);
  const aggNow = await page.evaluate(() => currentPage().visuals[0].values[0].agg);
  check('changing the aggregation sticks', aggNow === 'avg', aggNow);

  // The ⋮ menu keeps everything that is not an aggregation.
  await page.click('#rptPropsBody .pbi-well-item .wi-menu');
  await page.waitForTimeout(400);
  const menuItems = await page.evaluate(() => [...document.querySelectorAll('.rpt-context-menu .rpt-context-item')].map(e => e.textContent.trim()));
  check('the ⋮ menu keeps rename and remove, and no longer duplicates the aggregations',
    menuItems.some(t => /Remove field/.test(t)) && !menuItems.some(t => /Average|Minimum/.test(t)),
    JSON.stringify(menuItems));
  await page.evaluate(() => closeAnyOpenMenu());

  // The + buttons on the well labels are gone, and the well itself is now
  // the click target that replaced them.
  const wellAffordances = await page.evaluate(() => ({
    plusButtons: document.querySelectorAll('#rptPropsBody .pbi-well-label .pbi-icon-btn').length,
    labelChildren: [...document.querySelectorAll('#rptPropsBody .pbi-well-label')].map(e => e.children.length),
  }));
  check('no + icons remain on any well label',
    wellAffordances.plusButtons === 0 && wellAffordances.labelChildren.every(n => n === 1),
    JSON.stringify(wellAffordances));

  await page.click('#rptPropsBody .pbi-well[data-well="cols"]');
  await page.waitForTimeout(400);
  const wellPicker = await page.evaluate(() => document.querySelectorAll('.lm-field-picker .fp-item:not(.used)').length);
  check('clicking a well still opens a field picker for that specific well', wellPicker > 0, 'items=' + wellPicker);
  const pickedInto = await page.evaluate(() => {
    const v = findVisual(selectedVisualIds[0]);
    const before = (v.cols || []).length;
    const row = [...document.querySelectorAll('.lm-field-picker .fp-item:not(.used)')]
      .find(r => r.querySelector('.fp-text'));
    if (!row) return { before, after: before, name: null };
    const name = row.querySelector('.fp-name').textContent;
    row.click();
    return { before, after: (findVisual(selectedVisualIds[0]).cols || []).length, name, has: findVisual(selectedVisualIds[0]).cols.includes(name), open: !!document.querySelector('.lm-field-picker') };
  });
  check('...and picking from it puts the field in that well and closes the picker',
    pickedInto.has && pickedInto.after === pickedInto.before + 1 && !pickedInto.open, JSON.stringify(pickedInto));
  await page.evaluate(() => { const v = findVisual(selectedVisualIds[0]); v.cols = []; renderPropertiesPanel(); renderOneVisual(v); });
  await page.evaluate(() => closeAddVisualMenu());
  await page.waitForTimeout(200);

  console.log('\nFilters pane\n');
  const scopes = await page.evaluate(() => [...document.querySelectorAll('#fltScopes .flt-scope-head span:first-child')].map(e => e.textContent));
  check('all three filter scopes are shown at once',
    JSON.stringify(scopes) === JSON.stringify(['Filters on this visual', 'Filters on this page', 'Filters on all pages']),
    JSON.stringify(scopes));

  // Filtering is checked against a visual built on the loaded table, so the
  // row counts below are real rows rather than an empty un-fetched table.
  const filtered = await page.evaluate(async () => {
    selectVisual(null);
    addReportVisual('column');
    await new Promise(r => setTimeout(r, 300));
    const v = currentPage().visuals[currentPage().visuals.length - 1];
    v.tableKey = currentTable;
    v.rows = [fields.dimensions[0]];
    v.values = [{ name: fields.numeric[0], agg: 'sum' }];
    selectVisual(v.id);
    await new Promise(r => setTimeout(r, 300));

    const field = v.rows[0];
    fltAddField('visual', field);
    await new Promise(r => setTimeout(r, 300));
    const state = fltScopeState('visual');
    const distinct = [...new Set(rawData.map(r => r[field]).filter(x => x != null))].map(String);
    state.values[field].add(distinct[0]);
    fltApply('visual');
    await new Promise(r => setTimeout(r, 500));
    const out = applyReportScopedFilters(rawData, v);
    return {
      id: v.id, field,
      cards: document.querySelectorAll('#fltScopes .flt-card').length,
      size: state.values[field].size,
      before: rawData.length, after: out.length,
      onlyKept: out.every(r => String(r[field]) === distinct[0]),
    };
  });
  check('a filter card appears for the field', filtered.cards >= 1, JSON.stringify(filtered));
  check('the value selection is held on the visual', filtered.size === 1);
  check('Basic filtering keeps only the chosen value',
    filtered.after > 0 && filtered.after < filtered.before && filtered.onlyKept, JSON.stringify(filtered));

  const adv = await page.evaluate(async () => {
    const v = findVisual(selectedVisualIds[0]);
    const field = v.rows[0];
    const state = fltScopeState('visual');
    state.values[field].clear();
    state.meta[field].mode = 'advanced';
    state.meta[field].conds[0] = { op: 'contains', val: 'zzzznotathing' };
    fltApply('visual');
    await new Promise(r => setTimeout(r, 500));
    return {
      before: rawData.length,
      after: applyReportScopedFilters(rawData, v).length,
      pushdownBlocked: reportHasAdvancedFilters(v),
    };
  });
  check('an Advanced condition really narrows the rows', adv.before > 0 && adv.after === 0, JSON.stringify(adv));
  check('SQL pushdown is refused while an Advanced filter is on', adv.pushdownBlocked === true);

  const topn = await page.evaluate(async () => {
    const v = findVisual(selectedVisualIds[0]);
    const field = v.rows[0];
    const state = fltScopeState('visual');
    state.meta[field].mode = 'topn';
    state.meta[field].n = 2;
    state.meta[field].by = v.values[0].name;
    state.meta[field].dir = 'top';
    fltApply('visual');
    await new Promise(r => setTimeout(r, 500));
    const out = applyReportScopedFilters(rawData, v);
    const all = new Set(rawData.map(r => String(r[field]))).size;
    return { distinct: new Set(out.map(r => String(r[field]))).size, all };
  });
  check('Top N keeps exactly N categories', topn.all > 2 && topn.distinct === 2, JSON.stringify(topn));

  // Clean up so later checks see an unfiltered report.
  await page.evaluate(async () => { fltClearAllFilters(); await new Promise(r => setTimeout(r, 400)); });

  console.log('\nControls, not boxes\n');
  const ctl = await page.evaluate(() => {
    const v = findVisual(selectedVisualIds[0]) || currentPage().visuals[0];
    selectedVisualIds = [v.id]; renderReportCanvas(); renderPropertiesPanel();
    const kinds = Object.fromEntries([...document.querySelectorAll('#rptFieldsTree .pbi-table-node[data-key="sample:FundPerformance"] .pbi-field-row')]
      .map(r => [r.dataset.field, r.querySelector('.fr-icon').dataset.kind]));
    const pills = [...document.querySelectorAll('#rptPropsBody .pbi-well-item')].map(p => ({ cls: p.className, icon: !!p.querySelector('.wi-kind svg') }));
    const empty = [...document.querySelectorAll('#rptPropsBody .pbi-well-empty')].map(e => e.textContent);
    return { id: v.id, kinds, pills, empty };
  });
  check('Fields marks numbers, text and dates with their own icons',
    ctl.kinds.AUM === 'number' && ctl.kinds.Strategy === 'text' && ctl.kinds.Date === 'date', ctl.kinds);
  check('fields in a well are pills with a type icon', ctl.pills.length > 0 && ctl.pills.every(p => p.icon && /wi-(number|text|date|measure)/.test(p.cls)), ctl.pills);
  check('an empty well says "Add a field"', ctl.empty.length > 0 && ctl.empty.every(t => /Add a field/.test(t)), ctl.empty);
  await page.click('#rptToolStrip .lm-tool[data-tool="analytics"]');
  await page.click('label[for="rptAnAvg"]');
  check('Analytics: clicking the Average line row turns it on', await page.evaluate(id => findVisual(id).analytics.average === true && document.getElementById('rptAnAvg').checked, ctl.id));
  await page.click('label[for="rptAnAvg"]');
  check('...and clicking again turns it off', await page.evaluate(id => findVisual(id).analytics.average === false, ctl.id));
  await page.click('#rptToolStrip .lm-tool[data-tool="interactions"]');
  await page.focus('#rptIntDrill');
  await page.keyboard.press('Space');
  check('Interact: a switch works from the keyboard', await page.evaluate(id => findVisual(id).interactions.drillDown === false, ctl.id));
  await page.keyboard.press('Space');
  await page.click('#rptToolStrip .lm-tool[data-tool="build"]');

  console.log('\nVisuals without a frame\n');
  const frame = id => page.evaluate(id => {
    const el = document.querySelector(`#reportCanvas .rpt-visual[data-id="${id}"]`);
    const cs = getComputedStyle(el);
    return { border: cs.borderTopColor, shadow: cs.boxShadow, bg: cs.backgroundColor, cls: el.className };
  }, id);
  const other = await page.evaluate(id => {
    const o = currentPage().visuals.find(x => x.id !== id);
    selectedVisualIds = [id]; renderReportCanvas();
    return o ? o.id : null;
  }, ctl.id);
  if (other) {
    await page.mouse.move(5, 5);
    await page.waitForTimeout(200);
    const rest = await frame(other);
    check('an unselected visual has no border and no shadow', /rgba\(0, 0, 0, 0\)|transparent/.test(rest.border) && rest.shadow === 'none', rest);
    await page.hover(`#reportCanvas .rpt-visual[data-id="${other}"] .rpt-visual-body`);
    await page.waitForTimeout(250);
    const hov = await frame(other);
    check('hovering shows a faint outline while editing', !/rgba\(0, 0, 0, 0\)/.test(hov.border), hov);
  }
  const sel = await frame(ctl.id);
  check('the selected visual carries the accent outline', sel.shadow !== 'none' && /selected/.test(sel.cls), sel);
  await page.click('#rptToolStrip .lm-tool[data-tool="format"]');
  await page.evaluate(() => { rfpSub = 'general'; renderPropertiesPanel(); });
  await page.click('[data-rfp-card="g:effects"] .rfp-head');
  const fxRows = await page.$$eval('[data-rfp-card="g:effects"] .rpt-switch-row .rsr-title', ts => ts.map(t => t.textContent));
  check('General has an Effects card with Background, Visual border and Shadow',
    JSON.stringify(fxRows) === '["Background","Visual border","Shadow"]', fxRows);
  await page.click('label[for="rfpFxBorder"]');
  await page.click('label[for="rfpFxShadow"]');
  const on = await page.evaluate(id => findVisual(id).effects, ctl.id);
  check('turning on border and shadow is saved on the visual', on && on.border === true && on.shadow === true && on.background === true, on);
  await page.evaluate(id => { selectedVisualIds = []; renderReportCanvas(); }, ctl.id);
  await page.mouse.move(5, 5);
  await page.waitForTimeout(200);
  const fxOn = await frame(ctl.id);
  check('...and drawn: a border and a shadow at rest', !/rgba\(0, 0, 0, 0\)/.test(fxOn.border) && fxOn.shadow !== 'none', fxOn);
  await page.evaluate(id => { const v = findVisual(id); setVisualEffect(v, 'background', false); }, ctl.id);
  check('Background off leaves the visual transparent', /rgba\(0, 0, 0, 0\)|transparent/.test((await frame(ctl.id)).bg));
  await page.evaluate(id => { const v = findVisual(id); delete v.effects; selectedVisualIds = [id]; rfpSub = 'visual'; renderReportCanvas(); renderPropertiesPanel(); }, ctl.id);
  check('a visual saved without effects gets the frameless default', await page.evaluate(() => {
    const fx = rptEffects({}); return fx.background && !fx.border && !fx.shadow; }));
  await page.click('#rptToolStrip .lm-tool[data-tool="build"]');

  console.log('\nFilter cards\n');
  await page.click('#rptToolStrip .lm-tool[data-tool="filters"]');
  const fc = await page.evaluate(() => {
    fltAddField('page', 'Strategy');
    const v = String(rawData.find(r => r.Strategy).Strategy);
    fltScopeState('page').values.Strategy = new Set([v]);
    fltOpenCards.delete('page:Strategy');
    fltRefreshData(); renderFiltersPane();
    const card = document.querySelector('#fltScopes .flt-card[data-key="page:Strategy"]');
    return { v, active: card.classList.contains('active'), say: card.querySelector('.fc-say').textContent,
      head: document.getElementById('fltPaneCount').textContent,
      scopeCount: (document.querySelectorAll('#fltScopes .flt-scope')[1].querySelector('.fs-count') || {}).textContent };
  });
  check('a closed card says what it keeps ("is <value>")', fc.say === 'is ' + fc.v, fc);
  check('...and is marked as narrowing the data', fc.active);
  check('the pane head counts active filters', /^1 filter/.test(fc.head), fc.head);
  check('the scope shows its own count', fc.scopeCount === '1', fc.scopeCount);
  await page.focus('#fltScopes .flt-card[data-key="page:Strategy"] .flt-card-head');
  await page.keyboard.press('Enter');
  check('Enter opens a card from the keyboard', await page.evaluate(() => !!document.querySelector('#fltScopes .flt-card[data-key="page:Strategy"].open')));
  check('...and focus stays on its head', await page.evaluate(() => document.activeElement && document.activeElement.classList.contains('flt-card-head')));
  const modes = await page.$$eval('#fltScopes .flt-card.open .flt-mode button', bs => bs.map(b => b.textContent + (b.classList.contains('on') ? '*' : '')));
  check('the filter type is a three-way switch with Basic chosen', JSON.stringify(modes) === '["Basic*","Advanced","Top N"]', modes);
  await page.click('#fltScopes .flt-card.open .flt-mode button[data-mode="topn"]');
  check('picking Top N switches the card to it', await page.evaluate(() => fltScopeState('page').meta.Strategy.mode === 'topn'
    && !!document.querySelector('#fltScopes .flt-card.open .flt-mode button.on[data-mode="topn"]')));
  await page.click('#fltScopes .flt-card.open .flt-mode button[data-mode="basic"]');
  await page.evaluate(() => { fltScopeState('page').values.Strategy = new Set([String(rawData.find(r => r.Strategy).Strategy)]); fltRefreshData(); renderFiltersPane(); });
  await page.hover('#fltScopes .flt-card[data-key="page:Strategy"]');
  await page.click('#fltScopes .flt-card[data-key="page:Strategy"] .fc-clear');
  const cleared = await page.evaluate(() => ({ kept: !!document.querySelector('#fltScopes .flt-card[data-key="page:Strategy"]'),
    size: fltScopeState('page').values.Strategy.size, say: document.querySelector('#fltScopes .flt-card[data-key="page:Strategy"] .fc-say').textContent }));
  check('Clear keeps the card and shows everything again', cleared.kept && cleared.size === 0 && cleared.say === 'is (All)', cleared);
  await page.hover('#fltScopes .flt-card[data-key="page:Strategy"]');
  await page.click('#fltScopes .flt-card[data-key="page:Strategy"] .fc-remove');
  check('Remove takes the card off', await page.evaluate(() => !document.querySelector('#fltScopes .flt-card[data-key="page:Strategy"]')));
  await page.click('#fltScopes .flt-scope:nth-child(2) .flt-dropzone');
  check('"Add a field" opens the field picker', await page.waitForSelector('.lm-field-picker', { timeout: 2000 }).then(() => true).catch(() => false));
  await page.keyboard.press('Escape');
  await page.click('#rptToolStrip .lm-tool[data-tool="build"]');

  console.log('\nPane: close, reopen, pin\n');
  const paneState = () => page.evaluate(() => {
    const r = document.getElementById('pbiRail');
    const cs = getComputedStyle(r);
    const c = document.getElementById('reportCanvas').closest('.rpt-canvas-wrap').getBoundingClientRect();
    return { open: lmRailIsOpen(), pinned: lmRailIsPinned(), visible: cs.visibility !== 'hidden' && cs.display !== 'none' && Number(cs.opacity) > 0.5,
      position: cs.position, canvasW: Math.round(c.width), strip: !!document.querySelector('#rptToolStrip .lm-tool') };
  });
  const floating = await paneState();
  check('by default the pane floats over the canvas', floating.open && !floating.pinned && floating.position === 'absolute', JSON.stringify(floating));
  await page.click('#railCollapseBtn');
  await page.waitForTimeout(400);
  const shut = await paneState();
  check('the close button puts it away', !shut.open && !shut.visible, JSON.stringify(shut));
  check('...and a floating pane closing leaves the canvas width alone', shut.canvasW === floating.canvasW, JSON.stringify({ floating, shut }));
  check('the strip stays, so it can be reopened', shut.strip);
  await page.click('#rptToolStrip .lm-tool[data-tool="format"]');
  await page.waitForTimeout(400);
  const fmt = await page.evaluate(() => ({ open: lmRailIsOpen(), tab: reportPropsTab, title: document.getElementById('railTitle').textContent,
    on: [...document.querySelectorAll('#rptToolStrip .lm-tool.on')].map(b => b.dataset.tool) }));
  check('a tool on the strip opens the pane at that tool', fmt.open && fmt.tab === 'format' && fmt.title === 'Format visual', JSON.stringify(fmt));
  check('...and only that tool reads as on (Fields has its own pane)', JSON.stringify(fmt.on.filter(t => t !== 'fields')) === '["format"]', JSON.stringify(fmt.on));
  await page.click('#rptToolStrip .lm-tool[data-tool="format"]');
  await page.waitForTimeout(300);
  check('clicking the open tool again closes the pane', !(await paneState()).open);
  await page.click('#rptToolStrip .lm-tool[data-tool="filters"]');
  await page.waitForTimeout(300);
  check('Filters opens the Filters pane', await page.evaluate(() => lmRailIsOpen() && document.getElementById('pbiRail').dataset.tab === 'paneFilters'
    && document.getElementById('railTitle').textContent === 'Filters'));
  await page.mouse.click(5, 300);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  check('Esc closes a floating pane', !(await paneState()).open);
  await page.click('#rptToolStrip .lm-tool[data-tool="build"]');
  await page.waitForTimeout(300);
  const beforePin = await paneState();
  await page.click('#railPinBtn');
  await page.waitForTimeout(600);
  const pinned = await paneState();
  check('pinning docks it beside the canvas', pinned.pinned && pinned.position !== 'absolute' && pinned.canvasW < beforePin.canvasW - 200, JSON.stringify({ beforePin, pinned }));
  await page.mouse.click(5, 300);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  check('Esc leaves a pinned pane open', (await paneState()).open);
  await page.click('#railCollapseBtn');
  await page.waitForTimeout(600);
  const pinnedShut = await paneState();
  check('closing a pinned pane gives the canvas the width back', pinnedShut.canvasW > pinned.canvasW + 200, JSON.stringify({ pinned, pinnedShut }));
  await page.click('#rptToolStrip .lm-tool[data-tool="build"]');
  await page.click('#railPinBtn');
  await page.waitForTimeout(400);
  check('unpinning lets it float again', (await paneState()).position === 'absolute');

  console.log('\nFields pane\n');
  const fp = () => page.evaluate(() => {
    const f = document.getElementById('pbiFields'), r = document.getElementById('pbiRail');
    const fb = f.getBoundingClientRect(), rb = r.getBoundingClientRect();
    return { fieldsOpen: lmFieldsIsOpen(), toolsOpen: lmRailIsOpen(), fieldsVisible: getComputedStyle(f).visibility !== 'hidden' && Number(getComputedStyle(f).opacity) > 0.5,
      fieldsLeft: Math.round(fb.left), toolsRight: Math.round(rb.right), on: [...document.querySelectorAll('#rptToolStrip .lm-tool.on')].map(b => b.dataset.tool) };
  });
  let f = await fp();
  const toolsRightBefore = f.toolsRight;
  check('Fields is open with the tools pane, and both read as on in the strip', f.fieldsOpen && f.toolsOpen && f.on.includes('fields') && f.on.includes('build'), f);
  check('...the tools pane sits to its left, not under it', f.toolsRight <= f.fieldsLeft + 1, f);
  await page.click('#rptToolStrip .lm-tool[data-tool="fields"]');
  await page.waitForTimeout(300);
  f = await fp();
  check('the Fields tool closes Fields on its own, leaving the tools pane open', !f.fieldsOpen && !f.fieldsVisible && f.toolsOpen, f);
  const slid = await page.evaluate(() => Math.round(document.getElementById('pbiRail').getBoundingClientRect().right));
  check('...and the tools pane moves up to the strip', slid > toolsRightBefore + 200, { before: toolsRightBefore, after: slid });
  await page.click('#rptToolStrip .lm-tool[data-tool="fields"]');
  await page.waitForTimeout(300);
  check('clicking it again opens Fields and puts the cursor in its search', await page.evaluate(() =>
    lmFieldsIsOpen() && document.activeElement && document.activeElement.id === 'rptFieldSearch'));
  await page.click('#rptToolStrip .lm-tool[data-tool="build"]');
  await page.waitForTimeout(300);
  f = await fp();
  check('closing the tools pane leaves Fields open', !f.toolsOpen && f.fieldsOpen && f.fieldsVisible, f);
  await page.click('#fieldsCloseBtn');
  check('Fields has its own close button', !(await fp()).fieldsOpen);
  await page.evaluate(() => { lmSetFieldsOpen(true); lmOpenTool('build'); });

  console.log('\nPage tabs\n');
  const pagebar = await page.evaluate(() => {
    const bar = document.querySelector('.rpt-pagebar');
    // The canvas itself scrolls inside its wrapper and is routinely taller
    // than the viewport, so the wrapper is what the strip sits below.
    const canvas = document.querySelector('.rpt-canvas-wrap').getBoundingClientRect();
    return { y: bar.getBoundingClientRect().y, canvasBottom: canvas.bottom, tabs: document.querySelectorAll('.rpt-page-tab').length, meta: document.getElementById('rptPageMeta').textContent };
  });
  check('page tabs sit below the canvas', pagebar.y >= pagebar.canvasBottom - 4, JSON.stringify(pagebar));
  check('one tab per page, with a page counter', pagebar.tabs === 1 && /Page 1 of 1/.test(pagebar.meta), JSON.stringify(pagebar));
  await page.click('#addPageBtn');
  await page.waitForTimeout(500);
  const twoPages = await page.evaluate(() => ({ tabs: document.querySelectorAll('.rpt-page-tab').length, active: document.querySelectorAll('.rpt-page-tab.active').length, meta: document.getElementById('rptPageMeta').textContent }));
  check('adding a page adds a tab and switches to it', twoPages.tabs === 2 && twoPages.active === 1 && /Page 2 of 2/.test(twoPages.meta), JSON.stringify(twoPages));
  await page.click('#rptPagePrev');
  await page.waitForTimeout(400);
  const backOne = await page.evaluate(() => document.getElementById('rptPageMeta').textContent);
  check('the ‹ button steps back a page', /Page 1 of 2/.test(backOne), backOne);

  console.log('\nCanvas zoom\n');
  const zoomBar = await page.evaluate(() => ({
    inPageBar: !!document.querySelector('.rpt-pagebar .lm-zoombar'),
    hasSlider: !!document.getElementById('lmZoomSlider'),
    value: (document.getElementById('lmZoomValue') || {}).textContent,
  }));
  check('a zoom control sits in the page bar', zoomBar.inPageBar && zoomBar.hasSlider, JSON.stringify(zoomBar));
  // Auto is the default: the page fits the width it has, never past 100%.
  check('it starts on Auto, at or below 100%', /^\d+%$/.test(zoomBar.value || '') && parseInt(zoomBar.value, 10) <= 100, zoomBar.value);

  // The old implementation targeted `.rpt-page`, which does not exist, so the
  // percentage changed and the canvas did not. Check the pixels.
  const zoomed = await page.evaluate(async () => {
    lmSetZoom(0.5, 'manual');
    await new Promise(r => setTimeout(r, 300));
    const c = document.getElementById('reportCanvas');
    const v = currentPage().visuals[0];
    const el = document.querySelector(`.rpt-visual[data-id="${v.id}"]`);
    return {
      transform: getComputedStyle(c).transform,
      onScreenW: Math.round(el.getBoundingClientRect().width),
      modelW: v.w,
      label: document.getElementById('lmZoomValue').textContent,
      slider: document.getElementById('lmZoomSlider').value,
    };
  });
  check('zooming actually scales the canvas', /matrix\(0\.5/.test(zoomed.transform), zoomed.transform);
  check('a visual is drawn at half size on screen but keeps its own width',
    Math.abs(zoomed.onScreenW - zoomed.modelW / 2) <= 2, JSON.stringify(zoomed));
  check('the readout and slider follow', zoomed.label === '50%' && zoomed.slider === '50', JSON.stringify(zoomed));

  const stepped = await page.evaluate(async () => {
    document.getElementById('lmZoomIn').click();
    await new Promise(r => setTimeout(r, 200));
    const up = lmCanvasZoom;
    document.getElementById('lmZoomOut').click();
    await new Promise(r => setTimeout(r, 200));
    return { up, down: lmCanvasZoom };
  });
  check('+ and − step through the preset levels', stepped.up === 0.75 && stepped.down === 0.5, JSON.stringify(stepped));

  const menu = await page.evaluate(async () => {
    lmZoomMenu(document.getElementById('lmZoomValue'));
    await new Promise(r => setTimeout(r, 200));
    const m = document.querySelector('.lm-zoom-menu');
    const box = m.getBoundingClientRect();
    return {
      labels: [...m.querySelectorAll('.rpt-context-item')].map(e => e.textContent.trim()),
      onScreen: box.top >= 0 && box.bottom <= window.innerHeight,
    };
  });
  check('the menu offers fit to width, fit to page and default',
    menu.labels.some(t => /Fit to width/.test(t)) &&
    menu.labels.some(t => /Fit to page/.test(t)) &&
    menu.labels.some(t => /Default \(100%\)/.test(t)), JSON.stringify(menu.labels));
  check('opened from the bottom bar, the menu stays on screen', menu.onScreen, JSON.stringify(menu));
  await page.evaluate(() => closeAnyOpenMenu());

  const fits = await page.evaluate(async () => {
    // A visual wider than the viewport, so "fit to width" has real work to do.
    const v = currentPage().visuals[0];
    v.x = 0; v.y = 0; v.w = 2400; v.h = 1600;
    renderReportCanvas();
    await new Promise(r => setTimeout(r, 400));

    lmSetZoomMode('fitWidth');
    await new Promise(r => setTimeout(r, 300));
    const wrap = document.querySelector('#pivotViewWrap .rpt-canvas-wrap');
    const width = { zoom: lmCanvasZoom, mode: lmZoomMode, overflowX: wrap.scrollWidth - wrap.clientWidth };

    lmSetZoomMode('fitPage');
    await new Promise(r => setTimeout(r, 300));
    const page = { zoom: lmCanvasZoom, overflowY: wrap.scrollHeight - wrap.clientHeight };

    lmSetZoom(1, 'manual');
    await new Promise(r => setTimeout(r, 300));
    return { width, page, back: { zoom: lmCanvasZoom, mode: lmZoomMode } };
  });
  check('fit to width removes the horizontal scroll', fits.width.overflowX <= 2, JSON.stringify(fits.width));
  check('fit to page also removes the vertical scroll', fits.page.overflowY <= 2, JSON.stringify(fits.page));
  check('fit to page is never larger than fit to width', fits.page.zoom <= fits.width.zoom + 0.001, JSON.stringify(fits));
  check('default returns to 100% and drops the fit mode',
    fits.back.zoom === 1 && fits.back.mode === 'manual', JSON.stringify(fits.back));

  // A fit is a standing promise: growing the report has to re-honour it.
  const restick = await page.evaluate(async () => {
    lmSetZoomMode('fitWidth');
    await new Promise(r => setTimeout(r, 300));
    const before = lmCanvasZoom;
    currentPage().visuals[0].w = 3600;
    renderReportCanvas();
    await new Promise(r => setTimeout(r, 400));
    const wrap = document.querySelector('#pivotViewWrap .rpt-canvas-wrap');
    return { before, after: lmCanvasZoom, overflowX: wrap.scrollWidth - wrap.clientWidth };
  });
  check('a wider report re-fits instead of going back to scrolling',
    restick.after < restick.before && restick.overflowX <= 2, JSON.stringify(restick));

  // And when a fit would need less than the minimum zoom, it pins there and
  // says so rather than silently claiming to have fitted.
  const floored = await page.evaluate(async () => {
    currentPage().visuals[0].w = 40000;
    renderReportCanvas();
    await new Promise(r => setTimeout(r, 400));
    return { zoom: lmCanvasZoom, reachable: lmFitReachable('fitWidth') };
  });
  check('an unfittable report pins at the minimum zoom and reports it honestly',
    floored.zoom === 0.1 && floored.reachable === false, JSON.stringify(floored));

  // Dragging is measured in screen pixels but stored in canvas pixels.
  const dragAtZoom = await page.evaluate(async () => {
    const v = currentPage().visuals[0];
    v.x = 40; v.y = 40; v.w = 300; v.h = 200;
    renderReportCanvas();
    lmSetZoom(0.5, 'manual');
    await new Promise(r => setTimeout(r, 300));
    const el = document.querySelector(`.rpt-visual[data-id="${v.id}"]`);
    const head = el.querySelector('.rpt-visual-head');
    const fire = (type, x, y) => {
      const ev = new MouseEvent(type, { clientX: x, clientY: y, bubbles: true, cancelable: true });
      (type === 'mousedown' ? head : window).dispatchEvent(ev);
    };
    const r = head.getBoundingClientRect();
    fire('mousedown', r.left + 5, r.top + 5);
    fire('mousemove', r.left + 105, r.top + 5);   // 100 SCREEN px at 50% = 200 canvas px
    fire('mouseup', r.left + 105, r.top + 5);
    await new Promise(r2 => setTimeout(r2, 200));
    return { x: Math.round(v.x), expected: 240 };
  });
  check('dragging at 50% zoom moves the visual with the pointer, not twice as far',
    Math.abs(dragAtZoom.x - dragAtZoom.expected) <= 3, JSON.stringify(dragAtZoom));
  await page.evaluate(async () => { lmSetZoom(1, 'manual'); await new Promise(r => setTimeout(r, 200)); });

  console.log('\nPreview mode\n');
  await page.evaluate(() => setReportMode('preview'));
  await page.waitForTimeout(500);
  const preview = await page.evaluate(() => getComputedStyle(document.getElementById('pbiRail')).display);
  check('preview hides the authoring rail', preview === 'none', preview);
  await page.evaluate(() => setReportMode('edit'));
  await page.waitForTimeout(400);

  await page.screenshot({ path: require('path').join(__dirname, '..', 'docs', 'lumen', 'report-rail.png') });

  console.log('\nNarrow screens\n');
  await page.setViewportSize({ width: 1100, height: 900 });
  await page.waitForTimeout(600);
  const narrow = await page.evaluate(() => {
    const rail = document.getElementById('pbiRail');
    const toggle = document.querySelector('.rpt-canvas-main .panel-toggle-btn[data-for=".pbi-rail"]');
    return {
      drawerMode: document.body.classList.contains('drawer-mode'),
      display: getComputedStyle(rail).display,
      offscreen: rail.getBoundingClientRect().left >= window.innerWidth - 2,
      hasToggle: !!toggle,
      toggleVisible: toggle ? getComputedStyle(toggle).display !== 'none' : false,
    };
  });
  check('narrow screens put the rail into a drawer, not into nothing',
    narrow.drawerMode && narrow.display !== 'none' && narrow.offscreen, JSON.stringify(narrow));
  check('a toggle button exists to open it', narrow.hasToggle && narrow.toggleVisible, JSON.stringify(narrow));
  await page.click('.rpt-canvas-main .panel-toggle-btn[data-for=".pbi-rail"]');
  await page.waitForTimeout(500);
  const opened = await page.evaluate(() => {
    const rail = document.getElementById('pbiRail');
    const r = rail.getBoundingClientRect();
    const viz = document.getElementById('paneViz').getBoundingClientRect();
    return { left: Math.round(r.left), width: Math.round(r.width), vizH: Math.round(viz.height), height: Math.round(r.height),
      fieldsOutside: !rail.contains(document.getElementById('paneFields')) };
  });
  check('the drawer slides in over the canvas', opened.left < 1100 - 10, JSON.stringify(opened));
  check('inside the drawer the tools pane has the full height (Fields is its own drawer)', opened.fieldsOutside && opened.vizH > opened.height * 0.7, JSON.stringify(opened));
  await page.setViewportSize({ width: 1600, height: 950 });
  await page.waitForTimeout(500);

  console.log('\nConsole\n');
  // This sandbox has no SQL Server, but the table list still advertises the
  // sql: tables, so ticking a field from one of them produces an honest
  // "could not connect" — that is the app reporting a real environment
  // failure correctly, not a defect in the rail.
  const real = consoleErrors.filter(e =>
    !/favicon|net::ERR_/.test(e) &&
    !/SQLEXPRESS|Failed to connect|HTTP 500|Internal Server Error/.test(e));
  check('no uncaught console errors', real.length === 0, real.slice(0, 5).join('\n        '));

  console.log('\n' + (fails ? fails + ' FAILURES' : 'all checks passed') + '\n');
  await b.close();
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
