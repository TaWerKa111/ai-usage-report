/** Number formatting, plain-text tables, and CSV serialization. */

export function fmtInt(value) {
  const n = Number.isFinite(Number(value)) ? Number(value) : 0;
  return Math.round(n).toLocaleString('en-US');
}

export function fmtTokens(value) {
  const n = Number.isFinite(Number(value)) ? Number(value) : 0;
  const sign = n < 0 ? '-' : '';
  const abs = Math.abs(n);
  if (abs >= 1e12) return `${sign}${(abs / 1e12).toFixed(2)}T`;
  if (abs >= 1e9) return `${sign}${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${sign}${(abs / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${sign}${(abs / 1e3).toFixed(1)}K`;
  return `${sign}${Math.round(abs)}`;
}

export function fmtUsd(value) {
  const n = Number.isFinite(Number(value)) ? Number(value) : 0;
  if (n === 0) return '$0.00';
  const sign = n < 0 ? '-' : '';
  const abs = Math.abs(n);
  if (abs < 0.0001) return `${sign}<$0.0001`;
  if (abs >= 100) return `${sign}$${abs.toFixed(2)}`;
  return `${sign}$${abs.toFixed(4)}`;
}

export function fmtPct(value, digits = 1) {
  const n = Number.isFinite(Number(value)) ? Number(value) : 0;
  return `${n.toFixed(digits)}%`;
}

/**
 * Human-table cost cell. A leading `~` means the number includes estimated
 * cost; a trailing `*` means the row also contains unpriced records.
 */
export function formatCostCell(metrics) {
  const prefix = (metrics?.estimatedCostUsd ?? 0) > 0 ? '~' : '';
  const suffix = (metrics?.unpricedRecords ?? 0) > 0 ? '*' : '';
  return `${prefix}${fmtUsd(metrics?.costUsd)}${suffix}`;
}

function cleanCell(value) {
  return String(value ?? '')
    .replace(/\r?\n/g, ' ')
    .replace(/\|/g, '\\|');
}

/**
 * Render a GitHub-flavored Markdown-style plain-text table.
 * `align` is an array of 'left' | 'right' values matching the headers.
 */
export function renderTable(headers, rows, align = []) {
  const cleanHeaders = headers.map(cleanCell);
  const cleanRows = rows.map((row) => row.map(cleanCell));
  const directions = headers.map((_, index) => (align[index] === 'right' ? 'right' : 'left'));

  const widths = headers.map((_, index) => {
    let width = cleanHeaders[index].length;
    for (const row of cleanRows) width = Math.max(width, (row[index] ?? '').length);
    return Math.max(width, 3);
  });

  const pad = (text, width, right) => (right ? text.padStart(width) : text.padEnd(width));
  const formatRow = (cells) =>
    cells
      .map((cell, index) => pad(cell ?? '', widths[index], directions[index] === 'right'))
      .join(' | ')
      .trimEnd();

  const lines = [];
  lines.push(`| ${formatRow(cleanHeaders)} |`);
  lines.push(
    `| ${widths
      .map((width, index) =>
        directions[index] === 'right'
          ? `${'-'.repeat(Math.max(width - 1, 2))}:`
          : '-'.repeat(width)
      )
      .join(' | ')} |`
  );
  for (const row of cleanRows) lines.push(`| ${formatRow(row)} |`);
  return lines;
}

/** Neutralize spreadsheet formulas before applying RFC 4180-style CSV escaping. */
export function csvEscape(value) {
  if (value === null || value === undefined) return '';
  let text = String(value);
  if (/^[=+@\t\r-]/.test(text) && !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text)) {
    text = "'" + text;
  }
  if (/[",\r\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

const numberValue = (value) => (Number.isFinite(Number(value)) ? Number(value) : 0);

const CSV_COLUMNS = [
  ['source', (row) => row.source],
  ['provider', (row) => row.provider],
  ['model', (row) => row.model],
  ['total_tokens', (row) => numberValue(row.tokens)],
  ['uncached_input_tokens', (row) => numberValue(row.uncachedInputTokens)],
  ['cached_input_tokens', (row) => numberValue(row.cachedInputTokens)],
  ['cache_creation_tokens', (row) => numberValue(row.cacheCreationTokens)],
  ['output_tokens', (row) => numberValue(row.outputTokens)],
  ['reasoning_tokens', (row) => numberValue(row.reasoningTokens)],
  ['cache_hit_pct', (row) => numberValue(row.cacheHitPct)],
  ['token_share_pct', (row) => numberValue(row.tokenSharePct)],
  ['recorded_cost_usd', (row) => numberValue(row.recordedCostUsd)],
  ['estimated_cost_usd', (row) => numberValue(row.estimatedCostUsd)],
  ['total_cost_usd', (row) => numberValue(row.costUsd)],
  ['cost_share_pct', (row) => numberValue(row.costSharePct)],
  ['cost_status', (row) => row.costStatus],
  ['cache_savings_usd', (row) => numberValue(row.cacheSavingsUsd)],
  ['sessions', (row) => numberValue(row.sessions)],
  ['records', (row) => numberValue(row.records)],
  ['unpriced_records', (row) => numberValue(row.unpricedRecords)],
  ['unpriced_tokens', (row) => numberValue(row.unpricedTokens)],
];

export const CSV_HEADERS = Object.freeze(CSV_COLUMNS.map(([header]) => header));

/** Render all model rows as CSV with a header row. */
export function renderCsv(report) {
  const lines = [CSV_HEADERS.map(csvEscape).join(',')];
  for (const row of report.models ?? []) {
    lines.push(CSV_COLUMNS.map(([, getValue]) => csvEscape(getValue(row))).join(','));
  }
  return `${lines.join('\n')}\n`;
}
