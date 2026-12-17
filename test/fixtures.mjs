import { join } from 'node:path';

import { createOpenCodeDb, tempDir, writeJson, writeJsonl } from './helpers.mjs';

const ms = (iso) => Date.parse(iso);

const tokenTotals = (overrides = {}) => ({
  uncachedInputTokens: 0,
  cachedInputTokens: 0,
  cacheCreationTokens: 0,
  outputTokens: 0,
  reasoningTokens: 0,
  ...overrides,
});

const codexUsage = (input, cached, output, reasoning = 0, cacheWrite = 0) => ({
  input_tokens: input,
  cached_input_tokens: cached,
  cache_write_input_tokens: cacheWrite,
  output_tokens: output,
  reasoning_output_tokens: reasoning,
});

const codexTokenCount = (timestamp, last, total) => ({
  timestamp,
  type: 'event_msg',
  payload: { type: 'token_count', info: { last_token_usage: last, total_token_usage: total } },
});

/**
 * Build a complete synthetic store set for all four sources.
 *
 * Reporting window under test: 2026-02-10 .. 2026-02-11 (inclusive).
 * Expected grand totals: 11,610 tokens, $2.5123 recorded + $0.0300005 estimated,
 * 8 sessions, 14 records, 2 unpriced records (1,000 tokens).
 */
