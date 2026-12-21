/* ============================================================================
   DAX function catalogue
   ============================================================================
   Signatures and one-line descriptions for every function the engine
   implements. This is what the formula editor shows while you type — the
   suggestion list, and the parameter hint once you are inside a call.

   It is kept as data, separate from the implementations in dax-eval.js, for
   one reason: the editor must never claim a function exists that the engine
   cannot run. There is a test that walks both lists and fails if they
   disagree, so a function added to one and forgotten in the other is caught
   rather than discovered by someone typing it.

   `returns` matters more than it looks. It drives what the editor suggests
   next: after `SUMX(` the first argument is a table, so tables and table
   functions are offered ahead of columns.
   ========================================================================== */
(function (global) {
  'use strict';

  const F = [
    // ── Aggregation ────────────────────────────────────────────────────────
    { name: 'SUM', args: '(<column>)', returns: 'scalar', group: 'Aggregation',
      desc: 'Adds up a column, over the rows the current filter context leaves visible.' },
    { name: 'AVERAGE', args: '(<column>)', returns: 'scalar', group: 'Aggregation',
      desc: 'The mean of a column. Blanks are skipped, not counted as zero.' },
    { name: 'MIN', args: '(<column>)', returns: 'scalar', group: 'Aggregation',
      desc: 'The smallest value in a column. Works on text as well as numbers.' },
    { name: 'MAX', args: '(<column>)', returns: 'scalar', group: 'Aggregation',
      desc: 'The largest value in a column. Works on text as well as numbers.' },
    { name: 'COUNT', args: '(<column>)', returns: 'scalar', group: 'Aggregation',
      desc: 'How many rows have a value in this column.' },
    { name: 'COUNTA', args: '(<column>)', returns: 'scalar', group: 'Aggregation',
      desc: 'How many rows have a non-blank value, of any type.' },
    { name: 'COUNTBLANK', args: '(<column>)', returns: 'scalar', group: 'Aggregation',
      desc: 'How many rows are blank in this column.' },
    { name: 'COUNTROWS', args: '([<table>])', returns: 'scalar', group: 'Aggregation',
      desc: 'How many rows a table has, after filters.' },
    { name: 'DISTINCTCOUNT', args: '(<column>)', returns: 'scalar', group: 'Aggregation',
      desc: 'How many different values appear in this column.' },

    // ── Iterators ──────────────────────────────────────────────────────────
    { name: 'SUMX', args: '(<table>, <expression>)', returns: 'scalar', group: 'Iterator',
      desc: 'Evaluates the expression for every row, then adds the results. Use this for Qty × Price — SUM(Qty) × SUM(Price) is a different, wrong number.' },
    { name: 'AVERAGEX', args: '(<table>, <expression>)', returns: 'scalar', group: 'Iterator',
      desc: 'Evaluates the expression per row, then averages the results.' },
    { name: 'MINX', args: '(<table>, <expression>)', returns: 'scalar', group: 'Iterator',
      desc: 'The smallest per-row result of the expression.' },
    { name: 'MAXX', args: '(<table>, <expression>)', returns: 'scalar', group: 'Iterator',
      desc: 'The largest per-row result of the expression.' },
    { name: 'COUNTX', args: '(<table>, <expression>)', returns: 'scalar', group: 'Iterator',
      desc: 'How many rows give a non-blank result for the expression.' },
    { name: 'CONCATENATEX', args: '(<table>, <expression>)', returns: 'scalar', group: 'Iterator',
      desc: 'Joins the per-row results into one piece of text, comma separated.' },
    { name: 'RANKX', args: '(<table>, <expression> [, <value>] [, <order>])', returns: 'scalar', group: 'Iterator',
      desc: 'The rank of the current value among the per-row results. Pass "ASC" to rank smallest first.' },

    // ── Filter context ─────────────────────────────────────────────────────
    { name: 'CALCULATE', args: '(<expression> [, <filter>] …)', returns: 'scalar', group: 'Filter',
      desc: 'Evaluates the expression with the filter context changed. The most important function in the language: a filter argument REPLACES any filter on the same column and leaves the rest alone.' },
    { name: 'CALCULATETABLE', args: '(<table> [, <filter>] …)', returns: 'table', group: 'Filter',
      desc: 'Like CALCULATE, but returns a table rather than a value.' },
    { name: 'FILTER', args: '(<table>, <condition>)', returns: 'table', group: 'Filter',
      desc: 'The rows of a table where the condition holds. Evaluated row by row, so it can use any expression.' },
    { name: 'ALL', args: '(<table> | <column> …)', returns: 'table', group: 'Filter',
      desc: 'Removes filters. CALCULATE([Total], ALL(Products)) is how percent-of-total is written: it gives the same denominator in every cell.' },
    { name: 'ALLEXCEPT', args: '(<table>, <column> …)', returns: 'table', group: 'Filter',
      desc: 'Removes every filter on the table except the ones on the columns you name.' },
    { name: 'REMOVEFILTERS', args: '(<table> | <column> …)', returns: 'table', group: 'Filter',
      desc: 'The same as ALL, named for what it does when used as a CALCULATE filter.' },
    { name: 'VALUES', args: '(<column> | <table>)', returns: 'table', group: 'Filter',
      desc: 'The distinct values still visible in a column, after filters.' },
    { name: 'DISTINCT', args: '(<column> | <table>)', returns: 'table', group: 'Filter',
      desc: 'The distinct values still visible in a column, after filters.' },

    // ── Relationships ──────────────────────────────────────────────────────
    { name: 'RELATED', args: '(<column>)', returns: 'scalar', group: 'Relationship',
      desc: 'Follows a relationship from the many side to the one side, in a row context. Sales → Product.' },
    { name: 'RELATEDTABLE', args: '(<table>)', returns: 'table', group: 'Relationship',
      desc: 'Follows a relationship the other way: the rows of the many side for the current row of the one side. Product → its Sales.' },

    // ── Logic ──────────────────────────────────────────────────────────────
    { name: 'IF', args: '(<condition>, <then> [, <else>])', returns: 'scalar', group: 'Logic',
      desc: 'One value when the condition is true, another when it is not. Without an else it returns BLANK.' },
    { name: 'SWITCH', args: '(<expression>, <value>, <result> … [, <else>])', returns: 'scalar', group: 'Logic',
      desc: 'Compares an expression against a list of values and returns the matching result.' },
    { name: 'AND', args: '(<a>, <b>)', returns: 'scalar', group: 'Logic', desc: 'True when both are true. && does the same and takes any number of terms.' },
    { name: 'OR', args: '(<a>, <b>)', returns: 'scalar', group: 'Logic', desc: 'True when either is true. || does the same.' },
    { name: 'NOT', args: '(<value>)', returns: 'scalar', group: 'Logic', desc: 'Reverses a true or false value.' },
    { name: 'ISBLANK', args: '(<value>)', returns: 'scalar', group: 'Logic', desc: 'True when the value is blank.' },
    { name: 'ISERROR', args: '(<value>)', returns: 'scalar', group: 'Logic', desc: 'True when evaluating the value would raise an error.' },
    { name: 'IFERROR', args: '(<value>, <alternate>)', returns: 'scalar', group: 'Logic', desc: 'The value, or the alternate if evaluating it fails.' },
    { name: 'BLANK', args: '()', returns: 'scalar', group: 'Logic', desc: 'The blank value. Not zero, and not an empty string.' },
    { name: 'COALESCE', args: '(<value> …)', returns: 'scalar', group: 'Logic', desc: 'The first argument that is not blank.' },
    { name: 'DIVIDE', args: '(<numerator>, <denominator> [, <alternate>])', returns: 'scalar', group: 'Logic',
      desc: 'Division that survives a zero denominator, returning BLANK or the alternate instead of an error. Prefer it over /.' },

    // ── Maths ──────────────────────────────────────────────────────────────
    { name: 'ABS', args: '(<number>)', returns: 'scalar', group: 'Maths', desc: 'The value without its sign.' },
    { name: 'SQRT', args: '(<number>)', returns: 'scalar', group: 'Maths', desc: 'The square root of a number. Negative input gives an error.' },
    { name: 'EXP', args: '(<number>)', returns: 'scalar', group: 'Maths', desc: 'e raised to this power.' },
    { name: 'LN', args: '(<number>)', returns: 'scalar', group: 'Maths', desc: 'The natural logarithm.' },
    { name: 'INT', args: '(<number>)', returns: 'scalar', group: 'Maths', desc: 'The number with its fractional part dropped.' },
    { name: 'SIGN', args: '(<number>)', returns: 'scalar', group: 'Maths', desc: '-1, 0 or 1 depending on the sign.' },
    { name: 'ROUND', args: '(<number>, <digits>)', returns: 'scalar', group: 'Maths', desc: 'Rounds to a number of decimal places.' },
    { name: 'ROUNDUP', args: '(<number>, <digits>)', returns: 'scalar', group: 'Maths', desc: 'Rounds away from zero.' },
    { name: 'ROUNDDOWN', args: '(<number>, <digits>)', returns: 'scalar', group: 'Maths', desc: 'Rounds towards zero, so 1.9 becomes 1 and -1.9 becomes -1.' },
    { name: 'POWER', args: '(<number>, <power>)', returns: 'scalar', group: 'Maths', desc: 'Raises a number to a power.' },
    { name: 'MOD', args: '(<number>, <divisor>)', returns: 'scalar', group: 'Maths', desc: 'The remainder after division.' },
    { name: 'CEILING', args: '(<number> [, <significance>])', returns: 'scalar', group: 'Maths', desc: 'Rounds up to a multiple.' },
    { name: 'FLOOR', args: '(<number> [, <significance>])', returns: 'scalar', group: 'Maths', desc: 'Rounds down to a multiple.' },

    // ── Text ───────────────────────────────────────────────────────────────
    { name: 'CONCATENATE', args: '(<text1>, <text2>)', returns: 'scalar', group: 'Text', desc: 'Joins two pieces of text. & does the same and chains.' },
    { name: 'LEN', args: '(<text>)', returns: 'scalar', group: 'Text', desc: 'How many characters the text has.' },
    { name: 'UPPER', args: '(<text>)', returns: 'scalar', group: 'Text', desc: 'The text in capitals.' },
    { name: 'LOWER', args: '(<text>)', returns: 'scalar', group: 'Text', desc: 'The text in lower case.' },
    { name: 'TRIM', args: '(<text>)', returns: 'scalar', group: 'Text', desc: 'The text without leading or trailing spaces.' },
    { name: 'LEFT', args: '(<text> [, <count>])', returns: 'scalar', group: 'Text', desc: 'The first characters of the text.' },
    { name: 'RIGHT', args: '(<text> [, <count>])', returns: 'scalar', group: 'Text', desc: 'The last characters of the text.' },
    { name: 'MID', args: '(<text>, <start>, <count>)', returns: 'scalar', group: 'Text', desc: 'Characters from the middle. The first character is position 1.' },
    { name: 'SUBSTITUTE', args: '(<text>, <find>, <replace>)', returns: 'scalar', group: 'Text', desc: 'Replaces every occurrence of one piece of text with another.' },
    { name: 'VALUE', args: '(<text>)', returns: 'scalar', group: 'Text', desc: 'Reads text as a number.' },
  ];

  const byName = {};
  F.forEach(f => { byName[f.name] = f; });

  // Which argument position expects a table, so the editor can offer tables
  // there rather than columns. Everything not listed takes a column or an
  // expression in every position.
  const TABLE_ARG = {
    SUMX: [0], AVERAGEX: [0], MINX: [0], MAXX: [0], COUNTX: [0],
    CONCATENATEX: [0], RANKX: [0], FILTER: [0], COUNTROWS: [0],
    CALCULATETABLE: [0], ALLEXCEPT: [0], RELATEDTABLE: [0],
    ALL: [0], REMOVEFILTERS: [0], VALUES: [0], DISTINCT: [0],
  };

  const api = {
    list: F,
    byName,
    expectsTableAt(fn, index) {
      const positions = TABLE_ARG[fn];
      return !!positions && positions.indexOf(index) !== -1;
    },
    // A one-line hint with the argument being typed marked, which is what the
    // parameter popup shows.
    signature(fn) {
      const f = byName[fn];
      return f ? f.name + f.args : null;
    },
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.DaxFunctions = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
