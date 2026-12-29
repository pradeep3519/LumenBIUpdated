/* ===========================================================================
   report-map.js — the Report Map visual: a filled map of the world's
   countries, shaded by value (Power BI's "filled map").

   Boundaries come from public/data/world-countries.json, built by
   scripts/build-world-map.js from Natural Earth (public domain) with ISO
   3166 codes and names from i18n-iso-countries. Nothing is fetched from
   outside the app: the file is one of its own assets, loaded once, the
   first time a map is drawn.

   A location matches a country by ISO alpha-2 ("IN"), alpha-3 ("IND") or
   any English name the ISO data knows ("United States", "USA", "U.S."),
   ignoring case, accents and punctuation. Anything that matches nothing is
   listed under the map rather than silently dropped, so a typo or a region
   that is not a country (a state, a continent) is visible.

   The numbers come from computeTileChartData like every other visual, so
   filters, slicers, cross-filtering, the SQL pushdown and Export agree with
   it. Clicking a country cross-filters the page (vaInteract), as a bar does.
   =========================================================================== */

let rptWorld = null;          // { width, height, countries, index } once loaded
let rptWorldLoading = null;   // the fetch in flight, shared by every map

function rptMapKey(s) {
  return String(s == null ? '' : s)
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')   // accents
    .toLowerCase().replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ').replace(/^the /, '').trim();
}

function rptLoadWorld() {
  if (rptWorld) return Promise.resolve(rptWorld);
  if (!rptWorldLoading) {
    rptWorldLoading = fetch('data/world-countries.json')
      .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(data => {
        const index = new Map();
        data.countries.forEach(c => {
          [c.a2, c.a3, c.name, ...(c.names || [])].filter(Boolean).forEach(n => {
            const k = rptMapKey(n);
            if (k && !index.has(k)) index.set(k, c);
          });
        });
        rptWorld = { ...data, index };
        return rptWorld;
      })
      .catch(e => { rptWorldLoading = null; throw e; });
  }
  return rptWorldLoading;
}

function rptMatchCountry(label) {
  return rptWorld ? rptWorld.index.get(rptMapKey(label)) || null : null;
}

// Shade from the surface towards the first series colour: the smallest
// value is a light tint, the largest the full colour. A single value, or
// all values equal, gets the full colour.
function rptMapShade(t) {
  const pct = Math.round(25 + 75 * Math.max(0, Math.min(1, t)));
  // oklab, not oklch: white has no hue, and oklch blends towards hue 0,
  // which turned the light end of the ramp pink.
  return `color-mix(in oklab, var(--chart-1) ${pct}%, var(--lm-surface, var(--surface)))`;
}
// Land with no data: a neutral tone that reads against the page in both
// themes (the surface grey alone all but vanished on white).
const RPT_MAP_LAND = 'color-mix(in oklab, var(--muted) 22%, var(--lm-surface, var(--surface)))';

function rptRenderMap(holder, v, chartData) {
  if (!rptWorld) {
    holder.innerHTML = '<div class="loading" style="padding:16px;justify-content:center;"><div class="spinner"></div> Loading the map\u2026</div>';
    rptLoadWorld().then(() => { if (holder.isConnected) renderOneVisual(v); })
      .catch(e => {
        holder.innerHTML = `<div class="no-saved" role="status" style="padding:16px;text-align:center;color:var(--danger);">The map's boundaries could not be loaded (${escHtml(e.message)}).</div>`;
      });
    return;
  }

  const ds = chartData.datasets[0] || { data: [] };
  const byCountry = new Map();        // country id/name -> { label, value }
  const unmatched = [];
  chartData.labels.forEach((label, i) => {
    const c = rptMatchCountry(label);
    const value = Number(ds.data[i]);
    if (!c) { if (label !== '' && label != null) unmatched.push(String(label)); return; }
    const key = c.a3 || c.name;
    const prev = byCountry.get(key);
    // Two spellings of one country in the data ("USA" and "United States")
    // add up, as they would on any other visual grouped by country.
    byCountry.set(key, { label: prev ? prev.label : String(label), value: (prev ? prev.value : 0) + (Number.isFinite(value) ? value : 0) });
  });
  const values = [...byCountry.values()].map(x => x.value);
  const min = values.length ? Math.min(...values) : 0, max = values.length ? Math.max(...values) : 0;
  const span = max - min;

  const saved = vizConfig;
  vizConfig = v.viz;
  const fmt = n => (typeof vizFormatNumber === 'function' ? vizFormatNumber(n) : Number(n).toLocaleString());
  const interact = typeof vaInteract === 'function' ? vaInteract(v, chartData) : null;
  const valueName = (ds.label || (v.values[0] && v.values[0].name) || 'Value');

  const paths = rptWorld.countries.map(c => {
    const hit = byCountry.get(c.a3 || c.name);
    const fill = hit ? rptMapShade(span ? (hit.value - min) / span : 1) : RPT_MAP_LAND;
    const sel = interact && interact.selected != null && hit && hit.label === interact.selected;
    const dim = interact && interact.selected != null && !sel;
    const tip = hit ? `${c.name}\n${valueName}: ${fmt(hit.value)}` + (interact && interact.hint ? `\n${interact.hint}` : '') : c.name;
    return `<path d="${c.d}" fill="${fill}" class="rpt-map-c${hit ? ' has' : ''}${sel ? ' sel' : ''}${dim ? ' dim' : ''}"`
      + (hit ? ` data-label="${escAttr(hit.label)}" tabindex="0" role="button" aria-label="${escAttr(c.name + ', ' + fmt(hit.value))}"` : '')
      + `><title>${escHtml(tip)}</title></path>`;
  }).join('');

  const legend = values.length ? `<div class="rpt-map-legend" aria-hidden="true">
      <span>${escHtml(fmt(min))}</span><span class="rpt-map-ramp"></span><span>${escHtml(fmt(max))}</span>
    </div>` : '';
  const note = unmatched.length
    ? `<div class="rpt-map-unmatched" role="status" title="${escAttr(unmatched.join(', '))}">${unmatched.length} location${unmatched.length === 1 ? '' : 's'} not on the map: ${escHtml(unmatched.slice(0, 4).join(', '))}${unmatched.length > 4 ? '\u2026' : ''}</div>`
    : '';
  vizConfig = saved;

  holder.innerHTML = `<div class="rpt-map">
      <svg class="rpt-map-svg" viewBox="0 0 ${rptWorld.width} ${rptWorld.height}" preserveAspectRatio="xMidYMid meet" role="img"
        aria-label="Map of ${escAttr(valueName)} by country">${paths}</svg>
      <div class="rpt-map-foot">${legend}${note}</div>
    </div>`;

  if (interact) {
    const pick = el => { if (el && el.dataset.label != null) interact.onSelect(el.dataset.label); };
    holder.querySelectorAll('.rpt-map-c.has').forEach(el => {
      el.addEventListener('click', e => { e.stopPropagation(); pick(el); });
      el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(el); } });
    });
  }
}
