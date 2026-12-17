import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildReport, resolvePeriod } from '../src/aggregate.mjs';
import { TOKEN_FIELDS } from '../src/constants.mjs';
import { validateGuardrailsConfig } from '../src/guardrails.mjs';
import { assertClose } from './helpers.mjs';
import { VERSION } from '../src/version.mjs';

function totals({
  uncached = 0,
  cached = 0,
  cacheWrite = 0,
  output = 0,
  reasoning = 0,
} = {}) {
  return {
    uncachedInputTokens: uncached,
    cachedInputTokens: cached,
    cacheCreationTokens: cacheWrite,
    outputTokens: output,
    reasoningTokens: reasoning,
  };
}

function record(overrides = {}) {
  return {
    source: 'codex',
    day: '2026-02-10',
    provider: 'openai',
    model: 'gpt-5',
    totals: totals(),
    records: 1,
    sessions: null,
    sessionId: null,
    hasRecordedCost: false,
    recordedCostUsd: 0,
    cacheSavingsUsd: 0,
    ...overrides,
  };
}

function t3Record(overrides = {}) {
  return record({
    source: 't3',
    sessionId: null,
    sessions: 1,
    ...overrides,
  });
}

test('resolvePeriod handles defaults, --days, --since, --until, leap years, and errors', () => {
  assert.deepEqual(resolvePeriod({ today: '2026-12-17' }), { since: '2026-12-11', until: '2026-12-17' });
  assert.deepEqual(resolvePeriod({ days: 1, today: '2026-12-17' }), { since: '2026-12-17', until: '2026-12-17' });
  assert.deepEqual(resolvePeriod({ days: 30, today: '2026-12-17' }), { since: '2026-11-18', until: '2026-12-17' });
  assert.deepEqual(resolvePeriod({ days: 7, since: '2026-02-01', today: '2026-02-10' }), {
    since: '2026-02-01',
    until: '2026-02-10',
  });
  assert.deepEqual(resolvePeriod({ days: 7, until: '2026-03-01', today: '2026-12-17' }), {
    since: '2026-02-23',
    until: '2026-03-01',
  });
  assert.deepEqual(resolvePeriod({ days: 7, since: '2024-02-28', until: '2024-03-01', today: '2026-01-01' }), {
    since: '2024-02-28',
    until: '2024-03-01',
  });
  assert.deepEqual(resolvePeriod({ today: new Date('2026-01-02T23:59:59.000Z') }), {
    since: '2025-12-27',
    until: '2026-01-02',
  });

  assert.throws(() => resolvePeriod({ days: 0, today: '2026-12-17' }), /--days must be a positive integer/);
  assert.throws(() => resolvePeriod({ days: 2.5, today: '2026-12-17' }), /--days must be a positive integer/);
  assert.throws(() => resolvePeriod({ days: 7, today: '2026-02-30' }), /today must be a valid/);
  assert.throws(() => resolvePeriod({ days: 7, since: '2026-2-1', today: '2026-12-17' }), /--since must be a valid/);
  assert.throws(() => resolvePeriod({ days: 7, until: 'nope', today: '2026-12-17' }), /--until must be a valid/);
  assert.throws(
    () => resolvePeriod({ days: 7, since: '2026-03-02', until: '2026-03-01', today: '2026-12-17' }),
    /--since \(2026-03-02\) is after --until \(2026-03-01\)/
  );
  assert.throws(
    () => resolvePeriod({ days: 7, since: '2026-12-18', today: '2026-12-17' }),
    /--since \(2026-12-18\) is after --until \(2026-12-17\)/
  );
});

