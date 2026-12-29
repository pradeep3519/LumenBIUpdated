/* ===========================================================================
   scripts/e2e-model-layout.js — the Model workspace's layout (U4 to U6 in
   docs/AUDIT.md section 6a).

   - Tables are shown by name (the name DAX uses), not by key.
   - New relationship / Validate appear once, in the ribbon, and the ribbon's
     New relationship opens the real dialog.
   - The properties panel shows a placeholder at desktop width, and below
     1280px stays out of the canvas's way until something is selected.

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

async function openModel(browser, width) {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => d.dismiss());
  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await page.fill('#username', USER);
  await page.fill('#password', PASS);
  await Promise.all([page.waitForURL(u => !String(u).includes('login'), { timeout: 20000 }), page.click('button[type=submit]')]);
  await page.waitForFunction(() => typeof rawData !== 'undefined' && rawData.length > 0, null, { timeout: 30000 });
  await page.evaluate(() => lmGoto('model'));
  await page.waitForTimeout(400);
  return { page, errors };
}

const editorState = page => page.evaluate(() => {
  const ed = document.getElementById('joinEditor');
  const r = ed.getBoundingClientRect();
  return {
    hasContent: ed.classList.contains('has-content'),
    onScreen: r.left < window.innerWidth - 4 && getComputedStyle(ed).display !== 'none',
    text: ed.innerText.trim().slice(0, 80),
  };
});

const isKey = s => /^[a-z]+:/.test(s);

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || process.env.PW_CHROME || undefined });

  console.log('\nModel at 1440px\n');
  const wide = await openModel(browser, 1440);
  const listed = await wide.page.evaluate(() => ({
    names: [...document.querySelectorAll('#modelTableList .mdl-tbl-name')].map(e => e.textContent),
    daxFunds: daxTableNames().byKey['sample:Funds'],
  }));
  check('the explorer lists tables by name, not by key', listed.names.length > 0 && !listed.names.some(isKey), listed);
  check('...the same names DAX uses', listed.names.includes(listed.daxFunds), listed);
  const dupes = await wide.page.evaluate(() => ['mdlNewRelationship', 'mdlValidateBtn'].map(id => getComputedStyle(document.getElementById(id)).display));
  check('New relationship and Validate are not repeated on the canvas', dupes.every(d => d === 'none'), dupes);
  let ed = await editorState(wide.page);
  check('the properties panel shows a placeholder before any table is added', /Add tables/.test(ed.text) && ed.onScreen, ed);

  await wide.page.evaluate(async () => { await addModelCard('sample:Funds'); await addModelCard('sample:Holdings'); });
  await wide.page.waitForTimeout(600);
  const cardNames = await wide.page.evaluate(() => [...document.querySelectorAll('#modelCanvas .mdl-card2-name')].map(e => e.textContent));
  check('cards on the canvas show table names', cardNames.length === 2 && !cardNames.some(isKey), cardNames);
  const glyphs = await wide.page.evaluate(() => ({
    keyIcon: !!document.querySelector('#modelCanvas .keycol svg'),
    emoji: (document.getElementById('modelViewWrap').innerText.match(/[\u{1F300}-\u{1FAFF}]/gu) || []),
  }));
  check('join-key columns use the registry icon', glyphs.keyIcon, glyphs);
  check('no emoji anywhere in the Model workspace', glyphs.emoji.length === 0, glyphs);
  const cols = await wide.page.evaluate(() => {
    const card = [...document.querySelectorAll('#modelCanvas .mdl-card2')].find(c => c.dataset.table === 'sample:Holdings');
    const rows = [...card.querySelectorAll('.mdl-card2-body > div')];
    return { h: card.offsetHeight, kinds: rows.map(r => r.dataset.kind),
      icons: rows.every(r => !!r.querySelector('.mdl-col-ic svg')),
      letters: rows.some(r => /^[#A] /.test(r.textContent)) };
  });
  check('columns carry Report\'s type icons, not "#" and "A"', cols.icons && !cols.letters
    && cols.kinds.includes('number') && cols.kinds.some(k => k === 'text' || k === 'key'), cols);
  check('...and the card keeps the 150px height relationship lines assume', Math.abs(cols.h - 150) <= 2, 'height=' + cols.h);
  await wide.page.evaluate(() => lmNewRelationship());
  await wide.page.waitForTimeout(300);
  const modal = await wide.page.evaluate(() => {
    const m = [...document.querySelectorAll('.modal-bg')].find(x => /New relationship/.test(x.textContent));
    if (!m) return null;
    const opts = [...m.querySelectorAll('#nrFromTable option')].map(o => ({ v: o.value, t: o.textContent }));
    m.querySelector('#nrCancel').click();
    return opts;
  });
  check('the ribbon\'s New relationship opens the dialog', !!modal, modal);
  check('...which offers tables by name while keeping keys as values',
    !!modal && modal.every(o => isKey(o.v) && !isKey(o.t)), modal);
  check('no uncaught page errors at 1440px', wide.errors.length === 0, wide.errors);
  await wide.page.close();

  console.log('\nModel at 1024px\n');
  const narrow = await openModel(browser, 1024);
  await narrow.page.evaluate(async () => { await addModelCard('sample:Funds'); });
  await narrow.page.waitForTimeout(500);
  const widths = await narrow.page.evaluate(() => ({
    main: Math.round(document.querySelector('#modelViewWrap .model-main').getBoundingClientRect().width),
    content: Math.round(document.querySelector('#modelViewWrap').getBoundingClientRect().width),
  }));
  ed = await editorState(narrow.page);
  check('with nothing selected the properties panel is out of the way', !ed.hasContent && !ed.onScreen, ed);
  check('...so the canvas takes the full width', widths.main >= widths.content - 2, widths);
  await narrow.page.click('#modelCanvas .mdl-card2-name');
  await narrow.page.waitForTimeout(400);
  ed = await editorState(narrow.page);
  check('selecting a table slides the properties in', ed.hasContent && ed.onScreen && /table/i.test(ed.text), ed);
  await narrow.page.click('#joinEditor .mdl-editor-close');
  await narrow.page.waitForTimeout(400);
  ed = await editorState(narrow.page);
  check('its close button puts it away again', !ed.hasContent && !ed.onScreen, ed);
  await narrow.page.evaluate(() => lmValidateModel());
  await narrow.page.waitForTimeout(600);
  ed = await editorState(narrow.page);
  check('Validate results slide in too', ed.hasContent && ed.onScreen, ed);
  check('no uncaught page errors at 1024px', narrow.errors.length === 0, narrow.errors);

  await browser.close();
  console.log(fails ? `\n${fails} FAILURE${fails === 1 ? '' : 'S'}\n` : '\nAll browser checks passed.\n');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
