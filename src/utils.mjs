import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { TOKEN_FIELDS } from './constants.mjs';

export const DAY_MS = 86_400_000;

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** True for a non-null, non-array object. */
export function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Return true when `value` is a real calendar day in strict YYYY-MM-DD form. */
export function isValidDay(value) {
  if (typeof value !== 'string' || !DAY_RE.test(value)) return false;
  const ms = Date.parse(`${value}T00:00:00.000Z`);
  if (Number.isNaN(ms)) return false;
  return new Date(ms).toISOString().slice(0, 10) === value;
}

/** Add UTC days, returning null if the result is outside YYYY-MM-DD. */
export function addDays(day, delta) {
  const date = new Date(Date.parse(`${day}T00:00:00.000Z`) + delta * DAY_MS);
  if (Number.isNaN(date.getTime()) || date.getUTCFullYear() < 0 || date.getUTCFullYear() > 9999) {
    return null;
  }
  return date.toISOString().slice(0, 10);
}

/** Inclusive number of calendar days between two valid YYYY-MM-DD strings. */
export function inclusiveDays(since, until) {
  return Math.round((Date.parse(`${until}T00:00:00.000Z`) - Date.parse(`${since}T00:00:00.000Z`)) / DAY_MS) + 1;
}

/** Today's UTC calendar day. */
export function utcToday(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

/**
 * Convert an ISO timestamp, Unix-millisecond value, or Unix-second value into
 * epoch milliseconds. Returns null when the value cannot be interpreted.
 * Numeric values with an absolute value below 1e12 are treated as seconds.
 */
export function toEpochMs(value) {
  let ms;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    ms = Math.abs(value) < 1e12 ? value * 1000 : value;
  } else if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
      const numeric = Number(trimmed);
      if (!Number.isFinite(numeric)) return null;
      ms = Math.abs(numeric) < 1e12 ? numeric * 1000 : numeric;
    } else {
      ms = Date.parse(trimmed);
    }
  } else {
    return null;
  }
  if (!Number.isFinite(ms)) return null;
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return null;
  return ms;
}

/** Convert a timestamp into its UTC calendar day (YYYY-MM-DD), or null. */
export function toUtcDay(value) {
  const ms = toEpochMs(value);
  if (ms === null) return null;
  return new Date(ms).toISOString().slice(0, 10);
}

/** Coerce a value to a finite non-negative number. */
export function nonNegative(value, fallback = 0) {
  if (value === null || value === undefined || value === '') return fallback;
  const numeric = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  return Math.max(0, numeric);
}

/** Return a trimmed non-empty string, or null. */
export function nonEmptyString(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

/** Return an identifier as a non-empty string, or null. */
export function toId(value) {
  if (typeof value === 'string') return nonEmptyString(value);
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
}

/** Round a number for stable JSON output; non-finite values become 0. */
export function roundTo(value, digits = 4) {
  if (!Number.isFinite(value)) return 0;
  const factor = 10 ** digits;
  const rounded = Math.round((value + Number.EPSILON) * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function roundUsd(value) {
  return roundTo(value, 10);
}

export function emptyTotals() {
  return Object.fromEntries(TOKEN_FIELDS.map((field) => [field, 0]));
}

/** Copy token fields from a raw object, coercing invalid values to 0. */
export function coerceTotals(raw) {
  const totals = emptyTotals();
  if (!raw || typeof raw !== 'object') return totals;
  for (const field of TOKEN_FIELDS) totals[field] = nonNegative(raw[field]);
  return totals;
}

export function tokensOf(totals) {
  return TOKEN_FIELDS.reduce((sum, field) => sum + (totals?.[field] ?? 0), 0);
}

export function inputTotalOf(totals) {
  return (
    (totals?.uncachedInputTokens ?? 0) +
    (totals?.cachedInputTokens ?? 0) +
    (totals?.cacheCreationTokens ?? 0)
  );
}

export function cacheHitPctOf(totals) {
  const inputTotal = inputTotalOf(totals);
  return inputTotal > 0 ? ((totals?.cachedInputTokens ?? 0) / inputTotal) * 100 : 0;
}

/** Deterministic, locale-independent string comparator. */
export function compareStrings(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Recursively collect files ending in `extension` below `rootDir`.
 * Results are sorted by full path. Symlinks are ignored to avoid cycles.
 */
export function walkFiles(rootDir, extension) {
  const rootStat = statSync(rootDir);
  if (!rootStat.isDirectory()) {
    throw new Error(`not a directory: ${rootDir}`);
  }

  const files = [];
  const visit = (dir) => {
    const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
      compareStrings(a.name, b.name)
    );
    for (const entry of entries) {
      const fullPath = join(dir, entry.name);
      if (entry.isDirectory()) {
        visit(fullPath);
      } else if (entry.isFile() && entry.name.endsWith(extension)) {
        files.push(fullPath);
      }
    }
  };

  visit(rootDir);
  files.sort(compareStrings);
  return files;
}
