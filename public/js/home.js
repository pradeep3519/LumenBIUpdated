// ── Home ──────────────────────────────────────────────────────────────────
// The workspace landing surface. Everything on this screen is derived from
// this deployment's own state — the saved reports the server returns, the
// table catalogue, the saved SQL queries, workspace membership, and a
// refresh log this module keeps for the session — so on first load it tells
// you the truth about YOUR data rather than a set of plausible fixtures.

// A ring buffer of refreshes that actually happened, so "Refresh activity"
// is a record and not decoration. refreshData() is wrapped once below.
const LM_REFRESH_LOG_LIMIT = 24;
let lmRefreshLog = [];

function lmLogRefresh(entry) {
  lmRefreshLog.unshift(entry);
  lmRefreshLog = lmRefreshLog.slice(0, LM_REFRESH_LOG_LIMIT);
}

// Favourites are a per-person preference, so they live in this browser
// rather than in the shared report record.
function lmFavorites() {
  try { return JSON.parse(localStorage.getItem('lmFavorites') || '[]'); } catch (e) { return []; }
}
function lmToggleFavorite(key, label, kind) {
  const favs = lmFavorites();
  const i = favs.findIndex(f => f.key === key);
  if (i >= 0) favs.splice(i, 1); else favs.push({ key, label, kind });
  try { localStorage.setItem('lmFavorites', JSON.stringify(favs)); } catch (e) { /* ignore */ }
  renderHome();
}
const lmIsFavorite = key => lmFavorites().some(f => f.key === key);
// Same, without repainting Home (the Overview catalogue repaints itself).
function lmToggleFavoriteQuiet(key, label, kind) {
  const favs = lmFavorites();
  const i = favs.findIndex(f => f.key === key);
  if (i >= 0) favs.splice(i, 1); else favs.push({ key, label, kind });
  try { localStorage.setItem('lmFavorites', JSON.stringify(favs)); } catch (e) { /* ignore */ }
}

let lmHomeFilter = 'all';
let lmHomeItems = [];

const LM_HOME_QUICK = [
  { id: 'report', t: 'Create report', d: 'Start with a clean report canvas', ic: 'visual' },
  { id: 'model', t: 'Open model', d: 'Tables, relationships and measures', ic: 'model' },
  { id: 'data', t: 'Open data', d: 'Browse sources and connect files', ic: 'db' },
  { id: 'sql', t: 'Open SQL Studio', d: 'Write and run a query', ic: 'sql' },
];

const LM_QUICK_ICON = {
  visual: '<rect x="3" y="3" width="18" height="18" rx="2"/><line x1="8" y1="17" x2="8" y2="11"/><line x1="12" y1="17" x2="12" y2="7"/><line x1="16" y1="17" x2="16" y2="13"/>',
  model: '<circle cx="6" cy="7" r="3"/><circle cx="18" cy="7" r="3"/><circle cx="12" cy="18" r="3"/><path d="M8.6 8.6 10.6 15.6M15.4 8.6 13.4 15.6M9 7h6"/>',
  db: '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/><path d="M3 12c0 1.66 4 3 9 3s9-1.34 9-3"/>',
  sql: '<polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/>',
};

function lmSvg(d, w) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${w || 1.9}" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
}
const LM_STAR = '<path d="m12 2 3.1 6.3 6.9 1-5 4.9 1.2 6.9L12 17.8 5.8 21.1 7 14.2l-5-4.9 6.9-1z"/>';
const LM_ARROW = '<line x1="7" y1="17" x2="17" y2="7"/><polyline points="9 7 17 7 17 15"/>';

