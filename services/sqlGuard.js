/* ===========================================================================
   services/sqlGuard.js — the read-only check SQL Lab runs before a query.

   This is a guard against accidents, not the security boundary. The boundary
   is the SQL login the query runs as (services/connectionFor.js): give that
   login read-only rights and nothing typed here can change data.

   What the check does:
     1. Strip comments, string literals and quoted identifiers, so the scan
        looks only at SQL keywords. Before this, WHERE Action = 'DELETE' was
        refused, and a query that opened with a comment was refused because
        it did not literally start with SELECT.
     2. Require the statement to start with SELECT or WITH.
     3. Refuse any keyword that writes, runs code, reaches outside the
        database or ties up the server. INTO is in that list because
        SELECT ... INTO creates a table; OPENROWSET / OPENQUERY /
        OPENDATASOURCE reach other servers and files; WAITFOR holds a
        connection open for as long as it is told to.
   =========================================================================== */

const BLOCKED = [
  'INSERT', 'UPDATE', 'DELETE', 'DROP', 'TRUNCATE', 'ALTER', 'CREATE', 'EXEC', 'EXECUTE',
  'MERGE', 'GRANT', 'REVOKE', 'DENY', 'BACKUP', 'RESTORE', 'SHUTDOWN', 'INTO', 'OPENROWSET',
  'OPENQUERY', 'OPENDATASOURCE', 'WAITFOR', 'DBCC', 'KILL', 'BULK', 'RECONFIGURE',
  'UPDATETEXT', 'WRITETEXT', 'USE', 'DECLARE', 'SET',
];
const BLOCKED_RE = new RegExp(`\\b(${BLOCKED.join('|')})\\b|\\b(SP|XP)_\\w*`, 'i');

// Replaces comments, strings and quoted identifiers with a space. Unclosed
// ones run to the end of the text, the same way SQL Server reads them.
function stripLiterals(sqlText) {
  let out = '';
  const s = String(sqlText || '');
  let i = 0;
  const skipTo = (close, from) => {
    let j = from;
    while (j < s.length) {
      const k = s.indexOf(close, j);
      if (k === -1) return s.length;
      // A doubled quote inside a string or identifier is an escaped quote.
      if (close.length === 1 && s[k + 1] === close) { j = k + 2; continue; }
      return k + close.length;
    }
    return s.length;
  };
  while (i < s.length) {
    const c = s[i], n = s[i + 1];
    if (c === '-' && n === '-') { const k = s.indexOf('\n', i); i = k === -1 ? s.length : k; out += ' '; continue; }
    if (c === '/' && n === '*') {
      // T-SQL block comments nest.
      let depth = 1, j = i + 2;
      while (j < s.length && depth) {
        if (s[j] === '/' && s[j + 1] === '*') { depth++; j += 2; }
        else if (s[j] === '*' && s[j + 1] === '/') { depth--; j += 2; }
        else j++;
      }
      i = j; out += ' '; continue;
    }
    if (c === "'") { i = skipTo("'", i + 1); out += " '' "; continue; }
    if ((c === 'N' || c === 'n') && n === "'") { i = skipTo("'", i + 2); out += " '' "; continue; }
    if (c === '[') { i = skipTo(']', i + 1); out += ' [x] '; continue; }
    if (c === '"') { i = skipTo('"', i + 1); out += ' [x] '; continue; }
    out += c; i++;
  }
  return out;
}

// Returns null when the query may run, or the reason it may not.
function checkReadOnly(sqlText) {
  const text = String(sqlText || '').trim();
  if (!text) return 'The query is empty.';
  const bare = stripLiterals(text).trim().replace(/;\s*$/, '');
  if (!/^(SELECT|WITH)\b/i.test(bare)) {
    return 'Only SELECT queries are allowed here. Start with SELECT or WITH.';
  }
  if (/;\s*\S/.test(bare)) return 'Run one statement at a time.';
  const m = BLOCKED_RE.exec(bare);
  if (m) {
    return `This query uses ${m[0].toUpperCase()}, which could change data or reach outside the database, so it was blocked. Only read-only SELECT queries run here.`;
  }
  return null;
}

module.exports = { checkReadOnly, stripLiterals };
