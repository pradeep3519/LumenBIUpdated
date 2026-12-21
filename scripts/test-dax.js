/* ===========================================================================
   scripts/test-dax.js

   The DAX engine, checked against answers worked out by hand.

   The formula syntax is the easy half of DAX and would pass a shallow test
   suite trivially. What is actually hard — and what a naive measure engine
   gets wrong while looking fine — is evaluation context. So most of what is
   pinned down here is context behaviour:

     • an aggregation reads the filter context, so the same measure returns a
       different number per cell;
     • a filter on a dimension reaches the fact table THROUGH the
       relationship, and only in the one-to-many direction;
     • SUMX multiplies per row and then sums — SUM(a) * SUM(b) is a different
       and wrong number, and is the single most common failure;
     • CALCULATE replaces a filter on the column it names and leaves the rest;
     • referencing a measure inside a row context transitions that row into a
       filter, which is why SUMX(Products, [Total Sales]) is not the grand
       total repeated;
     • RELATED goes many-to-one and RELATEDTABLE goes one-to-many, and they
       are not interchangeable.

   Run:  node scripts/test-dax.js
   =========================================================================== */

const path = require('path');
const { DaxModel, BLANK, isBlank } = require(path.join(__dirname, '..', 'public', 'js', 'dax-eval.js'));
const Parse = require(path.join(__dirname, '..', 'public', 'js', 'dax-parse.js'));

let fails = 0;
const check = (label, cond, detail) => {
  if (cond) console.log('  ok    ' + label);
  else { fails++; console.log('  FAIL  ' + label + (detail !== undefined ? '\n        ' + detail : '')); }
};
const near = (a, b, tol) => typeof a === 'number' && Math.abs(a - b) < (tol || 1e-9);

// ── A small star schema, small enough to check on paper ────────────────────
//
//   Products (ONE)          Customers (ONE)
//        |                        |
//        +------ Sales (MANY) ----+
//
const Products = [
  { ProductID: 'P1', Product: 'Road Bike',  Category: 'Bikes',       Price: 1000 },
  { ProductID: 'P2', Product: 'Helmet',     Category: 'Accessories', Price: 50 },
  { ProductID: 'P3', Product: 'Pump',       Category: 'Accessories', Price: 20 },
  { ProductID: 'P4', Product: 'Track Bike', Category: 'Bikes',       Price: 1500 },
];
const Customers = [
  { CustomerID: 'C1', Customer: 'Ada',  Region: 'North' },
  { CustomerID: 'C2', Customer: 'Brij', Region: 'South' },
  { CustomerID: 'C3', Customer: 'Chen', Region: 'North' },
];
// Qty * Price is deliberately NOT equal to SUM(Qty) * SUM(Price), so the
// iterator tests can tell the two apart.
const Sales = [
  { SaleID: 1, ProductID: 'P1', CustomerID: 'C1', Qty: 2, Price: 1000, Amount: 2000 },
  { SaleID: 2, ProductID: 'P2', CustomerID: 'C1', Qty: 4, Price: 50,   Amount: 200 },
  { SaleID: 3, ProductID: 'P2', CustomerID: 'C2', Qty: 1, Price: 50,   Amount: 50 },
  { SaleID: 4, ProductID: 'P3', CustomerID: 'C3', Qty: 10, Price: 20,  Amount: 200 },
  { SaleID: 5, ProductID: 'P4', CustomerID: 'C2', Qty: 1, Price: 1500, Amount: 1500 },
  { SaleID: 6, ProductID: 'P1', CustomerID: 'C3', Qty: 3, Price: 1000, Amount: 3000 },
];

