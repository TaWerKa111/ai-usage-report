import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync } from 'node:fs';
import { test } from 'node:test';

import {
  loadOpenCode,
  OPENCODE_MESSAGES_SQL,
  queryOpenCodeRows,
  queryViaSqliteCli,
} from '../src/parsers/opencode.mjs';
import { createOpenCodeDb, tempDir, writeFixture } from './helpers.mjs';

const hasSqlite3Cli = spawnSync('sqlite3', ['-version'], { encoding: 'utf8' }).status === 0;

const ms = (iso) => Date.parse(iso);

function assistantData(overrides = {}) {
  return {
    role: 'assistant',
    providerID: 'openai',
    modelID: 'gpt-5',
    cost: 0.0123,
    tokens: {
      input: 100,
      output: 20,
      reasoning: 5,
      cache: { read: 40, write: 10 },
    },
    ...overrides,
  };
}

async function makeFixtureDb(t) {
  const dir = tempDir(t);
  const dbPath = `${dir}/opencode.db`;
  await createOpenCodeDb(dbPath, [
    {
      id: 'malformed',
      session_id: 's1',
      time_created: ms('2026-02-10T09:00:00.000Z'),
      data: '{broken JSON',
    },
    {
      id: 'm1',
      session_id: 's1',
      time_created: ms('2026-02-10T10:00:00.000Z'),
      data: assistantData(),
    },
    {
      id: 'm2',
      session_id: 's1',
      time_created: ms('2026-02-11T00:00:00.000Z'),
      data: assistantData({
        providerID: 'local',
        modelID: 'mystery-local',
        cost: 0,
        tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      }),
    },
    {
      id: 'm3',
      session_id: 's2',
      // Seconds, not milliseconds: 1767225600 === 2026-01-01T00:00:00.000Z
      time_created: 1767225600,
      data: {
        role: 'assistant',
        providerID: 'deepseek',
        modelID: 'deepseek-chat',
        // cost intentionally omitted: no recorded cost
        tokens: { input: 1000, output: 100, reasoning: 0, cache: { read: 200, write: 0 } },
      },
    },
    {
      id: 'm4',
      session_id: 's3',
      time_created: ms('2026-02-12T12:00:00.000Z'),
      data: {
        role: 'assistant',
        modelID: 'bare-model',
        cost: 0.5,
        tokens: { input: 10, output: 5, reasoning: 1, cache: { read: 2, write: 1 } },
      },
    },
    {
      id: 'm5',
      session_id: 's4',
      time_created: ms('2026-02-12T13:00:00.000Z'),
      data: { role: 'user', tokens: { input: 999, output: 999 } },
    },
    {
      id: 'm6',
      session_id: 's4',
      time_created: ms('2026-02-12T14:00:00.000Z'),
      data: { role: 'assistant', providerID: 'openai', modelID: 'gpt-5', cost: 1, tokens: null },
    },
    {
      id: 'm7',
      session_id: 's4',
      time_created: ms('2026-02-12T15:00:00.000Z'),
      data: { role: 'assistant', providerID: 'openai', modelID: 'gpt-5', cost: 1 },
    },
  ]);
  return { dir, dbPath };
}

