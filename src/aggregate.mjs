import {
  PRIVACY_NOTE,
  SOURCE_NAMES,
  TOOL_NAME,
  TOKEN_FIELDS,
} from './constants.mjs';
import { evaluateGuardrails } from './guardrails.mjs';
import { costFromPricing, lookupPricing } from './pricing.mjs';
import {
  addDays,
  cacheHitPctOf,
  compareStrings,
  emptyTotals,
  inclusiveDays,
  inputTotalOf,
  isValidDay,
  roundTo,
  roundUsd,
  tokensOf,
  utcToday,
} from './utils.mjs';
import { VERSION } from './version.mjs';

/**
 * Resolve an inclusive YYYY-MM-DD reporting window.
 *
 * - `until` defaults to today's UTC date.
 * - `since` defaults to `until - (days - 1)`, i.e. the last N days including until.
 * - An explicit `since` overrides the implicit `--days` window start.
 */
export function resolvePeriod({ days = 7, since = null, until = null, today = utcToday() } = {}) {
  if (!Number.isInteger(days) || days < 1) {
    throw new Error('--days must be a positive integer');
  }
  const todayDay = typeof today === 'string' ? today : utcToday(today);
  if (!isValidDay(todayDay)) throw new Error('today must be a valid YYYY-MM-DD date');
  if (since !== null && !isValidDay(since)) {
    throw new Error(`--since must be a valid YYYY-MM-DD date (got "${since}")`);
  }
  if (until !== null && !isValidDay(until)) {
    throw new Error(`--until must be a valid YYYY-MM-DD date (got "${until}")`);
  }

  const end = until ?? todayDay;
  const start = since ?? addDays(end, -(days - 1));
  if (!isValidDay(start)) throw new Error('--days and --until must produce a valid start date in YYYY-MM-DD format');
  if (start > end) {
    throw new Error(`--since (${start}) is after --until (${end})`);
  }
  return { since: start, until: end };
}

class Accumulator {
  constructor() {
    this.totals = emptyTotals();
    this.records = 0;
    this.sessionIds = new Set();
    this.reportedSessions = 0;

    this.recordedCostUsd = 0;
    this.estimatedCostUsd = 0;
    this.cacheSavingsUsd = 0;

    this.recordedRecords = 0;
    this.estimatedRecords = 0;
    this.unpricedRecords = 0;
    this.unpricedTokens = 0;
  }

  add(record, cost) {
    for (const field of TOKEN_FIELDS) {
      this.totals[field] += Number(record.totals?.[field]) || 0;
    }

    const recordCount = Number(record.records) || 0;
    this.records += recordCount;

    if (record.sessionId !== null && record.sessionId !== undefined && record.sessionId !== '') {
      this.sessionIds.add(`${record.source}:${record.sessionId}`);
    } else {
      this.reportedSessions += Number(record.sessions) || 0;
    }

    this.cacheSavingsUsd += Number(record.cacheSavingsUsd) || 0;

    // Cost classification uses the record count as weight. A bucket with zero
    // records but tokens/cost still needs a status, so weight it as one.
    const units = recordCount > 0 ? recordCount : 1;
    if (cost.kind === 'recorded') {
      this.recordedCostUsd += cost.usd;
      const unpricedRecords = Number(record.unpricedRecords) || 0;
      this.recordedRecords += Math.max(1, units - unpricedRecords);
      this.unpricedRecords += unpricedRecords;
      this.unpricedTokens += Number(record.unpricedTokens) || 0;
    } else if (cost.kind === 'estimated') {
      this.estimatedCostUsd += cost.usd;
      this.estimatedRecords += units;
    } else {
      this.unpricedRecords += recordCount;
      this.unpricedTokens += tokensOf(record.totals);
    }
  }

  finalize() {
    let costStatus = 'none';
    if (this.recordedRecords > 0 && this.estimatedRecords > 0) costStatus = 'mixed';
    else if (this.estimatedRecords > 0) costStatus = 'estimated';
    else if (this.recordedRecords > 0) costStatus = 'recorded';
    else if (this.unpricedRecords > 0) costStatus = 'unpriced';

    const metrics = {
      tokens: tokensOf(this.totals),
      inputTotal: inputTotalOf(this.totals),
      ...this.totals,
      cacheHitPct: roundTo(cacheHitPctOf(this.totals), 4),
      recordedCostUsd: roundUsd(this.recordedCostUsd),
      estimatedCostUsd: roundUsd(this.estimatedCostUsd),
      costUsd: roundUsd(this.recordedCostUsd + this.estimatedCostUsd),
      costStatus,
      cacheSavingsUsd: roundUsd(this.cacheSavingsUsd),
      sessions: Math.round(this.sessionIds.size + this.reportedSessions),
      records: roundTo(this.records, 6),
      unpricedRecords: roundTo(this.unpricedRecords, 6),
      unpricedTokens: this.unpricedTokens,
    };
    return metrics;
  }
}

function withShares(metrics, totals) {
  return {
    ...metrics,
    tokenSharePct: totals.tokens > 0 ? roundTo((metrics.tokens / totals.tokens) * 100, 4) : 0,
    costSharePct: totals.costUsd > 0 ? roundTo((metrics.costUsd / totals.costUsd) * 100, 4) : 0,
  };
}

function classifyCost(record, estimateEnabled, pricingCache) {
  if (record.hasRecordedCost) {
    const recorded = Number(record.recordedCostUsd);
    return { kind: 'recorded', usd: Number.isFinite(recorded) ? Math.max(0, recorded) : 0 };
  }
  if (!estimateEnabled) return { kind: 'unpriced', usd: 0 };

  let pricing = pricingCache.get(record.model);
  if (pricing === undefined) {
    pricing = lookupPricing(record.model);
    pricingCache.set(record.model, pricing);
  }
  if (!pricing) return { kind: 'unpriced', usd: 0 };

  const usd = costFromPricing(record.totals, pricing);
  if (usd === null || !Number.isFinite(usd)) return { kind: 'unpriced', usd: 0 };
  return { kind: 'estimated', usd: Math.max(0, usd) };
}