const model = new DaxModel({
  tables: { Sales, Products, Customers },
  relationships: [
    { fromTable: 'Sales', fromColumn: 'ProductID',  toTable: 'Products',  toColumn: 'ProductID' },
    { fromTable: 'Sales', fromColumn: 'CustomerID', toTable: 'Customers', toColumn: 'CustomerID' },
  ],
  measures: {
    'Total Sales': 'SUM(Sales[Amount])',
    'Sales Value': 'SUMX(Sales, Sales[Qty] * Sales[Price])',
    'All Sales': 'CALCULATE(SUM(Sales[Amount]), ALL(Products))',
    'Pct of Total': 'DIVIDE([Total Sales], [All Sales])',
  },
});

const ev = (expr, filters) => model.evaluate(expr, { filters });

// Totals worked out by hand, once, and reused below.
const GRAND = 2000 + 200 + 50 + 200 + 1500 + 3000;            // 6950
const BIKES = 2000 + 1500 + 3000;                              // 6500
const ACCESSORIES = 200 + 50 + 200;                            // 450
const NORTH = 2000 + 200 + 200 + 3000;                         // 5400  (C1 + C3)

console.log('\nParser\n');
check('a function call parses', Parse.parse('SUM(Sales[Amount])').kind === 'call');
check('* binds tighter than +',
  JSON.stringify(Parse.parse('1 + 2 * 3')) === JSON.stringify(Parse.parse('1 + (2 * 3)')));
check('^ is right associative',
  JSON.stringify(Parse.parse('2 ^ 3 ^ 2')) === JSON.stringify(Parse.parse('2 ^ (3 ^ 2)')));
check('& binds looser than +',
  JSON.stringify(Parse.parse('1 + 2 & "x"')) === JSON.stringify(Parse.parse('(1 + 2) & "x"')));
check('comparison binds looser than &',
  JSON.stringify(Parse.parse('"a" & "b" = "ab"')) === JSON.stringify(Parse.parse('("a" & "b") = "ab"')));
check('&& binds tighter than ||',
  JSON.stringify(Parse.parse('a[x] || b[y] && c[z]')) === JSON.stringify(Parse.parse('a[x] || (b[y] && c[z])')));
check("a quoted table name parses", (() => {
  const ast = Parse.parse("'Sales Header'[Doc No]");
  return ast.kind === 'ref' && ast.table === 'Sales Header' && ast.name === 'Doc No';
})());
check('a doubled quote inside text is an escape',
  Parse.parse('"say ""hi"""').value === 'say "hi"');
check('a comment is ignored',
  JSON.stringify(Parse.parse('1 + 2 -- trailing note')) === JSON.stringify(Parse.parse('1 + 2')));
check('IN with a table constructor parses', Parse.parse('Sales[Qty] IN { 1, 2 }').kind === 'in');
check('an unclosed bracket is a syntax error, not a silent misread', (() => {
  try { Parse.parse('SUM(Sales[Amount)'); return false; } catch (e) { return !!e.daxSyntax; }
})());
check('a stray token after the expression is reported', (() => {
  try { Parse.parse('1 + 2 3'); return false; } catch (e) { return !!e.daxSyntax; }
})());

console.log('\nAggregation reads the filter context\n');
check('no filters gives the grand total', ev('SUM(Sales[Amount])') === GRAND, ev('SUM(Sales[Amount])'));
check('a filter on the fact table itself narrows it',
  ev('SUM(Sales[Amount])', { 'Sales[CustomerID]': ['C1'] }) === 2200);
check('COUNTROWS respects the filter',
  ev('COUNTROWS(Sales)', { 'Sales[ProductID]': ['P1'] }) === 2);
check('DISTINCTCOUNT counts distinct visible values',
  ev('DISTINCTCOUNT(Sales[ProductID])') === 4);
check('AVERAGE ignores blanks rather than treating them as zero',
  near(ev('AVERAGE(Sales[Qty])'), (2 + 4 + 1 + 10 + 1 + 3) / 6));
check('MIN and MAX work on text as well as numbers',
  ev('MIN(Products[Category])') === 'Accessories' && ev('MAX(Products[Category])') === 'Bikes');
