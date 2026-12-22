/* ===========================================================================
   scripts/e2e-fonts.js — Appearance > Fonts: choose the interface, heading
   and monospace fonts for yourself; the choice applies across the app,
   survives a reload, reaches the sign-in page, and every listed face is
   really served by the app (no CDN).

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

const fontsNow = page => page.evaluate(() => ({
  body: getComputedStyle(document.body).fontFamily,
  sans: getComputedStyle(document.documentElement).getPropertyValue('--font-sans').trim(),
  display: getComputedStyle(document.documentElement).getPropertyValue('--font-display').trim(),
  mono: getComputedStyle(document.documentElement).getPropertyValue('--font-mono').trim(),
}));

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || process.env.PW_CHROME || undefined });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  const external = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', r => { if (/fonts\.(googleapis|gstatic)\.com|fontsource/i.test(r.url())) external.push(r.url()); });

  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.removeItem('lmFonts'));
  await page.fill('#username', USER);
  await page.fill('#password', PASS);
  await Promise.all([page.waitForURL(u => !String(u).includes('login'), { timeout: 20000 }), page.click('button[type=submit]')]);
  await page.waitForFunction(() => typeof openFontSettings === 'function', null, { timeout: 20000 });

  console.log('\nThe Fonts dialog\n');
  const before = await fontsNow(page);
  check('the app starts on the designed fonts', /Inter Tight/.test(before.body) && /Space Grotesk/.test(before.display) && /JetBrains Mono/.test(before.mono), before);

  await page.click('#userMenuTrigger');
  await page.waitForSelector('#lmFontsBtn', { state: 'visible' });
  await page.click('#lmFontsBtn');
  await page.waitForSelector('.lm-fonts-dialog');
  const opts = await page.evaluate(() => {
    const o = {};
    document.querySelectorAll('.lm-fonts-dialog select').forEach(s => { o[s.dataset.role] = [...s.options].map(x => x.value); });
    return o;
  });
  check('there are several interface fonts to choose from, monospace included', opts.sans.length >= 8 && opts.sans.includes('fira-code') && opts.sans.includes('ibm-plex-sans'), opts.sans);
  check('the numbers-and-code list offers only monospace fonts', opts.mono.length >= 4 && opts.mono.every(id => /mono|code/.test(id)), opts.mono);

  await page.selectOption('.lm-fonts-dialog select[data-role="sans"]', 'ibm-plex-sans');
  let now = await fontsNow(page);
  check('picking a font previews it on the page straight away', /IBM Plex Sans/.test(now.body), now.body);
  await page.click('.lm-fonts-dialog [data-act="cancel"]');
  now = await fontsNow(page);
  check('Cancel puts the previous font back', /Inter Tight/.test(now.body) && !document_has_dialog(await page.$('.lm-fonts-dialog')), now.body);

  await page.evaluate(() => openFontSettings());
  await page.selectOption('.lm-fonts-dialog select[data-role="sans"]', 'fira-code');
  await page.selectOption('.lm-fonts-dialog select[data-role="display"]', 'manrope');
  await page.selectOption('.lm-fonts-dialog select[data-role="mono"]', 'roboto-mono');
  await page.click('.lm-fonts-dialog [data-act="save"]');
  await page.waitForTimeout(300);
  now = await fontsNow(page);
  check('Save applies a monospace interface font to the whole app', /Fira Code/.test(now.body), now.body);
  check('...and the heading and number fonts', /Manrope/.test(now.display) && /Roboto Mono/.test(now.mono), now);
  const loaded = await page.evaluate(async () => {
    await document.fonts.ready;
    return ['Fira Code', 'Manrope', 'Roboto Mono'].map(f => [f, document.fonts.check(`14px '${f}'`)]);
  });
  check('the chosen faces are actually loaded, not falling back', loaded.every(([, ok]) => ok), loaded);

  await page.reload({ waitUntil: 'domcontentloaded' });
  now = await fontsNow(page);
  check('the choice is still there after a reload', /Fira Code/.test(now.body) && /Manrope/.test(now.display), now);

  console.log('\nSign-in page\n');
  // Same profile (a browser.newPage() would start with empty storage), signed out view of /login.
  const login = await ctx.newPage();
  await login.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  const loginFont = await login.evaluate(() => getComputedStyle(document.body).fontFamily);
  check('the sign-in page uses the saved interface font too', /Fira Code/.test(loginFont), loginFont);
  await login.close();

  console.log('\nReset\n');
  await page.evaluate(() => openFontSettings());
  await page.click('.lm-fonts-dialog [data-act="reset"]');
  await page.click('.lm-fonts-dialog [data-act="save"]');
  now = await fontsNow(page);
  const stored = await page.evaluate(() => localStorage.getItem('lmFonts'));
  check('Reset and Save return to the designed fonts and clear the setting', /Inter Tight/.test(now.body) && /Space Grotesk/.test(now.display) && stored === null, { now, stored });

  console.log('\nEvery listed font is served by the app\n');
  const served = await page.evaluate(async () => {
    const out = [];
    for (const f of LM_FONT_FAMILIES.filter(x => !x.id.startsWith('system'))) {
      const name = f.family.replace(/'/g, '');
      try { await document.fonts.load(`14px '${name}'`); } catch (e) { /* reported below */ }
      out.push([name, document.fonts.check(`14px '${name}'`)]);
    }
    return out;
  });
  const missing = served.filter(([, ok]) => !ok).map(([n]) => n);
  check(`all ${served.length} fonts load from the app's own files`, missing.length === 0, missing);
  check('no request went to a font CDN', external.length === 0, external);
  check('no uncaught page errors', errors.length === 0, errors);

  await browser.close();
  console.log(fails ? `\n${fails} FAILURE${fails === 1 ? '' : 'S'}\n` : '\nAll browser checks passed.\n');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

function document_has_dialog(handle) { return !!handle; }