function sortModelRows(a, b) {
  return (
    b.costUsd - a.costUsd ||
    b.tokens - a.tokens ||
    compareStrings(a.source, b.source) ||
    compareStrings(a.provider, b.provider) ||
    compareStrings(a.model, b.model)
  );
}

/**
 * Build the complete, JSON-serializable usage report.
 *
 * @param {object} input
 * @param {Array<{source: string, path?: string, records: object[], warnings?: string[], info?: object}>} input.sourceResults
 * @param {string[]} [input.requestedSources]
 * @param {string[]} [input.warnings] Non-parser warnings collected while loading sources.
 * @param {string} input.since Inclusive YYYY-MM-DD start.
 * @param {string} input.until Inclusive YYYY-MM-DD end.
 * @param {boolean} [input.estimate=true] Enable built-in pricing for records without recorded cost.
 * @param {number} [input.top=15]
 * @param {object|null} [input.guardrails=null] Normalized guardrails config.
 * @param {string} [input.generatedAt]
 */
export function buildReport({
  sourceResults = [],
  requestedSources = [],
  warnings = [],
  since,
  until,
  estimate = true,
  top = 15,
  guardrails = null,
  generatedAt = new Date().toISOString(),
}) {
  if (!isValidDay(since) || !isValidDay(until)) {
    throw new Error('buildReport requires valid since and until YYYY-MM-DD dates');
  }
  if (since > until) throw new Error(`--since (${since}) is after --until (${until})`);

  const results = [...sourceResults].sort(
    (a, b) => SOURCE_NAMES.indexOf(a.source) - SOURCE_NAMES.indexOf(b.source)
  );
  const loadedSourceNames = SOURCE_NAMES.filter((source) =>
    results.some((result) => result.source === source)
  );

  const modelAcc = new Map();
  const sourceAcc = new Map();
  const dayAcc = new Map();
  const grandAcc = new Accumulator();
  const sourceDays = new Map();
  const pricingCache = new Map();

  for (const source of loadedSourceNames) sourceAcc.set(source, new Accumulator());

  for (const result of results) {
    const source = result.source;
    for (const record of result.records ?? []) {
      if (!record || !isValidDay(record.day)) continue;
      if (record.day < since || record.day > until) continue;

      const provider = record.provider ?? 'unknown';
      const model = record.model ?? 'unknown';
      const normalizedRecord = record.source === source ? record : { ...record, source };

      const cost = classifyCost(normalizedRecord, estimate, pricingCache);

      const modelKey = `${source}\u0000${provider}\u0000${model}`;
      let modelEntry = modelAcc.get(modelKey);
      if (!modelEntry) {
        modelEntry = { source, provider, model, acc: new Accumulator() };
        modelAcc.set(modelKey, modelEntry);
      }
      modelEntry.acc.add(normalizedRecord, cost);

      if (!sourceAcc.has(source)) sourceAcc.set(source, new Accumulator());
      sourceAcc.get(source).add(normalizedRecord, cost);

      let dayEntry = dayAcc.get(record.day);
      if (!dayEntry) {
        dayEntry = new Accumulator();
        dayAcc.set(record.day, dayEntry);
      }
      dayEntry.add(normalizedRecord, cost);

      grandAcc.add(normalizedRecord, cost);

      let span = sourceDays.get(source);
      if (!span) {
        span = { firstDay: record.day, lastDay: record.day };
        sourceDays.set(source, span);
      } else {
        if (record.day < span.firstDay) span.firstDay = record.day;
        if (record.day > span.lastDay) span.lastDay = record.day;
      }
    }
  }

  const totals = grandAcc.finalize();

  const rows = [...modelAcc.values()].map(({ source, provider, model, acc }) => ({
    source,
    provider,
    model,
    ...withShares(acc.finalize(), totals),
  }));
  rows.sort(sortModelRows);

  const sources = loadedSourceNames.map((source) => {
    const result = results.find((item) => item.source === source);
    const acc = sourceAcc.get(source) ?? new Accumulator();
    const modelCount = rows.filter((row) => row.source === source).length;
    const span = sourceDays.get(source);
    return {
      source,
      path: result?.path ?? null,
      modelCount,
      firstDay: span?.firstDay ?? null,
      lastDay: span?.lastDay ?? null,
      ...withShares(acc.finalize(), totals),
      info: result?.info ?? {},
    };
  });

  const days = [...dayAcc.entries()]
    .sort(([a], [b]) => compareStrings(a, b))
    .map(([day, acc]) => ({ day, ...withShares(acc.finalize(), totals) }));

  const guardrailReport = guardrails ? evaluateGuardrails(guardrails, { rows, totals }) : null;

  const allWarnings = [];
  for (const warning of warnings) allWarnings.push(String(warning));
  for (const result of results) {
    for (const warning of result.warnings ?? []) {
      allWarnings.push(`${result.source}: ${warning}`);
    }
  }

  const meta = {
    tool: TOOL_NAME,
    version: VERSION,
    generatedAt,
    since,
    until,
    days: inclusiveDays(since, until),
    timezone: 'UTC',
    top,
    estimateEnabled: estimate,
    sourcesRequested: [...requestedSources],
    sourcesLoaded: [...loadedSourceNames],
    warnings: allWarnings,
    privacy: PRIVACY_NOTE,
  };

  return {
    meta,
    totals,
    sources,
    models: rows,
    days,
    guardrails: guardrailReport,
  };
}
