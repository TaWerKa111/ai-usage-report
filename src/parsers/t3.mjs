import { readFileSync } from 'node:fs';

import { coerceTotals, isPlainObject, isValidDay, nonEmptyString, nonNegative, toEpochMs } from '../utils.mjs';

const MISSING_COST_SOURCES = new Set(['unpriced', 'unknown', 'none', 'missing']);

function finiteNumberOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const numeric = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

function isFiltered(key) {
  if (typeof key !== 'string') return false;
  try {
    // T3 serializes [timeZone, sinceDay, untilDay, grouping, filter, settings].
    const parts = JSON.parse(key);
    return Array.isArray(parts) && parts[4] != null;
  } catch {
    return false;
  }
}

/**
 * Parse a T3 Code usage summary cache file.
 *
 * Only pre-aggregated token/cost buckets are read. No prompt, message, or
 * session content is present in the fields this parser touches.
 *
 * @param {string} cachePath Path to usage-summary-cache-v1.json.
 */
export function loadT3(cachePath) {
  let text;
  try {
    text = readFileSync(cachePath, 'utf8');
  } catch (error) {
    throw new Error(`Cannot read T3 Code cache "${cachePath}": ${error.message}`);
  }

  let data;
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch (error) {
    throw new Error(`Cannot parse T3 Code cache "${cachePath}" as JSON: ${error.message}`);
  }

  if (!isPlainObject(data) || !Array.isArray(data.entries)) {
    throw new Error(`Invalid T3 Code cache "${cachePath}": "entries" must be an array`);
  }

  const buckets = new Map();
  let skippedEntries = 0;
  let skippedBuckets = 0;
  const summaries = [];

  for (const entry of data.entries) {
    const summary = isPlainObject(entry) ? entry.summary : null;
    if (!isPlainObject(summary) || !Array.isArray(summary.buckets)) {
      skippedEntries += 1;
      continue;
    }
    summaries.push({
      summary,
      filtered: isFiltered(entry.key),
      readAt: toEpochMs(summary.readAt) ?? -Infinity,
    });
  }

  const hasUnfiltered = summaries.some(({ filtered }) => !filtered);
  let latest = null;
  for (const { summary, filtered, readAt } of summaries) {
    if (hasUnfiltered && filtered) continue;
    if (!latest || readAt >= latest.readAt) latest = { summary, readAt };

    for (const bucket of summary.buckets) {
      if (!isPlainObject(bucket) || !isValidDay(bucket.day)) {
        skippedBuckets += 1;
        continue;
      }

      const provider = nonEmptyString(bucket.provider) ?? 'unknown';
      const model = nonEmptyString(bucket.model) ?? 'unknown';
      const totals = coerceTotals(bucket.totals);

      const costUsdRaw = finiteNumberOrNull(bucket.costUsd);
      const costSource = nonEmptyString(bucket.costSource)?.toLowerCase() ?? null;
      const hasRecordedCost =
        costSource !== null
          ? !MISSING_COST_SOURCES.has(costSource) && costUsdRaw !== null
          : costUsdRaw !== null;
      const recordedCostUsd = hasRecordedCost ? Math.max(0, costUsdRaw) : 0;

      const key = JSON.stringify([bucket.day, provider, model]);
      const previous = buckets.get(key);
      if (previous && previous.readAt > readAt) continue;
      const record = {
        source: 't3',
        day: bucket.day,
        provider,
        model,
        totals,
        records: nonNegative(bucket.records),
        sessions: nonNegative(bucket.sessions),
        sessionId: null,
        hasRecordedCost,
        recordedCostUsd,
        cacheSavingsUsd: nonNegative(bucket.cacheSavingsUsd),
        unpricedRecords: nonNegative(bucket.unpricedRecords),
        unpricedTokens: nonNegative(bucket.unpricedTokens),
      };
      buckets.set(key, { readAt, record });
    }
  }

  const records = [...buckets.values()].map(({ record }) => record);
  const latestSummary = latest?.summary;
  const warnings = [];
  if (skippedEntries > 0) warnings.push(`${skippedEntries} invalid T3 cache entr${skippedEntries === 1 ? 'y' : 'ies'} skipped`);
  if (skippedBuckets > 0) warnings.push(`${skippedBuckets} invalid T3 bucket${skippedBuckets === 1 ? '' : 's'} skipped`);

  return {
    source: 't3',
    records,
    warnings,
    info: {
      entries: data.entries.length,
      buckets: records.length,
      cacheReadAt: latestSummary?.readAt ?? null,
      cacheUntilDay: latestSummary?.untilDay ?? null,
      cacheSinceDay: latestSummary?.sinceDay ?? null,
      cacheTimeZone: latestSummary?.timeZone ?? null,
    },
  };
}
