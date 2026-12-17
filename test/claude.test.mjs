import assert from 'node:assert/strict';
import { test } from 'node:test';

import { loadClaude } from '../src/parsers/claude.mjs';
import { tempDir, writeFixture, writeJsonl } from './helpers.mjs';

function usage(input, cacheRead = 0, cacheCreation = 0, output = 0) {
  return {
    input_tokens: input,
    cache_read_input_tokens: cacheRead,
    cache_creation_input_tokens: cacheCreation,
    output_tokens: output,
  };
}

function assistantLine({
  timestamp,
  sessionId = 'session-1',
  model,
  messageId,
  requestId,
  usage: usageValue,
}) {
  const entry = {
    timestamp,
    sessionId,
    type: 'assistant',
    message: {
      role: 'assistant',
      ...(model !== undefined ? { model } : {}),
      ...(messageId !== undefined ? { id: messageId } : {}),
      usage: usageValue,
      content: [{ type: 'text', text: 'PRIVATE_PROMPT_SENTINEL_CLAUDE' }],
    },
  };
  if (requestId !== undefined) entry.requestId = requestId;
  return entry;
}

test('Claude parser deduplicates streaming updates by message.id/requestId and keeps highest output then latest', (t) => {
  const dir = tempDir(t);
  const projectsDir = `${dir}/projects`;

  writeFixture(projectsDir, 'notes.txt', 'ignored');
  writeJsonl(projectsDir, 'project-a/session-1.jsonl', [
    {
      timestamp: '2026-02-10T09:59:00.000Z',
      sessionId: 'session-1',
      type: 'user',
      message: { role: 'user', content: 'PRIVATE_PROMPT_SENTINEL_CLAUDE' },
    },
    assistantLine({
      timestamp: '2026-02-10T10:00:00.000Z',
      model: 'claude-sonnet-4-5',
      messageId: 'msg_1',
      requestId: 'req_1',
      usage: usage(100, 50, 20, 10),
    }),
    assistantLine({
      timestamp: '2026-02-10T10:00:05.000Z',
      model: 'claude-sonnet-4-5',
      messageId: 'msg_1',
      requestId: 'req_1',
      usage: usage(100, 50, 20, 40),
    }),
    // Lower output_tokens arriving later must not replace the higher snapshot.
    assistantLine({
      timestamp: '2026-02-10T10:00:06.000Z',
      model: 'claude-sonnet-4-5',
      messageId: 'msg_1',
      requestId: 'req_1',
      usage: usage(100, 50, 20, 30),
    }),
    // Equal output_tokens: the later timestamp wins.
    assistantLine({
      timestamp: '2026-02-10T10:00:10.000Z',
      model: 'claude-sonnet-4-5',
      messageId: 'msg_1',
      requestId: 'req_1',
      usage: usage(110, 60, 30, 40),
    }),
    // No message.id, so requestId is the dedup key.
    assistantLine({
      timestamp: '2026-02-10T11:00:00.000Z',
      model: undefined,
      requestId: 'req_2',
      usage: usage(5, 0, 0, 2),
    }),
    {
      timestamp: '2026-02-10T11:00:05.000Z',
      sessionId: 'session-1',
      type: 'assistant',
      requestId: 'req_2',
      model: 'claude-3-5-haiku-20241022',
      message: { role: 'assistant', usage: usage(5, 0, 0, 9) },
    },
    // Neither id: every line is kept as a distinct record.
    {
      timestamp: '2026-02-10T12:00:00.000Z',
      sessionId: 'session-1',
      type: 'assistant',
      model: 'claude-3-5-haiku-20241022',
      message: { role: 'assistant', usage: usage(7, 1, 2, 1) },
    },
    // First line has both ids; a later streaming update has only requestId.
    assistantLine({
      timestamp: '2026-02-10T13:00:00.000Z',
      model: 'claude-3-5-haiku-20241022',
      messageId: 'msg_mixed',
      requestId: 'req_mixed',
      usage: usage(10, 0, 0, 5),
    }),
    {
      timestamp: '2026-02-10T13:00:05.000Z',
      sessionId: 'session-1',
      type: 'assistant',
      requestId: 'req_mixed',
      model: 'claude-3-5-haiku-20241022',
      message: { role: 'assistant', usage: usage(10, 0, 0, 12) },
    },
    '{"timestamp":"2026-02-10T12:01:00Z","message":{"usage":', // malformed JSON line
    {
      timestamp: 'not-a-timestamp',
      sessionId: 'session-1',
      type: 'assistant',
      message: { id: 'msg_bad_time', model: 'claude-sonnet-4-5', usage: usage(1, 0, 0, 1) },
    },
  ]);

  writeJsonl(projectsDir, 'project-b/nested/session-2.jsonl', [
    // Same message id in another file: lower output must not replace the winner.
    assistantLine({
      timestamp: '2026-02-10T10:00:20.000Z',
      sessionId: 'duplicate-session',
      model: 'claude-sonnet-4-5',
      messageId: 'msg_1',
      requestId: 'req_1',
      usage: usage(999, 999, 999, 5),
    }),
    assistantLine({
      timestamp: '2026-02-10T23:30:00.000-05:00', // 2026-02-11 in UTC
      sessionId: 'session-2',
      model: 'claude-opus-4-5',
      messageId: 'msg_2',
      usage: usage(1000, 2000, 300, 500),
    }),
  ]);

  const result = loadClaude(projectsDir);
  assert.equal(result.source, 'claude');
  assert.equal(result.records.length, 5);

  const msg1 = result.records.find((record) => record.model === 'claude-sonnet-4-5');
  assert.ok(msg1);
  assert.equal(msg1.day, '2026-02-10');
  assert.equal(msg1.provider, 'anthropic');
  assert.equal(msg1.sessionId, 'session-1');
  assert.equal(msg1.hasRecordedCost, false);
  assert.deepEqual(msg1.totals, {
    uncachedInputTokens: 110,
    cachedInputTokens: 60,
    cacheCreationTokens: 30,
    outputTokens: 40,
    reasoningTokens: 0,
  });

  const haikuRecords = result.records.filter((record) => record.model === 'claude-3-5-haiku-20241022');
  assert.equal(haikuRecords.length, 3, 'req_2 and req_mixed are deduplicated; the id-less line is kept');
  assert.deepEqual(haikuRecords.map((record) => record.totals.outputTokens).sort((a, b) => a - b), [1, 9, 12]);
  assert.deepEqual(haikuRecords.find((record) => record.totals.outputTokens === 9).totals, {
    uncachedInputTokens: 5,
    cachedInputTokens: 0,
    cacheCreationTokens: 0,
    outputTokens: 9,
    reasoningTokens: 0,
  });
  assert.deepEqual(haikuRecords.find((record) => record.totals.outputTokens === 12).totals, {
    uncachedInputTokens: 10,
    cachedInputTokens: 0,
    cacheCreationTokens: 0,
    outputTokens: 12,
    reasoningTokens: 0,
  });

  const msg2 = result.records.find((record) => record.model === 'claude-opus-4-5');
  assert.ok(msg2);
  assert.equal(msg2.day, '2026-02-11');
  assert.equal(msg2.sessionId, 'session-2');
  assert.deepEqual(msg2.totals, {
    uncachedInputTokens: 1000,
    cachedInputTokens: 2000,
    cacheCreationTokens: 300,
    outputTokens: 500,
    reasoningTokens: 0,
  });

  assert.deepEqual(result.info, {
    filesScanned: 2,
    usageLines: 12,
    uniqueUsageRecords: 5,
    duplicateUpdates: 6,
    malformedLines: 1,
    invalidTimestamps: 1,
  });
  assert.deepEqual(result.warnings, [
    '1 malformed Claude Code JSONL line(s) ignored',
    '1 Claude Code usage record(s) without a valid timestamp ignored',
  ]);
  assert.equal(JSON.stringify(result).includes('PRIVATE_PROMPT_SENTINEL_CLAUDE'), false);
});

