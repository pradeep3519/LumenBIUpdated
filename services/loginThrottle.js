/* ===========================================================================
   services/loginThrottle.js — slows down password guessing at /api/login.

   Two counters over a sliding window:
     • per (client address, username): stops guessing one account
     • per client address alone: stops spraying one password across many
   A successful sign-in clears the per-account counter for that address.

   In memory on purpose. It resets on restart and is per process, which is
   fine for a single-instance deployment. Several instances behind a load
   balancer would each keep their own count; that setup needs a shared store
   (Redis) and is noted in PROJECT_STATUS.md rather than built speculatively.
   =========================================================================== */

const WINDOW_MS = 15 * 60 * 1000;
const MAX_PER_ACCOUNT = 8;
const MAX_PER_ADDRESS = 40;

const failures = new Map(); // key -> array of timestamps

function prune(key, now) {
  const list = (failures.get(key) || []).filter(t => now - t < WINDOW_MS);
  if (list.length) failures.set(key, list); else failures.delete(key);
  return list;
}

const accountKey = (ip, username) => `acct:${ip}:${String(username || '').toLowerCase()}`;
const addressKey = ip => `addr:${ip}`;

// Returns null when an attempt may proceed, or the number of seconds to wait.
function check(ip, username, now = Date.now()) {
  const acct = prune(accountKey(ip, username), now);
  const addr = prune(addressKey(ip), now);
  const blocking = [];
  if (acct.length >= MAX_PER_ACCOUNT) blocking.push(acct[acct.length - MAX_PER_ACCOUNT]);
  if (addr.length >= MAX_PER_ADDRESS) blocking.push(addr[addr.length - MAX_PER_ADDRESS]);
  if (!blocking.length) return null;
  // Wait until enough of the old failures age out of the window.
  return Math.max(1, Math.ceil((Math.max(...blocking) + WINDOW_MS - now) / 1000));
}

function recordFailure(ip, username, now = Date.now()) {
  for (const key of [accountKey(ip, username), addressKey(ip)]) {
    const list = prune(key, now);
    list.push(now);
    failures.set(key, list);
  }
}

function recordSuccess(ip, username) {
  failures.delete(accountKey(ip, username));
}

function reset() { failures.clear(); }

module.exports = { check, recordFailure, recordSuccess, reset, WINDOW_MS, MAX_PER_ACCOUNT, MAX_PER_ADDRESS };