test('OpenCode parser reads assistant token rows read-only and maps fields', async (t) => {
  const { dbPath } = await makeFixtureDb(t);
  chmodSync(dbPath, 0o444);

  const result = await loadOpenCode(dbPath);
  assert.equal(result.source, 'opencode');
  assert.ok(['node:sqlite', 'sqlite3'].includes(result.info.backend));
  assert.equal(result.info.rowsReturned, 4);
  assert.equal(result.records.length, 4);
  assert.deepEqual(result.warnings, []);
  assert.equal(existsSync(`${dbPath}-journal`), false);
  assert.equal(existsSync(`${dbPath}-wal`), false);

  const byModel = new Map(result.records.map((record) => [record.model, record]));
  const gpt = byModel.get('gpt-5');
  assert.equal(gpt.day, '2026-02-10');
  assert.equal(gpt.provider, 'openai');
  assert.equal(gpt.sessionId, 's1');
  assert.equal(gpt.hasRecordedCost, true);
  assert.equal(gpt.recordedCostUsd, 0.0123);
  assert.deepEqual(gpt.totals, {
    uncachedInputTokens: 100,
    cachedInputTokens: 40,
    cacheCreationTokens: 10,
    outputTokens: 20,
    reasoningTokens: 5,
  });

  const localZero = byModel.get('mystery-local');
  assert.equal(localZero.hasRecordedCost, true, 'an explicit zero cost stays recorded');
  assert.equal(localZero.recordedCostUsd, 0);

  const deepseek = byModel.get('deepseek-chat');
  assert.equal(deepseek.day, '2026-01-01', 'Unix seconds below 1e12 are converted correctly');
  assert.equal(deepseek.provider, 'deepseek');
  assert.equal(deepseek.sessionId, 's2');
  assert.equal(deepseek.hasRecordedCost, false);
  assert.equal(deepseek.recordedCostUsd, 0);
  assert.deepEqual(deepseek.totals, {
    uncachedInputTokens: 1000,
    cachedInputTokens: 200,
    cacheCreationTokens: 0,
    outputTokens: 100,
    reasoningTokens: 0,
  });

  const bare = byModel.get('bare-model');
  assert.equal(bare.provider, 'opencode');
  assert.equal(bare.sessionId, 's3');
  assert.equal(bare.hasRecordedCost, true);
  assert.equal(bare.recordedCostUsd, 0.5);

  assert.match(OPENCODE_MESSAGES_SQL, /json_extract\(data, '\$\.role'\) = 'assistant'/);
  assert.match(OPENCODE_MESSAGES_SQL, /json_extract\(data, '\$\.tokens'\) IS NOT NULL/);
  assert.equal(/\bid\b/.test(OPENCODE_MESSAGES_SQL), false, 'query must work on a minimal message table');
});

test('OpenCode parser works against a minimal message table with only session_id, time_created, and data', async (t) => {
  const dir = tempDir(t);
  const dbPath = `${dir}/minimal.db`;
  await createOpenCodeDb(
    dbPath,
    [
      {
        session_id: 'minimal-session',
        time_created: ms('2026-02-16T08:00:00.000Z'),
        data: assistantData({ providerID: 'deepseek', modelID: 'deepseek-chat', cost: 0.02 }),
      },
    ],
    { minimal: true }
  );

  const result = await loadOpenCode(dbPath);
  assert.equal(result.records.length, 1);
  assert.equal(result.records[0].sessionId, 'minimal-session');
  assert.equal(result.records[0].provider, 'deepseek');
  assert.equal(result.records[0].model, 'deepseek-chat');
  assert.equal(result.records[0].day, '2026-02-16');
  assert.equal(result.records[0].recordedCostUsd, 0.02);
});

test('OpenCode query falls back to the sqlite3 CLI when node:sqlite fails', async (t) => {
  const { dbPath } = await makeFixtureDb(t);

  let cliCalls = 0;
  const injected = await queryOpenCodeRows(dbPath, {
    nodeQuery: async () => {
      throw new Error('node:sqlite unavailable');
    },
    cliQuery: async (path, sql) => {
      cliCalls += 1;
      assert.equal(path, dbPath);
      assert.match(sql, /FROM message/);
      return [
        {
          session_id: 'fallback-session',
          time_created: ms('2026-02-15T00:00:00.000Z'),
          data: JSON.stringify(assistantData({ modelID: 'gpt-4.1' })),
        },
      ];
    },
  });
  assert.equal(cliCalls, 1);
  assert.equal(injected.backend, 'sqlite3');
  assert.equal(injected.rows.length, 1);

  const parsed = await loadOpenCode(dbPath, {
    nodeQuery: () => {
      throw new Error('no node:sqlite');
    },
    cliQuery: async () => [
      {
        session_id: 'fallback-session',
        time_created: ms('2026-02-15T00:00:00.000Z'),
        data: JSON.stringify(assistantData({ modelID: 'gpt-4.1' })),
      },
    ],
  });
  assert.equal(parsed.info.backend, 'sqlite3');
  assert.equal(parsed.records.length, 1);
  assert.equal(parsed.records[0].model, 'gpt-4.1');

  await assert.rejects(
    () =>
      queryOpenCodeRows(dbPath, {
        nodeQuery: async () => {
          throw new Error('node failed');
        },
        cliQuery: async () => {
          throw new Error('cli failed');
        },
      }),
    /node:sqlite: node failed; sqlite3 fallback: cli failed/
  );
});