test('Claude parser falls back to session file path, handles empty directories, and validates input', (t) => {
  const dir = tempDir(t);
  const projectsDir = `${dir}/projects`;

  writeJsonl(projectsDir, 'empty-ish/only-user.jsonl', [
    { timestamp: '2026-02-10T00:00:00Z', message: { role: 'user', content: 'hello' } },
  ]);
  const noUsage = loadClaude(projectsDir);
  assert.deepEqual(noUsage.records, []);
  assert.equal(noUsage.info.filesScanned, 1);

  writeJsonl(projectsDir, 'deep/path/no-session-id.jsonl', [
    {
      timestamp: '2026-02-10T00:00:00Z',
      type: 'assistant',
      model: 'claude-sonnet-4-20250514',
      message: { id: 'solo', usage: usage(1, 2, 3, 4) },
    },
  ]);
  const withRecord = loadClaude(projectsDir);
  assert.equal(withRecord.records.length, 1);
  assert.equal(withRecord.records[0].sessionId, `file:${projectsDir}/deep/path/no-session-id.jsonl`);
  assert.equal(withRecord.records[0].provider, 'anthropic');

  const emptyDir = `${dir}/empty`;
  writeFixture(dir, 'empty/.keep', '');
  assert.deepEqual(loadClaude(emptyDir).records, []);
  assert.throws(() => loadClaude(`${dir}/missing`), /ENOENT|no such file/i);
});

test('Claude merges separate message and request aliases and keeps the earliest UTC day', (t) => {
  const dir = tempDir(t);
  writeJsonl(dir, 'stream.jsonl', [
    assistantLine({ timestamp: '2026-02-10T23:59:59Z', messageId: 'm1', usage: usage(20, 0, 0, 1) }),
    assistantLine({ timestamp: '2026-02-11T00:00:01Z', requestId: 'r1', usage: usage(20, 0, 0, 4) }),
    assistantLine({ timestamp: '2026-02-11T00:00:02Z', messageId: 'm1', requestId: 'r1', usage: usage(20, 0, 0, 3) }),
    assistantLine({ timestamp: '2026-02-11T00:00:03Z', requestId: 'r1', usage: usage(20, 0, 0, 2) }),
  ]);

  const result = loadClaude(dir);
  assert.equal(result.records.length, 1);
  assert.equal(result.records[0].day, '2026-02-10');
  assert.equal(result.records[0].totals.outputTokens, 4);
  assert.equal(result.info.duplicateUpdates, 3);
});