// ── Gathering what this deployment actually has ──────────────────────────
async function lmCollectHomeItems() {
  const items = [];
  const wsName = (typeof currentWorkspace === 'function' && currentWorkspace()) ? currentWorkspace().name : 'My workspace';

  // Saved reports come from the server, and carry a real owner and save time.
  try {
    const wsQuery = (typeof currentWorkspaceId !== 'undefined' && currentWorkspaceId)
      ? `?workspaceId=${encodeURIComponent(currentWorkspaceId)}` : '';
    const res = await fetch('/api/reports' + wsQuery);
    const json = await res.json();
    (json.reports || []).forEach(r => items.push({
      key: 'report:' + r.id, kind: 'report', name: r.name,
      workspace: wsName, owner: r.ownerId || '—', modifiedAt: new Date(r.savedAt).getTime(),
      state: !r.publishedAt ? 'draft' : (r.hasUnpublishedChanges ? 'changes' : 'published'),
      open: () => { loadReport(r.id); lmGoto('report'); },
    }));
  } catch (e) { /* server may not expose reports; the rest of Home still works */ }

  // Every table in the catalogue is a dataset you can open in Data; the one
  // the model is built on is the model.
  (typeof availableTables !== 'undefined' ? availableTables : []).forEach(t => {
    const isModel = (typeof relationships !== 'undefined')
      && relationships.some(r => r.fromTable === t.key || r.toTable === t.key);
    items.push({
      key: 'table:' + t.key, kind: isModel ? 'model' : 'dataset', name: t.label,
      workspace: wsName, owner: 'Data', modifiedAt: Date.now() - 3600e3,
      rows: t.rowCount,
      open: () => { if (typeof currentTable !== 'undefined') { currentTable = t.key; } lmGoto(isModel ? 'model' : 'data'); if (typeof boot === 'function') boot(); },
    });
  });

  // Saved SQL queries.
  (typeof savedQueries !== 'undefined' ? savedQueries : []).forEach(q => items.push({
    key: 'query:' + q.id, kind: 'query', name: q.name,
    workspace: wsName, owner: 'You', modifiedAt: q.savedAt || Date.now() - 7200e3,
    open: () => { lmGoto('sql'); const ed = document.getElementById('qEditor'); if (ed) { ed.value = q.sql; ed.focus(); } },
  }));

  items.sort((a, b) => b.modifiedAt - a.modifiedAt);
  return items;
}

function lmAgo(ms) {
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return d === 1 ? 'Yesterday' : `${d} days ago`;
}

// ── Render ────────────────────────────────────────────────────────────────
async function renderHome() {
  const quick = document.getElementById('homeQuick');
  if (quick && !quick.dataset.built) {
    quick.dataset.built = '1';
    quick.innerHTML = `<div class="lm-quick-copy"><strong>What would you like to work on?</strong>
      <span>Start a new report or jump into a data workspace.</span></div>
      <button type="button" class="lm-create-launch" id="lmCreateLaunch" aria-haspopup="dialog" aria-expanded="false">
        ${lmSvg('<path d="M12 5v14M5 12h14"/>')} Create
      </button>`;
    // "Create report" has to start a report, not just open the canvas — the
    // canvas is still showing whichever report was loaded last.
    const launch = document.getElementById('lmCreateLaunch');
    const backdrop = document.getElementById('lmCreateBackdrop');
    const options = document.getElementById('lmCreateOptions');
    const close = document.getElementById('lmCreateClose');
    if (launch && backdrop && options && close) {
      options.innerHTML = LM_HOME_QUICK.map(q => `<button type="button" class="lm-create-option" data-create="${q.id}">
        <span class="ic">${lmSvg(LM_QUICK_ICON[q.ic])}</span><span><strong>${q.t}</strong><small>${q.d}</small></span>
      </button>`).join('');
      const hide = () => {
        backdrop.style.display = 'none';
        launch.setAttribute('aria-expanded', 'false');
        launch.focus();
      };
      launch.addEventListener('click', () => {
        backdrop.style.display = 'flex';
        launch.setAttribute('aria-expanded', 'true');
        options.querySelector('button')?.focus();
      });
      close.addEventListener('click', hide);
      backdrop.addEventListener('click', e => { if (e.target === backdrop) hide(); });
      document.addEventListener('keydown', e => {
        if (e.key === 'Escape' && backdrop.style.display !== 'none') hide();
      });
      options.querySelectorAll('[data-create]').forEach(button => button.addEventListener('click', () => {
        const action = button.dataset.create;
        hide();
        if (action === 'report' && typeof openReportStudio === 'function') openReportStudio();
        else if (action) lmGoto(action);
      }));
    }
  }

  const ws = (typeof currentWorkspace === 'function' && currentWorkspace()) ? currentWorkspace() : null;
  const sub = document.getElementById('homeSub');

  lmHomeItems = await lmCollectHomeItems();

  if (sub) {
    const sched = parseInt((document.getElementById('autoRefreshSelect') || {}).value || '0', 10);
    sub.textContent = `${ws ? ws.name : 'Workspace'} — ${lmHomeItems.length} item${lmHomeItems.length === 1 ? '' : 's'}, `
      + (sched ? `auto-refresh every ${sched < 60 ? sched + 's' : Math.round(sched / 60) + 'm'}` : 'no scheduled refresh');
  }
  const scope = document.getElementById('homeScopeChip');
  if (scope) {
    const role = (typeof myRole === 'function') ? myRole() : null;
    scope.textContent = role ? role[0].toUpperCase() + role.slice(1) : 'Sample mode';
    scope.className = 'lm-chip' + (role === 'admin' ? ' accent' : '');
  }

  lmRenderRecent();
  lmRenderRefreshActivity();
  lmRenderWorkspaces();
  lmRenderFavorites();
  lmRenderAsk();
}

