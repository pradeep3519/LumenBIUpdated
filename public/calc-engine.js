/**
 * ============================================================================
 * CALC ENGINE — Custom Calculations module
 * ============================================================================
 * Architecture (mirrors the requested modular design, expressed in plain JS
 * since this app has no TypeScript/React build step):
 *
 *   - Math Utilities     : pure functions, the actual formulas
 *   - Aggregation Engine  : CalcEngine.aggregate(values, aggType)
 *   - Formula Registry    : CalcEngine.registerFormula(meta) / getFormula(id)
 *   - Validation Engine   : CalcEngine.validateInputs(formula, inputs)
 *   - Execution Engine    : CalcEngine.execute(formula, inputs, data)
 *
 * FORMULA METADATA SHAPE (the "TypeScript interface", as a documented object
 * shape instead of a compiled type — see each registerFormula() call below
 * for real examples):
 *
 *   {
 *     id: string,                    // unique key, e.g. 'linear-regression'
 *     name: string,                  // display name
 *     description: string,
 *     category: 'Statistical' | 'Mathematical' | 'Time Series' | 'Forecasting',
 *     requiresGroupBy: boolean,      // true if this formula needs multiple
 *                                    // data points (regression, correlation)
 *                                    // built by grouping rows on a dimension
 *     params: [{
 *       name: string,                // internal key, e.g. 'x'
 *       label: string,               // UI label, e.g. 'X Axis'
 *       type: 'column',
 *       allowedDataTypes: ['numeric'],
 *       allowedAggregations: ['sum','avg','min','max','count','product','median','none'],
 *       required: boolean
 *     }],
 *     outputType: 'scalar' | 'table',
 *     validate(inputs) -> { valid: boolean, errors: string[] },
 *     compute(inputs, data) -> result
 *   }
 *
 * To add a new formula: call registerFormula() once, anywhere in this file
 * (or a new file loaded after this one). Nothing else needs to change —
 * the UI, validation, and execution engine all read from the registry.
 * ============================================================================
 */
