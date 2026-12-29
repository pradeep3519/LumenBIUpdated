// ── Icons ─────────────────────────────────────────────────────────────────
// One place for every icon in the app.
//
// Why this exists: the rail already used proper stroke SVGs, but everything
// built from JavaScript reached for emoji instead — ✅ on a toast, ⚠️ on an
// error, 🎯 in an empty state, 🗄️/📄/🧪 for data-source kinds. Emoji are a
// different visual language from the rest of the UI: they carry their own
// colour, render differently on every OS, ignore the design tokens, and
// can't be sized or aligned with the text next to them.
//
// These are drawn on the same grid as the rail icons already in index.html:
// 24×24, stroke-only, currentColor, 2px stroke, round caps and joins. That
// means an icon inherits the colour of whatever it sits in — a toast, a
// button, a muted empty state — instead of fighting it.
//
// Usage:
//   icon('check-circle')                  -> SVG markup string
//   icon('alert-triangle', { size: 14 })  -> sized
//   iconEl('database')                    -> a real DOM node
//
// Adding one: keep it to a stroke path on the 24-grid, no fills, no colour.

const ICON_PATHS = {
  // ── Status ──
  'check-circle': '<path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/>',
  'alert-triangle': '<path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>',
  'info': '<circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/>',
  'x-circle': '<circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/>',

  // ── Data sources ──
  'database': '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/><path d="M3 12c0 1.66 4 3 9 3s9-1.34 9-3"/>',
  'file-text': '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/>',
  'beaker': '<path d="M9 3v6.5L4.2 18A2 2 0 0 0 6 21h12a2 2 0 0 0 1.8-3L15 9.5V3"/><line x1="8" y1="3" x2="16" y2="3"/><line x1="6.5" y1="15" x2="17.5" y2="15"/>',

  // ── Structure ──
  'x': '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
  'key': '<circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/>',
  'link': '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  'table': '<rect x="3" y="3" width="18" height="18" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="3" y1="15" x2="21" y2="15"/><line x1="9" y1="3" x2="9" y2="21"/>',
  plus: '<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>',
  eraser: '<path d="M20 20H9l-5-5a2 2 0 0 1 0-2.8l8.2-8.2a2 2 0 0 1 2.8 0l5 5a2 2 0 0 1 0 2.8L13 19"/><path d="M7.5 10.5l6 6"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  pin: '<path d="M9 4h6l-1 6 3 3H7l3-3z"/><path d="M12 13v7"/>',
  hierarchy: '<rect x="3" y="3" width="7" height="5" rx="1"/><rect x="8" y="10" width="7" height="5" rx="1"/><rect x="14" y="17" width="7" height="4" rx="1"/><path d="M6 8v4.5h2M11 15v4h3"/>',
  'layout-grid': '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/>',
  'bar-chart': '<line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/>',
  'sigma': '<path d="M18 4H6l6 8-6 8h12"/>',
  'clipboard-list': '<rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><line x1="9" y1="12" x2="15" y2="12"/><line x1="9" y1="16" x2="13" y2="16"/>',
  'filter': '<polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/>',

  // ── Sign in ──
  'user': '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  'lock': '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  'shield': '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/>',
  'eye': '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>',
  'eye-off': '<path d="M9.9 4.24A9.1 9.1 0 0 1 12 4c6.5 0 10 7 10 7a18.5 18.5 0 0 1-2.16 3.19"/><path d="M6.61 6.61A18.4 18.4 0 0 0 2 12s3.5 7 10 7a9 9 0 0 0 5.39-1.61"/><line x1="2" y1="2" x2="22" y2="22"/>',
  'arrow-right': '<line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/>',
  'log-in': '<path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><polyline points="10 17 15 12 10 7"/><line x1="15" y1="12" x2="3" y2="12"/>',

  // ── Misc ──
  'zap': '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>',
  'server': '<rect x="2" y="3" width="20" height="8" rx="2"/><rect x="2" y="13" width="20" height="8" rx="2"/><line x1="6" y1="7" x2="6.01" y2="7"/><line x1="6" y1="17" x2="6.01" y2="17"/>',
  'search': '<circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>',
  'download': '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>',
  'check': '<polyline points="20 6 9 17 4 12"/>',
  'maximize': '<polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/>',
  'minimize': '<polyline points="4 14 10 14 10 20"/><polyline points="20 10 14 10 14 4"/><line x1="14" y1="10" x2="21" y2="3"/><line x1="3" y1="21" x2="10" y2="14"/>',
  'sort': '<path d="M7 4v16"/><polyline points="3 8 7 4 11 8"/><path d="M17 20V4"/><polyline points="21 16 17 20 13 16"/>',
  'drill': '<rect x="9" y="2" width="6" height="5" rx="1"/><rect x="3" y="17" width="6" height="5" rx="1"/><rect x="15" y="17" width="6" height="5" rx="1"/><path d="M12 7v4M6 17v-3h12v3"/>',
  'more': '<circle cx="12" cy="5" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="12" cy="19" r="1"/>',
  'type': '<polyline points="4 7 4 4 20 4 20 7"/><line x1="9" y1="20" x2="15" y2="20"/><line x1="12" y1="4" x2="12" y2="20"/>',
  'chevron-down': '<polyline points="6 9 12 15 18 9"/>',
  'chevron-up': '<polyline points="6 15 12 9 18 15"/>',
  'chevron-right': '<polyline points="9 6 15 12 9 18"/>',
  'file': '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><polyline points="14 3 14 8 19 8"/>',
  'chevrons-right': '<polyline points="13 17 18 12 13 7"/><polyline points="6 17 11 12 6 7"/>',
  'chevrons-left': '<polyline points="11 17 6 12 11 7"/><polyline points="18 17 13 12 18 7"/>',
};