function lmRenderRecent() {
  const host = document.getElementById('homeRecentList');
  if (!host) return;
  const tabs = document.getElementById('homeRecentTabs');
  if (tabs && !tabs.dataset.bound) {
    tabs.dataset.bound = '1';
    tabs.querySelectorAll('button').forEach(b => b.addEventListener('click', () => {
      lmHomeFilter = b.dataset.k;
      tabs.querySelectorAll('button').forEach(x => x.classList.toggle('active', x === b));
      lmRenderRecent();
    }));
  }

  const shown = lmHomeItems
    .filter(i => lmHomeFilter === 'all' || i.kind === lmHomeFilter)
    .slice(0, 8);

  if (!shown.length) {
    host.innerHTML = `<div class="lm-empty">Nothing here yet.<br/>
      ${lmHomeFilter === 'report' ? 'Build something on the Report canvas and save it.'
        : lmHomeFilter === 'query' ? 'Run a query in SQL and save it as a table.'
        : 'Connect a data source to get started.'}</div>`;
    return;
  }

  host.innerHTML = shown.map((i, n) => {
    const refresh = i.kind === 'dataset' || i.kind === 'model'
      ? `<span class="dim"><span style="display:inline-block;width:6px;height:6px;border-radius:50%;background:var(--success);margin-right:5px;"></span>${typeof lastRefreshAt !== 'undefined' ? timeAgoLabel(lastRefreshAt) : '—'}</span>`
      : (i.state === 'changes' ? '<span class="dim" style="color:var(--warning);">unpublished</span>'
        : i.state === 'draft' ? '<span class="dim">draft</span>'
        : '<span class="dim">—</span>');
    return `<div class="lm-recent-row" data-n="${n}">
      <span class="star${lmIsFavorite(i.key) ? ' on' : ''}" data-fav="${n}" title="Favourite">${lmSvg(LM_STAR)}</span>
      <span class="nm">${escHtml(i.name)}</span>
      <span><span class="lm-tag ${i.kind}">${i.kind[0].toUpperCase() + i.kind.slice(1)}</span></span>
      <span class="dim">${escHtml(i.workspace)}</span>
      <span class="dim">${escHtml(String(i.owner))}</span>
      <span class="dim">${lmAgo(i.modifiedAt)}</span>
      ${refresh}
      <span class="go">${lmSvg(LM_ARROW)}</span>
    </div>`;
  }).join('');

  host.querySelectorAll('.lm-recent-row').forEach(row => {
    row.addEventListener('click', e => {
      const item = shown[Number(row.dataset.n)];
      if (e.target.closest('[data-fav]')) { lmToggleFavorite(item.key, item.name, item.kind); return; }
      if (item && item.open) item.open();
    });
  });
}