check('an aggregation over nothing is BLANK, not zero',
  isBlank(ev('SUM(Sales[Amount])', { 'Sales[ProductID]': ['nope'] })));

console.log('\nFilters propagate along relationships\n');
// This is the check that separates a real engine from an arithmetic one: the
// filter is on Products, the measure is on Sales, and nothing in the formula
// mentions the relationship.
check('a filter on the dimension reaches the fact table',
  ev('SUM(Sales[Amount])', { 'Products[Category]': ['Bikes'] }) === BIKES,
  ev('SUM(Sales[Amount])', { 'Products[Category]': ['Bikes'] }) + ' vs ' + BIKES);
check('the other category gives the complementary total',
  ev('SUM(Sales[Amount])', { 'Products[Category]': ['Accessories'] }) === ACCESSORIES);
check('the two categories add back to the grand total',
  BIKES + ACCESSORIES === GRAND);
check('a filter on a second dimension also reaches the fact table',
  ev('SUM(Sales[Amount])', { 'Customers[Region]': ['North'] }) === NORTH);
check('two dimension filters combine, they do not compete',
  ev('SUM(Sales[Amount])', { 'Products[Category]': ['Bikes'], 'Customers[Region]': ['North'] })
    === 2000 + 3000);
check('an unqualified column name resolves when it is unambiguous',
  ev('SUM(Sales[Amount])', { Category: ['Bikes'] }) === BIKES);

// Direction matters. A filter on the MANY side must not travel back up to the
// ONE side unless the relationship says it may.
check('filtering the fact table does not narrow the dimension by default',
  ev('COUNTROWS(Products)', { 'Sales[ProductID]': ['P1'] }) === 4,
  ev('COUNTROWS(Products)', { 'Sales[ProductID]': ['P1'] }));

const bidi = new DaxModel({
  tables: { Sales, Products, Customers },
  relationships: [
    { fromTable: 'Sales', fromColumn: 'ProductID', toTable: 'Products', toColumn: 'ProductID',
      bidirectional: true },
    { fromTable: 'Sales', fromColumn: 'CustomerID', toTable: 'Customers', toColumn: 'CustomerID' },
  ],
  measures: {},
});
check('a bidirectional relationship does let the filter travel back',
  bidi.evaluate('COUNTROWS(Products)', { filters: { 'Sales[ProductID]': ['P1'] } }) === 1);

console.log('\nRow context: SUMX is not SUM times SUM\n');
const sumProduct = Sales.reduce((a, s) => a + s.Qty * s.Price, 0);
const sumQty = Sales.reduce((a, s) => a + s.Qty, 0);
const sumPrice = Sales.reduce((a, s) => a + s.Price, 0);
check('the two answers really are different in this data', sumProduct !== sumQty * sumPrice);
check('SUMX multiplies per row and then sums',
  ev('SUMX(Sales, Sales[Qty] * Sales[Price])') === sumProduct,
  ev('SUMX(Sales, Sales[Qty] * Sales[Price])') + ' vs ' + sumProduct);
check('and that equals the Amount column, as it should here',
  sumProduct === GRAND);
check('SUMX honours the filter context too',
  ev('SUMX(Sales, Sales[Qty] * Sales[Price])', { 'Products[Category]': ['Bikes'] }) === BIKES);
check('AVERAGEX averages the per-row expression',
  near(ev('AVERAGEX(Sales, Sales[Qty] * Sales[Price])'), sumProduct / 6));
check('MAXX finds the largest per-row value', ev('MAXX(Sales, Sales[Qty] * Sales[Price])') === 3000);
check('a bare column outside a row context is a clear error, not a guess', (() => {
  try { ev('Sales[Amount] + 1'); return false; }
  catch (e) { return /single value/i.test(e.message); }
})());

console.log('\nCALCULATE\n');
check('CALCULATE with a predicate applies it',
  ev('CALCULATE(SUM(Sales[Amount]), Products[Category] = "Bikes")') === BIKES);
