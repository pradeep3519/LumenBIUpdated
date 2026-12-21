/* ===========================================================================
   services/powerbiClient.js — talks to the Power BI REST API as a service
   principal (an app-only Entra ID identity), so Pivot Reporter can pull rows
   out of a published Power BI semantic model the same way it pulls rows out
   of SQL Server.

   Deliberately NOT using the XMLA endpoint. Two independent reasons ruled it
   out, both worth keeping on record because they'll come up again the next
   time someone asks "why not just connect directly":

   - Node has no XMLA client. MSOLAP/ADOMD are Windows/.NET-only, so reaching
     an XMLA endpoint from here would mean standing up a whole extra Windows
     sidecar process just to speak the protocol — a big commitment for one
     feature, and a platform dependency this self-hosted app doesn't have
     anywhere else.
   - On a Premium Per User workspace (what this deployment has), the XMLA
     licensing story for a shared, multi-user app is "every user needs their
     own PPU seat and their own Power BI sign-in". That doesn't fit a
     self-hosted tool built around one shared identity, and it would mean a
     second login flow alongside the SQL Server one — which this app's own
     architecture notes already reject (see decisions-and-learnings: "dual
     login... explicitly rejected").

   The REST "Execute Queries" API avoids both problems: it runs DAX over
   plain HTTPS with no platform-specific client, and a service principal only
   needs Build permission on the dataset — no per-user licensing or sign-in.
   The tradeoff, documented where it bites: DAX only (no INFO/DMV functions,
   so there's no self-describing schema call), one query per call, and a hard
   cap of 100,000 rows / 1,000,000 values / 15MB per query.

   ── One-time setup, done by whoever administers the Power BI tenant ───────
   This app cannot do any of this for you — it's an Azure/Power BI admin task:

     1. Entra ID > App registrations > New registration. No redirect URI
        needed — this is a client-credentials (app-only) flow; nobody signs
        in interactively.
     2. Certificates & secrets > New client secret. Copy the VALUE (not the
        secret ID) into PBI_CLIENT_SECRET in .env — it's shown once.
     3. Power BI admin portal > Tenant settings > Developer settings >
        "Allow service principals to use Power BI APIs" — enable it for a
        security group containing this app registration.
     4. Power BI admin portal > Tenant settings > Integration settings >
        "Dataset Execute Queries REST API" — enable it the same way.
     5. In the target workspace, add the app registration as a member
        (Contributor or above), or grant the dataset itself Build permission
        directly. Execute Queries needs Read + Build.

   Once that's done, PBI_TENANT_ID / PBI_CLIENT_ID / PBI_CLIENT_SECRET in
   .env are the only things this file needs.
   =========================================================================== */

const { env } = require('../config/env');

const TOKEN_SCOPE = 'https://analysis.windows.net/powerbi/api/.default';
const API_ROOT = 'https://api.powerbi.com/v1.0/myorg';

function isConfigured() {
  const p = env.powerbi;
  return !!(p && p.tenantId && p.clientId && p.clientSecret);
}

// Cached in memory only, never written to disk — a token is a bearer
// credential, and it's cheap enough to fetch a new one on restart that
// persisting it isn't worth the risk.
let cachedToken = null; // { value, expiresAt }

