/* ===========================================================================
   scripts/e2e-shell-overflow.js — two shell details every workspace shares.

   1. A ribbon wider than its workspace: the edge with more commands fades,
      a vertical mouse wheel scrolls it sideways, and every command can be
      reached. Before 2026-12-21 the last command was cut in half with no
      sign there was more (Report at 1440px ended in "Bookm").
   2. Off-screen drawers (below 1280px) cast no shadow until opened. A
      closed drawer's shadow used to smear down the edge of the screen.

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

async function open(browser, width, view) {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => d.dismiss());
  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await page.fill('#username', USER);
  await page.fill('#password', PASS);
  await Promise.all([page.waitForURL(u => !String(u).includes('login'), { timeout: 20000 }), page.click('button[type=submit]')]);
  await page.waitForFunction(() => typeof rawData !== 'undefined' && rawData.length > 0, null, { timeout: 30000 });
  await page.evaluate(v => lmGoto(v), view);
  await page.waitForTimeout(500);
  return { page, errors };
}

// The Report ribbon is tabbed (Power BI style); its button row is what
// scrolls when the screen is too narrow for it.
const ribbonState = page => page.evaluate(() => {
  const host = document.getElementById('lmRibbon-report');
  const r = host.querySelector('.lm-rbody') || host;
  const box = r.getBoundingClientRect();
  const last = [...r.querySelectorAll('[data-lm-cmd]')].pop().getBoundingClientRect();
  return {
    overflows: r.scrollWidth > r.clientWidth, scrollLeft: Math.round(r.scrollLeft),
    fadeL: r.classList.contains('fade-l'), fadeR: r.classList.contains('fade-r'),
    lastVisible: last.right <= box.right + 1,
  };
});

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || process.env.PW_CHROME || undefined });
  console.log('\nRibbon overflow\n');

  const mid = await open(browser, 380, 'report');
  let r = await ribbonState(mid.page);
  check('at 380px the Report ribbon\u2019s buttons are wider than the workspace', r.overflows, r);
  check('...so its right edge fades, and the left does not', r.fadeR && !r.fadeL, r);
  const box = await mid.page.locator('#lmRibbon-report .lm-rbody').boundingBox();
  await mid.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await mid.page.mouse.wheel(0, 2000);
  await mid.page.waitForTimeout(300);
  r = await ribbonState(mid.page);
  check('a vertical mouse wheel scrolls it sideways', r.scrollLeft > 0, r);
  check('...all the way to the last command', r.lastVisible, r);
  check('...and the fade moves to the left edge', r.fadeL && !r.fadeR, r);
  await mid.page.waitForTimeout(3400); // the chrome re-mounts every 3s
  r = await ribbonState(mid.page);
  check('the fade survives the periodic ribbon re-mount', r.fadeL === (r.scrollLeft > 1) && r.fadeR === (r.scrollLeft < 1), r);
  check('no uncaught page errors', mid.errors.length === 0, mid.errors);
  await mid.page.close();

  const wide = await open(browser, 1920, 'sql');
  const sql = await wide.page.evaluate(() => {
    const el = document.getElementById('lmRibbon-sql');
    return { overflows: el.scrollWidth > el.clientWidth, fade: el.classList.contains('fade-l') || el.classList.contains('fade-r') };
  });
  check('a ribbon that fits has no fade', !sql.overflows && !sql.fade, sql);
  await wide.page.close();

  console.log('\nDrawers below 1280px\n');
  const narrow = await open(browser, 1024, 'report');
  const shadow = () => narrow.page.evaluate(() => getComputedStyle(document.querySelector('#pivotViewWrap .pbi-rail')).boxShadow);
  check('a closed drawer casts no shadow', (await shadow()) === 'none', await shadow());
  await narrow.page.evaluate(() => document.querySelector('#pivotViewWrap .panel-toggle-btn[data-for=".pbi-rail"]').click());
  await narrow.page.waitForTimeout(300);
  check('an open drawer does', (await shadow()) !== 'none', await shadow());
  check('no uncaught page errors', narrow.errors.length === 0, narrow.errors);

  await browser.close();
  console.log(fails ? `\n${fails} FAILURE${fails === 1 ? '' : 'S'}\n` : '\nAll browser checks passed.\n');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
