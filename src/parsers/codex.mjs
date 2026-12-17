import { readFileSync } from 'node:fs';

import { TOKEN_FIELDS } from '../constants.mjs';
import {
  emptyTotals,
  isPlainObject,
  nonEmptyString,
  nonNegative,
  toUtcDay,
  walkFiles,
} from '../utils.mjs';

/**
 * Normalize one Codex usage object into our five token fields.
 *
 * Codex input includes cache reads and writes. Output usually includes reasoning.
 * Normalize these counts into disjoint fields.
 */
function normalizeUsage(raw, includesReasoning) {
  if (!isPlainObject(raw)) return null;
  const input = nonNegative(raw.input_tokens);
  const cached = nonNegative(raw.cached_input_tokens);
  const cacheWrite = nonNegative(raw.cache_write_input_tokens ?? raw.cache_write_tokens);
  const output = nonNegative(raw.output_tokens);
  const reasoning = nonNegative(raw.reasoning_output_tokens);
  return {
    uncachedInputTokens: Math.max(0, input - cached - cacheWrite),
    cachedInputTokens: cached,
    cacheCreationTokens: cacheWrite,
    outputTokens: includesReasoning && output >= reasoning ? output - reasoning : output,
    reasoningTokens: reasoning,
  };
}

function hasTokens(usage) {
  return usage !== null && TOKEN_FIELDS.some((field) => usage[field] > 0);
}

function sameUsage(a, b) {
  return TOKEN_FIELDS.every((field) => a[field] === b[field]);
}

function isMonotonic(candidate, baseline) {
  return TOKEN_FIELDS.every((field) => candidate[field] >= baseline[field]);
}

function subtractUsage(candidate, baseline) {
  const delta = emptyTotals();
  for (const field of TOKEN_FIELDS) delta[field] = Math.max(0, candidate[field] - baseline[field]);
  return delta;
}

/** Prefer last_token_usage, falling back to a non-empty computed total delta. */
function preferUsage(last, fallback) {
  if (hasTokens(last)) return last;
  if (hasTokens(fallback)) return fallback;
  return null;
}

/**
 * Parse OpenAI Codex CLI session files under a sessions directory.
 *
 * The parser only parses JSONL records whose text mentions `session_meta`,
 * `turn_context`, or `token_count`. Message and reasoning payloads are never
 * inspected. Repeated cumulative `total_token_usage` snapshots are skipped so
 * replayed rate-limit events cannot double-count usage.
 *
 * @param {string} sessionsDir Directory containing `*.jsonl` session files.
 */
export function loadCodex(sessionsDir) {
  const files = walkFiles(sessionsDir, '.jsonl');
  const records = [];

  let malformedLines = 0;
  let invalidTimestamps = 0;
  let duplicateSnapshots = 0;
  let usageEvents = 0;

  for (const filePath of files) {
    let text;
    try {
      text = readFileSync(filePath, 'utf8');
    } catch (error) {
      throw new Error(`Cannot read Codex session file "${filePath}": ${error.message}`);
    }

    const fallbackSessionId = `file:${filePath}`;
    let sessionIdFromMeta = null;
    let providerFromMeta = null;
    let currentModel = null;
    let lastTotal = null;

    const fileRecords = [];

    const lines = text.split('\n');
    for (let index = 0; index < lines.length; index += 1) {
      let line = lines[index];
      if (index === 0) line = line.replace(/^\uFEFF/, '');
      if (!line || line === '\r') continue;

      // Privacy and speed: skip every record that is not one of the three
      // metadata record kinds before JSON.parse is ever called.
      if (
        !line.includes('"session_meta"') &&
        !line.includes('"turn_context"') &&
        !line.includes('"token_count"')
      ) {
        continue;
      }

      let entry;
      try {
        entry = JSON.parse(line);
      } catch {
        malformedLines += 1;
        continue;
      }
      if (!isPlainObject(entry)) continue;

      if (entry.type === 'session_meta') {
        const payload = isPlainObject(entry.payload) ? entry.payload : {};
        if (!sessionIdFromMeta) {
          sessionIdFromMeta = nonEmptyString(payload.id) ?? nonEmptyString(payload.session_id);
        }
        if (!providerFromMeta) providerFromMeta = nonEmptyString(payload.model_provider);
        continue;
      }

      if (entry.type === 'turn_context') {
        const payload = isPlainObject(entry.payload) ? entry.payload : {};
        const model = nonEmptyString(payload.model);
        if (model) currentModel = model;
        continue;
      }

      if (!isPlainObject(entry.payload)) continue;
      if (entry.type !== 'event_msg' || entry.payload.type !== 'token_count') continue;
      if (!isPlainObject(entry.payload.info)) continue;

      const info = entry.payload.info;
      const day = toUtcDay(entry.timestamp);
      if (!day) invalidTimestamps += 1;

      const includesReasoning = info.last_usage_includes_reasoning !== false;
      const last = normalizeUsage(info.last_token_usage, includesReasoning);
      const total = normalizeUsage(info.total_token_usage, includesReasoning);
      if (!last && !total) continue;

      let chosen = null;

      if (total && lastTotal) {
        if (sameUsage(total, lastTotal)) {
          // A repeated cumulative snapshot (for example a rate-limit refresh)
          // must not be counted again.
          duplicateSnapshots += 1;
          continue;
        }
        if (isMonotonic(total, lastTotal)) {
          chosen = preferUsage(last, subtractUsage(total, lastTotal));
          lastTotal = total;
        } else {
          // Counter reset (resumed/forked session): treat the new total as a
          // fresh baseline and prefer the per-event last_token_usage.
          chosen = preferUsage(last, total);
          lastTotal = total;
        }
      } else if (total) {
        chosen = preferUsage(last, total);
        lastTotal = total;
      } else {
        chosen = hasTokens(last) ? last : null;
        // The baseline can share its totals with an emitted record.
        const advancedTotal = emptyTotals();
        for (const field of TOKEN_FIELDS) {
          advancedTotal[field] = (lastTotal?.[field] ?? 0) + last[field];
        }
        lastTotal = advancedTotal;
      }

      if (!day || !chosen) continue;

      const eventModel = currentModel ?? nonEmptyString(entry.payload.model) ?? 'unknown';
      fileRecords.push({
        source: 'codex',
        day,
        provider: providerFromMeta,
        model: eventModel,
        totals: chosen,
        records: 1,
        sessions: null,
        sessionId: null,
        hasRecordedCost: false,
        recordedCostUsd: 0,
        cacheSavingsUsd: 0,
      });
      usageEvents += 1;
    }

    const finalSessionId = sessionIdFromMeta ?? fallbackSessionId;
    const finalProvider = providerFromMeta ?? 'openai';
    for (const record of fileRecords) {
      record.sessionId = finalSessionId;
      record.provider = record.provider ?? finalProvider;
      records.push(record);
    }
  }

  const warnings = [];
  if (malformedLines > 0) warnings.push(`${malformedLines} malformed Codex JSONL line(s) ignored`);
  if (invalidTimestamps > 0) {
    warnings.push(`${invalidTimestamps} Codex token_count event(s) without a valid timestamp ignored`);
  }

  return {
    source: 'codex',
    records,
    warnings,
    info: {
      filesScanned: files.length,
      usageEvents,
      duplicateSnapshots,
      malformedLines,
      invalidTimestamps,
    },
  };
}