async function getAccessToken() {
  if (!isConfigured()) {
    throw new Error(
      'Power BI is not configured. Set PBI_TENANT_ID, PBI_CLIENT_ID and PBI_CLIENT_SECRET in .env.'
    );
  }
  // Refresh a little before real expiry so an in-flight request never trips
  // over a token that goes stale mid-call.
  if (cachedToken && cachedToken.expiresAt - Date.now() > 60_000) {
    return cachedToken.value;
  }
  const { tenantId, clientId, clientSecret } = env.powerbi;
  const url = `https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/oauth2/v2.0/token`;
  const body = new URLSearchParams({
    grant_type: 'client_credentials',
    client_id: clientId,
    client_secret: clientSecret,
    scope: TOKEN_SCOPE,
  });
  let res, json;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });
    json = await res.json().catch(() => ({}));
  } catch (e) {
    throw new Error(`Could not reach Microsoft's sign-in endpoint: ${e.message}`);
  }
  if (!res.ok) {
    const detail = (json.error_description || 'Check PBI_TENANT_ID / PBI_CLIENT_ID / PBI_CLIENT_SECRET.')
      .split('\r\n')[0];
    throw new Error(`Could not sign in to Power BI as a service principal (${json.error || res.status}): ${detail}`);
  }
  cachedToken = { value: json.access_token, expiresAt: Date.now() + (json.expires_in || 3600) * 1000 };
  return cachedToken.value;
}

async function pbiFetch(pathname, options = {}) {
  const token = await getAccessToken();
  const res = await fetch(`${API_ROOT}${pathname}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  const text = await res.text();
  let json;
  try { json = text ? JSON.parse(text) : {}; } catch (e) { json = { raw: text }; }
  if (!res.ok) {
    const pbiDetail = json.error && json.error['pbi.error'] && json.error['pbi.error'].details
      && json.error['pbi.error'].details[0] && json.error['pbi.error'].details[0].detail
      && json.error['pbi.error'].details[0].detail.value;
    const detail = pbiDetail || (json.error && json.error.message) || text || res.statusText;
    const err = new Error(`Power BI API ${res.status}: ${detail}`);
    err.status = res.status;
    throw err;
  }
  return json;
}

// One table per EVALUATE, capped with TOPN so a large fact table can't blow
// past the API's own hard limits without at least it being a deliberate,
// visible cap rather than a surprise truncation partway through.
function daxTopN(tableName, limit) {
  const safeName = String(tableName || '').replace(/'/g, "''");
  return `EVALUATE TOPN(${Math.max(1, Math.min(limit, 100000))}, '${safeName}')`;
}

async function executeDax({ workspaceId, datasetId, dax }) {
  if (!datasetId) throw new Error('A dataset ID is required.');
  const pathname = workspaceId
    ? `/groups/${encodeURIComponent(workspaceId)}/datasets/${encodeURIComponent(datasetId)}/executeQueries`
    : `/datasets/${encodeURIComponent(datasetId)}/executeQueries`;
  const json = await pbiFetch(pathname, {
    method: 'POST',
    body: JSON.stringify({
      queries: [{ query: dax }],
      serializerSettings: { includeNulls: true },
    }),
  });
  const result = json.results && json.results[0];
  if (!result) throw new Error('Power BI returned no result for that query.');
  if (result.error) throw new Error(result.error.message || 'The DAX query failed.');
  const table = result.tables && result.tables[0];
  const rawRows = (table && table.rows) || [];

  // Every key comes back qualified as "TableName[ColumnName]" — DAX's own
  // column-reference form (see claude/dax-column-lineage.md for why this app
  // cares about that distinction elsewhere too). A single-table EVALUATE
  // means every key shares the same table prefix, so it's safe to strip it
  // here and hand back plain column names — the same row shape every other
  // source in this app already uses.
  const rows = rawRows.map(r => {
    const out = {};
    for (const k in r) {
      const m = /^.*?\[(.+)\]$/.exec(k);
      out[m ? m[1] : k] = r[k];
    }
    return out;
  });
  return rows;
}

async function previewTable({ workspaceId, datasetId, tableName }, sampleSize = 5) {
  return executeDax({ workspaceId, datasetId, dax: daxTopN(tableName, sampleSize) });
}

async function pullTableRows({ workspaceId, datasetId, tableName }, limit) {
  const rows = await executeDax({ workspaceId, datasetId, dax: daxTopN(tableName, limit) });
  return { rows, truncated: rows.length >= limit };
}

module.exports = { isConfigured, getAccessToken, executeDax, previewTable, pullTableRows };