test('buildReport filters by date, aggregates tokens/costs/sessions, and separates recorded vs estimated', () => {
  const sourceResults = [
    {
      source: 'codex',
      path: '/fixtures/codex',
      records: [
        record({
          day: '2026-02-10',
          totals: totals({ uncached: 1000, cached: 1000, output: 200, reasoning: 50 }),
          sessionId: 'sess-1',
        }),
        record({
          day: '2026-02-11',
          totals: totals({ uncached: 500, cached: 1500, output: 100 }),
          sessionId: 'sess-1',
        }),
        record({
          day: '2026-02-11',
          model: 'unknown-private-model',
          totals: totals({ uncached: 100, output: 10 }),
          sessionId: 'sess-2',
        }),
      ],
      warnings: [],
      info: { filesScanned: 1 },
    },
    {
      source: 't3',
      path: '/fixtures/t3.json',
      records: [
        t3Record({
          day: '2026-02-09',
          model: 'ignored-outside-period',
          totals: totals({ uncached: 9_999, output: 1 }),
          hasRecordedCost: true,
          recordedCostUsd: 100,
          records: 99,
          sessions: 99,
        }),
        t3Record({
          day: '2026-02-10',
          provider: 'codex',
          model: 'gpt-5',
          totals: totals({ uncached: 100, cached: 300, output: 50, reasoning: 10 }),
          hasRecordedCost: true,
          recordedCostUsd: 2,
          cacheSavingsUsd: 1.25,
          records: 5,
          sessions: 3,
        }),
        t3Record({
          day: '2026-02-11',
          provider: 'local',
          model: 'claude-3-5-sonnet-20241022',
          totals: totals({ uncached: 1000, cached: 2000, cacheWrite: 500, output: 100 }),
          hasRecordedCost: false,
          records: 2,
          sessions: 2,
        }),
        t3Record({
          day: '2026-02-12',
          model: 'ignored-outside-period',
          totals: totals({ uncached: 8_888 }),
          hasRecordedCost: true,
          recordedCostUsd: 50,
        }),
      ],
      warnings: ['1 invalid T3 bucket skipped'],
      info: { cacheReadAt: '2026-02-12T00:00:00.000Z', cacheUntilDay: '2026-02-12' },
    },
    {
      source: 'opencode',
      path: '/fixtures/opencode.db',
      records: [],
      warnings: [],
      info: { backend: 'node:sqlite' },
    },
    {
      source: 'claude',
      path: '/fixtures/claude',
      records: [
        record({
          source: 'claude',
          provider: 'anthropic',
          model: 'claude-3-5-sonnet-20241022',
          day: '2026-02-11',
          totals: totals({ uncached: 1000, cached: 2000, cacheWrite: 500, output: 100 }),
          sessionId: 'c-session-1',
        }),
        record({
          source: 'claude',
          provider: 'anthropic',
          model: 'claude-3-5-sonnet-20241022',
          day: '2026-02-11',
          totals: totals({ output: 10 }),
          sessionId: 'c-session-1',
        }),
      ],
      warnings: [],
      info: { filesScanned: 2 },
    },
  ];

  const guardrails = validateGuardrailsConfig(
    {
      version: 1,
      name: 'Tiny budget',
      rules: [{ id: 'budget', type: 'cost', maxCostUsd: 1, severity: 'fail' }],
    },
    'test config'
  );

  const report = buildReport({
    sourceResults,
    requestedSources: ['t3', 'codex', 'claude', 'opencode'],
    warnings: ['claude: store not found at /fixtures/claude (skipped)'],
    since: '2026-02-10',
    until: '2026-02-11',
    estimate: true,
    top: 2,
    guardrails,
    generatedAt: '2026-02-12T00:00:00.000Z',
  });

  // Meta and ordering.
  assert.equal(report.meta.tool, 'ai-usage-report');
  assert.equal(report.meta.version, VERSION);
  assert.equal(report.meta.generatedAt, '2026-02-12T00:00:00.000Z');
  assert.equal(report.meta.since, '2026-02-10');
  assert.equal(report.meta.until, '2026-02-11');
  assert.equal(report.meta.days, 2);
  assert.equal(report.meta.timezone, 'UTC');
  assert.equal(report.meta.top, 2);
  assert.equal(report.meta.estimateEnabled, true);
  assert.deepEqual(report.meta.sourcesRequested, ['t3', 'codex', 'claude', 'opencode']);
  assert.deepEqual(report.meta.sourcesLoaded, ['t3', 'codex', 'claude', 'opencode']);
  assert.deepEqual(report.meta.warnings, [
    'claude: store not found at /fixtures/claude (skipped)',
    't3: 1 invalid T3 bucket skipped',
  ]);
  assert.match(report.meta.privacy, /never reads prompt or message text/);

  // Grand totals.
  const t = report.totals;
  assert.equal(t.tokens, 12130);
  assert.equal(t.inputTotal, 11500);
  assert.equal(t.uncachedInputTokens, 3700);
  assert.equal(t.cachedInputTokens, 6800);
  assert.equal(t.cacheCreationTokens, 1000);
  assert.equal(t.outputTokens, 570);
  assert.equal(t.reasoningTokens, 60);
  assert.equal(t.cacheHitPct, 59.1304);
  assert.equal(t.recordedCostUsd, 2);
  assertClose(assert, t.estimatedCostUsd, 0.0197875, 1e-12);
  assertClose(assert, t.costUsd, 2.0197875, 1e-12);
  assert.equal(t.costStatus, 'mixed');
  assert.equal(t.cacheSavingsUsd, 1.25);
  assert.equal(t.sessions, 8); // T3 reported 3+2 plus local unique sessions 2+1
  assert.equal(t.records, 12);
  assert.equal(t.unpricedRecords, 1);
  assert.equal(t.unpricedTokens, 110);
  for (const field of TOKEN_FIELDS) assert.equal(typeof t[field], 'number');

  // Model rows: filtered, sorted by cost, all rows present regardless of top.
  assert.equal(report.models.length, 5);
  assert.deepEqual(
    report.models.map((row) => [row.source, row.provider, row.model]),
    [
      ['t3', 'codex', 'gpt-5'],
      ['claude', 'anthropic', 'claude-3-5-sonnet-20241022'],
      ['t3', 'local', 'claude-3-5-sonnet-20241022'],
      ['codex', 'openai', 'gpt-5'],
      ['codex', 'openai', 'unknown-private-model'],
    ]
  );

  const [t3Gpt, claudeSonnet, t3Sonnet, codexGpt, codexUnknown] = report.models;
  assert.equal(t3Gpt.tokens, 460);
  assert.equal(t3Gpt.recordedCostUsd, 2);
  assert.equal(t3Gpt.estimatedCostUsd, 0);
  assert.equal(t3Gpt.costUsd, 2);
  assert.equal(t3Gpt.costStatus, 'recorded');
  assert.equal(t3Gpt.sessions, 3);
  assert.equal(t3Gpt.records, 5);
  assert.equal(t3Gpt.cacheSavingsUsd, 1.25);
  assert.ok(t3Gpt.tokenSharePct > 3.79 && t3Gpt.tokenSharePct < 3.80);

  assert.equal(claudeSonnet.tokens, 3610);
  assert.equal(claudeSonnet.recordedCostUsd, 0);
  assertClose(assert, claudeSonnet.estimatedCostUsd, 0.007125, 1e-12);
  assertClose(assert, claudeSonnet.costUsd, 0.007125, 1e-12);
  assert.equal(claudeSonnet.costStatus, 'estimated');
  assert.equal(claudeSonnet.sessions, 1, 'same session across two records counts once');
  assert.equal(claudeSonnet.records, 2);
  assert.equal(claudeSonnet.cacheHitPct, 57.1429);

  assert.equal(t3Sonnet.tokens, 3600);
  assertClose(assert, t3Sonnet.estimatedCostUsd, 0.006975, 1e-12);
  assert.equal(t3Sonnet.costStatus, 'estimated');
  assert.equal(t3Sonnet.sessions, 2);
  assert.equal(t3Sonnet.records, 2);

  assert.equal(codexGpt.tokens, 4350);
  assert.equal(codexGpt.sessions, 1, 'same Codex session across two days counts once');
  assert.equal(codexGpt.records, 2);
  assertClose(assert, codexGpt.estimatedCostUsd, 0.0056875, 1e-12);
  assert.equal(codexGpt.costStatus, 'estimated');

  assert.equal(codexUnknown.tokens, 110);
  assert.equal(codexUnknown.costUsd, 0);
  assert.equal(codexUnknown.costStatus, 'unpriced');
  assert.equal(codexUnknown.unpricedRecords, 1);
  assert.equal(codexUnknown.unpricedTokens, 110);
  assert.equal(codexUnknown.sessions, 1);

  const tokenShares = report.models.reduce((sum, row) => sum + row.tokenSharePct, 0);
  const costShares = report.models.reduce((sum, row) => sum + row.costSharePct, 0);
  assertClose(assert, tokenShares, 100, 0.001);
  assertClose(assert, costShares, 100, 0.001);

  // Sources: canonical order, zero-usage loaded source included.
  assert.deepEqual(report.sources.map((source) => source.source), ['t3', 'codex', 'claude', 'opencode']);
  const [t3Source, codexSource, claudeSource, opencodeSource] = report.sources;
  assert.equal(t3Source.tokens, 4060);
  assert.equal(t3Source.recordedCostUsd, 2);
  assertClose(assert, t3Source.estimatedCostUsd, 0.006975, 1e-12);
  assert.equal(t3Source.costStatus, 'mixed');
  assert.equal(t3Source.modelCount, 2);
  assert.equal(t3Source.sessions, 5);
  assert.equal(t3Source.records, 7);
  assert.equal(t3Source.firstDay, '2026-02-10');
  assert.equal(t3Source.lastDay, '2026-02-11');
  assert.equal(t3Source.path, '/fixtures/t3.json');
  assert.equal(t3Source.info.cacheUntilDay, '2026-02-12');

  assert.equal(codexSource.tokens, 4460);
  assertClose(assert, codexSource.estimatedCostUsd, 0.0056875, 1e-12);
  assert.equal(codexSource.costStatus, 'estimated');
  assert.equal(codexSource.sessions, 2);
  assert.equal(codexSource.records, 3);
  assert.equal(codexSource.unpricedRecords, 1);
  assert.equal(codexSource.unpricedTokens, 110);
  assert.equal(codexSource.modelCount, 2);

  assert.equal(claudeSource.tokens, 3610);
  assert.equal(claudeSource.sessions, 1);
  assert.equal(claudeSource.records, 2);
  assert.equal(claudeSource.info.filesScanned, 2);

  assert.equal(opencodeSource.tokens, 0);
  assert.equal(opencodeSource.costUsd, 0);
  assert.equal(opencodeSource.costStatus, 'none');
  assert.equal(opencodeSource.sessions, 0);
  assert.equal(opencodeSource.records, 0);
  assert.equal(opencodeSource.modelCount, 0);
  assert.equal(opencodeSource.firstDay, null);
  assert.equal(opencodeSource.lastDay, null);
  assert.equal(opencodeSource.path, '/fixtures/opencode.db');
  assert.equal(opencodeSource.info.backend, 'node:sqlite');

  // Days.
  assert.deepEqual(report.days.map((day) => day.day), ['2026-02-10', '2026-02-11']);
  const [day1, day2] = report.days;
  assert.equal(day1.tokens, 2710);
  assert.equal(day1.records, 6);
  assert.equal(day1.sessions, 4);
  assert.equal(day1.recordedCostUsd, 2);
  assertClose(assert, day1.estimatedCostUsd, 0.003875, 1e-12);
  assert.equal(day1.costStatus, 'mixed');
  assert.equal(day2.tokens, 9420);
  assert.equal(day2.records, 6);
  assert.equal(day2.sessions, 5);
  assert.equal(day2.recordedCostUsd, 0);
  assertClose(assert, day2.estimatedCostUsd, 0.0159125, 1e-12);
  assert.equal(day2.unpricedRecords, 1);
  assert.equal(day2.costStatus, 'estimated');

  // Guardrails attached and evaluated on all model rows.
  assert.equal(report.guardrails.name, 'Tiny budget');
  assert.equal(report.guardrails.status, 'FAIL');
  assert.equal(report.guardrails.ok, false);
  assert.equal(report.guardrails.summary.fail, 1);
  assert.equal(report.guardrails.rules[0].costUsd, 2.0197875);

  // Entire report must be JSON-serializable without loss.
  const cloned = JSON.parse(JSON.stringify(report));
  assert.deepEqual(cloned, report);
});

