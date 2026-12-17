import assert from 'node:assert/strict';
import { test } from 'node:test';

import { loadT3 } from '../src/parsers/t3.mjs';
import { tempDir, writeJson, writeFixture } from './helpers.mjs';

function bucket(overrides = {}) {
  return {
    day: '2026-02-09',
    provider: 'codex',
    model: 'gpt-5',
    totals: {
      uncachedInputTokens: 1_000,
      cachedInputTokens: 2_000,
      cacheCreationTokens: 300,
      outputTokens: 400,
      reasoningTokens: 50,
    },
    costUsd: 1.25,
    cacheSavingsUsd: 0.5,
    costSource: 'modelPriced',
    sessions: 2,
    records: 3,
    ...overrides,
  };
}

test('T3 parser reads buckets, flattens entries, and selects latest cache metadata', (t) => {
  const dir = tempDir(t);
  const cachePath = writeJson(dir, 'cache.json', {
    version: 1,
    entries: [
      {
        key: 'first',
        summary: {
          readAt: '2026-02-09T10:00:00.000Z',
          untilDay: '2026-02-09',
          sinceDay: '2026-02-01',
          timeZone: 'UTC',
          buckets: [bucket()],
        },
      },
      {
        key: 'second',
        summary: {
          readAt: '2026-02-10T10:00:00.000Z',
          untilDay: '2026-02-10',
          sinceDay: '2026-02-02',
          timeZone: 'Europe/Berlin',
          buckets: [
            bucket({
              day: '2026-02-10',
              provider: 'local',
              model: 'mystery-model',
              costUsd: 0,
              costSource: 'unpriced',
              cacheSavingsUsd: 0,
              sessions: 1,
              records: 4,
            }),
            bucket({
              day: '2026-02-08',
              provider: 'manual',
              model: 'free-model',
              costUsd: 0,
              costSource: 'providerReported',
              sessions: 0,
              records: 1,
            }),
            null,
            bucket({ day: '2026-13-40' }),
          ],
        },
      },
    ],
  });

  const result = loadT3(cachePath);
  assert.equal(result.source, 't3');
  assert.equal(result.records.length, 3);
  assert.deepEqual(result.info, {
    entries: 2,
    buckets: 3,
    cacheReadAt: '2026-02-10T10:00:00.000Z',
    cacheUntilDay: '2026-02-10',
    cacheSinceDay: '2026-02-02',
    cacheTimeZone: 'Europe/Berlin',
  });
  assert.deepEqual(result.warnings, ['2 invalid T3 buckets skipped']);

  const [priced, unpriced, zeroPriced] = result.records;
  assert.equal(priced.source, 't3');
  assert.equal(priced.day, '2026-02-09');
  assert.equal(priced.provider, 'codex');
  assert.equal(priced.model, 'gpt-5');
  assert.deepEqual(priced.totals, {
    uncachedInputTokens: 1_000,
    cachedInputTokens: 2_000,
    cacheCreationTokens: 300,
    outputTokens: 400,
    reasoningTokens: 50,
  });
  assert.equal(priced.hasRecordedCost, true);
  assert.equal(priced.recordedCostUsd, 1.25);
  assert.equal(priced.cacheSavingsUsd, 0.5);
  assert.equal(priced.sessions, 2);
  assert.equal(priced.records, 3);
  assert.equal(priced.sessionId, null);

  assert.equal(unpriced.hasRecordedCost, false);
  assert.equal(unpriced.recordedCostUsd, 0);
  assert.equal(unpriced.provider, 'local');

  assert.equal(zeroPriced.hasRecordedCost, true, 'explicit provider-reported zero cost is recorded');
  assert.equal(zeroPriced.recordedCostUsd, 0);
});

test('T3 parser infers recorded cost when costSource is absent', (t) => {
  const dir = tempDir(t);
  const cachePath = writeJson(dir, 'cache.json', {
    entries: [
      {
        summary: {
          buckets: [
            bucket({ costSource: undefined }),
            bucket({ model: 'no-cost', costUsd: undefined, costSource: undefined }),
            bucket({ model: 'unpriced-but-cost', costSource: 'unpriced', costUsd: 9.99 }),
          ],
        },
      },
    ],
  });

  const [recorded, missing, unpriced] = loadT3(cachePath).records;
  assert.equal(recorded.hasRecordedCost, true);
  assert.equal(recorded.recordedCostUsd, 1.25);
  assert.equal(missing.hasRecordedCost, false);
  assert.equal(missing.recordedCostUsd, 0);
  assert.equal(unpriced.hasRecordedCost, false);
  assert.equal(unpriced.recordedCostUsd, 0);
});

test('T3 parser handles empty entries and malformed entries safely', (t) => {
  const dir = tempDir(t);
  const empty = loadT3(writeJson(dir, 'empty.json', { entries: [] }));
  assert.deepEqual(empty.records, []);
  assert.deepEqual(empty.warnings, []);
  assert.equal(empty.info.cacheReadAt, null);

  const weird = loadT3(
    writeJson(dir, 'weird.json', {
      entries: [null, {}, { summary: null }, { summary: { buckets: 'nope' } }, { summary: { buckets: [] } }],
    })
  );
  assert.deepEqual(weird.records, []);
  assert.match(weird.warnings.join(' '), /invalid T3 cache entries skipped/);
});

test('T3 parser reports clear errors for missing, invalid, or wrongly shaped caches', (t) => {
  const dir = tempDir(t);
  const missing = `${dir}/missing.json`;
  assert.throws(() => loadT3(missing), /Cannot read T3 Code cache/);

  const badJson = writeFixture(dir, 'bad.json', '{not json');
  assert.throws(() => loadT3(badJson), /Cannot parse T3 Code cache/);

  const wrongShape = writeJson(dir, 'wrong.json', { entries: {} });
  assert.throws(() => loadT3(wrongShape), /"entries" must be an array/);
});
