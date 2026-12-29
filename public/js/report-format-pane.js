/* ===========================================================================
   report-format-pane.js — the Report's Format tab, laid out as Power BI's.

   Two sub-tabs: Visual (what the chart engine can style for this type) and
   General (title, font, effects, size and position). A search box filters the cards
   by name or setting. A card whose section has a "Show ..." switch carries
   that switch in its header, so a section can be turned off without opening
   it. The controls themselves are the shared ones from viz-pane.js
   (buildFmtControl), so every setting means what it meant before; only the
   layout is new. Every section the type supports is offered, where the old
   Report pane showed only the four "basic" ones.
   =========================================================================== */

let rfpSub = 'visual';
let rfpQuery = '';
const rfpOpen = {};

function rfpChartType(v) { return v.type === 'card' ? 'kpi' : v.type; }

// The chart engine's sections for this type. "Title" there is the title
// drawn inside the chart; the visual's header title lives under General.
function rfpVisualCards(v) {
  if (typeof formatSectionsAll !== 'function') return [];
  return formatSectionsAll(rfpChartType(v)).map(([name, controls]) => ({
    id: 'v:' + name,
    name: name === 'Title' ? 'Chart title' : name,
    controls,
  }));
}

function rfpGeneralCards(v) {
  return [
    { id: 'g:title', name: 'Title', terms: 'header caption name', build: body => {
      body.appendChild(rfpRow('Title text', () => {
        const i = document.createElement('input');
        i.type = 'text'; i.value = v.title || ''; i.placeholder = v.type;
        i.addEventListener('input', () => { v.title = i.value; renderReportCanvas(); });
        return i;
      }));
    } },
    { id: 'g:font', name: 'Font', terms: 'typeface text family', build: body => {
      const inherit = reportTheme.font && typeof lmFontById === 'function' && lmFontById(reportTheme.font)
        ? 'Report font (' + lmFontById(reportTheme.font).label + ')' : 'Report font (default)';
      const wrap = document.createElement('div');
      wrap.className = 'fmt-row full';
      wrap.innerHTML = reportFontSelectHtml('rptVisualFont', v.font || '', inherit);
      body.appendChild(wrap);
      const fsel = wrap.querySelector('select');
      if (fsel) fsel.addEventListener('change', () => {
        fsel.style.fontFamily = fsel.value ? lmFontStack(fsel.value) : '';
        setVisualFont(v, fsel.value);
      });
    } },
    { id: 'g:effects', name: 'Effects', terms: 'background border outline shadow frame box card fill', build: body => {
      const fx = typeof rptEffects === 'function' ? rptEffects(v) : {};
      const rows = [
        ['background', 'rfpFxBackground', 'Background', 'A fill behind the visual, in the page colour'],
        ['border', 'rfpFxBorder', 'Visual border', 'A hairline around the visual'],
        ['shadow', 'rfpFxShadow', 'Shadow', 'Lifts the visual off the page'],
      ];
      body.innerHTML = rows.map(([k, id, t, h]) => rptSwitchRow(id, t, h, !!fx[k])).join('');
      rows.forEach(([k, id]) => {
        const i = body.querySelector('#' + id);
        if (i) i.addEventListener('change', () => setVisualEffect(v, k, i.checked));
      });
    } },
    { id: 'g:pos', name: 'Size and position', terms: 'width height x y left top', build: body => {
      const num = (label, key, min) => rfpRow(label, () => {
        const i = document.createElement('input');
        i.type = 'number'; i.min = min; i.step = 1; i.value = Math.round(v[key]);
        i.dataset.rfpKey = key;
        i.addEventListener('change', () => {
          const n = Number(i.value);
          if (!Number.isFinite(n)) { i.value = Math.round(v[key]); return; }
          v[key] = Math.max(min, Math.round(n));
          if (typeof rptClampToPage === 'function' && (key === 'x' || key === 'y')) rptClampToPage(currentPage(), v);
          const b = typeof rptPageBounds === 'function' ? rptPageBounds(currentPage()) : { w: Infinity, h: Infinity };
          if (key === 'w') v.w = Math.min(v.w, Math.max(160, b.w - v.x));
          if (key === 'h') v.h = Math.min(v.h, Math.max(120, b.h - v.y));
          i.value = Math.round(v[key]);
          renderReportCanvas();
          if (typeof lmReapplyZoom === 'function') lmReapplyZoom();
        });
        return i;
      });
      body.appendChild(num('Width', 'w', 160));
      body.appendChild(num('Height', 'h', 120));
      body.appendChild(num('Horizontal (x)', 'x', 0));
      body.appendChild(num('Vertical (y)', 'y', 0));
    } },
  ];
}

function rfpRow(label, makeInput) {
  const row = document.createElement('div');
  row.className = 'fmt-row';
  const lbl = document.createElement('label');
  lbl.textContent = label;
  row.appendChild(lbl);
  row.appendChild(makeInput());
  return row;
}

// A section's header switch: its first control, when that is "Show ...".
function rfpHeaderToggle(card) {
  const c = card.controls && card.controls[0];
  return c && c.kind === 'toggle' && /\.show$/.test(c.path) ? c : null;
}

function rfpMatches(card, q) {
  if (!q) return true;
  const hay = [card.name, card.terms || '', ...(card.controls || []).map(c => c.label)].join(' ').toLowerCase();
  return q.split(/\s+/).every(w => hay.includes(w));
}