test('buildReport with --no-estimate keeps recorded costs and marks everything else unpriced', () => {
  const sourceResults = [
    {
      source: 't3',
      records: [
        t3Record({
          day: '2026-02-10',
          totals: totals({ uncached: 100, cached: 300, output: 50 }),
          hasRecordedCost: true,
          recordedCostUsd: 2,
          records: 5,
          sessions: 3,
        }),
        t3Record({
          day: '2026-02-10',
          provider: 'local',
          model: 'claude-3-5-sonnet-20241022',
          totals: totals({ uncached: 1000 }),
          records: 2,
          sessions: 2,
        }),
      ],
    },
    {
      source: 'codex',
      records: [
        record({
          day: '2026-02-10',
          totals: totals({ uncached: 1000, output: 200 }),
          sessionId: 's1',
        }),
      ],
    },
  ];

  const report = buildReport({
    sourceResults,
    requestedSources: ['t3', 'codex'],
    since: '2026-02-10',
    until: '2026-02-10',
    estimate: false,
    generatedAt: '2026-02-11T00:00:00.000Z',
  });

  assert.equal(report.meta.estimateEnabled, false);
  const t = report.totals;
  assert.equal(t.recordedCostUsd, 2);
  assert.equal(t.estimatedCostUsd, 0);
  assert.equal(t.costUsd, 2);
  assert.equal(t.costStatus, 'recorded');
  assert.equal(t.records, 8);
  assert.equal(t.unpricedRecords, 3); // two T3 local records + one Codex record
  assert.equal(t.unpricedTokens, 1000 + 1200);
  assert.equal(t.sessions, 5 + 1); // T3 reported 3 + 2 plus one distinct Codex session

  const [t3Gpt, codexRow, t3Sonnet] = report.models;
  assert.equal(t3Gpt.costStatus, 'recorded');
  assert.equal(t3Gpt.costUsd, 2);
  assert.equal(t3Sonnet.costStatus, 'unpriced');
  assert.equal(t3Sonnet.costUsd, 0);
  assert.equal(t3Sonnet.unpricedTokens, 1000);
  assert.equal(codexRow.costStatus, 'unpriced');
  assert.equal(codexRow.unpricedTokens, 1200);
  assert.equal(codexRow.unpricedRecords, 1);
  assert.equal(report.sources.find((source) => source.source === 'codex').costStatus, 'unpriced');
  assert.equal(report.guardrails, null);
});

