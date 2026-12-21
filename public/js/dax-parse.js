/* ============================================================================
   DAX — tokenizer and parser
   ============================================================================
   Produces an AST. It knows nothing about tables, rows or evaluation; that is
   dax-eval.js's job. Keeping them apart means the parser can be tested on its
   own, and a syntax error can be reported before any data is touched.

   The grammar implemented here is DAX's expression grammar, with the operator
   precedence Microsoft documents:

       ||                      lowest
       &&
       =  <>  <  >  <=  >=  IN
       &                      (text concatenation)
       +  -
       *  /
       ^
       unary -, NOT            highest

   Two syntactic details that are easy to get wrong and are handled here:

     • `Table[Column]`, `'Table Name'[Column]` and a bare `[Name]` are three
       spellings of a reference. A bare `[Name]` is genuinely ambiguous in the
       language — it is a measure, or a column of whatever table the current
       row context is over — so the parser records it as `ref` with no table
       and lets the evaluator decide. Guessing here would be wrong.

     • DAX is not case sensitive for function and keyword names, but IS for
       nothing else that matters here. Function names are upper-cased at parse
       time so the evaluator can look them up directly.
   ========================================================================== */
(function (global) {
  'use strict';

  // ── Tokenizer ─────────────────────────────────────────────────────────────

  const PUNCT = ['<=', '>=', '<>', '&&', '||', '+', '-', '*', '/', '^', '&',
    '=', '<', '>', '(', ')', ',', '{', '}'];

  function tokenize(src) {
    const out = [];
    let i = 0;
    const push = (type, value, start) => out.push({ type, value, pos: start });

    while (i < src.length) {
      const ch = src[i];

      // Whitespace
      if (/\s/.test(ch)) { i++; continue; }

      // Comments: -- to end of line, and /* */
      if (ch === '-' && src[i + 1] === '-') {
        while (i < src.length && src[i] !== '\n') i++;
        continue;
      }
      if (ch === '/' && src[i + 1] === '*') {
        const end = src.indexOf('*/', i + 2);
        if (end === -1) throw daxError('Unterminated comment', i);
        i = end + 2;
        continue;
      }

      // Number
      if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(src[i + 1] || ''))) {
        const start = i;
        while (i < src.length && /[0-9.]/.test(src[i])) i++;
        // Scientific notation
        if (/[eE]/.test(src[i] || '') && /[0-9+\-]/.test(src[i + 1] || '')) {
          i++;
          if (/[+\-]/.test(src[i])) i++;
          while (i < src.length && /[0-9]/.test(src[i])) i++;
        }
        const text = src.slice(start, i);
        if ((text.match(/\./g) || []).length > 1) throw daxError('Malformed number "' + text + '"', start);
        push('number', Number(text), start);
        continue;
      }

      // String. DAX uses double quotes, and doubles them to escape.
      if (ch === '"') {
        const start = i;
        i++;
        let value = '';
        for (;;) {
          if (i >= src.length) throw daxError('Unterminated text value', start);
          if (src[i] === '"') {
            if (src[i + 1] === '"') { value += '"'; i += 2; continue; }
            i++;
            break;
          }
          value += src[i++];
        }
        push('string', value, start);
        continue;
      }

      // Quoted table name: 'Sales Header'
      if (ch === "'") {
        const start = i;
        i++;
        let value = '';
        for (;;) {
          if (i >= src.length) throw daxError('Unterminated table name', start);
          if (src[i] === "'") {
            if (src[i + 1] === "'") { value += "'"; i += 2; continue; }
            i++;
            break;
          }
          value += src[i++];
        }
        push('tablename', value, start);
        continue;
      }

      // Bracketed name: [Amount]
      if (ch === '[') {
        const start = i;
        const end = src.indexOf(']', i + 1);
        if (end === -1) throw daxError('Unterminated column or measure name', start);
        push('bracket', src.slice(i + 1, end), start);
        i = end + 1;
        continue;
      }

      // Identifier / keyword / unquoted table name
      if (/[A-Za-z_À-￿]/.test(ch)) {
        const start = i;
        while (i < src.length && /[A-Za-z0-9_À-￿]/.test(src[i])) i++;
        push('ident', src.slice(start, i), start);
        continue;
      }

      // Punctuation, longest match first
      const p = PUNCT.find(sym => src.startsWith(sym, i));
      if (p) { push('punct', p, i); i += p.length; continue; }

      throw daxError('Unexpected character "' + ch + '"', i);
    }

    push('eof', null, src.length);
    return out;
  }

  function daxError(message, pos) {
    const e = new Error(message + (pos != null ? ' (at position ' + pos + ')' : ''));
    e.daxSyntax = true;
    e.pos = pos;
    return e;
  }

  // ── Parser ────────────────────────────────────────────────────────────────

  // Binary operator precedence, low binds loosest.
  const BINARY = {
    '||': 1, '&&': 2,
    '=': 3, '<>': 3, '<': 3, '>': 3, '<=': 3, '>=': 3,
    '&': 4,
    '+': 5, '-': 5,
    '*': 6, '/': 6,
    '^': 7,
  };
  const RIGHT_ASSOC = { '^': true };

  // Words that behave as operators rather than function names.
  const WORD_OPS = { NOT: true, IN: true, TRUE: true, FALSE: true };

  function parse(src) {
    const tokens = tokenize(src);
    let p = 0;

    const peek = () => tokens[p];
    const next = () => tokens[p++];
    const at = (type, value) => {
      const t = tokens[p];
      return t.type === type && (value === undefined || t.value === value);
    };
    const eat = (type, value) => {
      if (!at(type, value)) return null;
      return next();
    };
    const expect = (type, value) => {
      if (!at(type, value)) {
        const t = peek();
        throw daxError('Expected ' + (value || type) + ' but found ' +
          (t.type === 'eof' ? 'end of expression' : '"' + t.value + '"'), t.pos);
      }
      return next();
    };

    function parseExpression(minPrec) {
      let left = parseUnary();

      for (;;) {
        const t = peek();

        // IN is spelled as a word but binds like a comparison.
        if (t.type === 'ident' && t.value.toUpperCase() === 'IN' && BINARY['='] >= (minPrec || 0)) {
          next();
          const set = parseIn();
          left = { kind: 'in', value: left, set };
          continue;
        }

        if (t.type !== 'punct') break;
        const prec = BINARY[t.value];
        if (prec === undefined || prec < (minPrec || 0)) break;
        next();
        const nextMin = RIGHT_ASSOC[t.value] ? prec : prec + 1;
        const right = parseExpression(nextMin);
        left = { kind: 'binary', op: t.value, left, right };
      }
      return left;
    }

    // `x IN { 1, 2, 3 }` — a table constructor, the only place DAX uses
    // braces — or `x IN <table expression>`.
    function parseIn() {
      if (at('punct', '{')) return parsePrimary();
      if (at('punct', '(')) {
        next();
        const inner = parseExpression(0);
        expect('punct', ')');
        return { kind: 'table', expr: inner };
      }
      return { kind: 'table', expr: parseExpression(BINARY['='] + 1) };
    }

    function parseUnary() {
      const t = peek();
      if (t.type === 'punct' && (t.value === '-' || t.value === '+')) {
        next();
        const operand = parseUnary();
        return t.value === '-' ? { kind: 'negate', operand } : operand;
      }
      if (t.type === 'ident' && t.value.toUpperCase() === 'NOT') {
        next();
        return { kind: 'not', operand: parseUnary() };
      }
      return parsePostfix();
    }

    function parsePostfix() {
      return parsePrimary();
    }

    function parsePrimary() {
      const t = peek();

      if (t.type === 'number') { next(); return { kind: 'number', value: t.value }; }
      if (t.type === 'string') { next(); return { kind: 'string', value: t.value }; }

      // '<Table Name>'[Column]  — or a bare quoted table as a table expression
      if (t.type === 'tablename') {
        next();
        const col = eat('bracket');
        if (col) return { kind: 'ref', table: t.value, name: col.value };
        return { kind: 'tableref', table: t.value };
      }

      // [Name] — a measure, or a column of the current row context.
      if (t.type === 'bracket') {
        next();
        return { kind: 'ref', table: null, name: t.value };
      }

      if (t.type === 'punct' && t.value === '(') {
        next();
        const inner = parseExpression(0);
        expect('punct', ')');
        return inner;
      }

      if (t.type === 'punct' && t.value === '{') {
        next();
        const items = [];
        if (!at('punct', '}')) {
          for (;;) {
            items.push(parseExpression(0));
            if (eat('punct', ',')) continue;
            break;
          }
        }
        expect('punct', '}');
        return { kind: 'set', items };
      }

      if (t.type === 'ident') {
        const upper = t.value.toUpperCase();

        if (upper === 'TRUE' || upper === 'FALSE') {
          next();
          // TRUE() and FALSE() are the documented spellings; the bare words
          // are also accepted, as they are in the product.
          if (at('punct', '(')) { next(); expect('punct', ')'); }
          return { kind: 'boolean', value: upper === 'TRUE' };
        }

        next();

        // Function call
        if (at('punct', '(')) {
          next();
          const args = [];
          if (!at('punct', ')')) {
            for (;;) {
              args.push(parseExpression(0));
              if (eat('punct', ',')) continue;
              break;
            }
          }
          expect('punct', ')');
          return { kind: 'call', name: upper, args, pos: t.pos };
        }

        // Table[Column]
        const col = eat('bracket');
        if (col) return { kind: 'ref', table: t.value, name: col.value };

        // A bare identifier is a table reference (Sales) in a table position.
        if (WORD_OPS[upper]) throw daxError('Unexpected keyword "' + t.value + '"', t.pos);
        return { kind: 'tableref', table: t.value };
      }

      throw daxError(t.type === 'eof'
        ? 'Expression ended unexpectedly'
        : 'Unexpected "' + t.value + '"', t.pos);
    }

    const ast = parseExpression(0);
    if (!at('eof')) {
      const t = peek();
      throw daxError('Unexpected "' + t.value + '" after the end of the expression', t.pos);
    }
    return ast;
  }

  // Every column a formula touches, which is what the model needs in order to
  // know which tables a measure pulls from before evaluating anything.
  function collectRefs(ast, out) {
    out = out || { refs: [], tables: new Set(), calls: new Set() };
    if (!ast || typeof ast !== 'object') return out;
    if (ast.kind === 'ref') {
      out.refs.push({ table: ast.table, name: ast.name });
      if (ast.table) out.tables.add(ast.table);
    }
    if (ast.kind === 'tableref') out.tables.add(ast.table);
    if (ast.kind === 'call') out.calls.add(ast.name);
    Object.keys(ast).forEach(k => {
      const v = ast[k];
      if (Array.isArray(v)) v.forEach(x => collectRefs(x, out));
      else if (v && typeof v === 'object' && v.kind) collectRefs(v, out);
    });
    return out;
  }

  const api = { tokenize, parse, collectRefs, daxError };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.DaxParse = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
