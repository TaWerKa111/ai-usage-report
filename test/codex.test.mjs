import assert from 'node:assert/strict';
import { test } from 'node:test';

import { loadCodex } from '../src/parsers/codex.mjs';
import { tempDir, writeFixture, writeJsonl } from './helpers.mjs';

function sessionMeta(id, provider = 'openai', extra = {}) {
  return {
    timestamp: '2026-02-11T00:00:00.000Z',
    type: 'session_meta',
    payload: { id, ...(provider ? { model_provider: provider } : {}), ...extra },
  };
}

function turnContext(model) {
  return {
    timestamp: '2026-02-11T00:00:01.000Z',
    type: 'turn_context',
    payload: { model },
  };
}

function tokenCount(timestamp, last, total) {
  const info = {};
  if (last !== undefined) info.last_token_usage = last;
  if (total !== undefined) info.total_token_usage = total;
  return {
    timestamp,
    type: 'event_msg',
    payload: { type: 'token_count', info },
  };
}

const usage = (input, cached, output, reasoning = 0, cacheWrite = 0) => ({
  input_tokens: input,
  cached_input_tokens: cached,
  cache_write_input_tokens: cacheWrite,
  output_tokens: output,
  reasoning_output_tokens: reasoning,
});

function sumTotals(records) {
  return records.reduce(
    (acc, record) => {
      for (const [key, value] of Object.entries(record.totals)) acc[key] += value;
      return acc;
    },
    {
      uncachedInputTokens: 0,
      cachedInputTokens: 0,
      cacheCreationTokens: 0,
      outputTokens: 0,
      reasoningTokens: 0,
    }
  );
}

test('Codex parser accumulates last_token_usage, tracks model switches, and skips duplicate snapshots', (t) => {
  const dir = tempDir(t);
  const sessionsDir = `${dir}/sessions`;
  const first = usage(100, 20, 10, 4, 5);
  const second = usage(200, 150, 30, 10, 0);
  const third = usage(50, 0, 5, 0, 0);

  const total1 = usage(100, 20, 10, 4, 5);
  const total2 = usage(300, 170, 40, 14, 5);
  const total3 = usage(350, 170, 45, 14, 5);

  writeJsonl(sessionsDir, '2026/02/rollout-a.jsonl', [
    sessionMeta('sess-A', 'openai', { session_id: 'sess-A' }),
    {
      timestamp: '2026-02-11T00:00:02.000Z',
      type: 'response_item',
      payload: { type: 'message', role: 'user', content: 'PRIVATE_PROMPT_SENTINEL_123' },
    },
    turnContext('gpt-5'),
    // Offset timestamp: 23:30 on Feb 10 in UTC-5 is Feb 11 in UTC.
    tokenCount('2026-02-10T23:30:00.000-05:00', first, total1),
    tokenCount('2026-02-11T00:05:00.000Z', first, total1), // repeated cumulative snapshot
    tokenCount('2026-02-11T01:00:00.000Z', second, total2),
    tokenCount('2026-02-11T01:05:00.000Z', second, total2), // repeated cumulative snapshot
    turnContext('gpt-5-mini'),
    tokenCount('2026-02-11T02:00:00.000Z', third, total3),
    // Same cumulative snapshot with a different last usage must still be ignored.
    tokenCount('2026-02-11T02:05:00.000Z', usage(999, 0, 999), total3),
  ]);

  const result = loadCodex(sessionsDir);
  assert.equal(result.source, 'codex');
  assert.equal(result.records.length, 3);
  assert.deepEqual(
    result.records.map((record) => record.model),
    ['gpt-5', 'gpt-5', 'gpt-5-mini']
  );
  assert.ok(result.records.every((record) => record.day === '2026-02-11'));
  assert.ok(result.records.every((record) => record.provider === 'openai'));
  assert.ok(result.records.every((record) => record.sessionId === 'sess-A'));
  assert.ok(result.records.every((record) => record.records === 1));
  assert.ok(result.records.every((record) => record.hasRecordedCost === false));

  assert.deepEqual(
    result.records.map((record) => record.totals),
    [
      {
        uncachedInputTokens: 75,
        cachedInputTokens: 20,
        cacheCreationTokens: 5,
        outputTokens: 6,
        reasoningTokens: 4,
      },
      {
        uncachedInputTokens: 50,
        cachedInputTokens: 150,
        cacheCreationTokens: 0,
        outputTokens: 20,
        reasoningTokens: 10,
      },
      {
        uncachedInputTokens: 50,
        cachedInputTokens: 0,
        cacheCreationTokens: 0,
        outputTokens: 5,
        reasoningTokens: 0,
      },
    ]
  );
  assert.deepEqual(sumTotals(result.records), {
    uncachedInputTokens: 175,
    cachedInputTokens: 170,
    cacheCreationTokens: 5,
    outputTokens: 31,
    reasoningTokens: 14,
  });
  assert.deepEqual(result.info, {
    filesScanned: 1,
    usageEvents: 3,
    duplicateSnapshots: 3,
    malformedLines: 0,
    invalidTimestamps: 0,
  });
  assert.deepEqual(result.warnings, []);
  assert.equal(JSON.stringify(result).includes('PRIVATE_PROMPT_SENTINEL_123'), false);
});