test('buildReport handles empty inputs and sorts equal-cost rows deterministically', () => {
  const empty = buildReport({
    sourceResults: [],
    requestedSources: ['t3', 'codex', 'claude', 'opencode'],
    warnings: ['No supported local usage stores found'],
    since: '2026-02-10',
    until: '2026-02-16',
    generatedAt: '2026-02-17T00:00:00.000Z',
  });
  assert.equal(empty.totals.tokens, 0);
  assert.equal(empty.totals.costUsd, 0);
  assert.equal(empty.totals.cacheHitPct, 0);
  assert.equal(empty.totals.costStatus, 'none');
  assert.equal(empty.totals.sessions, 0);
  assert.deepEqual(empty.models, []);
  assert.deepEqual(empty.sources, []);
  assert.deepEqual(empty.days, []);
  assert.equal(empty.meta.days, 7);
  assert.equal(empty.guardrails, null);
  assert.deepEqual(empty.meta.warnings, ['No supported local usage stores found']);

  const records = [];
  for (const [source, provider, model, tokensCount] of [
    ['codex', 'openai', 'b-model', 100],
    ['codex', 'openai', 'a-model', 100],
    ['claude', 'anthropic', 'z-model', 50],
  ]) {
    records.push({
      source,
      day: '2026-02-10',
      provider,
      model,
      totals: totals({ uncached: tokensCount }),
      records: 1,
      sessions: null,
      sessionId: `${source}-session`,
      hasRecordedCost: true,
      recordedCostUsd: 1,
      cacheSavingsUsd: 0,
    });
  }
  const sorted = buildReport({
    sourceResults: [{ source: 'codex', records: records.slice(0, 2), info: {} }, { source: 'claude', records: records.slice(2), info: {} }],
    since: '2026-02-10',
    until: '2026-02-10',
    generatedAt: '2026-02-11T00:00:00.000Z',
  });
  assert.deepEqual(sorted.models.map((row) => row.model), ['a-model', 'b-model', 'z-model']);
  assert.equal(sorted.totals.costUsd, 3);
  assert.equal(sorted.totals.costSharePct, undefined);
  assert.equal(sorted.days[0].costSharePct, 100);
});

test('buildReport validates its date arguments', () => {
  assert.throws(
    () => buildReport({ since: 'bad', until: '2026-02-10' }),
    /valid since and until/
  );
  assert.throws(
    () => buildReport({ since: '2026-02-11', until: '2026-02-10' }),
    /--since \(2026-02-11\) is after --until \(2026-02-10\)/
  );
});