check('CALCULATE overrides an existing filter on the same column',
  ev('CALCULATE(SUM(Sales[Amount]), Products[Category] = "Bikes")',
     { 'Products[Category]': ['Accessories'] }) === BIKES);
check('CALCULATE leaves filters on other columns in place',
  ev('CALCULATE(SUM(Sales[Amount]), Products[Category] = "Bikes")',
     { 'Customers[Region]': ['North'] }) === 2000 + 3000);
check('ALL removes a filter, giving the grand total in every cell',
  ev('CALCULATE(SUM(Sales[Amount]), ALL(Products))', { 'Products[Category]': ['Bikes'] }) === GRAND);
check('ALL on a single column removes only that filter',
  ev('CALCULATE(SUM(Sales[Amount]), ALL(Products[Category]))',
     { 'Products[Category]': ['Bikes'] }) === GRAND);
check('percent-of-total is the ratio it should be',
  near(ev('DIVIDE([Total Sales], [All Sales])', { 'Products[Category]': ['Bikes'] }), BIKES / GRAND));
check('the percentages across categories add to 1',
  near(ev('[Pct of Total]', { 'Products[Category]': ['Bikes'] })
     + ev('[Pct of Total]', { 'Products[Category]': ['Accessories'] }), 1));
check('FILTER inside CALCULATE narrows to matching rows',
  ev('CALCULATE(SUM(Sales[Amount]), FILTER(Sales, Sales[Qty] > 2))') === 200 + 200 + 3000);
check('a predicate with two conditions works',
  ev('CALCULATE(SUM(Sales[Amount]), Products[Price] > 100 && Products[Price] < 1200)') === 2000 + 3000);
check('ALLEXCEPT keeps the columns it names',
  ev('CALCULATE(SUM(Sales[Amount]), ALLEXCEPT(Products, Products[Category]))',
     { 'Products[Product]': ['Road Bike'] }) === BIKES);
check('VALUES respects the filter context',
  ev('COUNTROWS(VALUES(Products[Product]))', { 'Products[Category]': ['Bikes'] }) === 2);
check('ALL ignores it', ev('COUNTROWS(ALL(Products[Product]))', { 'Products[Category]': ['Bikes'] }) === 4);

console.log('\nContext transition\n');
// Without transition this returns the grand total four times over.
const perProduct = ev('SUMX(Products, [Total Sales])');
check('a measure inside an iterator sees each row as a filter',
  perProduct === GRAND, perProduct + ' vs ' + GRAND + ' (grand total repeated would be ' + GRAND * 4 + ')');
check('and each product individually is its own total',
  ev('CALCULATE([Total Sales], Products[Product] = "Road Bike")') === 2000 + 3000);
check('MAXX over a measure finds the best product',
  ev('MAXX(Products, [Total Sales])') === 5000);
check('CALCULATE inside a row context transitions it',
  ev('SUMX(Products, CALCULATE(SUM(Sales[Amount])))') === GRAND);

console.log('\nRELATED and RELATEDTABLE\n');
check('RELATED reaches from the many side to the one side',
  ev('SUMX(Sales, RELATED(Products[Price]) * Sales[Qty])') === sumProduct);
check('RELATED on a second dimension works too',
  ev('COUNTX(FILTER(Sales, RELATED(Customers[Region]) = "North"), Sales[SaleID])') === 4);
check('RELATEDTABLE goes the other way',
  ev('SUMX(Products, COUNTROWS(RELATEDTABLE(Sales)))') === 6);
check('RELATED refuses the wrong direction with a message that says so', (() => {
  try { ev('SUMX(Products, RELATED(Sales[Amount]))'); return false; }
  catch (e) { return /RELATEDTABLE/.test(e.message); }
})());