test('Codex parser computes deltas from total_token_usage and handles resets and zero last usage', (t) => {
  const dir = tempDir(t);
  const sessionsDir = `${dir}/sessions`;
  const sessionIdOnly = {
    timestamp: '2026-02-12T00:00:00.000Z',
    type: 'session_meta',
    payload: { session_id: 'sess-B', model_provider: 'custom-provider' },
  };

  writeJsonl(sessionsDir, 'rollout-b.jsonl', [
    sessionIdOnly,
    turnContext('model-x'),
    tokenCount('2026-02-12T00:01:00.000Z', undefined, usage(100, 40, 10, 0)),
    tokenCount('2026-02-12T00:02:00.000Z', undefined, usage(250, 100, 30, 5)),
    tokenCount('2026-02-12T00:03:00.000Z', undefined, usage(20, 0, 5, 0)), // reset
    tokenCount('2026-02-12T00:04:00.000Z', undefined, usage(20, 0, 5, 0)), // repeated reset snapshot
    tokenCount('2026-02-12T00:05:00.000Z', {}, usage(30, 0, 5, 0)), // zero last => use 10-token delta
  ]);

  const result = loadCodex(sessionsDir);
  assert.equal(result.records.length, 4);
  assert.ok(result.records.every((record) => record.sessionId === 'sess-B'));
  assert.ok(result.records.every((record) => record.provider === 'custom-provider'));
  assert.ok(result.records.every((record) => record.model === 'model-x'));
  assert.deepEqual(sumTotals(result.records), {
    uncachedInputTokens: 180,
    cachedInputTokens: 100,
    cacheCreationTokens: 0,
    outputTokens: 30,
    reasoningTokens: 5,
  });
  assert.deepEqual(
    result.records.map((record) => record.totals),
    [
      { uncachedInputTokens: 60, cachedInputTokens: 40, cacheCreationTokens: 0, outputTokens: 10, reasoningTokens: 0 },
      { uncachedInputTokens: 90, cachedInputTokens: 60, cacheCreationTokens: 0, outputTokens: 15, reasoningTokens: 5 },
      { uncachedInputTokens: 20, cachedInputTokens: 0, cacheCreationTokens: 0, outputTokens: 5, reasoningTokens: 0 },
      { uncachedInputTokens: 10, cachedInputTokens: 0, cacheCreationTokens: 0, outputTokens: 0, reasoningTokens: 0 },
    ]
  );
  assert.equal(result.info.duplicateSnapshots, 1);
});

test('Codex parser ignores unrelated records, reports malformed and untimed events, and fills defaults', (t) => {
  const dir = tempDir(t);
  const sessionsDir = `${dir}/sessions`;
  const last = usage(80, 60, 10, 2, 0);
  writeFixture(sessionsDir, 'notes.txt', 'not jsonl');
  writeJsonl(sessionsDir, '2026/02/rollout-c.jsonl', [
    sessionMeta('sess-C', null),
    {
      timestamp: '2026-02-13T00:00:02.000Z',
      type: 'response_item',
      payload: { type: 'message', role: 'user', content: 'PRIVATE_PROMPT_SENTINEL_456' },
    },
    tokenCount('2026-02-13T00:01:00.000Z', last, last),
    '{"timestamp":"2026-02-13T00:02:00Z","type":"event_msg","payload":{"type":"token_count"', // malformed
    tokenCount('not-a-timestamp', last, usage(160, 120, 20, 4, 0)),
    tokenCount(undefined, last, usage(160, 120, 20, 4, 0)),
    { timestamp: '2026-02-13T00:03:00.000Z', type: 'event_msg', payload: { type: 'token_count', info: null } },
  ]);

  const result = loadCodex(sessionsDir);
  assert.equal(result.records.length, 1);
  const [record] = result.records;
  assert.equal(record.sessionId, 'sess-C');
  assert.equal(record.provider, 'openai');
  assert.equal(record.model, 'unknown');
  assert.equal(record.day, '2026-02-13');
  assert.deepEqual(record.totals, {
    uncachedInputTokens: 20,
    cachedInputTokens: 60,
    cacheCreationTokens: 0,
    outputTokens: 8,
    reasoningTokens: 2,
  });
  assert.deepEqual(result.warnings, [
    '1 malformed Codex JSONL line(s) ignored',
    '2 Codex token_count event(s) without a valid timestamp ignored',
  ]);
  assert.equal(result.info.filesScanned, 1);
  assert.equal(result.info.malformedLines, 1);
  assert.equal(result.info.invalidTimestamps, 2);
  assert.equal(JSON.stringify(result).includes('PRIVATE_PROMPT_SENTINEL_456'), false);
});

