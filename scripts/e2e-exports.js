/* ===========================================================================
   scripts/e2e-exports.js — every export produces a real file.

   Written for the jsPDF 2.5.1 -> 4.2.1 and jspdf-autotable 3.8.2 -> 5.0.9
   upgrade (2026-12-29): those are major versions, and no other suite
   produced a file — they only checked the scripts load. Each export is run
   the way its button runs it, the download is captured, and the file is
   checked: a PDF must start with %PDF- and carry the report's own labels
   in its text; an Excel file must open again (with the SheetJS the page
   already has) and hold the cells the screen showed.

   Paths: Report PDF and Excel, Explore PDF and Excel, Layout PDF (autotable
   from an HTML table) and Excel, a visual's CSV.

   Env:  PIVOT_URL / PIVOT_BASE, PIVOT_USER, PIVOT_PASS, CHROMIUM_PATH / PW_CHROME
   =========================================================================== */

const fs = require('fs');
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
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 950 }, acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => d.accept());
  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await page.fill('#username', USER);
  await page.fill('#password', PASS);
  await Promise.all([page.waitForURL(u => !String(u).includes('login'), { timeout: 20000 }), page.click('button[type=submit]')]);
  await page.waitForFunction(() => typeof rawData !== 'undefined' && rawData.length > 0, null, { timeout: 30000 });

  const versions = await page.evaluate(() => ({ jspdf: window.jspdf && window.jspdf.jsPDF && window.jspdf.jsPDF.version,
    autotable: !!(window.jspdf && window.jspdf.jsPDF.API.autoTable), xlsx: window.XLSX && XLSX.version }));
  console.log('\nLibraries\n');
  check('jsPDF 4.2.1 is the one the page loads', versions.jspdf === '4.2.1', versions);
  check('autotable has attached itself to jsPDF', versions.autotable, versions);

  // Run fn in the page, wait for the download it starts, return its bytes.
  const grab = async (fn, arg) => {
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.evaluate(fn, arg)]);
    const p = await dl.path();
    return { name: dl.suggestedFilename(), buf: fs.readFileSync(p) };
  };
  const pdfText = buf => buf.toString('latin1');
  const isPdf = f => f.buf.slice(0, 5).toString() === '%PDF-' && f.buf.length > 2000;
  const readXlsx = (f) => page.evaluate(b64 => {
    const wb = XLSX.read(b64, { type: 'base64' });
    return wb.SheetNames.map(n => ({ name: n, rows: XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1 }) }));
  }, f.buf.toString('base64'));

  console.log('\nReport\n');
  await page.evaluate(async () => {
    lmGoto('report'); newReport({ quiet: true });
    const pg = currentPage(); pg.visuals = [];
    addReportVisual('table');
    const v = pg.visuals[0];
    Object.assign(v, { rows: ['Strategy'], values: [{ name: 'AUM', agg: 'sum' }], title: 'AUM by Strategy', x: 20, y: 20, w: 560, h: 320 });
    renderReportCanvas();
    await new Promise(r => setTimeout(r, 600));
  });
  const want = await page.evaluate(() => {
    const t = {}; rawData.forEach(r => { t[r.Strategy] = (t[r.Strategy] || 0) + Number(r.AUM); }); return t;
  });
  const rpdf = await grab(() => exportReportPDF());
  check('Report PDF is a PDF', isPdf(rpdf), { name: rpdf.name, size: rpdf.buf.length });
  const rxls = await grab(() => exportReportExcel());
  const rsheets = await readXlsx(rxls);
  // The first sheet lists the page's visuals; each visual has its own sheet.
  const rrows = rsheets.slice(1).flatMap(s => s.rows);
  const rmatch = Object.entries(want).every(([k, v]) => rrows.some(r => r[0] === k && Math.abs(Number(r[1]) - v) < 1));
  check('Report Excel opens with a contents sheet and one per visual', rsheets.length >= 2 && /AUM by Strategy/.test(JSON.stringify(rsheets[0].rows)),
    rsheets.map(s => s.name));
  check('...holding the totals the visual shows', rmatch, rsheets.map(s => [s.name, s.rows.slice(0, 4)]));

  console.log('\nExplore\n');
  await page.evaluate(async () => { lmGoto('explore'); await new Promise(r => setTimeout(r, 900)); });
  const epdf = await grab(() => exploreExportPDF());
  check('Explore PDF is a PDF', isPdf(epdf), { name: epdf.name, size: epdf.buf.length });
  const exls = await grab(() => exploreExportExcel());
  const esheets = await readXlsx(exls);
  check('Explore Excel opens with its Summary sheet and the rows', esheets.some(s => s.name === 'Summary') && esheets.some(s => s.name === 'Rows' && s.rows.length > 1),
    esheets.map(s => s.name + ':' + s.rows.length));

  console.log('\nLayout (autotable from an HTML table)\n');
  await page.evaluate(async () => {
    lmGoto('layout');
    rbColumns = [{ id: 'col-x1', kind: 'field', column: 'AUM', agg: 'sum' }];
    rbRows = [{ id: 'row-x1', kind: 'dimension', dimension: 'Strategy', collapsed: false }];
    renderRbPreview();
    await new Promise(r => setTimeout(r, 400));
  });
  const hasTable = await page.evaluate(() => !!document.getElementById('rbTable'));
  check('Layout builds its table', hasTable);
  const lpdf = await grab(() => rbExportPDF());
  const ltext = pdfText(lpdf.buf);
  check('Layout PDF is a PDF', isPdf(lpdf), { size: lpdf.buf.length });
  check('...drawn by autotable with the table\'s own rows', ['Credit', 'Global Macro', 'Custom Report'].every(s => ltext.includes(s)),
    ['Credit', 'Global Macro', 'Custom Report'].filter(s => !ltext.includes(s)));
  const lxls = await grab(() => rbExportExcel());
  const lrows = ((await readXlsx(lxls))[0] || { rows: [] }).rows;
  check('Layout Excel opens with a row per strategy', Object.keys(want).every(k => lrows.some(r => r.includes(k))), lrows.slice(0, 8));

  console.log('\nA visual\'s data as CSV\n');
  await page.evaluate(async () => { lmGoto('report'); await new Promise(r => setTimeout(r, 500)); });
  const csv = await grab(() => exportVisualCSV(currentPage().visuals[0].id));
  const lines = csv.buf.toString('utf8').trim().split('\n');
  check('the CSV has a header and every underlying row', lines.length === (await page.evaluate(() => rawData.length)) + 1, lines.length);

  check('no uncaught page errors', errors.length === 0, errors);
  await page.evaluate(() => { rbColumns = []; rbRows = []; });
  await browser.close();
  console.log(fails ? `\n${fails} FAILURE${fails === 1 ? '' : 'S'}\n` : '\nAll browser checks passed.\n');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