console.log('\nBLANK, division and comparison\n');
check('BLANK() is blank', isBlank(ev('BLANK()')));
check('DIVIDE by zero returns BLANK rather than erroring', isBlank(ev('DIVIDE(1, 0)')));
check('DIVIDE takes an alternate result', ev('DIVIDE(1, 0, -1)') === -1);
check('plain division by zero is an error, as in the product', (() => {
  try { ev('1 / 0'); return false; } catch (e) { return /divide by zero/i.test(e.message); }
})());
check('BLANK compares equal to zero', ev('IF(BLANK() = 0, "yes", "no")') === 'yes');
check('COALESCE takes the first non-blank', ev('COALESCE(BLANK(), BLANK(), 7)') === 7);
check('ISBLANK detects a blank measure result',
  ev('ISBLANK(CALCULATE(SUM(Sales[Amount]), Products[Category] = "None"))') === true);
check('IF returns BLANK when the else branch is missing', isBlank(ev('IF(1 = 2, "x")')));
check('SWITCH picks the matching branch', ev('SWITCH(2, 1, "a", 2, "b", "z")') === 'b');
check('SWITCH falls through to the default', ev('SWITCH(9, 1, "a", 2, "b", "z")') === 'z');
check('IN works against a constructed set', ev('SUMX(FILTER(Sales, Sales[Qty] IN { 1, 2 }), Sales[Amount])')
  === 2000 + 50 + 1500);

console.log('\nText and maths\n');
check('& concatenates', ev('"a" & "b" & 1') === 'ab1');
check('CONCATENATE takes two arguments', ev('CONCATENATE("a", "b")') === 'ab');
check('LEFT, RIGHT, MID, LEN behave',
  ev('LEFT("abcdef", 2)') === 'ab' && ev('RIGHT("abcdef", 2)') === 'ef'
  && ev('MID("abcdef", 2, 3)') === 'bcd' && ev('LEN("abcdef")') === 6);
check('ROUND rounds to the given places', ev('ROUND(3.14159, 2)') === 3.14);
check('ABS and POWER work', ev('ABS(-3)') === 3 && ev('POWER(2, 10)') === 1024);
check('CONCATENATEX joins an iterated expression',
  ev('CONCATENATEX(VALUES(Products[Category]), Products[Category])') === 'Bikes, Accessories');

console.log('\nValidation, before anything is evaluated\n');
check('a good expression validates', model.validate('SUM(Sales[Amount])').valid === true);
check('a syntax error is reported as one', (() => {
  const r = model.validate('SUM(Sales[Amount]');
  return !r.valid && r.kind === 'syntax';
})());
check('an unknown table is named', (() => {
  const r = model.validate('SUM(Orders[Amount])');
  return !r.valid && r.kind === 'table' && /Orders/.test(r.error);
})());
check('an unknown column is named', (() => {
  const r = model.validate('SUM(Sales[Nope])');
  return !r.valid && r.kind === 'column' && /Nope/.test(r.error);
})());
check('an unsupported function is named, with the list of supported ones', (() => {
  const r = model.validate('TOTALYTD(SUM(Sales[Amount]), Dates[Date])');
  return !r.valid && r.kind === 'function' && /TOTALYTD/.test(r.error) && /SUMX/.test(r.error);
})());
check('an ambiguous bare column is refused rather than guessed', (() => {
  // Both Sales and Products have a Price column.
  const r = model.validate('SUM([Price])');
  return !r.valid && r.kind === 'ambiguous' && /more than one table/.test(r.error);
})());
check('a measure referring to itself is caught rather than hanging', (() => {
  const m = new DaxModel({ tables: { Sales }, relationships: [], measures: { A: '[B] + 1', B: '[A] + 1' } });
  try { m.evaluate('[A]'); return false; } catch (e) { return /refers to itself/.test(e.message); }
})());

console.log('\n' + (fails ? fails + ' FAILURES' : 'all checks passed') + '\n');
process.exit(fails ? 1 : 0);