function lmRenderRefreshActivity() {
  const host = document.getElementById('homeRefreshList');
  if (!host) return;

  if (!lmRefreshLog.length) {
    host.innerHTML = `<div class="lm-empty">No refreshes recorded this session.<br/>
      Refresh a table and it will be logged here with its duration and row count.</div>`;
  } else {
    host.innerHTML = lmRefreshLog.slice(0, 5).map(r => {
      const colour = r.status === 'failed' ? 'var(--danger)' : r.status === 'running' ? 'var(--accent)' : 'var(--success)';
      const detail = r.status === 'failed'
        ? `failed after ${r.ms} ms · ${escHtml(r.error || 'unknown error')}`
        : r.status === 'running' ? 'running…'
        : `${r.ms} ms · ${Number(r.rows).toLocaleString()} rows`;
      const t = new Date(r.at);
      return `<div class="lm-refresh-item">
        <div style="min-width:0;">
          <div class="nm">${escHtml(r.table)}</div>
          <div class="mt">${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')} · ${detail}</div>
        </div>
        <span class="st" style="background:${colour};"></span>
      </div>`;
    }).join('');
  }

  const sched = parseInt((document.getElementById('autoRefreshSelect') || {}).value || '0', 10);
  const clock = document.getElementById('homeNextClock');
  const nsub = document.getElementById('homeNextSub');
  if (clock && nsub) {
    if (sched > 0 && typeof lastRefreshAt !== 'undefined') {
      const next = new Date(lastRefreshAt + sched * 1000);
      clock.textContent = String(next.getHours()).padStart(2, '0') + ':' + String(next.getMinutes()).padStart(2, '0');
      nsub.textContent = `every ${sched < 60 ? sched + 's' : Math.round(sched / 60) + 'm'} · incremental`;
    } else {
      clock.textContent = '--:--';
      nsub.textContent = 'auto-refresh is off';
    }
  }
  const btn = document.getElementById('homeRefreshNow');
  if (btn && !btn.dataset.bound) {
    btn.dataset.bound = '1';
    btn.addEventListener('click', () => { if (typeof refreshData === 'function') refreshData(); });
  }
}

function lmRenderWorkspaces() {
  const host = document.getElementById('homeWorkspaces');
  if (!host) return;
  const list = (typeof myWorkspaces !== 'undefined' && myWorkspaces) ? myWorkspaces : [];
  if (!list.length) {
    host.innerHTML = '<div class="lm-empty">No workspaces — running in single-user mode.</div>';
    return;
  }
  const counts = {};
  lmHomeItems.forEach(i => { counts[i.workspace] = (counts[i.workspace] || 0) + 1; });
  host.innerHTML = list.map(w => `<button data-ws="${escAttr(w.id)}"
      class="${w.id === currentWorkspaceId ? 'active' : ''}">
      ${lmSvg('<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/>')}
      <span>${escHtml(w.name)}</span>
      <span class="n">${counts[w.name] || 0}</span>
    </button>`).join('');
  host.querySelectorAll('[data-ws]').forEach(b => b.addEventListener('click', () => {
    const sel = document.getElementById('workspacePicker');
    if (sel) { sel.value = b.dataset.ws; sel.dispatchEvent(new Event('change')); }
    setTimeout(renderHome, 250);
  }));
}

function lmRenderFavorites() {
  const host = document.getElementById('homeFavorites');
  if (!host) return;
  const favs = lmFavorites();
  if (!favs.length) {
    host.innerHTML = '<div class="lm-empty">Star an item above to pin it here.</div>';
    return;
  }
  host.innerHTML = favs.map((f, n) => `<button data-fav-open="${n}">
    ${lmSvg(LM_STAR)}<span>${escHtml(f.label)}</span>
  </button>`).join('');
  host.querySelectorAll('svg').forEach(s => { s.style.fill = 'var(--measure)'; s.style.color = 'var(--measure)'; });
  host.querySelectorAll('[data-fav-open]').forEach(b => b.addEventListener('click', () => {
    const f = favs[Number(b.dataset.favOpen)];
    const item = lmHomeItems.find(i => i.key === f.key);
    if (item && item.open) item.open();
    else showToast(`"${f.label}" is no longer in this workspace`, 'warn');
  }));
}

function lmRenderAsk() {
  const blurb = document.getElementById('homeAskBlurb');
  const table = typeof currentTable !== 'undefined' ? currentTable : null;
  if (blurb) {
    blurb.textContent = `Ask a question about the ${lmTableLabel(table)} model in plain language. `
      + 'Answers include the generated calculation and a supporting visual.';
  }
  const host = document.getElementById('homeAskSuggestions');
  if (host) {
    const sug = lmAskSuggestions();
    host.innerHTML = sug.map((s, n) => `<button class="sug" data-ask="${n}">
      ${lmSvg('<circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15.5 14"/>')}${escHtml(s)}
    </button>`).join('');
    host.querySelectorAll('[data-ask]').forEach(b => b.addEventListener('click', () => lmAskFromHome(sug[Number(b.dataset.ask)])));
  }
  const input = document.getElementById('homeAskInput');
  // The example is one of this table's own questions, not a canned one
  // about fields it may not have.
  if (input) {
    const first = lmAskSuggestions()[0];
    input.placeholder = /^Load a table/.test(first) ? 'Ask a question' : 'e.g. ' + first;
  }
  if (input && !input.dataset.bound) {
    input.dataset.bound = '1';
    input.addEventListener('keydown', e => { if (e.key === 'Enter' && input.value.trim()) lmAskFromHome(input.value.trim()); });
  }
}

