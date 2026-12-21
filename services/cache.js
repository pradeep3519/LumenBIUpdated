/* ===========================================================================
   services/cache.js — brief per-key cache so clicking Refresh doesn't
   re-hit the database every time.

   IMPORTANT: cache entries are scoped to an identity as well as a key.

   Once each person connects to SQL Server with their OWN login, two users
   asking for the same table can legitimately get different rows back — or
   one may get rows and the other a permission error. A cache keyed on the
   table name alone would hand the first user's data to the second, which is
   a data leak wearing a performance optimisation's clothes. Scoping by
   identity costs a little memory and removes that whole class of bug.
   =========================================================================== */

const store = {};

// `identity` is whatever distinguishes one person's database access from
// another's — the username today. Callers that are genuinely identity
// independent (e.g. app-owned metadata) pass 'shared' explicitly, so that
// choice is visible at the call site rather than being the silent default.
function scopedKey(key, identity) {
  return `${identity || 'shared'}\u0000${key}`;
}

function get(key, ttlMs, identity) {
  const entry = store[scopedKey(key, identity)];
  if (!entry) return undefined;
  if (Date.now() - entry.at > ttlMs) return undefined;
  return entry.value;
}

function set(key, value, identity) {
  store[scopedKey(key, identity)] = { value, at: Date.now() };
}

function invalidate(key, identity) {
  delete store[scopedKey(key, identity)];
}

// Clearing everything for one person — used on logout, and whenever their
// credentials change, so a stale entry can't outlive the session that was
// allowed to see it.
function invalidateIdentity(identity) {
  const prefix = `${identity || 'shared'}\u0000`;
  Object.keys(store).forEach(k => { if (k.startsWith(prefix)) delete store[k]; });
}

function sizeOf(key, identity) {
  const entry = store[scopedKey(key, identity)];
  return entry && Array.isArray(entry.value) ? entry.value.length : 0;
}

module.exports = { get, set, invalidate, invalidateIdentity, sizeOf };