test('OpenCode fallback executes the real sqlite3 CLI when available', { skip: !hasSqlite3Cli }, async (t) => {
  const { dbPath } = await makeFixtureDb(t);
  const viaCli = queryViaSqliteCli(dbPath, OPENCODE_MESSAGES_SQL);
  assert.equal(viaCli.length, 4);

  const result = await loadOpenCode(dbPath, {
    nodeQuery: async () => {
      throw new Error('forced fallback');
    },
  });
  assert.equal(result.info.backend, 'sqlite3');
  assert.equal(result.records.length, 4);
  assert.ok(result.records.some((record) => record.model === 'gpt-5'));
});

test('OpenCode parser tolerates injected malformed rows and rejects missing DBs', async (t) => {
  const { dir, dbPath } = await makeFixtureDb(t);
  const result = await loadOpenCode(dbPath, {
    nodeQuery: async () => [
      { session_id: 's', time_created: ms('2026-02-10T00:00:00Z'), data: '{broken json' },
      {
        session_id: 's',
        time_created: 'not-a-time',
        data: JSON.stringify({ role: 'assistant', tokens: { input: 1 }, cost: 0 }),
      },
      { session_id: 's', time_created: ms('2026-02-10T00:00:00Z'), data: JSON.stringify({ role: 'assistant', tokens: null }) },
      {
        session_id: 's',
        time_created: ms('2026-02-10T00:00:00Z'),
        data: JSON.stringify({ role: 'assistant', model: 'model-as-string', cost: '0.25', tokens: { input: 3, output: 1 } }),
      },
    ],
  });

  assert.equal(result.records.length, 1);
  assert.equal(result.records[0].model, 'model-as-string');
  assert.equal(result.records[0].provider, 'opencode');
  assert.equal(result.records[0].hasRecordedCost, true);
  assert.equal(result.records[0].recordedCostUsd, 0.25);
  assert.deepEqual(result.warnings, [
    '1 malformed OpenCode message row(s) ignored',
    '1 OpenCode row(s) without a valid timestamp ignored',
  ]);

  await assert.rejects(() => loadOpenCode(`${dir}/does-not-exist.db`), /OpenCode database not found/);
});

test('OpenCode SQLite CLI ignores ~/.sqliterc', { skip: !hasSqlite3Cli }, async (t) => {
  const { dir, dbPath } = await makeFixtureDb(t);
  writeFixture(dir, '.sqliterc', '.print init-file-ran\n');

  const moduleUrl = new URL('../src/parsers/opencode.mjs', import.meta.url).href;
  const result = spawnSync(process.execPath, [
    '--input-type=module', '-e',
    `import { queryViaSqliteCli } from ${JSON.stringify(moduleUrl)};
     const rows = queryViaSqliteCli(process.argv[1], 'SELECT 1 AS value');
     process.stdout.write(JSON.stringify(rows));`,
    dbPath,
  ], { encoding: 'utf8', env: { ...process.env, HOME: dir, USERPROFILE: dir } });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), [{ value: 1 }]);
});