(function (global) {
  'use strict';

  // ── Math Utilities ─────────────────────────────────────────────────────
  function toNumericArray(arr) {
    return (arr || [])
      .filter(v => v !== null && v !== undefined && v !== '')
      .map(Number)
      .filter(n => !isNaN(n));
  }
  function mean(arr) {
    const n = toNumericArray(arr);
    return n.length ? n.reduce((a, b) => a + b, 0) / n.length : NaN;
  }
  function sum(arr) { return toNumericArray(arr).reduce((a, b) => a + b, 0); }
  function count(arr) { return toNumericArray(arr).length; }
  function minOf(arr) { const n = toNumericArray(arr); return n.length ? Math.min(...n) : NaN; }
  function maxOf(arr) { const n = toNumericArray(arr); return n.length ? Math.max(...n) : NaN; }
  function product(arr) { const n = toNumericArray(arr); return n.length ? n.reduce((a, b) => a * b, 1) : NaN; }
  function median(arr) {
    const n = toNumericArray(arr).slice().sort((a, b) => a - b);
    if (!n.length) return NaN;
    const mid = Math.floor(n.length / 2);
    return n.length % 2 !== 0 ? n[mid] : (n[mid - 1] + n[mid]) / 2;
  }
  function variance(arr, sample) {
    const n = toNumericArray(arr);
    if (n.length < 2) return NaN;
    const m = mean(n);
    const ss = n.reduce((acc, x) => acc + (x - m) * (x - m), 0);
    return ss / (sample === false ? n.length : (n.length - 1));
  }
  function stddev(arr, sample) { return Math.sqrt(variance(arr, sample)); }
  function covariance(xs, ys) {
    const n = xs.length;
    if (n < 2 || n !== ys.length) return null;
    const mx = mean(xs), my = mean(ys);
    let s = 0;
    for (let i = 0; i < n; i++) s += (xs[i] - mx) * (ys[i] - my);
    return s / (n - 1);
  }

  function linearRegression(xs, ys) {
    const n = xs.length;
    if (n < 2 || n !== ys.length) return null;
    const mx = mean(xs), my = mean(ys);
    let num = 0, den = 0;
    for (let i = 0; i < n; i++) { num += (xs[i] - mx) * (ys[i] - my); den += (xs[i] - mx) * (xs[i] - mx); }
    if (den === 0) return null;
    const slope = num / den;
    const intercept = my - slope * mx;
    const predicted = xs.map(x => slope * x + intercept);
    const ssRes = ys.reduce((acc, y, i) => acc + Math.pow(y - predicted[i], 2), 0);
    const ssTot = ys.reduce((acc, y) => acc + Math.pow(y - my, 2), 0);
    const r2 = ssTot === 0 ? 1 : 1 - ssRes / ssTot;
    return { slope, intercept, r2, n, predict: x => slope * x + intercept };
  }

  function pearsonCorrelation(xs, ys) {
    const n = xs.length;
    if (n < 2 || n !== ys.length) return null;
    const mx = mean(xs), my = mean(ys);
    let num = 0, dx = 0, dy = 0;
    for (let i = 0; i < n; i++) {
      num += (xs[i] - mx) * (ys[i] - my);
      dx += Math.pow(xs[i] - mx, 2);
      dy += Math.pow(ys[i] - my, 2);
    }
    if (dx === 0 || dy === 0) return null;
    return num / Math.sqrt(dx * dy);
  }

  function movingAverage(arr, window) {
    const n = toNumericArray(arr);
    const out = [];
    for (let i = 0; i < n.length; i++) {
      const start = Math.max(0, i - window + 1);
      const slice = n.slice(start, i + 1);
      out.push(mean(slice));
    }
    return out;
  }

  function growthRate(current, previous) {
    if (previous === 0 || previous == null || isNaN(previous)) return null;
    return ((current - previous) / previous) * 100;
  }

  // Plain alphabetical sort silently breaks month names ("Feb" < "Jan") and
  // numeric-as-string keys ("10" < "2"), which would make every time-series
  // formula order data wrong without any visible error. Detect the common
  // cases and sort correctly; fall back to alphabetical only as a last resort.
  const MONTH_ORDER = {
    jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2, apr: 3, april: 3,
    may: 4, jun: 5, june: 5, jul: 6, july: 6, aug: 7, august: 7,
    sep: 8, sept: 8, september: 8, oct: 9, october: 9, nov: 10, november: 10, dec: 11, december: 11
  };
  function smartSortKeys(keys) {
    const asMonths = keys.every(k => MONTH_ORDER[String(k).toLowerCase()] !== undefined);
    if (asMonths) return keys.slice().sort((a, b) => MONTH_ORDER[String(a).toLowerCase()] - MONTH_ORDER[String(b).toLowerCase()]);
    const asNumbers = keys.every(k => k !== '' && !isNaN(Number(k)));
    if (asNumbers) return keys.slice().sort((a, b) => Number(a) - Number(b));
    const asDates = keys.every(k => !isNaN(Date.parse(k)));
    if (asDates) return keys.slice().sort((a, b) => Date.parse(a) - Date.parse(b));
    return keys.slice().sort(); // fallback: alphabetical
  }

  // ── Aggregation Engine (shared with the pivot table's own aggregation) ──
  function aggregate(values, aggType) {
    switch (aggType) {
      case 'sum':     return sum(values);
      case 'avg':     return mean(values);
      case 'min':     return minOf(values);
      case 'max':     return maxOf(values);
      case 'count':   return count(values);
      case 'product': return product(values);
      case 'median':  return median(values);
      case 'none':
      default: {
        const n = toNumericArray(values);
        return n.length ? n[0] : NaN;
      }
    }
  }

  // Groups `data` by `groupByCol`, and within each group computes an
  // aggregated X and Y — this is what turns "SUM(Sales)" into multiple
  // (x, y) points that a regression/correlation can actually run on.
  function resolveGroupedPoints(data, groupByCol, xParam, yParam) {
    const groups = {};
    data.forEach(row => {
      const key = row[groupByCol];
      if (!groups[key]) groups[key] = [];
      groups[key].push(row);
    });
    const xs = [], ys = [], labels = [];
    smartSortKeys(Object.keys(groups)).forEach(key => {
      const rows = groups[key];
      const xVal = aggregate(rows.map(r => r[xParam.column]), xParam.agg);
      const yVal = aggregate(rows.map(r => r[yParam.column]), yParam.agg);
      if (!isNaN(xVal) && !isNaN(yVal)) { xs.push(xVal); ys.push(yVal); labels.push(String(key)); }
    });
    return { xs, ys, labels };
  }

  // ── Formula Registry ─────────────────────────────────────────────────────
  const registry = {};
  function registerFormula(meta) {
    if (!meta || !meta.id) throw new Error('Formula metadata must include an id');
    registry[meta.id] = meta;
  }
  function getFormula(id) { return registry[id]; }
  function getAllFormulas() { return Object.values(registry); }
  function getFormulasByCategory() {
    const byCat = {};
    getAllFormulas().forEach(f => { (byCat[f.category] = byCat[f.category] || []).push(f); });
    return byCat;
  }

  // ── Validation Engine ────────────────────────────────────────────────────
  function validateInputs(formula, inputs) {
    const errors = [];
    formula.params.forEach(p => {
      const val = inputs[p.name];
      const missing = p.type === 'groupby' ? !val : (!val || !val.column);
      if (p.required && missing) errors.push(`${p.label} is required.`);
    });
    if (formula.requiresGroupBy && !inputs.groupBy) {
      errors.push('Select a "Break By" dimension to create multiple data points.');
    }
    if (errors.length) return { valid: false, errors };
    // Per-formula custom validation (data-type rules, divide-by-zero, etc.)
    if (typeof formula.validate === 'function') {
      const custom = formula.validate(inputs);
      if (custom && custom.errors && custom.errors.length) return custom;
    }
    return { valid: true, errors: [] };
  }

  // ── Execution Engine ─────────────────────────────────────────────────────
  function execute(formula, inputs, data) {
    const check = validateInputs(formula, inputs);
    if (!check.valid) return { error: check.errors.join(' ') };
    try {
      return formula.compute(inputs, data);
    } catch (e) {
      return { error: 'Calculation failed: ' + e.message };
    }
  }

  // ── Formula Definitions ──────────────────────────────────────────────────
  const AGGS_FULL = ['sum', 'avg', 'min', 'max', 'count', 'product', 'median'];

  registerFormula({
    id: 'sum', name: 'Sum', description: 'Adds up every value in a column.',
    hasScalarValue: true, category: 'Mathematical',
    params: [{ name: 'column', label: 'Column', type: 'column', allowedDataTypes: ['numeric'], allowedAggregations: ['none'], required: true }],
    outputType: 'scalar',
    compute(inputs, data) { return { value: sum(data.map(r => r[inputs.column.column])), label: `Sum of ${inputs.column.column}` }; }
  });

  registerFormula({
    id: 'average', name: 'Average', description: 'The mean of every value in a column.',
    hasScalarValue: true, category: 'Mathematical',
    params: [{ name: 'column', label: 'Column', type: 'column', allowedDataTypes: ['numeric'], allowedAggregations: ['none'], required: true }],
    outputType: 'scalar',
    compute(inputs, data) { return { value: mean(data.map(r => r[inputs.column.column])), label: `Average of ${inputs.column.column}` }; }
  });

  registerFormula({
    id: 'count', name: 'Count', description: 'Counts the numeric values in a column.',
    hasScalarValue: true, category: 'Mathematical',
    params: [{ name: 'column', label: 'Column', type: 'column', allowedDataTypes: ['numeric'], allowedAggregations: ['none'], required: true }],
    outputType: 'scalar',
    compute(inputs, data) { return { value: count(data.map(r => r[inputs.column.column])), label: `Count of ${inputs.column.column}` }; }
  });

  registerFormula({
    id: 'min', name: 'Minimum', description: 'The smallest value in a column.',
    hasScalarValue: true, category: 'Mathematical',
    params: [{ name: 'column', label: 'Column', type: 'column', allowedDataTypes: ['numeric'], allowedAggregations: ['none'], required: true }],
    outputType: 'scalar',
    compute(inputs, data) { return { value: minOf(data.map(r => r[inputs.column.column])), label: `Min of ${inputs.column.column}` }; }
  });

  registerFormula({
    id: 'max', name: 'Maximum', description: 'The largest value in a column.',
    hasScalarValue: true, category: 'Mathematical',
    params: [{ name: 'column', label: 'Column', type: 'column', allowedDataTypes: ['numeric'], allowedAggregations: ['none'], required: true }],
    outputType: 'scalar',
    compute(inputs, data) { return { value: maxOf(data.map(r => r[inputs.column.column])), label: `Max of ${inputs.column.column}` }; }
  });

  registerFormula({
    id: 'percentage', name: 'Percentage', description: 'Numerator divided by denominator, as a percentage.',
    hasScalarValue: true, category: 'Mathematical',
    params: [
      { name: 'numerator', label: 'Numerator', type: 'column', allowedDataTypes: ['numeric'], allowedAggregations: AGGS_FULL, required: true },
      { name: 'denominator', label: 'Denominator', type: 'column', allowedDataTypes: ['numeric'], allowedAggregations: AGGS_FULL, required: true }
    ],
    outputType: 'scalar',
    compute(inputs, data) {
      const num = aggregate(data.map(r => r[inputs.numerator.column]), inputs.numerator.agg);
      const den = aggregate(data.map(r => r[inputs.denominator.column]), inputs.denominator.agg);
      if (den === 0) return { error: 'Cannot divide by zero — the denominator aggregates to 0 for this data.' };
      return { value: (num / den) * 100, label: `${inputs.numerator.column} as % of ${inputs.denominator.column}` };
    }
  });

  registerFormula({
    id: 'median', name: 'Median', description: 'The middle value of a column when sorted.',
    hasScalarValue: true, category: 'Statistical',
    params: [{ name: 'column', label: 'Column', type: 'column', allowedDataTypes: ['numeric'], allowedAggregations: ['none'], required: true }],
    outputType: 'scalar',
    compute(inputs, data) { return { value: median(data.map(r => r[inputs.column.column])), label: `Median of ${inputs.column.column}` }; }
  });

  registerFormula({
    id: 'variance', name: 'Variance', description: 'Sample variance of a column.',
    hasScalarValue: true, category: 'Statistical',
    params: [{ name: 'column', label: 'Column', type: 'column', allowedDataTypes: ['numeric'], allowedAggregations: ['none'], required: true }],
    outputType: 'scalar',
    compute(inputs, data) {
      const vals = data.map(r => r[inputs.column.column]);
      if (toNumericArray(vals).length < 2) return { error: 'Variance requires at least 2 numeric values.' };
      return { value: variance(vals), label: `Variance of ${inputs.column.column}` };
    }
  });

  registerFormula({
    id: 'stddev', name: 'Standard Deviation', description: 'Sample standard deviation of a column.',
    hasScalarValue: true, category: 'Statistical',
    params: [{ name: 'column', label: 'Column', type: 'column', allowedDataTypes: ['numeric'], allowedAggregations: ['none'], required: true }],
    outputType: 'scalar',
    compute(inputs, data) {
      const vals = data.map(r => r[inputs.column.column]);
      if (toNumericArray(vals).length < 2) return { error: 'Standard deviation requires at least 2 numeric values.' };
      return { value: stddev(vals), label: `Std Dev of ${inputs.column.column}` };
    }
  });

  registerFormula({
    id: 'covariance', name: 'Covariance', description: 'How two columns vary together across grouped data points.',
    hasScalarValue: true, category: 'Statistical', requiresGroupBy: true,
    params: [
      { name: 'x', label: 'Column A', type: 'column', allowedDataTypes: ['numeric'], allowedAggregations: AGGS_FULL, required: true },
      { name: 'y', label: 'Column B', type: 'column', allowedDataTypes: ['numeric'], allowedAggregations: AGGS_FULL, required: true }
    ],
    outputType: 'table',
    compute(inputs, data) {
      const { xs, ys, labels } = resolveGroupedPoints(data, inputs.groupBy, inputs.x, inputs.y);
      const cov = covariance(xs, ys);
      if (cov === null) return { error: 'Not enough distinct groups to compute covariance (need at least 2).' };
      return { value: cov, label: `Covariance between ${inputs.x.column} and ${inputs.y.column}`, points: labels.map((l, i) => ({ label: l, x: xs[i], y: ys[i] })) };
    }
  });

  registerFormula({
    id: 'correlation', name: 'Correlation', description: 'Pearson correlation between two columns across grouped data points.',
    hasScalarValue: true, category: 'Statistical', requiresGroupBy: true,
    params: [
      { name: 'x', label: 'Column A', type: 'column', allowedDataTypes: ['numeric'], allowedAggregations: AGGS_FULL, required: true },
      { name: 'y', label: 'Column B', type: 'column', allowedDataTypes: ['numeric'], allowedAggregations: AGGS_FULL, required: true }
    ],
    outputType: 'table',
    compute(inputs, data) {
      const { xs, ys, labels } = resolveGroupedPoints(data, inputs.groupBy, inputs.x, inputs.y);
      const r = pearsonCorrelation(xs, ys);
      if (r === null) return { error: 'Not enough distinct groups to compute a correlation (need at least 2).' };
      return { value: r, label: `Correlation between ${inputs.x.column} and ${inputs.y.column}`, points: labels.map((l, i) => ({ label: l, x: xs[i], y: ys[i] })) };
    }
  });

  registerFormula({
    id: 'slope', name: 'Slope', description: 'The slope of the best-fit line through grouped data points.',
    hasScalarValue: true, category: 'Statistical', requiresGroupBy: true,
    params: [
      { name: 'x', label: 'X Axis', type: 'column', allowedDataTypes: ['numeric'], allowedAggregations: AGGS_FULL, required: true },
      { name: 'y', label: 'Y Axis', type: 'column', allowedDataTypes: ['numeric'], allowedAggregations: AGGS_FULL, required: true }
    ],
    outputType: 'table',
    compute(inputs, data) {
      const { xs, ys, labels } = resolveGroupedPoints(data, inputs.groupBy, inputs.x, inputs.y);
      const reg = linearRegression(xs, ys);
      if (!reg) return { error: 'Not enough distinct groups to fit a line (need at least 2).' };
      return { value: reg.slope, label: `Slope of ${inputs.y.column} vs ${inputs.x.column}`, points: labels.map((l, i) => ({ label: l, x: xs[i], y: ys[i], predicted: reg.predict(xs[i]) })) };
    }
  });

  registerFormula({
    id: 'r-squared', name: 'R² (Coefficient of Determination)', description: 'How well the best-fit line explains the variance in Y.',
    hasScalarValue: true, category: 'Statistical', requiresGroupBy: true,
    params: [
      { name: 'x', label: 'X Axis', type: 'column', allowedDataTypes: ['numeric'], allowedAggregations: AGGS_FULL, required: true },
      { name: 'y', label: 'Y Axis', type: 'column', allowedDataTypes: ['numeric'], allowedAggregations: AGGS_FULL, required: true }
    ],
    outputType: 'table',
    compute(inputs, data) {
      const { xs, ys, labels } = resolveGroupedPoints(data, inputs.groupBy, inputs.x, inputs.y);
      const reg = linearRegression(xs, ys);
      if (!reg) return { error: 'Not enough distinct groups to fit a line (need at least 2).' };
      return { value: reg.r2, label: `R² of ${inputs.y.column} vs ${inputs.x.column}`, points: labels.map((l, i) => ({ label: l, x: xs[i], y: ys[i], predicted: reg.predict(xs[i]) })) };
    }
  });

  registerFormula({
    id: 'linear-regression', name: 'Linear Regression', description: 'Fits a straight line through grouped data points; reports the equation, slope, intercept, and R².',
    category: 'Statistical', requiresGroupBy: true,
    params: [
      { name: 'x', label: 'X Axis', type: 'column', allowedDataTypes: ['numeric'], allowedAggregations: AGGS_FULL, required: true },
      { name: 'y', label: 'Y Axis', type: 'column', allowedDataTypes: ['numeric'], allowedAggregations: AGGS_FULL, required: true }
    ],
    outputType: 'table',
    compute(inputs, data) {
      const { xs, ys, labels } = resolveGroupedPoints(data, inputs.groupBy, inputs.x, inputs.y);
      const reg = linearRegression(xs, ys);
      if (!reg) return { error: 'Not enough distinct groups to fit a line (need at least 2, with non-identical X values).' };
      return {
        equation: `y = ${reg.slope.toFixed(4)}x + ${reg.intercept.toFixed(4)}`,
        slope: reg.slope, intercept: reg.intercept, r2: reg.r2, n: reg.n,
        label: `${inputs.y.column} vs ${inputs.x.column}`,
        points: labels.map((l, i) => ({ label: l, x: xs[i], y: ys[i], predicted: reg.predict(xs[i]) }))
      };
    }
  });

  registerFormula({
    id: 'running-total', name: 'Running Total', description: 'Cumulative sum of a column, ordered by a sort column.',
    category: 'Time Series',
    params: [
      { name: 'column', label: 'Column', type: 'column', allowedDataTypes: ['numeric'], allowedAggregations: AGGS_FULL, required: true },
      { name: 'sortBy', label: 'Sort Column', type: 'groupby', allowedDataTypes: ['numeric', 'dimension'], required: true }
    ],
    outputType: 'table',
    validate(inputs) {
      const errors = [];
      if (!inputs.sortBy) errors.push('Select a Sort Column (e.g. Month) to order the running total.');
      return { valid: errors.length === 0, errors };
    },
    compute(inputs, data) {
      const groups = {};
      data.forEach(row => {
        const key = row[inputs.sortBy];
        (groups[key] = groups[key] || []).push(row);
      });
      const sortedKeys = smartSortKeys(Object.keys(groups));
      let running = 0;
      const rows = sortedKeys.map(key => {
        const val = aggregate(groups[key].map(r => r[inputs.column.column]), inputs.column.agg);
        running += val;
        return { sortKey: key, value: val, runningTotal: running };
      });
      return { rows, label: `Running Total of ${inputs.column.column} by ${inputs.sortBy}` };
    }
  });

  registerFormula({
    id: 'growth-rate', name: 'Growth Rate', description: 'Percentage change between consecutive periods of a sort column.',
    category: 'Time Series',
    params: [
      { name: 'column', label: 'Column', type: 'column', allowedDataTypes: ['numeric'], allowedAggregations: AGGS_FULL, required: true },
      { name: 'sortBy', label: 'Period Column', type: 'groupby', allowedDataTypes: ['numeric', 'dimension'], required: true }
    ],
    outputType: 'table',
    validate(inputs) {
      const errors = [];
      if (!inputs.sortBy) errors.push('Select a Period Column (e.g. Month) to compare period over period.');
      return { valid: errors.length === 0, errors };
    },
    compute(inputs, data) {
      const groups = {};
      data.forEach(row => {
        const key = row[inputs.sortBy];
        (groups[key] = groups[key] || []).push(row);
      });
      const sortedKeys = smartSortKeys(Object.keys(groups));
      const values = sortedKeys.map(key => aggregate(groups[key].map(r => r[inputs.column.column]), inputs.column.agg));
      const rows = sortedKeys.map((key, i) => ({
        sortKey: key, value: values[i],
        growthPct: i === 0 ? null : growthRate(values[i], values[i - 1])
      }));
      return { rows, label: `Growth Rate of ${inputs.column.column} by ${inputs.sortBy}` };
    }
  });

  registerFormula({
    id: 'moving-average', name: 'Moving Average', description: 'Rolling average of a column over a fixed window, ordered by a sort column.',
    category: 'Time Series',
    params: [
      { name: 'column', label: 'Column', type: 'column', allowedDataTypes: ['numeric'], allowedAggregations: AGGS_FULL, required: true },
      { name: 'sortBy', label: 'Sort Column', type: 'groupby', allowedDataTypes: ['numeric', 'dimension'], required: true }
    ],
    outputType: 'table',
    validate(inputs) {
      const errors = [];
      if (!inputs.sortBy) errors.push('Select a Sort Column (e.g. Month) to order the rolling window.');
      return { valid: errors.length === 0, errors };
    },
    compute(inputs, data) {
      const windowSize = inputs.window || 3;
      const groups = {};
      data.forEach(row => {
        const key = row[inputs.sortBy];
        (groups[key] = groups[key] || []).push(row);
      });
      const sortedKeys = smartSortKeys(Object.keys(groups));
      const values = sortedKeys.map(key => aggregate(groups[key].map(r => r[inputs.column.column]), inputs.column.agg));
      const mavg = movingAverage(values, windowSize);
      const rows = sortedKeys.map((key, i) => ({ sortKey: key, value: values[i], movingAvg: mavg[i] }));
      return { rows, label: `${windowSize}-period Moving Average of ${inputs.column.column} by ${inputs.sortBy}` };
    }
  });

  // ── Public API ────────────────────────────────────────────────────────────
  global.CalcEngine = {
    // math (exposed for testing / reuse)
    mean, sum, count, minOf, maxOf, product, median, variance, stddev,
    linearRegression, pearsonCorrelation, covariance, movingAverage, growthRate,
    // engine
    aggregate, resolveGroupedPoints,
    registerFormula, getFormula, getAllFormulas, getFormulasByCategory,
    validateInputs, execute
  };

})(typeof window !== 'undefined' ? window : globalThis);
