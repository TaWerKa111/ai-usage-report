import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';

import {
  isPlainObject,
  nonEmptyString,
  nonNegative,
  toEpochMs,
  toId,
} from '../utils.mjs';

export const OPENCODE_MESSAGES_SQL = `
SELECT session_id, time_created, data
FROM message
WHERE CASE WHEN json_valid(data) = 1 THEN
  json_extract(data, '$.role') = 'assistant'
  AND json_extract(data, '$.tokens') IS NOT NULL
END
ORDER BY time_created ASC
`.trim();

let nodeSqlitePromise = null;

/**
 * Load node:sqlite while suppressing only Node's one-time ExperimentalWarning
 * for SQLite (printed on Node 22.x, quiet from Node 24.15+). The filter is
 * installed just around the dynamic import because the warning is emitted at
 * module evaluation time, and every other warning is forwarded unchanged.
 */
function loadNodeSqliteModule() {
  if (nodeSqlitePromise) return nodeSqlitePromise;

  const originalEmitWarning = process.emitWarning;
  process.emitWarning = function emitWarningWithoutSqliteExperimental(warning, ...args) {
    const type = typeof args[0] === 'string' ? args[0] : args[0]?.type;
    const name = warning instanceof Error ? warning.name : type;
    const message = warning instanceof Error ? warning.message : String(warning);
    if (name === 'ExperimentalWarning' && /SQLite/i.test(message)) return undefined;
    return originalEmitWarning.call(process, warning, ...args);
  };

  nodeSqlitePromise = import('node:sqlite')
    .catch((error) => {
      // Do not cache a failed import: the fallback may still make the run
      // succeed, and a later call should get the same clear failure again.
      nodeSqlitePromise = null;
      throw error;
    })
    .finally(() => {
      process.emitWarning = originalEmitWarning;
    });
  return nodeSqlitePromise;
}

/** Read rows through Node's built-in SQLite module in strict read-only mode. */
export async function queryViaNodeSqlite(dbPath, sql) {
  const { DatabaseSync } = await loadNodeSqliteModule();
  let db = null;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    const statement = db.prepare(sql);
    return statement.all();
  } finally {
    if (db) {
      try {
        db.close();
      } catch {
        // Closing a read-only handle is best-effort cleanup.
      }
    }
  }
}