export async function buildFullFixture(t) {
  const root = tempDir(t, 'ai-usage-report-e2e-');
  const t3Path = writeJson(root, 't3/usage-summary-cache-v1.json', {
    version: 1,
    contractVersion: 1,
    entries: [
      {
        key: 'synthetic-fixture',
        summary: {
          readAt: '2026-02-12T01:00:00.000Z',
          sinceDay: '2026-02-01',
          untilDay: '2026-02-12',
          timeZone: 'UTC',
          buckets: [
            {
              day: '2026-02-09',
              provider: 'codex',
              model: 'gpt-5',
              totals: tokenTotals({ uncachedInputTokens: 500, outputTokens: 500 }),
              costUsd: 5,
              cacheSavingsUsd: 1,
              costSource: 'modelPriced',
              sessions: 1,
              records: 1,
            },
            {
              day: '2026-02-10',
              provider: 'codex',
              model: 'gpt-5',
              totals: tokenTotals({
                uncachedInputTokens: 100,
                cachedInputTokens: 300,
                cacheCreationTokens: 0,
                outputTokens: 50,
                reasoningTokens: 10,
              }),
              costUsd: 2.5,
              cacheSavingsUsd: 1.25,
              costSource: 'modelPriced',
              sessions: 2,
              records: 4,
            },
            {
              day: '2026-02-11',
              provider: 'mystery',
              model: 'unpriced-local-model',
              totals: tokenTotals({ uncachedInputTokens: 1000 }),
              costUsd: 0,
              cacheSavingsUsd: 0,
              costSource: 'unpriced',
              sessions: 1,
              records: 2,
            },
            {
              day: '2026-02-11',
              provider: 't3-provider',
              model: 'claude-sonnet-4-5-20250929',
              totals: tokenTotals({ outputTokens: 1000 }),
              costUsd: 0,
              cacheSavingsUsd: 0,
              costSource: 'unpriced',
              sessions: 1,
              records: 1,
            },
            {
              day: '2026-02-12',
              provider: 'codex',
              model: 'gpt-5',
              totals: tokenTotals({ uncachedInputTokens: 9999, outputTokens: 1 }),
              costUsd: 99,
              cacheSavingsUsd: 10,
              costSource: 'modelPriced',
              sessions: 9,
              records: 9,
            },
          ],
        },
      },
    ],
  });

  const codexHome = join(root, 'codex');
  const sessionsDir = join(codexHome, 'sessions');
  const firstCodexLast = codexUsage(1100, 100, 200, 50);
  const firstCodexTotal = codexUsage(1100, 100, 200, 50);
  const secondCodexLast = codexUsage(500, 250, 100, 0);
  const secondCodexTotal = codexUsage(1600, 350, 300, 50);
  writeJsonl(sessionsDir, '2026/02/rollout-a.jsonl', [
    {
      timestamp: '2026-02-10T09:00:00.000Z',
      type: 'session_meta',
      payload: { id: 'codex-sess-a', session_id: 'codex-sess-a', model_provider: 'openai' },
    },
    {
      timestamp: '2026-02-10T09:00:01.000Z',
      type: 'response_item',
      payload: { type: 'message', role: 'user', content: 'PRIVATE_PROMPT_SENTINEL_CODEX' },
    },
    { timestamp: '2026-02-10T09:00:02.000Z', type: 'turn_context', payload: { model: 'gpt-4.1' } },
    codexTokenCount('2026-02-10T09:01:00.000Z', firstCodexLast, firstCodexTotal),
    codexTokenCount('2026-02-10T09:02:00.000Z', firstCodexLast, firstCodexTotal), // duplicate snapshot
    codexTokenCount('2026-02-11T09:01:00.000Z', secondCodexLast, secondCodexTotal),
  ]);
  const miniUsage = codexUsage(1000, 500, 100, 0);
  writeJsonl(sessionsDir, '2026/02/rollout-b.jsonl', [
    {
      timestamp: '2026-02-10T10:00:00.000Z',
      type: 'session_meta',
      payload: { id: 'codex-sess-b', model_provider: 'openai' },
    },
    { timestamp: '2026-02-10T10:00:01.000Z', type: 'turn_context', payload: { model: 'gpt-4o-mini' } },
    codexTokenCount('2026-02-10T10:01:00.000Z', miniUsage, miniUsage),
  ]);
  writeJsonl(sessionsDir, '2026/02/ignored.txt', [{ ignored: true }]);

  const claudeHome = join(root, 'claude');
  const projectsDir = join(claudeHome, 'projects');
  const claudeUsage = (input, cacheRead, cacheCreation, output) => ({
    input_tokens: input,
    cache_read_input_tokens: cacheRead,
    cache_creation_input_tokens: cacheCreation,
    output_tokens: output,
  });
  writeJsonl(projectsDir, 'project-a/session-claude.jsonl', [
    {
      timestamp: '2026-02-10T09:59:00.000Z',
      sessionId: 'claude-sess-a',
      type: 'user',
      message: { role: 'user', content: 'PRIVATE_PROMPT_SENTINEL_CLAUDE' },
    },
    {
      timestamp: '2026-02-10T10:00:00.000Z',
      sessionId: 'claude-sess-a',
      requestId: 'req_1',
      type: 'assistant',
      message: {
        role: 'assistant',
        id: 'msg_1',
        model: 'claude-3-5-sonnet-20241022',
        usage: claudeUsage(1000, 2000, 500, 100),
        content: [{ type: 'text', text: 'PRIVATE_PROMPT_SENTINEL_CLAUDE' }],
      },
    },
    {
      timestamp: '2026-02-10T10:00:05.000Z',
      sessionId: 'claude-sess-a',
      requestId: 'req_1',
      type: 'assistant',
      message: {
        role: 'assistant',
        id: 'msg_1',
        model: 'claude-3-5-sonnet-20241022',
        usage: claudeUsage(1000, 2000, 500, 250),
        content: [{ type: 'text', text: 'PRIVATE_PROMPT_SENTINEL_CLAUDE' }],
      },
    },
    {
      timestamp: '2026-02-10T10:00:06.000Z',
      sessionId: 'claude-sess-a',
      requestId: 'req_1',
      type: 'assistant',
      message: {
        role: 'assistant',
        id: 'msg_1',
        model: 'claude-3-5-sonnet-20241022',
        usage: claudeUsage(1000, 2000, 500, 100), // stale lower-output update
        content: [{ type: 'text', text: 'PRIVATE_PROMPT_SENTINEL_CLAUDE' }],
      },
    },
    {
      timestamp: '2026-02-11T09:00:00.000Z',
      sessionId: 'claude-sess-a',
      requestId: 'req_2',
      type: 'assistant',
      message: {
        role: 'assistant',
        id: 'msg_2',
        model: 'claude-3-5-haiku-20241022',
        usage: claudeUsage(400, 100, 0, 50),
        content: [{ type: 'text', text: 'PRIVATE_PROMPT_SENTINEL_CLAUDE' }],
      },
    },
  ]);
  writeJsonl(projectsDir, 'project-b/session-claude-2.jsonl', [
    {
      timestamp: '2026-02-11T23:30:00.000-05:00', // 2026-02-12 in UTC
      sessionId: 'claude-sess-b',
      requestId: 'req_old',
      type: 'assistant',
      message: {
        role: 'assistant',
        id: 'msg_old',
        model: 'claude-3-5-sonnet-20241022',
        usage: claudeUsage(10_000, 0, 0, 10_000),
        content: [{ type: 'text', text: 'PRIVATE_PROMPT_SENTINEL_CLAUDE' }],
      },
    },
  ]);

  const opencodeHome = join(root, 'opencode');
  const opencodeDb = join(opencodeHome, 'opencode.db');
  await createOpenCodeDb(opencodeDb, [
    {
      id: 'oc_1',
      session_id: 'oc-sess-1',
      time_created: ms('2026-02-10T12:00:00.000Z'),
      data: {
        role: 'assistant',
        providerID: 'deepseek',
        modelID: 'deepseek-chat',
        cost: 0.0123,
        tokens: { input: 1000, output: 200, reasoning: 0, cache: { read: 500, write: 100 } },
        content: 'PRIVATE_PROMPT_SENTINEL_OPENCODE',
      },
    },
    {
      id: 'oc_2',
      session_id: 'oc-sess-1',
      time_created: ms('2026-02-11T12:00:00.000Z'),
      data: {
        role: 'assistant',
        providerID: 'deepseek',
        modelID: 'deepseek-chat',
        cost: 0,
        tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
        content: 'PRIVATE_PROMPT_SENTINEL_OPENCODE',
      },
    },
    {
      id: 'oc_3',
      session_id: 'oc-sess-2',
      time_created: ms('2026-02-11T13:00:00.000Z'),
      data: { role: 'user', content: 'PRIVATE_PROMPT_SENTINEL_OPENCODE', tokens: { input: 9999, output: 9999 } },
    },
    {
      id: 'oc_4',
      session_id: 'oc-sess-2',
      time_created: ms('2026-02-11T14:00:00.000Z'),
      data: { role: 'assistant', providerID: 'deepseek', modelID: 'deepseek-chat', cost: 99, tokens: null },
    },
    {
      id: 'oc_old',
      session_id: 'oc-sess-old',
      time_created: ms('2026-02-05T12:00:00.000Z'),
      data: {
        role: 'assistant',
        providerID: 'openai',
        modelID: 'gpt-4o',
        cost: 50,
        tokens: { input: 8888, output: 888, reasoning: 0, cache: { read: 0, write: 0 } },
      },
    },
  ]);

  return {
    root,
    paths: { t3Path, codexHome, sessionsDir, claudeHome, projectsDir, opencodeHome, opencodeDb },
    env: {
      T3_USAGE_CACHE: t3Path,
      CODEX_HOME: codexHome,
      CLAUDE_CONFIG_DIR: claudeHome,
      OPENCODE_DATA_DIR: opencodeHome,
    },
  };
}
