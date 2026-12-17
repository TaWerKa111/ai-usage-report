import { readFileSync } from 'node:fs';

import {
  isPlainObject,
  nonEmptyString,
  nonNegative,
  toEpochMs,
  walkFiles,
} from '../utils.mjs';

function preferredSnapshot(candidate, previous) {
  if (candidate.outputTokens !== previous.outputTokens) {
    return candidate.outputTokens > previous.outputTokens ? candidate : previous;
  }
  if (candidate.tsMs !== previous.tsMs) {
    return candidate.tsMs > previous.tsMs ? candidate : previous;
  }
  return candidate.order > previous.order ? candidate : previous;
}

/**
 * Parse Claude Code project transcripts.
 *
 * Only JSONL lines containing `"usage"` are parsed. For each line the parser
 * reads `message.usage`, model identifiers, request/message ids, session id,
 * and timestamp. Message content is never read or emitted.
 *
 * Streaming updates for the same message id or requestId are deduplicated:
 * the candidate with the highest output_tokens wins; ties go to the latest
 * timestamp, then to the later line in the file. The earliest day is retained.
 *
 * @param {string} projectsDir Directory containing Claude Code `*.jsonl` files.
 */
export function loadClaude(projectsDir) {
  const files = walkFiles(projectsDir, '.jsonl');
  const groups = new Set();
  const keyAliases = new Map();

  let malformedLines = 0;
  let invalidTimestamps = 0;
  let duplicateUpdates = 0;
  let usageLines = 0;
  let order = 0;

  for (const filePath of files) {
    let text;
    try {
      text = readFileSync(filePath, 'utf8');
    } catch (error) {
      throw new Error(`Cannot read Claude Code session file "${filePath}": ${error.message}`);
    }

    const fallbackSessionId = `file:${filePath}`;
    const lines = text.split('\n');
    for (let index = 0; index < lines.length; index += 1) {
      let line = lines[index];
      if (index === 0) line = line.replace(/^\uFEFF/, '');
      if (!line || line === '\r') continue;

      // Privacy and speed: ignore records without any usage field before
      // JSON.parse is called. User/assistant text lines are skipped here.
      if (!line.includes('"usage"')) continue;

      let entry;
      try {
        entry = JSON.parse(line);
      } catch {
        malformedLines += 1;
        continue;
      }
      if (!isPlainObject(entry)) continue;

      const message = isPlainObject(entry.message) ? entry.message : null;
      const usage = message && isPlainObject(message.usage) ? message.usage : null;
      if (!usage) continue;

      usageLines += 1;
      const tsMs = toEpochMs(entry.timestamp);
      if (tsMs === null) {
        invalidTimestamps += 1;
        continue;
      }
      const day = new Date(tsMs).toISOString().slice(0, 10);

      const model = nonEmptyString(message.model) ?? nonEmptyString(entry.model) ?? 'unknown';
      const provider =
        nonEmptyString(message.provider) ?? nonEmptyString(entry.provider) ?? 'anthropic';
      const sessionId =
        nonEmptyString(entry.sessionId) ??
        nonEmptyString(entry.session_id) ??
        fallbackSessionId;

      const totals = {
        uncachedInputTokens: nonNegative(usage.input_tokens),
        cachedInputTokens: nonNegative(usage.cache_read_input_tokens),
        cacheCreationTokens: nonNegative(usage.cache_creation_input_tokens),
        outputTokens: nonNegative(usage.output_tokens),
        reasoningTokens: nonNegative(usage.reasoning_tokens),
      };

      const messageId = nonEmptyString(message.id);
      const requestId =
        nonEmptyString(entry.requestId) ??
        nonEmptyString(entry.request_id) ??
        nonEmptyString(message.requestId);
      const messageKey = messageId ? `id:${messageId}` : null;
      const requestKey = requestId ? `req:${requestId}` : null;
      order += 1;
      const candidate = {
        tsMs,
        order,
        outputTokens: totals.outputTokens,
        record: {
          source: 'claude',
          provider,
          model,
          totals,
          records: 1,
          sessions: null,
          sessionId,
          hasRecordedCost: false,
          recordedCostUsd: 0,
          cacheSavingsUsd: 0,
        },
      };

      const aliases = [messageKey, requestKey].filter(Boolean);
      const linkedGroups = new Set(aliases.map((key) => keyAliases.get(key)).filter(Boolean));
      const group = { aliases: new Set(aliases), best: candidate, day };

      for (const previous of linkedGroups) {
        group.best = preferredSnapshot(group.best, previous.best);
        if (previous.day < group.day) group.day = previous.day;
        for (const key of previous.aliases) group.aliases.add(key);
        groups.delete(previous);
        duplicateUpdates += 1;
      }
      for (const key of group.aliases) keyAliases.set(key, group);
      groups.add(group);
    }
  }

  const records = [...groups]
    .sort((a, b) => a.best.tsMs - b.best.tsMs || a.best.order - b.best.order)
    .map(({ best, day }) => ({ ...best.record, day }));

  const warnings = [];
  if (malformedLines > 0) warnings.push(`${malformedLines} malformed Claude Code JSONL line(s) ignored`);
  if (invalidTimestamps > 0) {
    warnings.push(`${invalidTimestamps} Claude Code usage record(s) without a valid timestamp ignored`);
  }

  return {
    source: 'claude',
    records,
    warnings,
    info: {
      filesScanned: files.length,
      usageLines,
      uniqueUsageRecords: records.length,
      duplicateUpdates,
      malformedLines,
      invalidTimestamps,
    },
  };
}