// Suggestions are built from the columns this table actually has, so they
// are always answerable — a canned list would offer questions about fields
// that do not exist here.
// Years, months and ids are numbers nobody adds up, so they are kept out of
// the measure slot, and ids out of the category slot. Shared with Overview's
// Ask a question (ovRenderAskSuggestions), so both pick the same fields.
function lmAskFieldCandidates(numeric, dimensions) {
  const idish = c => /(^|_)(id|key|code)$/i.test(c) || /[a-z](Id|ID|Key|Code)$/.test(c);
  const timeish = c => /^(year|month|day|quarter|week|yearmonth|monthnum|period)$/i.test(String(c).replace(/[\s_]/g, ''));
  return {
    nums: (numeric || []).filter(c => !idish(c) && !timeish(c)),
    dims: (dimensions || []).filter(d => !idish(d)),
  };
}

function lmAskSuggestions() {
  const f = (typeof fields !== 'undefined' && fields) ? fields : {};
  const { nums, dims } = lmAskFieldCandidates(f.numeric, f.dimensions);
  const m = nums[0], d = dims[0], d2 = dims[1];
  const out = [];
  if (m && d) out.push(`Top contributors to ${m} by ${d}`);
  if (m && d2) out.push(`Which ${d2} drove the change in ${m}?`);
  if (m) out.push(`Where is ${m} unusually low?`);
  if (m && d) out.push(`Compare ${m} across ${d}`);
  return out.length ? out : ['Load a table to ask a question about it'];
}

function lmAskFromHome(q) {
  lmGoto('explore');
  const input = document.getElementById('exploreAskInput');
  if (input) input.value = q;
  if (typeof exploreAsk === 'function') exploreAsk(q);
  else if (typeof exploreAnswer === 'function') exploreAnswer(q);
}

// ── Wrap refreshData once so the activity log is a record, not a guess ────
document.addEventListener('DOMContentLoaded', () => {
  if (typeof window.refreshData !== 'function' || window.refreshData.__lmWrapped) return;
  const inner = window.refreshData;
  const wrapped = async function (...args) {
    const table = lmTableLabel(typeof currentTable !== 'undefined' ? currentTable : null);
    const started = Date.now();
    const entry = { table, at: started, status: 'running', ms: 0, rows: 0 };
    lmLogRefresh(entry);
    try {
      const out = await inner.apply(this, args);
      if (typeof lmLastLoadError !== 'undefined' && lmLastLoadError) {
        entry.status = 'failed';
        entry.ms = Date.now() - started;
        entry.error = lmLastLoadError;
        return out;
      }
      entry.status = 'ok';
      entry.ms = Date.now() - started;
      entry.rows = (typeof rawData !== 'undefined' && Array.isArray(rawData)) ? rawData.length : 0;
      return out;
    } catch (e) {
      entry.status = 'failed';
      entry.ms = Date.now() - started;
      entry.error = e && e.message ? e.message : String(e);
      if (typeof lmPushNotice === 'function') lmPushNotice(`Refresh of ${table} failed: ${entry.error}`, 'error');
      throw e;
    } finally {
      const wrap = document.getElementById('homeViewWrap');
      if (wrap && wrap.style.display !== 'none') lmRenderRefreshActivity();
      // The Overview shows when each report's data was last refreshed, for
      // everyone, so a refresh with a report open is recorded on the server.
      if (typeof currentReportId !== 'undefined' && currentReportId && typeof ovRecordActivity === 'function'
          && (entry.status === 'ok' || entry.status === 'failed')) {
        ovRecordActivity(currentReportId, { kind: 'refresh', status: entry.status, ms: entry.ms, rows: entry.rows });
      }
    }
  };
  wrapped.__lmWrapped = true;
  window.refreshData = wrapped;
});
