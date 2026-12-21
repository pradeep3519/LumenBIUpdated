/* ===========================================================================
   scripts/e2e-table.js — switch the app's active table and wait until that
   table's rows are really loaded. Shared by the browser tests.

   Waiting for "rawData.length > 0" after a switch is not enough: the
   previous table's rows already satisfy it, so a test could build a visual
   from the old columns while the new table was still on its way. That was
   the intermittent failure in e2e-matrix and e2e-aggregate. This waits until
   currentTable names the table AND rawData has exactly that table's columns
   (as /api/fields reports them).
   =========================================================================== */

// Picks the table with the most rows (the "(N)" in each option's label)
// unless a key is given, selects it through the real <select>, and resolves
// with its key once its rows are in.
async function selectTableAndWait(page, key, { timeout = 30000 } = {}) {
  // Start-up first. It may load the most recently saved report, which sets
  // the active table itself; a switch made before that lands is undone by
  // it. Start-up records its "nothing unsaved yet" baseline when it is done.
  await page.waitForFunction(() => typeof lastSavedSnapshotJSON !== 'undefined' && lastSavedSnapshotJSON !== null,
    null, { timeout });
  const chosen = await page.evaluate(k => {
    const sel = document.getElementById('tableSelect');
    let value = k;
    if (!value) {
      const best = [...sel.options]
        .map(o => ({ o, n: parseInt((o.textContent.match(/\((\d+)\)\s*$/) || [0, 0])[1], 10) }))
        .sort((a, b) => b.n - a.n)[0];
      value = best.o.value;
    }
    sel.value = value;
    sel.dispatchEvent(new Event('change'));
    return value;
  }, key || null);

  const expected = await page.evaluate(async k => {
    const f = await (await fetch('/api/fields?table=' + encodeURIComponent(k))).json();
    return [...(f.numeric || []), ...(f.dimensions || [])].sort().join(',');
  }, chosen);

  await page.waitForFunction(([k, cols]) => typeof rawData !== 'undefined'
    && currentTable === k && rawData.length > 0
    && Object.keys(rawData[0]).filter(c => cols.split(',').includes(c)).length === cols.split(',').length,
  [chosen, expected], { timeout });
  return chosen;
}

module.exports = { selectTableAndWait };
