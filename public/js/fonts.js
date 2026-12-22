/* ===========================================================================
   public/js/fonts.js — the typefaces people can choose, and applying them.

   Two consumers share this list:
   - the per-person setting in the user menu (Appearance > Fonts), which
     restyles the whole app for that person, saved in this browser;
   - the report theme font (report-canvas), saved with the report so every
     viewer sees the same thing.

   Every face here is self-hosted (public/css/fonts.css). Never add a font
   that is not in that file: a locked-down network blocks font CDNs, and a
   missing face silently falls back to the system font.

   Loaded in <head> so a saved choice is applied before the first paint.
   =========================================================================== */

const LM_FONT_FAMILIES = [
  // id,              label,             CSS family,          kind
  ['inter-tight',     'Inter Tight',     "'Inter Tight'",     'sans'],
  ['inter',           'Inter',           "'Inter'",           'sans'],
  ['ibm-plex-sans',   'IBM Plex Sans',   "'IBM Plex Sans'",   'sans'],
  ['source-sans-3',   'Source Sans 3',   "'Source Sans 3'",   'sans'],
  ['manrope',         'Manrope',         "'Manrope'",         'sans'],
  ['space-grotesk',   'Space Grotesk',   "'Space Grotesk'",   'sans'],
  ['jetbrains-mono',  'JetBrains Mono',  "'JetBrains Mono'",  'mono'],
  ['fira-code',       'Fira Code',       "'Fira Code'",       'mono'],
  ['source-code-pro', 'Source Code Pro', "'Source Code Pro'", 'mono'],
  ['roboto-mono',     'Roboto Mono',     "'Roboto Mono'",     'mono'],
  ['system',          'System default',  'system-ui',         'sans'],
  ['system-mono',     'System monospace','ui-monospace',      'mono'],
].map(([id, label, family, kind]) => ({ id, label, family, kind }));

const LM_FONT_FALLBACK = {
  sans: "ui-sans-serif,system-ui,sans-serif",
  mono: "ui-monospace,'SFMono-Regular',monospace",
};

// The three roles the app's tokens already use. `defaults` are what
// tokens.css ships, so "Reset" means exactly the designed look.
const LM_FONT_ROLES = [
  { key: 'sans',    token: '--font-sans',    label: 'Interface',        hint: 'Menus, panes, labels and body text', default: 'inter-tight', allow: ['sans', 'mono'] },
  { key: 'display', token: '--font-display', label: 'Headings',         hint: 'Page titles and big KPI numbers',    default: 'space-grotesk', allow: ['sans', 'mono'] },
  { key: 'mono',    token: '--font-mono',    label: 'Numbers and code', hint: 'SQL, DAX, field names and figures',  default: 'jetbrains-mono', allow: ['mono'] },
];

const LM_FONTS_KEY = 'lmFonts';

function lmFontById(id) { return LM_FONT_FAMILIES.find(f => f.id === id) || null; }

// A full CSS font-family stack for a font id; '' when the id is unknown.
function lmFontStack(id) {
  const f = lmFontById(id);
  if (!f) return '';
  return f.family + ',' + LM_FONT_FALLBACK[f.kind];
}

function lmFontPrefs() {
  try {
    const p = JSON.parse(localStorage.getItem(LM_FONTS_KEY) || '{}');
    return p && typeof p === 'object' ? p : {};
  } catch (e) { return {}; }
}

// Applies a prefs object ({ sans, display, mono } of font ids) to the page.
// Missing or unknown ids leave that role on the tokens.css default.
function lmApplyFonts(prefs) {
  const root = document.documentElement;
  LM_FONT_ROLES.forEach(role => {
    const id = prefs && prefs[role.key];
    const f = lmFontById(id);
    if (f && id !== role.default && role.allow.includes(f.kind)) root.style.setProperty(role.token, lmFontStack(id));
    else root.style.removeProperty(role.token);
  });
}

function lmSaveFontPrefs(prefs) {
  const clean = {};
  LM_FONT_ROLES.forEach(r => { if (prefs[r.key] && prefs[r.key] !== r.default) clean[r.key] = prefs[r.key]; });
  try {
    if (Object.keys(clean).length) localStorage.setItem(LM_FONTS_KEY, JSON.stringify(clean));
    else localStorage.removeItem(LM_FONTS_KEY);
  } catch (e) { /* private mode: applies for this visit only */ }
  lmApplyFonts(clean);
  // Charts draw text on a canvas and read the font once, at draw time.
  if (typeof Chart !== 'undefined' && Chart.defaults && Chart.defaults.font) {
    Chart.defaults.font.family = getComputedStyle(document.documentElement).getPropertyValue('--font-sans').trim() || Chart.defaults.font.family;
  }
  if (typeof renderReportCanvas === 'function' && document.getElementById('reportCanvas')) renderReportCanvas();
}

