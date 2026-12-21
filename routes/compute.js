/* ===========================================================================
   routes/compute.js — proxies join/pivot work to the Python sidecar
   (pyservice/). Behind normal session auth like every other /api/* route —
   this is the boundary regular users hit; routes/internal.js is the
   separate, secret-gated boundary the sidecar uses to read data back.

   The sidecar is optional. Every endpoint here fails clearly and quickly if
   it's not running, rather than hanging — the frontend's job is to fall
   back to browser-side computation when that happens, not to treat it as a
   fatal error.
   =========================================================================== */

const express = require('express');
const { env } = require('../config/env');

const router = express.Router();
const TIMEOUT_MS = 20000;

async function callSidecar(path, body) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(env.pyserviceUrl + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch (e) { throw new Error(`Compute service returned non-JSON (HTTP ${res.status}).`); }
    if (!res.ok) throw new Error(json.detail || json.error || `Compute service returned HTTP ${res.status}.`);
    return json;
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('Compute service timed out.');
    if (e.cause && e.cause.code === 'ECONNREFUSED') throw new Error('Compute service is not running.');
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

router.get('/api/compute/health', async (req, res) => {
  try {
    const r = await fetch(env.pyserviceUrl + '/health', { signal: AbortSignal.timeout(3000) });
    res.json({ ok: r.ok, url: env.pyserviceUrl });
  } catch (e) {
    res.json({ ok: false, url: env.pyserviceUrl, error: 'Compute service is not reachable.' });
  }
});

router.post('/api/compute/join', async (req, res) => {
  try {
    res.json(await callSidecar('/join', req.body));
  } catch (e) {
    res.status(503).json({ error: e.message });
  }
});

router.post('/api/compute/pivot', async (req, res) => {
  try {
    res.json(await callSidecar('/pivot', req.body));
  } catch (e) {
    res.status(503).json({ error: e.message });
  }
});

module.exports = router;
