// ── State ───────────────────────────────────────────────────────────────────
let rawData = [];
// Set when /api/data capped the response. Non-null means every aggregate
// computed in the browser covers only part of the table.
let rawDataTruncation = null;
let fields  = { numeric: [], dimensions: [] };
let zones   = { rows: [], columns: [], values: [] };
let sortState = { col: null, dir: 'asc' };
let pivotViewMode = 'table';   // 'table' | 'chart' | 'both'
let pivotChartType = 'column';