// <select> options, grouped Sans / Monospace, each option shown in its own
// face so people choose by looking rather than by name.
function lmFontOptionsHtml(role, selectedId) {
  const groups = [['sans', 'Sans serif'], ['mono', 'Monospace']].filter(([k]) => role.allow.includes(k));
  return groups.map(([kind, title]) => `<optgroup label="${title}">${
    LM_FONT_FAMILIES.filter(f => f.kind === kind).map(f =>
      `<option value="${f.id}"${f.id === selectedId ? ' selected' : ''} style="font-family:${lmFontStack(f.id).replace(/"/g, '&quot;')}">${f.label}${f.id === role.default ? ' (default)' : ''}</option>`
    ).join('')}</optgroup>`).join('');
}

// Appearance > Fonts. Changes preview live and are saved on Save; Cancel or
// Esc puts back what was there.
function openFontSettings() {
  document.querySelectorAll('.lm-fonts-modal').forEach(m => m.remove());
  const saved = lmFontPrefs();
  const current = {};
  LM_FONT_ROLES.forEach(r => { current[r.key] = saved[r.key] || r.default; });

  const bg = document.createElement('div');
  bg.className = 'modal-bg lm-fonts-modal';
  bg.innerHTML = `
    <div class="modal lm-fonts-dialog" role="dialog" aria-modal="true" aria-labelledby="lmFontsTitle">
      <div class="lm-fonts-head">
        <h3 id="lmFontsTitle">Fonts</h3>
        <p>Applies to the whole app for you, in this browser. Reports keep their own theme font.</p>
      </div>
      <div class="lm-fonts-body">
        <div class="lm-fonts-fields">
          ${LM_FONT_ROLES.map(r => `
            <label class="lm-fonts-field">
              <span class="lm-fonts-label">${r.label}</span>
              <span class="lm-fonts-hint">${r.hint}</span>
              <select data-role="${r.key}">${lmFontOptionsHtml(r, current[r.key])}</select>
            </label>`).join('')}
        </div>
        <div class="lm-fonts-preview" aria-label="Preview">
          <div class="lm-fp-title">Fund performance, July 2026</div>
          <div class="lm-fp-kpi">3.43B</div>
          <div class="lm-fp-text">Total AUM rose 4.2% on the month, led by Arcline Long/Short and Silverbrook Multi-Strat.</div>
          <div class="lm-fp-code">SUM(Funds[AUM]) &nbsp;=&nbsp; 3,431,262,019.55</div>
        </div>
      </div>
      <div class="lm-fonts-foot">
        <button type="button" class="btn btn-ghost btn-sm" data-act="reset">Reset to defaults</button>
        <span style="flex:1"></span>
        <button type="button" class="btn btn-ghost btn-sm" data-act="cancel">Cancel</button>
        <button type="button" class="btn btn-primary btn-sm" data-act="save">Save</button>
      </div>
    </div>`;
  document.body.appendChild(bg);

  const selects = [...bg.querySelectorAll('select[data-role]')];
  const read = () => { const p = {}; selects.forEach(s => { p[s.dataset.role] = s.value; }); return p; };
  const close = restore => {
    if (restore) lmApplyFonts(saved);
    bg.remove();
    document.removeEventListener('keydown', onKey);
  };
  const onKey = e => { if (e.key === 'Escape') close(true); };
  document.addEventListener('keydown', onKey);

  selects.forEach(s => {
    s.style.fontFamily = lmFontStack(s.value);
    s.addEventListener('change', () => { s.style.fontFamily = lmFontStack(s.value); lmApplyFonts(read()); });
  });
  bg.addEventListener('click', e => { if (e.target === bg) close(true); });
  bg.querySelector('[data-act="cancel"]').addEventListener('click', () => close(true));
  bg.querySelector('[data-act="reset"]').addEventListener('click', () => {
    selects.forEach(s => { const r = LM_FONT_ROLES.find(x => x.key === s.dataset.role); s.value = r.default; s.style.fontFamily = lmFontStack(r.default); });
    lmApplyFonts(read());
  });
  bg.querySelector('[data-act="save"]').addEventListener('click', () => {
    lmSaveFontPrefs(read());
    close(false);
    if (typeof showToast === 'function') showToast('Fonts saved', 'ok');
  });
  selects[0].focus();
}

lmApplyFonts(lmFontPrefs());