test('Codex parser recurses into nested directories and returns empty results for an empty directory', (t) => {
  const dir = tempDir(t);
  const sessionsDir = `${dir}/sessions`;
  const totals = usage(10, 0, 5, 0);

  writeJsonl(sessionsDir, 'a/b/c/nested.jsonl', [
    sessionMeta('nested-session'),
    turnContext('gpt-4.1'),
    tokenCount('2026-02-14T10:00:00Z', totals, totals),
  ]);
  writeJsonl(sessionsDir, 'a/other.jsonl', [
    sessionMeta('other-session'),
    turnContext('gpt-4.1'),
    tokenCount('2026-02-14T11:00:00Z', totals, totals),
  ]);

  const result = loadCodex(sessionsDir);
  assert.equal(result.records.length, 2);
  assert.deepEqual(result.records.map((record) => record.sessionId).sort(), ['nested-session', 'other-session']);
  assert.equal(result.info.filesScanned, 2);

  const emptyDir = `${dir}/empty-sessions`;
  writeFixture(dir, 'empty-sessions/.keep', '');
  const empty = loadCodex(emptyDir);
  assert.deepEqual(empty.records, []);
  assert.equal(empty.info.filesScanned, 0);
  assert.throws(() => loadCodex(`${dir}/does-not-exist`), /ENOENT|no such file/i);
});

test('Codex parser advances the cumulative baseline for standalone and untimed events', (t) => {
  const dir = tempDir(t);
  writeJsonl(dir, 'mixed.jsonl', [
    tokenCount('2026-02-10T23:58:00Z', undefined, usage(100, 20, 10, 2, 5)),
    tokenCount('2026-02-10T23:59:00Z', usage(50, 10, 10, 3, 2)),
    tokenCount(undefined, undefined, usage(200, 40, 30, 8, 10)),
    tokenCount('2026-02-11T00:00:00Z', undefined, usage(230, 45, 40, 12, 11)),
  ]);

  const result = loadCodex(dir);
  assert.equal(result.info.invalidTimestamps, 1);
  assert.deepEqual(
    result.records.map(({ day, totals }) => [day, totals.uncachedInputTokens, totals.outputTokens]),
    [['2026-02-10', 75, 8], ['2026-02-10', 38, 7], ['2026-02-11', 24, 6]]
  );
  assert.equal(result.records[2].totals.reasoningTokens, 4);
  assert.equal(result.records[2].totals.cacheCreationTokens, 1);
});

test('Codex parser deducts last-only usage from a later dated snapshot', (t) => {
  const dir = tempDir(t);
  writeJsonl(dir, 'mixed.jsonl', [
    tokenCount('2026-02-10T23:58:00Z', undefined, usage(100, 0, 10)),
    tokenCount('2026-02-10T23:59:00Z', usage(50, 0, 5)),
    tokenCount('2026-02-11T00:00:00Z', undefined, usage(170, 0, 17)),
  ]);

  const { records } = loadCodex(dir);
  assert.deepEqual(records.map(({ totals }) => totals.uncachedInputTokens), [100, 50, 20]);
});

test('Codex parser preserves output when reasoning is reported separately', (t) => {
  const dir = tempDir(t);
  const event = tokenCount('2026-02-10T23:59:00Z', usage(100, 20, 10, 4, 5));
  event.payload.info.last_usage_includes_reasoning = false;
  writeJsonl(dir, 'reasoning.jsonl', [event]);

  const { records } = loadCodex(dir);
  assert.deepEqual(records[0].totals, {
    uncachedInputTokens: 75,
    cachedInputTokens: 20,
    cacheCreationTokens: 5,
    outputTokens: 10,
    reasoningTokens: 4,
  });
});