function renderFormatTab(body, v) {
  body.innerHTML = `
    <div class="rfp">
      <div class="rfp-sub" role="tablist">
        <button type="button" role="tab" data-rfp-sub="visual" class="${rfpSub === 'visual' ? 'active' : ''}">Visual</button>
        <button type="button" role="tab" data-rfp-sub="general" class="${rfpSub === 'general' ? 'active' : ''}">General</button>
      </div>
      <div class="rfp-tools">
        <label class="rfp-search">${icon('search')}<input type="search" id="rfpSearch" placeholder="Search format settings" value="${escAttr(rfpQuery)}" aria-label="Search format settings"/></label>
        <button type="button" class="btn btn-ghost btn-sm" id="rfpToggleAll" title="Expand or collapse all cards"></button>
      </div>
      <div class="rfp-cards" id="rfpCards"></div>
    </div>`;
  body.querySelectorAll('[data-rfp-sub]').forEach(b => b.addEventListener('click', () => {
    rfpSub = b.dataset.rfpSub;
    body.querySelectorAll('[data-rfp-sub]').forEach(x => x.classList.toggle('active', x === b));
    rfpRenderCards(v);
  }));
  const search = body.querySelector('#rfpSearch');
  search.addEventListener('input', () => { rfpQuery = search.value; rfpRenderCards(v); });
  body.querySelector('#rfpToggleAll').addEventListener('click', () => {
    const cards = rfpCurrentCards(v);
    const anyClosed = cards.some(c => !rfpOpen[c.id]);
    cards.forEach(c => { rfpOpen[c.id] = anyClosed; });
    rfpRenderCards(v);
  });
  rfpRenderCards(v);
}

// While searching, both sub-tabs are searched, as one list.
function rfpCurrentCards(v) {
  const q = rfpQuery.trim().toLowerCase();
  if (q) return [...rfpVisualCards(v), ...rfpGeneralCards(v)].filter(c => rfpMatches(c, q));
  return rfpSub === 'general' ? rfpGeneralCards(v) : rfpVisualCards(v);
}

function rfpRenderCards(v) {
  const host = document.getElementById('rfpCards');
  if (!host) return;
  const q = rfpQuery.trim().toLowerCase();
  const cards = rfpCurrentCards(v);
  const ctx = {
    cfg: v.viz,
    redraw: () => renderOneVisual(v),
    rerender: () => rfpRenderCards(v),
    seriesSource: computeTileChartData(v, tileSourceRows(v).rows),
    chartType: rfpChartType(v),
  };
  const allBtn = document.getElementById('rfpToggleAll');
  if (allBtn) {
    // Search results are always open, so the button has nothing to do then.
    allBtn.hidden = !!q || !cards.length;
    allBtn.textContent = cards.every(c => rfpOpen[c.id]) ? 'Collapse all' : 'Expand all';
  }
  const sub = document.querySelector('.rfp-sub');
  if (sub) sub.classList.toggle('searching', !!q);

  host.innerHTML = '';
  if (!cards.length) {
    host.innerHTML = `<div class="rfp-none">No format setting matches \u201c${escHtml(rfpQuery.trim())}\u201d.</div>`;
    return;
  }
  cards.forEach(card => {
    const open = q ? true : !!rfpOpen[card.id];
    const el = document.createElement('section');
    el.className = 'rfp-card' + (open ? ' open' : '');
    el.dataset.rfpCard = card.id;
    const head = document.createElement('div');
    head.className = 'rfp-head';
    head.setAttribute('role', 'button');
    head.tabIndex = 0;
    head.setAttribute('aria-expanded', String(open));
    head.innerHTML = `<span class="rfp-chev">${icon('chevron-down')}</span><span class="rfp-name">${escHtml(card.name)}</span>`;
    const ht = rfpHeaderToggle(card);
    if (ht) {
      const on = !!getCfgFrom(v.viz, ht.path);
      const sw = document.createElement('button');
      sw.type = 'button';
      sw.className = 'fmt-toggle rfp-switch' + (on ? ' on' : '');
      sw.setAttribute('role', 'switch');
      sw.setAttribute('aria-checked', String(on));
      sw.setAttribute('aria-label', ht.label);
      sw.title = ht.label;
      sw.addEventListener('click', e => {
        e.stopPropagation();
        const next = !getCfgFrom(v.viz, ht.path);
        setCfgOn(v.viz, ht.path, next);
        renderOneVisual(v);
        rfpRenderCards(v);
      });
      head.appendChild(sw);
      if (!on) el.classList.add('off');
    }
    // The list is redrawn, so put focus back on this header: a keyboard user
    // can open and close a card without losing their place.
    const toggle = () => {
      if (q) return;
      rfpOpen[card.id] = !rfpOpen[card.id];
      rfpRenderCards(v);
      const h = host.querySelector(`[data-rfp-card="${CSS.escape(card.id)}"] .rfp-head`);
      if (h) h.focus();
    };
    head.addEventListener('click', toggle);
    head.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } });
    el.appendChild(head);
    if (open) {
      const b = document.createElement('div');
      b.className = 'rfp-body';
      if (card.build) card.build(b);
      else (ht ? card.controls.slice(1) : card.controls).forEach(c => b.appendChild(buildFmtControl(c, ctx)));
      if (!b.children.length) b.innerHTML = '<div class="rfp-none">Use the switch to show or hide it.</div>';
      el.appendChild(b);
    }
    host.appendChild(el);
  });
}