/** Read rows through the sqlite3 CLI in `-readonly -json` mode. */
export function queryViaSqliteCli(dbPath, sql) {
  const stdout = execFileSync('sqlite3', ['-init', '/dev/null', '-readonly', '-json', dbPath, sql], {
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const trimmed = stdout.trim();
  if (!trimmed) return [];
  const parsed = JSON.parse(trimmed);
  if (!Array.isArray(parsed)) throw new Error('sqlite3 -json did not return an array');
  return parsed;
}

/**
 * Query OpenCode rows with node:sqlite, transparently falling back to the
 * sqlite3 CLI when node:sqlite is unavailable or fails to open/query the DB.
 *
 * @returns {Promise<{ rows: object[], backend: 'node:sqlite' | 'sqlite3' }>}
 */
export async function queryOpenCodeRows(
  dbPath,
  { nodeQuery = queryViaNodeSqlite, cliQuery = queryViaSqliteCli } = {}
) {
  let nodeError;
  try {
    const rows = await nodeQuery(dbPath, OPENCODE_MESSAGES_SQL);
    if (!Array.isArray(rows)) throw new TypeError('node:sqlite query did not return an array of rows');
    return { rows, backend: 'node:sqlite' };
  } catch (error) {
    nodeError = error;
  }

  try {
    const rows = await cliQuery(dbPath, OPENCODE_MESSAGES_SQL);
    if (!Array.isArray(rows)) throw new TypeError('sqlite3 query did not return an array of rows');
    return { rows, backend: 'sqlite3' };
  } catch (cliError) {
    const nodeMessage = nodeError instanceof Error ? nodeError.message : String(nodeError);
    const cliMessage = cliError instanceof Error ? cliError.message : String(cliError);
    throw new Error(
      `Cannot read OpenCode database "${dbPath}" (node:sqlite: ${nodeMessage}; sqlite3 fallback: ${cliMessage})`
    );
  }
}

function modelFromData(data) {
  const direct = nonEmptyString(data.modelID) ?? nonEmptyString(data.modelId);
  if (direct) return direct;
  if (typeof data.model === 'string') return nonEmptyString(data.model);
  if (isPlainObject(data.model)) {
    return nonEmptyString(data.model.modelID) ?? nonEmptyString(data.model.id);
  }
  return null;
}

function providerFromData(data) {
  const direct =
    nonEmptyString(data.providerID) ??
    nonEmptyString(data.providerId) ??
    nonEmptyString(data.provider);
  if (direct) return direct;
  if (isPlainObject(data.model)) {
    const nested = nonEmptyString(data.model.providerID) ?? nonEmptyString(data.model.providerId);
    if (nested) return nested;
  }
  return 'opencode';
}

/**
 * Parse an OpenCode SQLite database.
 *
 * The database is opened read-only. Only assistant rows with non-null token
 * data are selected, and from their JSON data only token counts, cost, model,
 * and provider identifiers are read. Message parts and text are never queried
 * or decoded.
 *
 * @param {string} dbPath Path to opencode.db.
 */
export async function loadOpenCode(dbPath, options = {}) {
  if (!existsSync(dbPath)) {
    throw new Error(`OpenCode database not found: ${dbPath}`);
  }

  const { rows, backend } = await queryOpenCodeRows(dbPath, options);
  const records = [];

  let malformedRows = 0;
  let invalidTimestamps = 0;

  for (const row of rows) {
    if (!isPlainObject(row)) {
      malformedRows += 1;
      continue;
    }

    let data;
    try {
      data = typeof row.data === 'string' ? JSON.parse(row.data) : row.data;
    } catch {
      malformedRows += 1;
      continue;
    }
    if (!isPlainObject(data)) {
      malformedRows += 1;
      continue;
    }
    if (!isPlainObject(data.tokens)) continue;

    const tsMs = toEpochMs(row.time_created);
    if (tsMs === null) {
      invalidTimestamps += 1;
      continue;
    }
    const day = new Date(tsMs).toISOString().slice(0, 10);

    const tokens = data.tokens;
    const cache = isPlainObject(tokens.cache) ? tokens.cache : {};
    const totals = {
      uncachedInputTokens: nonNegative(tokens.input),
      cachedInputTokens: nonNegative(cache.read),
      cacheCreationTokens: nonNegative(cache.write),
      outputTokens: nonNegative(tokens.output),
      reasoningTokens: nonNegative(tokens.reasoning),
    };

    const rawCost = data.cost;
    const hasRecordedCost =
      rawCost !== null &&
      rawCost !== undefined &&
      rawCost !== '' &&
      Number.isFinite(Number(rawCost));
    const recordedCostUsd = hasRecordedCost ? Math.max(0, Number(rawCost)) : 0;

    records.push({
      source: 'opencode',
      day,
      provider: providerFromData(data),
      model: modelFromData(data) ?? 'unknown',
      totals,
      records: 1,
      sessions: null,
      sessionId: toId(row.session_id),
      hasRecordedCost,
      recordedCostUsd,
      cacheSavingsUsd: 0,
    });
  }

  const warnings = [];
  if (malformedRows > 0) warnings.push(`${malformedRows} malformed OpenCode message row(s) ignored`);
  if (invalidTimestamps > 0) warnings.push(`${invalidTimestamps} OpenCode row(s) without a valid timestamp ignored`);

  return {
    source: 'opencode',
    records,
    warnings,
    info: {
      filesScanned: 1,
      rowsReturned: rows.length,
      records: records.length,
      backend,
      malformedRows,
      invalidTimestamps,
    },
  };
}