/**
 * SVG markup for one icon.
 *
 * @param {string} name  a key of ICON_PATHS
 * @param {object} [opts]
 *        size      pixel size (default: inherit via CSS, 1em box)
 *        className extra classes
 *        title     accessible label; without one the icon is aria-hidden,
 *                  which is right when it sits beside text that already
 *                  says the same thing.
 */
function icon(name, opts) {
  const o = opts || {};
  const path = ICON_PATHS[name];
  if (!path) {
    console.warn('Unknown icon:', name);
    return '';
  }
  const size = o.size ? ` width="${o.size}" height="${o.size}"` : '';
  const cls = 'ic' + (o.className ? ' ' + o.className : '');
  const label = o.title
    ? ` role="img" aria-label="${String(o.title).replace(/"/g, '&quot;')}"`
    : ' aria-hidden="true"';
  return `<svg class="${cls}"${size} viewBox="0 0 24 24" fill="none" stroke="currentColor"`
    + ` stroke-width="2" stroke-linecap="round" stroke-linejoin="round"${label}>${path}</svg>`;
}

/** Same icon, as a DOM node — for code that builds elements rather than HTML. */
function iconEl(name, opts) {
  const wrap = document.createElement('span');
  wrap.style.display = 'contents';
  wrap.innerHTML = icon(name, opts);
  return wrap.firstElementChild;
}

/**
 * The product mark. Not in ICON_PATHS because it is the one shape that is
 * filled rather than stroked, and it should never be recoloured by whatever
 * it sits in.
 *
 * A pivot grid: the header row and key column picked out, the body cells
 * receding — which is what a pivot table actually looks like, rather than a
 * generic chart.
 */
function brandMark(size) {
  const s = size || 32;
  return `<svg width="${s}" height="${s}" viewBox="0 0 32 32" fill="none" aria-hidden="true">
    <rect x="3" y="3" width="26" height="26" rx="3" fill="currentColor" opacity="0.14"/>
    <rect x="3" y="3" width="26" height="7" rx="3" fill="currentColor"/>
    <rect x="3" y="10" width="8" height="19" fill="currentColor" opacity="0.55"/>
    <rect x="14" y="14" width="5" height="4" rx="1" fill="currentColor" opacity="0.8"/>
    <rect x="22" y="14" width="5" height="4" rx="1" fill="currentColor" opacity="0.5"/>
    <rect x="14" y="21" width="5" height="4" rx="1" fill="currentColor" opacity="0.5"/>
    <rect x="22" y="21" width="5" height="4" rx="1" fill="currentColor" opacity="0.8"/>
  </svg>`;
}
