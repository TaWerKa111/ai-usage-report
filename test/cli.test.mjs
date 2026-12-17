import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';

import { CSV_HEADERS, formatCostCell, fmtUsd } from '../src/format.mjs';
import { VERSION } from '../src/version.mjs';
import { buildFullFixture } from './fixtures.mjs';
import {
  REPO_ROOT,
  assertClose,
  parseCsv,
  runCli,
  tempDir,
  writeFixture,
} from './helpers.mjs';

const PERIOD = ['--since', '2026-02-10', '--until', '2026-02-11'];

// Expected values for the synthetic full fixture in the 2026-02-10..2026-02-11 window.
const EXPECTED = {
  tokens: 11560,
  uncached: 5250,
  cached: 3750,
  cacheWrite: 600,
  output: 1900,
  reasoning: 60,
  cacheHitPct: 39.0625,
  recorded: 2.5123,
  estimated: 0.0300005,
  cost: 2.5423005,
  sessions: 8,
  records: 14,
  unpricedRecords: 2,
  unpricedTokens: 1000,
  cacheSavings: 1.25,
};

function runJson(args, fixture, extra = {}) {
  const result = runCli(args, {
    env: { ...fixture.env, ...(extra.env ?? {}) },
    home: extra.home ?? join(fixture.root, 'empty-home'),
  });
  return { result, report: result.status === 0 || result.status === 1 ? safeJson(result.stdout) : null };
}

function safeJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function findRow(report, source, model) {
  return report.models.find((row) => row.source === source && row.model === model);
}

function tableCells(line) {
  return line
    .split('|')
    .slice(1, -1)
    .map((cell) => cell.trim());
}

function lineStarting(text, prefix) {
  return text.split('\n').find((line) => line.startsWith(prefix));
}

test('human report works end-to-end across all auto-detected sources', async (t) => {
  const fixture = await buildFullFixture(t);
  const result = runCli(PERIOD, {
    env: fixture.env,
    home: join(fixture.root, 'empty-home'),
  });

  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
  const out = result.stdout;

  assert.match(out, /^AI Usage Report\n===============\n/);
  assert.match(out, /Period: +2026-02-10 \.\. 2026-02-11 \(2 days, UTC\)/);
  assert.match(out, /Sources loaded: +t3, codex, claude, opencode/);
  assert.match(out, /Total tokens: +11\.6K \(11,560\)/);
  assert.match(out, /Total cost: +~\$2\.5423\* \(\$2\.5123 recorded, \$0\.0300 estimated, 2 unpriced records\)/);
  assert.match(out, /Cache hit rate: +39\.1%/);
  assert.match(out, /Sessions \/ records: +8 \/ 14/);
  assert.match(out, /Reported cache savings: \$1\.2500 \(recorded by T3 Code\)/);

  // Compact source summary is part of the default view.
  assert.match(out, /Sources\n-------\n\| +Source +\| +Models +\| +Tokens +\| +Cost\$ +\| +CacheHit% +\| +Sessions +\|/);
  const t3SourceLine = lineStarting(out, '| t3 ');
  assert.ok(t3SourceLine);
  assert.deepEqual(tableCells(t3SourceLine).slice(0, 2), ['t3', '3']);
  assert.equal(tableCells(t3SourceLine)[3], '~$2.5150*');
  assert.equal(tableCells(t3SourceLine)[5], '4');
  const codexSourceLine = lineStarting(out, '| codex ');
  assert.equal(tableCells(codexSourceLine)[1], '2');
  assert.equal(tableCells(codexSourceLine)[3], '~$0.0052');
  assert.equal(tableCells(codexSourceLine)[5], '2');
  const claudeSourceLine = lineStarting(out, '| claude ');
  assert.equal(tableCells(claudeSourceLine)[1], '2');
  assert.equal(tableCells(claudeSourceLine)[3], '~$0.0098');
  assert.equal(tableCells(claudeSourceLine)[5], '1');
  const opencodeSourceLine = lineStarting(out, '| opencode ');
  assert.equal(tableCells(opencodeSourceLine)[3], '$0.0123');
  assert.equal(tableCells(opencodeSourceLine)[5], '1');

  // Model table shows all 8 rows (top default is 15), sorted by cost.
  assert.match(out, /Models \(top 8 of 8, sorted by cost\)/);
  const order = [
    'gpt-5',
    'claude-sonnet-4-5-20250929',
    'deepseek-chat',
    'claude-3-5-sonnet-20241022',
    'gpt-4.1',
    'claude-3-5-haiku-20241022',
    'gpt-4o-mini',
    'unpriced-local-model',
  ];
  let cursor = -1;
  for (const modelName of order) {
    const position = out.indexOf(modelName);
    assert.ok(position > cursor, `expected ${modelName} after previous model row`);
    cursor = position;
  }
  assert.match(out, /\| t3 +\| codex +\| gpt-5 +\| +460 \| +4\.0% \| +\$2\.5000 \|/);
  assert.match(out, /\| t3 +\| mystery +\| unpriced-local-model +\| +1\.0K \| +8\.7% \| +\$0\.00\* \|/);

  // Optional sections and footers.
  assert.equal(out.includes('Source breakdown'), false);
  assert.equal(out.includes('Daily trend'), false);
  assert.equal(out.includes('Guardrails'), false);
  assert.equal(out.includes('Warnings'), false);
  assert.match(out, /Notes\n-----\n- ~ means the cost includes estimated pricing/);
  assert.match(out, /\* means records are unpriced/);
  assert.match(out, /T3 Code's usage cache can include Codex\/OpenCode usage/);
  assert.ok(out.endsWith('\n'));
  assert.equal(out.endsWith('\n\n'), false);

  // Prompt sentinels embedded in fixtures must never leak.
  for (const sentinel of [
    'PRIVATE_PROMPT_SENTINEL_CODEX',
    'PRIVATE_PROMPT_SENTINEL_CLAUDE',
    'PRIVATE_PROMPT_SENTINEL_OPENCODE',
  ]) {
    assert.equal(out.includes(sentinel), false, `${sentinel} leaked to stdout`);
    assert.equal(result.stderr.includes(sentinel), false, `${sentinel} leaked to stderr`);
  }
});

test('JSON report exposes the full schema, exact totals, and ignores --top for data rows', async (t) => {
  const fixture = await buildFullFixture(t);
  const { result, report } = runJson([...PERIOD, '--json', '--top', '1'], fixture);

  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
  assert.ok(report);
  assert.deepEqual(
    Object.keys(report),
    ['meta', 'totals', 'sources', 'models', 'days', 'guardrails']
  );

  // Meta.
  assert.equal(report.meta.tool, 'ai-usage-report');
  assert.equal(report.meta.version, VERSION);
  assert.match(report.meta.generatedAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  assert.equal(report.meta.since, '2026-02-10');
  assert.equal(report.meta.until, '2026-02-11');
  assert.equal(report.meta.days, 2);
  assert.equal(report.meta.timezone, 'UTC');
  assert.equal(report.meta.top, 1);
  assert.equal(report.meta.estimateEnabled, true);
  assert.deepEqual(report.meta.sourcesRequested, ['t3', 'codex', 'claude', 'opencode']);
  assert.deepEqual(report.meta.sourcesLoaded, ['t3', 'codex', 'claude', 'opencode']);
  assert.deepEqual(report.meta.warnings, []);
  assert.match(report.meta.privacy, /never reads prompt or message text/);

  // Grand totals.
  assert.equal(report.totals.tokens, EXPECTED.tokens);
  assert.equal(report.totals.inputTotal, 9600);
  assert.equal(report.totals.uncachedInputTokens, EXPECTED.uncached);
  assert.equal(report.totals.cachedInputTokens, EXPECTED.cached);
  assert.equal(report.totals.cacheCreationTokens, EXPECTED.cacheWrite);
  assert.equal(report.totals.outputTokens, EXPECTED.output);
  assert.equal(report.totals.reasoningTokens, EXPECTED.reasoning);
  assert.equal(report.totals.cacheHitPct, EXPECTED.cacheHitPct);
  assert.equal(report.totals.recordedCostUsd, EXPECTED.recorded);
  assert.equal(report.totals.estimatedCostUsd, EXPECTED.estimated);
  assert.equal(report.totals.costUsd, EXPECTED.cost);
  assert.equal(report.totals.costStatus, 'mixed');
  assert.equal(report.totals.cacheSavingsUsd, EXPECTED.cacheSavings);
  assert.equal(report.totals.sessions, EXPECTED.sessions);
  assert.equal(report.totals.records, EXPECTED.records);
  assert.equal(report.totals.unpricedRecords, EXPECTED.unpricedRecords);
  assert.equal(report.totals.unpricedTokens, EXPECTED.unpricedTokens);

  // All model rows are present despite --top 1.
  assert.equal(report.models.length, 8);
  assert.deepEqual(
    report.models.map((row) => [row.source, row.provider, row.model]),
    [
      ['t3', 'codex', 'gpt-5'],
      ['t3', 't3-provider', 'claude-sonnet-4-5-20250929'],
      ['opencode', 'deepseek', 'deepseek-chat'],
      ['claude', 'anthropic', 'claude-3-5-sonnet-20241022'],
      ['codex', 'openai', 'gpt-4.1'],
      ['claude', 'anthropic', 'claude-3-5-haiku-20241022'],
      ['codex', 'openai', 'gpt-4o-mini'],
      ['t3', 'mystery', 'unpriced-local-model'],
    ]
  );

  const expectedRows = [
    ['t3', 'codex', 'gpt-5', { tokens: 460, recordedCostUsd: 2.5, estimatedCostUsd: 0, costUsd: 2.5, costStatus: 'recorded', sessions: 2, records: 4, unpricedRecords: 0, unpricedTokens: 0, cacheSavingsUsd: 1.25 }],
    ['t3', 't3-provider', 'claude-sonnet-4-5-20250929', { tokens: 1000, recordedCostUsd: 0, estimatedCostUsd: 0.015, costUsd: 0.015, costStatus: 'estimated', sessions: 1, records: 1, unpricedRecords: 0, unpricedTokens: 0, cacheSavingsUsd: 0 }],
    ['opencode', 'deepseek', 'deepseek-chat', { tokens: 1800, recordedCostUsd: 0.0123, estimatedCostUsd: 0, costUsd: 0.0123, costStatus: 'recorded', sessions: 1, records: 2, unpricedRecords: 0, unpricedTokens: 0, cacheSavingsUsd: 0 }],
    ['claude', 'anthropic', 'claude-3-5-sonnet-20241022', { tokens: 3750, recordedCostUsd: 0, estimatedCostUsd: 0.009225, costUsd: 0.009225, costStatus: 'estimated', sessions: 1, records: 1, unpricedRecords: 0, unpricedTokens: 0, cacheSavingsUsd: 0 }],
    ['codex', 'openai', 'gpt-4.1', { tokens: 1900, recordedCostUsd: 0, estimatedCostUsd: 0.005075, costUsd: 0.005075, costStatus: 'estimated', sessions: 1, records: 2, unpricedRecords: 0, unpricedTokens: 0, cacheSavingsUsd: 0 }],
    ['claude', 'anthropic', 'claude-3-5-haiku-20241022', { tokens: 550, recordedCostUsd: 0, estimatedCostUsd: 0.000528, costUsd: 0.000528, costStatus: 'estimated', sessions: 1, records: 1, unpricedRecords: 0, unpricedTokens: 0, cacheSavingsUsd: 0 }],
    ['codex', 'openai', 'gpt-4o-mini', { tokens: 1100, recordedCostUsd: 0, estimatedCostUsd: 0.0001725, costUsd: 0.0001725, costStatus: 'estimated', sessions: 1, records: 1, unpricedRecords: 0, unpricedTokens: 0, cacheSavingsUsd: 0 }],
    ['t3', 'mystery', 'unpriced-local-model', { tokens: 1000, recordedCostUsd: 0, estimatedCostUsd: 0, costUsd: 0, costStatus: 'unpriced', sessions: 1, records: 2, unpricedRecords: 2, unpricedTokens: 1000, cacheSavingsUsd: 0 }],
  ];
  for (const [source, provider, model, expected] of expectedRows) {
    const row = findRow(report, source, model);
    assert.ok(row, `${source}/${model} row missing`);
    assert.equal(row.provider, provider);
    for (const [key, value] of Object.entries(expected)) {
      assert.equal(row[key], value, `${source}/${model}.${key}`);
    }
  }
  assert.equal(findRow(report, 'claude', 'claude-3-5-sonnet-20241022').cacheHitPct, 57.1429);
  assert.equal(findRow(report, 'codex', 'gpt-4.1').cacheHitPct, 21.875);
  assertClose(
    assert,
    report.models.reduce((sum, row) => sum + row.tokenSharePct, 0),
    100,
    0.001,
    'token shares'
  );
  assertClose(
    assert,
    report.models.reduce((sum, row) => sum + row.costSharePct, 0),
    100,
    0.001,
    'cost shares'
  );

  // Source summaries.
  assert.deepEqual(report.sources.map((source) => source.source), ['t3', 'codex', 'claude', 'opencode']);
  const bySource = Object.fromEntries(report.sources.map((source) => [source.source, source]));
  assert.equal(bySource.t3.path, fixture.paths.t3Path);
  assert.equal(bySource.t3.modelCount, 3);
  assert.equal(bySource.t3.tokens, 2460);
  assert.equal(bySource.t3.recordedCostUsd, 2.5);
  assert.equal(bySource.t3.estimatedCostUsd, 0.015);
  assert.equal(bySource.t3.costUsd, 2.515);
  assert.equal(bySource.t3.costStatus, 'mixed');
  assert.equal(bySource.t3.unpricedRecords, 2);
  assert.equal(bySource.t3.unpricedTokens, 1000);
  assert.equal(bySource.t3.cacheSavingsUsd, 1.25);
  assert.equal(bySource.t3.sessions, 4);
  assert.equal(bySource.t3.records, 7);
  assert.equal(bySource.t3.firstDay, '2026-02-10');
  assert.equal(bySource.t3.lastDay, '2026-02-11');
  assert.equal(bySource.t3.info.cacheReadAt, '2026-02-12T01:00:00.000Z');
  assert.equal(bySource.t3.info.cacheUntilDay, '2026-02-12');

  assert.equal(bySource.codex.path, fixture.paths.sessionsDir);
  assert.equal(bySource.codex.modelCount, 2);
  assert.equal(bySource.codex.tokens, 3000);
  assert.equal(bySource.codex.recordedCostUsd, 0);
  assert.equal(bySource.codex.estimatedCostUsd, 0.0052475);
  assert.equal(bySource.codex.costStatus, 'estimated');
  assert.equal(bySource.codex.unpricedRecords, 0);
  assert.equal(bySource.codex.cacheHitPct, 32.6923);
  assert.equal(bySource.codex.sessions, 2);
  assert.equal(bySource.codex.records, 3);
  assert.equal(bySource.codex.info.filesScanned, 2);
  assert.equal(bySource.codex.info.duplicateSnapshots, 1);
  assert.equal(bySource.codex.info.usageEvents, 3);

  assert.equal(bySource.claude.path, fixture.paths.projectsDir);
  assert.equal(bySource.claude.modelCount, 2);
  assert.equal(bySource.claude.tokens, 4300);
  assert.equal(bySource.claude.estimatedCostUsd, 0.009753);
  assert.equal(bySource.claude.costStatus, 'estimated');
  assert.equal(bySource.claude.cacheHitPct, 52.5);
  assert.equal(bySource.claude.sessions, 1);
  assert.equal(bySource.claude.records, 2);
  assert.equal(bySource.claude.info.filesScanned, 2);
  assert.equal(bySource.claude.info.duplicateUpdates, 2);
  assert.equal(bySource.claude.info.uniqueUsageRecords, 3);

  assert.equal(bySource.opencode.path, fixture.paths.opencodeDb);
  assert.equal(bySource.opencode.modelCount, 1);
  assert.equal(bySource.opencode.tokens, 1800);
  assert.equal(bySource.opencode.recordedCostUsd, 0.0123);
  assert.equal(bySource.opencode.estimatedCostUsd, 0);
  assert.equal(bySource.opencode.costStatus, 'recorded');
  assert.equal(bySource.opencode.cacheHitPct, 31.25);
  assert.equal(bySource.opencode.sessions, 1);
  assert.equal(bySource.opencode.records, 2);
  assert.ok(['node:sqlite', 'sqlite3'].includes(bySource.opencode.info.backend));
  assert.equal(bySource.opencode.info.records, 3);

  // Daily summaries.
  assert.equal(report.days.length, 2);
  const [day1, day2] = report.days;
  assert.deepEqual(
    {
      day: day1.day,
      tokens: day1.tokens,
      uncachedInputTokens: day1.uncachedInputTokens,
      cachedInputTokens: day1.cachedInputTokens,
      cacheCreationTokens: day1.cacheCreationTokens,
      outputTokens: day1.outputTokens,
      reasoningTokens: day1.reasoningTokens,
      cacheHitPct: day1.cacheHitPct,
      recordedCostUsd: day1.recordedCostUsd,
      estimatedCostUsd: day1.estimatedCostUsd,
      costUsd: day1.costUsd,
      costStatus: day1.costStatus,
      cacheSavingsUsd: day1.cacheSavingsUsd,
      sessions: day1.sessions,
      records: day1.records,
      unpricedRecords: day1.unpricedRecords,
      unpricedTokens: day1.unpricedTokens,
    },
    {
      day: '2026-02-10',
      tokens: 8410,
      uncachedInputTokens: 3600,
      cachedInputTokens: 3400,
      cacheCreationTokens: 600,
      outputTokens: 750,
      reasoningTokens: 60,
      cacheHitPct: 44.7368,
      recordedCostUsd: 2.5123,
      estimatedCostUsd: 0.0130475,
      costUsd: 2.5253475,
      costStatus: 'mixed',
      cacheSavingsUsd: 1.25,
      sessions: 6,
      records: 8,
      unpricedRecords: 0,
      unpricedTokens: 0,
    }
  );
  assert.deepEqual(
    {
      day: day2.day,
      tokens: day2.tokens,
      uncachedInputTokens: day2.uncachedInputTokens,
      cachedInputTokens: day2.cachedInputTokens,
      cacheCreationTokens: day2.cacheCreationTokens,
      outputTokens: day2.outputTokens,
      reasoningTokens: day2.reasoningTokens,
      cacheHitPct: day2.cacheHitPct,
      recordedCostUsd: day2.recordedCostUsd,
      estimatedCostUsd: day2.estimatedCostUsd,
      costUsd: day2.costUsd,
      costStatus: day2.costStatus,
      cacheSavingsUsd: day2.cacheSavingsUsd,
      sessions: day2.sessions,
      records: day2.records,
      unpricedRecords: day2.unpricedRecords,
      unpricedTokens: day2.unpricedTokens,
    },
    {
      day: '2026-02-11',
      tokens: 3150,
      uncachedInputTokens: 1650,
      cachedInputTokens: 350,
      cacheCreationTokens: 0,
      outputTokens: 1150,
      reasoningTokens: 0,
      cacheHitPct: 17.5,
      recordedCostUsd: 0,
      estimatedCostUsd: 0.016953,
      costUsd: 0.016953,
      costStatus: 'mixed',
      cacheSavingsUsd: 0,
      sessions: 5,
      records: 6,
      unpricedRecords: 2,
      unpricedTokens: 1000,
    }
  );

  assert.equal(report.guardrails, null);
  assert.equal(result.stdout.includes('PRIVATE_PROMPT_SENTINEL'), false);
});

test('date filtering is inclusive, --days anchors on --until, and UTC day boundaries are respected', async (t) => {
  const fixture = await buildFullFixture(t);

  // --days 2 --until 2026-02-11 === 2026-02-10..2026-02-11
  const daysWindow = runJson(['--days', '2', '--until', '2026-02-11', '--json'], fixture);
  assert.equal(daysWindow.result.status, 0, daysWindow.result.stderr);
  assert.equal(daysWindow.report.meta.since, '2026-02-10');
  assert.equal(daysWindow.report.meta.until, '2026-02-11');
  assert.equal(daysWindow.report.meta.days, 2);
  assert.equal(daysWindow.report.totals.tokens, EXPECTED.tokens);
  assert.equal(daysWindow.report.totals.costUsd, EXPECTED.cost);

  // Single day 2026-02-11 only.
  const secondDay = runJson(['--since', '2026-02-11', '--until', '2026-02-11', '--json'], fixture);
  assert.equal(secondDay.result.status, 0, secondDay.result.stderr);
  assert.equal(secondDay.report.meta.days, 1);
  assert.equal(secondDay.report.totals.tokens, 3150);
  assert.equal(secondDay.report.totals.recordedCostUsd, 0);
  assert.equal(secondDay.report.totals.estimatedCostUsd, 0.016953);
  assert.equal(secondDay.report.totals.costUsd, 0.016953);
  assert.equal(secondDay.report.totals.sessions, 5);
  assert.equal(secondDay.report.totals.records, 6);
  assert.equal(secondDay.report.totals.unpricedRecords, 2);
  assert.equal(secondDay.report.days.length, 1);
  assert.equal(secondDay.report.days[0].day, '2026-02-11');
  assert.deepEqual(
    secondDay.report.models.map((row) => [row.source, row.model, row.tokens, row.records]),
    [
      ['t3', 'claude-sonnet-4-5-20250929', 1000, 1],
      ['codex', 'gpt-4.1', 600, 1],
      ['claude', 'claude-3-5-haiku-20241022', 550, 1],
      ['t3', 'unpriced-local-model', 1000, 2],
      ['opencode', 'deepseek-chat', 0, 1],
    ]
  );
  assert.equal(secondDay.report.totals.cacheSavingsUsd, 0);

  // Single day 2026-02-12 only: T3 outside bucket + Claude UTC-offset record.
  const thirdDay = runJson(['--since', '2026-02-12', '--until', '2026-02-12', '--json'], fixture);
  assert.equal(thirdDay.result.status, 0, thirdDay.result.stderr);
  assert.equal(thirdDay.report.totals.tokens, 30000);
  assert.equal(thirdDay.report.totals.recordedCostUsd, 99);
  assert.equal(thirdDay.report.totals.estimatedCostUsd, 0.18);
  assert.equal(thirdDay.report.totals.costUsd, 99.18);
  assert.equal(thirdDay.report.totals.sessions, 10);
  assert.equal(thirdDay.report.totals.records, 10);
  assert.deepEqual(
    thirdDay.report.models.map((row) => [row.source, row.model, row.tokens, row.costUsd]),
    [
      ['t3', 'gpt-5', 10000, 99],
      ['claude', 'claude-3-5-sonnet-20241022', 20000, 0.18],
    ]
  );

  // Single day 2026-02-05 only: the old OpenCode row.
  const opencodeOnlyDay = runJson(['--since', '2026-02-05', '--until', '2026-02-05', '--json'], fixture);
  assert.equal(opencodeOnlyDay.result.status, 0, opencodeOnlyDay.result.stderr);
  assert.equal(opencodeOnlyDay.report.totals.tokens, 9776);
  assert.equal(opencodeOnlyDay.report.totals.recordedCostUsd, 50);
  assert.equal(opencodeOnlyDay.report.totals.estimatedCostUsd, 0);
  assert.equal(opencodeOnlyDay.report.totals.sessions, 1);
  assert.equal(opencodeOnlyDay.report.totals.records, 1);

  // A future window with no data is still a valid, empty report.
  const future = runJson(['--since', '2026-03-01', '--until', '2026-03-07', '--json'], fixture);
  assert.equal(future.result.status, 0, future.result.stderr);
  assert.equal(future.report.totals.tokens, 0);
  assert.equal(future.report.totals.costUsd, 0);
  assert.deepEqual(future.report.models, []);
  assert.equal(future.report.sources.length, 4, 'loaded stores remain listed with zero usage');
  assert.ok(future.report.sources.every((source) => source.tokens === 0 && source.modelCount === 0));
  assert.deepEqual(future.report.meta.warnings, []);
  assert.equal(future.result.stderr, '');
});

test('CSV output contains all model rows with a stable header and no currency formatting', async (t) => {
  const fixture = await buildFullFixture(t);
  const result = runCli([...PERIOD, '--sources', 'codex,claude', '--csv', '--top', '1'], {
    env: fixture.env,
    home: join(fixture.root, 'empty-home'),
  });

  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
  assert.equal(result.stdout.includes('$'), false);
  assert.equal(result.stdout.includes('PRIVATE_PROMPT_SENTINEL'), false);
  assert.ok(result.stdout.endsWith('\n'));

  const parsed = parseCsv(result.stdout);
  assert.deepEqual(parsed.header, [...CSV_HEADERS]);
  assert.equal(parsed.rows.length, 4, '--top does not limit CSV rows');
  assert.deepEqual(
    parsed.rows.map((row) => [row.source, row.provider, row.model]),
    [
      ['claude', 'anthropic', 'claude-3-5-sonnet-20241022'],
      ['codex', 'openai', 'gpt-4.1'],
      ['claude', 'anthropic', 'claude-3-5-haiku-20241022'],
      ['codex', 'openai', 'gpt-4o-mini'],
    ]
  );

  const sonnet = parsed.rows[0];
  assert.equal(sonnet.total_tokens, '3750');
  assert.equal(sonnet.uncached_input_tokens, '1000');
  assert.equal(sonnet.cached_input_tokens, '2000');
  assert.equal(sonnet.cache_creation_tokens, '500');
  assert.equal(sonnet.output_tokens, '250');
  assert.equal(sonnet.reasoning_tokens, '0');
  assert.equal(sonnet.recorded_cost_usd, '0');
  assert.equal(sonnet.estimated_cost_usd, '0.009225');
  assert.equal(sonnet.total_cost_usd, '0.009225');
  assert.equal(sonnet.cost_status, 'estimated');
  assert.equal(sonnet.cache_hit_pct, '57.1429');
  assert.equal(sonnet.sessions, '1');
  assert.equal(sonnet.records, '1');
  assert.equal(sonnet.unpriced_records, '0');

  const mini = parsed.rows[3];
  assert.equal(mini.total_tokens, '1100');
  assert.equal(mini.uncached_input_tokens, '500');
  assert.equal(mini.cached_input_tokens, '500');
  assert.equal(mini.cache_creation_tokens, '0');
  assert.equal(mini.output_tokens, '100');
  assert.equal(mini.reasoning_tokens, '0');
  assert.equal(mini.recorded_cost_usd, '0');
  assert.equal(mini.estimated_cost_usd, '0.0001725');
  assert.equal(mini.total_cost_usd, '0.0001725');
  assert.equal(mini.cost_status, 'estimated');
  assert.equal(mini.sessions, '1');
  assert.equal(mini.records, '1');
  assert.equal(mini.unpriced_records, '0');

  // Full fixture in CSV: 8 model rows.
  const all = runCli([...PERIOD, '--csv'], { env: fixture.env, home: join(fixture.root, 'empty-home') });
  assert.equal(all.status, 0, all.stderr);
  const allParsed = parseCsv(all.stdout);
  assert.equal(allParsed.rows.length, 8);
  assert.equal(allParsed.rows[7].cost_status, 'unpriced');
  assert.equal(allParsed.rows[7].unpriced_tokens, '1000');
});

test('--no-estimate disables estimated costs while preserving recorded costs', async (t) => {
  const fixture = await buildFullFixture(t);
  const { result, report } = runJson([...PERIOD, '--no-estimate', '--json'], fixture);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(report.meta.estimateEnabled, false);

  assert.equal(report.totals.recordedCostUsd, EXPECTED.recorded);
  assert.equal(report.totals.estimatedCostUsd, 0);
  assert.equal(report.totals.costUsd, EXPECTED.recorded);
  assert.equal(report.totals.costStatus, 'recorded');
  assert.equal(report.totals.unpricedRecords, 8);
  assert.equal(report.totals.unpricedTokens, 9300);

  assert.deepEqual(
    report.models.map((row) => [row.source, row.model, row.costStatus, row.costUsd, row.unpricedRecords]),
    [
      ['t3', 'gpt-5', 'recorded', 2.5, 0],
      ['opencode', 'deepseek-chat', 'recorded', 0.0123, 0],
      ['claude', 'claude-3-5-sonnet-20241022', 'unpriced', 0, 1],
      ['codex', 'gpt-4.1', 'unpriced', 0, 2],
      ['codex', 'gpt-4o-mini', 'unpriced', 0, 1],
      ['t3', 'unpriced-local-model', 'unpriced', 0, 2],
      ['t3', 'claude-sonnet-4-5-20250929', 'unpriced', 0, 1],
      ['claude', 'claude-3-5-haiku-20241022', 'unpriced', 0, 1],
    ]
  );
  assert.equal(report.sources.find((source) => source.source === 'codex').costStatus, 'unpriced');
  assert.equal(report.sources.find((source) => source.source === 'claude').costStatus, 'unpriced');
  assert.equal(report.sources.find((source) => source.source === 't3').unpricedRecords, 3);
  assert.equal(report.sources.find((source) => source.source === 'opencode').costStatus, 'recorded');

  const human = runCli([...PERIOD, '--no-estimate'], {
    env: fixture.env,
    home: join(fixture.root, 'empty-home'),
  });
  assert.equal(human.status, 0, human.stderr);
  assert.match(human.stdout, /Total cost: +\$2\.5123\* \(\$2\.5123 recorded, 8 unpriced records\)/);
  assert.match(human.stdout, /\* means records are unpriced/);
  assert.equal(human.stdout.includes('~ means the cost includes estimated pricing'), false);
  assert.match(human.stdout, /\| t3 +\| codex +\| gpt-5 +\|.*\| +\$2\.5000 \|/);
  assert.match(human.stdout, /\| codex +\| openai +\| gpt-4o-mini +\|.*\| +\$0\.00\* \|/);
});

test('--by-source and --by-day add detailed tables without changing the default view', async (t) => {
  const fixture = await buildFullFixture(t);
  const home = join(fixture.root, 'empty-home');

  const defaultRun = runCli(PERIOD, { env: fixture.env, home });
  assert.equal(defaultRun.stdout.includes('Source breakdown'), false);
  assert.equal(defaultRun.stdout.includes('Daily trend'), false);

  const result = runCli([...PERIOD, '--by-source', '--by-day'], { env: fixture.env, home });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
  const out = result.stdout;

  assert.match(out, /Source breakdown\n----------------\n\| +Source +\| +Models +\| +Tokens +\| +Uncached +\| +Cached +\| +CacheWrite +\| +Output +\| +Reasoning +\| +Recorded\$ +\| +Estimated\$ +\| +CacheHit% +\| +Sessions +\| +Records +\|/);
  const breakdownLines = out.split('\n').slice(out.split('\n').indexOf('Source breakdown'));
  const t3Cells = tableCells(breakdownLines.find((line) => line.startsWith('| t3 ')));
  assert.equal(t3Cells[0], 't3');
  assert.equal(t3Cells[1], '3');
  assert.equal(t3Cells[2], '2.5K');
  assert.equal(t3Cells[8], '$2.5000');
  assert.equal(t3Cells[9], '$0.0150*');
  assert.equal(t3Cells[11], '4');
  assert.equal(t3Cells[12], '7');

  const codexCells = tableCells(breakdownLines.find((line) => line.startsWith('| codex ')));
  assert.equal(codexCells[0], 'codex');
  assert.equal(codexCells[1], '2');
  assert.equal(codexCells[8], '$0.00');
  assert.equal(codexCells[9], fmtUsd(0.0052475));
  assert.equal(codexCells[11], '2');
  assert.equal(codexCells[12], '3');

  assert.match(out, /Daily trend\n-----------\n\| +Day +\| +Tokens +\| +Tok% +\| +Cost\$ +\| +Cost% +\| +CacheHit% +\| +Sessions +\| +Records +\|/);
  const day1Cells = tableCells(lineStarting(out, '| 2026-02-10 '));
  assert.equal(day1Cells[0], '2026-02-10');
  assert.equal(day1Cells[3], formatCostCell({ costUsd: 2.5253475, estimatedCostUsd: 0.0130475, unpricedRecords: 0 }));
  assert.equal(day1Cells[6], '6');
  assert.equal(day1Cells[7], '8');

  const day2Cells = tableCells(lineStarting(out, '| 2026-02-11 '));
  assert.equal(day2Cells[0], '2026-02-11');
  assert.equal(day2Cells[3], '~$0.0170*');
  assert.equal(day2Cells[6], '5');
  assert.equal(day2Cells[7], '6');
  assert.equal(out.split('\n').filter((line) => /^\| 2026-02-\d\d /.test(line)).length, 2);
});

test('--sources isolates stores and canonicalizes requested source order', async (t) => {
  const fixture = await buildFullFixture(t);
  const home = join(fixture.root, 'empty-home');

  const t3Only = runJson([...PERIOD, '--sources', 't3', '--json'], fixture);
  assert.equal(t3Only.result.status, 0, t3Only.result.stderr);
  assert.equal(t3Only.result.stderr, '');
  assert.deepEqual(t3Only.report.meta.sourcesRequested, ['t3']);
  assert.deepEqual(t3Only.report.meta.sourcesLoaded, ['t3']);
  assert.equal(t3Only.report.sources.length, 1);
  assert.equal(t3Only.report.totals.tokens, 2460);
  assert.equal(t3Only.report.totals.recordedCostUsd, 2.5);
  assert.equal(t3Only.report.totals.estimatedCostUsd, 0.015);
  assert.equal(t3Only.report.totals.costUsd, 2.515);
  assert.equal(t3Only.report.totals.costStatus, 'mixed');
  assert.equal(t3Only.report.totals.sessions, 4);
  assert.equal(t3Only.report.totals.records, 7);
  assert.equal(t3Only.report.totals.unpricedRecords, 2);
  assert.equal(t3Only.report.models.length, 3);

  const t3Human = runCli([...PERIOD, '--sources', 't3'], { env: fixture.env, home });
  assert.equal(t3Human.status, 0, t3Human.stderr);
  assert.match(t3Human.stdout, /Sources loaded: +t3\n/);
  assert.equal(t3Human.stdout.includes("T3 Code's usage cache can include"), false, 'no overlap note for T3-only view');
  assert.equal(t3Human.stdout.includes('| codex  | openai'), false);

  const codexClaude = runJson([...PERIOD, '--sources', 'codex,claude', '--json'], fixture);
  assert.equal(codexClaude.result.status, 0, codexClaude.result.stderr);
  assert.deepEqual(codexClaude.report.meta.sourcesLoaded, ['codex', 'claude']);
  assert.equal(codexClaude.report.totals.tokens, 7300);
  assert.equal(codexClaude.report.totals.recordedCostUsd, 0);
  assert.equal(codexClaude.report.totals.estimatedCostUsd, 0.0150005);
  assert.equal(codexClaude.report.totals.costStatus, 'estimated');
  assert.equal(codexClaude.report.totals.sessions, 3);
  assert.equal(codexClaude.report.totals.records, 5);
  assert.equal(codexClaude.report.models.length, 4);

  const reversed = runJson([...PERIOD, '--sources', 'opencode,codex', '--json'], fixture);
  assert.equal(reversed.result.status, 0, reversed.result.stderr);
  assert.deepEqual(reversed.report.meta.sourcesRequested, ['codex', 'opencode']);
  assert.deepEqual(reversed.report.meta.sourcesLoaded, ['codex', 'opencode']);
  assert.equal(reversed.report.totals.tokens, 4800);
  assert.equal(reversed.report.totals.recordedCostUsd, 0.0123);
  assert.equal(reversed.report.totals.estimatedCostUsd, 0.0052475);
  assert.equal(reversed.report.totals.sessions, 3);
  assert.equal(reversed.report.totals.records, 5);
});

test('source selection supports auto-detect, store-flag implication, explicit all, and warnings', async (t) => {
  const fixture = await buildFullFixture(t);
  const home = join(fixture.root, 'empty-home');

  // Auto-detect only existing stores; missing stores are silent.
  const partialEnv = {
    T3_USAGE_CACHE: fixture.paths.t3Path,
    CODEX_HOME: fixture.paths.codexHome,
  };
  const autoResult = runCli([...PERIOD, '--json'], { env: partialEnv, home });
  assert.equal(autoResult.status, 0, autoResult.stderr);
  assert.equal(autoResult.stderr, '');
  const autoReport = JSON.parse(autoResult.stdout);
  assert.deepEqual(autoReport.meta.sourcesRequested, ['t3', 'codex', 'claude', 'opencode']);
  assert.deepEqual(autoReport.meta.sourcesLoaded, ['t3', 'codex']);
  assert.deepEqual(autoReport.meta.warnings, []);
  assert.equal(autoReport.totals.tokens, 2460 + 3000);
  assert.equal(autoReport.totals.recordedCostUsd, 2.5);
  assert.equal(autoReport.totals.estimatedCostUsd, 0.015 + 0.0052475);

  // A store-flag override with no --sources selects just that source, even if
  // the ambient environment points at other stores.
  const implied = runJson([...PERIOD, '--t3-cache', fixture.paths.t3Path, '--json'], fixture);
  assert.equal(implied.result.status, 0, implied.result.stderr);
  assert.deepEqual(implied.report.meta.sourcesRequested, ['t3']);
  assert.deepEqual(implied.report.meta.sourcesLoaded, ['t3']);
  assert.deepEqual(implied.report.meta.warnings, []);
  assert.equal(implied.report.totals.tokens, 2460);

  // Explicit --sources all uses every store-flag override.
  const viaFlags = runJson(
    [
      ...PERIOD,
      '--sources',
      'all',
      '--t3-cache',
      fixture.paths.t3Path,
      '--codex-dir',
      fixture.paths.sessionsDir,
      '--claude-dir',
      fixture.paths.projectsDir,
      '--opencode-db',
      fixture.paths.opencodeDb,
      '--json',
    ],
    fixture,
    { env: {}, home }
  );
  assert.equal(viaFlags.result.status, 0, viaFlags.result.stderr);
  assert.deepEqual(viaFlags.report.meta.sourcesLoaded, ['t3', 'codex', 'claude', 'opencode']);
  assert.deepEqual(viaFlags.report.meta.warnings, []);
  assert.equal(viaFlags.report.totals.tokens, EXPECTED.tokens);
  assert.equal(viaFlags.report.totals.costUsd, EXPECTED.cost);

  // A store flag for a source excluded by --sources is ignored with a warning.
  const ignored = runJson(
    [...PERIOD, '--sources', 't3', '--codex-dir', fixture.paths.sessionsDir, '--json'],
    fixture
  );
  assert.equal(ignored.result.status, 0, ignored.result.stderr);
  assert.deepEqual(ignored.report.meta.sourcesLoaded, ['t3']);
  assert.deepEqual(ignored.report.meta.warnings, [
    '--codex-dir was provided but source "codex" is not selected by --sources; ignoring it.',
  ]);
  assert.equal(ignored.report.totals.tokens, 2460);

  // Explicitly requested missing store warns and skips; available ones still load.
  const missingClaude = join(fixture.root, 'missing-claude');
  const missing = runJson(
    [...PERIOD, '--sources', 't3,claude', '--t3-cache', fixture.paths.t3Path, '--claude-dir', missingClaude, '--json'],
    fixture
  );
  assert.equal(missing.result.status, 0, missing.result.stderr);
  assert.deepEqual(missing.report.meta.sourcesLoaded, ['t3']);
  assert.deepEqual(missing.report.meta.warnings, [
    `claude: store not found at ${missingClaude} (skipped)`,
  ]);
  assert.equal(missing.report.totals.tokens, 2460);

  // CSV stays machine-readable when there are warnings; warnings go to stderr.
  const csvWarning = runCli(
    [...PERIOD, '--sources', 't3,claude', '--t3-cache', fixture.paths.t3Path, '--claude-dir', missingClaude, '--csv'],
    { env: fixture.env, home }
  );
  assert.equal(csvWarning.status, 0, csvWarning.stderr);
  const parsed = parseCsv(csvWarning.stdout);
  assert.equal(parsed.rows.length, 3);
  assert.equal(csvWarning.stderr, `ai-usage-report: warning: claude: store not found at ${missingClaude} (skipped)\n`);

  // JSON carries the warning in meta instead of polluting stderr.
  const jsonWarning = runJson(
    [...PERIOD, '--sources', 't3,claude', '--t3-cache', fixture.paths.t3Path, '--claude-dir', missingClaude, '--json'],
    fixture
  );
  assert.equal(jsonWarning.result.status, 0, jsonWarning.result.stderr);
  assert.equal(jsonWarning.result.stderr, '');
  assert.match(jsonWarning.report.meta.warnings[0], /claude: store not found/);
});

test('default all-sources run with no stores is graceful, with a clear warning', (t) => {
  const home = tempDir(t, 'ai-usage-report-empty-home-');

  const json = runCli([...PERIOD, '--json'], { env: {}, home });
  assert.equal(json.status, 0, json.stderr);
  assert.equal(json.stderr, '');
  const report = JSON.parse(json.stdout);
  assert.deepEqual(report.meta.sourcesRequested, ['t3', 'codex', 'claude', 'opencode']);
  assert.deepEqual(report.meta.sourcesLoaded, []);
  assert.equal(report.meta.warnings.length, 1);
  assert.match(report.meta.warnings[0], /^No supported local usage stores found/);
  assert.equal(report.totals.tokens, 0);
  assert.equal(report.totals.costUsd, 0);
  assert.equal(report.totals.sessions, 0);
  assert.deepEqual(report.models, []);
  assert.deepEqual(report.sources, []);
  assert.deepEqual(report.days, []);

  const human = runCli(PERIOD, { env: {}, home });
  assert.equal(human.status, 0, human.stderr);
  assert.equal(human.stderr, '');
  assert.match(human.stdout, /Sources loaded: +none/);
  assert.match(human.stdout, /No supported local usage stores were found or loaded\./);
  assert.match(human.stdout, /No usage in the selected period\./);
  assert.match(human.stdout, /Warnings\n--------\n- No supported local usage stores found/);
});

test('guardrails policies drive human/JSON output and exit codes', async (t) => {
  const fixture = await buildFullFixture(t);
  const home = join(fixture.root, 'empty-home');
  const policiesDir = tempDir(t, 'ai-usage-report-policies-');

  const failPolicy = writeFixture(
    policiesDir,
    'fail.json',
    JSON.stringify({
      version: 1,
      name: 'Strict budget',
      rules: [
        {
          id: 'budget-fail',
          type: 'cost',
          severity: 'fail',
          description: 'Total spend for the period must stay under $1.',
          maxCostUsd: 1,
        },
      ],
    })
  );
  const warnPolicy = writeFixture(
    policiesDir,
    'warn.json',
    JSON.stringify({
      version: 1,
      name: 'Soft budget',
      rules: [{ id: 'budget-warn', type: 'cost', maxCostUsd: 1 }],
    })
  );

  // Warn severity: report still exits 0.
  const warnHuman = runCli([...PERIOD, '--guardrails', warnPolicy], { env: fixture.env, home });
  assert.equal(warnHuman.status, 0, warnHuman.stderr);
  assert.equal(warnHuman.stderr, '');
  assert.match(warnHuman.stdout, /Guardrails \(Soft budget\)/);
  assert.match(warnHuman.stdout, /\[WARN\] budget-warn \(cost\): \$2\.5423 > \$1\.0000 limit/);
  assert.match(warnHuman.stdout, /Policy result: WARN \(0 ok, 1 warn, 0 fail\)/);

  // Fail severity: valid JSON report is still emitted, exit code becomes 1.
  const failJson = runJson([...PERIOD, '--guardrails', failPolicy, '--json'], fixture);
  assert.equal(failJson.result.status, 1);
  assert.equal(failJson.result.stderr, '');
  assert.ok(failJson.report);
  assert.equal(failJson.report.totals.tokens, EXPECTED.tokens);
  assert.equal(failJson.report.guardrails.name, 'Strict budget');
  assert.equal(failJson.report.guardrails.status, 'FAIL');
  assert.equal(failJson.report.guardrails.ok, false);
  assert.deepEqual(failJson.report.guardrails.summary, { ok: 0, warn: 0, fail: 1 });
  const [rule] = failJson.report.guardrails.rules;
  assert.equal(rule.id, 'budget-fail');
  assert.equal(rule.status, 'FAIL');
  assert.equal(rule.severity, 'fail');
  assert.equal(rule.type, 'cost');
  assert.equal(rule.costUsd, EXPECTED.cost);
  assert.equal(rule.maxCostUsd, 1);
  assert.equal(rule.matchedRows, 8);
  assert.equal(rule.description, 'Total spend for the period must stay under $1.');
  assert.match(rule.message, /\$2\.5423 > \$1\.0000 limit/);

  // Fail severity in human mode: report plus failure exit code.
  const failHuman = runCli([...PERIOD, '--guardrails', failPolicy], { env: fixture.env, home });
  assert.equal(failHuman.status, 1);
  assert.equal(failHuman.stderr, '');
  assert.match(failHuman.stdout, /AI Usage Report/);
  assert.match(failHuman.stdout, /\[FAIL\] budget-fail \(cost\): \$2\.5423 > \$1\.0000 limit/);
  assert.match(failHuman.stdout, /Policy result: FAIL \(0 ok, 0 warn, 1 fail\)/);

  // Fail severity in CSV mode: pure CSV on stdout, exit code 1.
  const failCsv = runCli([...PERIOD, '--guardrails', failPolicy, '--csv'], { env: fixture.env, home });
  assert.equal(failCsv.status, 1);
  assert.equal(failCsv.stderr, '');
  const csv = parseCsv(failCsv.stdout);
  assert.equal(csv.rows.length, 8);
  assert.equal(failCsv.stdout.includes('Strict budget'), false);

  // The shipped example policy loads through the CLI.
  const example = runJson(
    [...PERIOD, '--guardrails', join(REPO_ROOT, 'examples', 'guardrails.example.json'), '--json'],
    fixture
  );
  assert.equal(example.result.status, 1);
  assert.equal(example.result.stderr, '');
  assert.equal(example.report.guardrails.name, 'Example engineering usage policy');
  assert.deepEqual(example.report.guardrails.rules.map((item) => item.id), [
    'premium-models-share',
    'frontier-model-budget',
    'period-budget',
    'retired-models',
  ]);
  assert.equal(
    example.report.guardrails.rules.find((item) => item.id === 'retired-models').status,
    'FAIL'
  );
});

test('invalid or unreadable guardrails configs fail fast with exit code 2', (t) => {
  const dir = tempDir(t, 'ai-usage-report-bad-policies-');
  const missing = join(dir, 'missing.json');
  const badJson = writeFixture(dir, 'bad.json', '{ nope');
  const badRule = writeFixture(
    dir,
    'bad-rule.json',
    JSON.stringify({ version: 1, rules: [{ id: 'x', type: 'cost' }] })
  );
  const badShape = writeFixture(dir, 'bad-shape.json', '[]');

  const cases = [
    [missing, /Cannot read guardrails config ".*missing\.json": ENOENT/],
    [badJson, /Cannot parse guardrails config ".*bad\.json" as JSON/],
    [badRule, /Invalid guardrails config ".*bad-rule\.json": .*"maxCostUsd" is required/],
    [badShape, /Invalid guardrails config ".*bad-shape\.json": expected a JSON object/],
  ];

  for (const [policyPath, pattern] of cases) {
    // Even with no stores configured, policy validation happens first.
    const result = runCli(['--guardrails', policyPath, '--json'], { env: {}, home: dir });
    assert.equal(result.status, 2, `${policyPath}: ${result.stderr}`);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /^ai-usage-report: /);
    assert.match(result.stderr, pattern);
    assert.match(result.stderr, /Run "ai-usage-report --help" for usage\./);
  }
});

test('--help, -h, --version, and -v print the expected text', () => {
  const help = runCli(['--help'], { env: {} });
  assert.equal(help.status, 0);
  assert.equal(help.stderr, '');
  assert.match(help.stdout, new RegExp(`^ai-usage-report ${VERSION.replace(/\./g, '\\.')} — private, offline`));
  for (const flag of [
    '--sources <list>',
    '--days <N>',
    '--since <YYYY-MM-DD>',
    '--until <YYYY-MM-DD>',
    '--top <N>',
    '--by-source',
    '--by-day',
    '--json',
    '--csv',
    '--no-estimate',
    '--guardrails <path>',
    '--t3-cache <path>',
    '--codex-dir <path>',
    '--claude-dir <path>',
    '--opencode-db <path>',
    '--help',
    '--version',
  ]) {
    assert.ok(help.stdout.includes(flag), `help is missing ${flag}`);
  }
  assert.match(help.stdout, /T3_USAGE_CACHE, CODEX_HOME, CLAUDE_CONFIG_DIR, OPENCODE_DATA_DIR/);
  assert.match(help.stdout, /never prompt or message text/);
  assert.match(help.stdout, /never makes network requests/);

  const shortHelp = runCli(['-h'], { env: {} });
  assert.equal(shortHelp.status, 0);
  assert.equal(shortHelp.stdout, help.stdout);

  for (const flag of ['--version', '-v']) {
    const version = runCli([flag]);
    assert.equal(version.status, 0);
    assert.equal(version.stderr, '');
    assert.equal(version.stdout, `${VERSION}\n`);
  }
});

test('invalid CLI usage exits 2 with a helpful message', () => {
  const cases = [
    [['--days', '2', '--until', '0000-01-01'], /must produce a valid start date/],
    [['--days', '0'], /--days must be a positive integer/],
    [['--days', '-1'], /--days must be a positive integer/],
    [['--days', 'abc'], /--days must be a positive integer/],
    [['--days', '1.5'], /--days must be a positive integer/],
    [['--days'], /missing value for --days/],
    [['--top', '0'], /--top must be a positive integer/],
    [['--top', '1.5'], /--top must be a positive integer/],
    [['--top'], /missing value for --top/],
    [['--since', '2026-02-30'], /--since must be a valid date in YYYY-MM-DD format/],
    [['--since', '2026-2-1'], /--since must be a valid date in YYYY-MM-DD format/],
    [['--until', 'nope'], /--until must be a valid date in YYYY-MM-DD format/],
    [['--until'], /missing value for --until/],
    [['--since', '2026-03-02', '--until', '2026-03-01'], /--since \(2026-03-02\) is after --until \(2026-03-01\)/],
    [['--json', '--csv'], /--json and --csv cannot be used together/],
    [['--csv', '--json'], /--json and --csv cannot be used together/],
    [['--bogus'], /unknown option: --bogus/],
    [['--bogus=1'], /unknown option: --bogus/],
    [['positional'], /unexpected argument: positional/],
    [['-x'], /unknown option: -x/],
    [['--json=true'], /--json does not take a value/],
    [['--by-day=yes'], /--by-day does not take a value/],
    [['--sources', 'nope'], /unknown source: nope\. Valid sources: t3, codex, claude, opencode, all/],
    [['--sources', 't3,bad,claude'], /unknown source: bad/],
    [['--sources', 'all,t3'], /--sources "all" cannot be combined with other sources/],
    [['--sources='], /--sources must be a comma-separated list/],
    [['--sources'], /missing value for --sources/],
    [['--t3-cache'], /missing value for --t3-cache/],
    [['--t3-cache='], /--t3-cache requires a non-empty path/],
    [['--guardrails'], /missing value for --guardrails/],
  ];

  for (const [args, pattern] of cases) {
    const result = runCli(args, { env: {} });
    assert.equal(result.status, 2, `${args.join(' ')}: ${result.stderr}`);
    assert.equal(result.stdout, '', `${args.join(' ')} wrote to stdout`);
    assert.match(result.stderr, /^ai-usage-report: /);
    assert.match(result.stderr, pattern, `${args.join(' ')}: ${result.stderr}`);
    assert.match(result.stderr, /Run "ai-usage-report --help" for usage\./);
  }
});

test('corrupt sources are skipped with warnings while healthy sources still load', async (t) => {
  const fixture = await buildFullFixture(t);
  const home = join(fixture.root, 'empty-home');
  const badDir = tempDir(t, 'ai-usage-report-corrupt-');
  const badT3 = writeFixture(badDir, 'bad-t3.json', '{ definitely not json');
  writeFixture(badDir, 'opencode.db', 'this is not a sqlite database');

  const json = runJson([...PERIOD, '--sources', 't3,codex', '--json'], fixture, {
    env: { T3_USAGE_CACHE: badT3 },
  });
  assert.equal(json.result.status, 0, json.result.stderr);
  assert.equal(json.result.stderr, '');
  assert.deepEqual(json.report.meta.sourcesLoaded, ['codex']);
  assert.equal(json.report.meta.warnings.length, 1);
  assert.match(json.report.meta.warnings[0], /^t3: Cannot parse T3 Code cache .*bad-t3\.json.* as JSON/);
  assert.equal(json.report.totals.tokens, 3000);
  assert.equal(json.report.totals.estimatedCostUsd, 0.0052475);
  assert.equal(json.report.sources.length, 1);

  const human = runCli([...PERIOD, '--sources', 't3,codex'], {
    env: { ...fixture.env, T3_USAGE_CACHE: badT3 },
    home,
  });
  assert.equal(human.status, 0, human.stderr);
  assert.match(human.stdout, /Warnings\n--------\n- t3: Cannot parse T3 Code cache/);
  assert.match(human.stdout, /Models \(top 2 of 2, sorted by cost\)/);

  // A corrupt OpenCode database exercises the node:sqlite -> sqlite3 fallback error path.
  const badOpenCode = runJson([...PERIOD, '--sources', 'opencode', '--json'], fixture, {
    env: { OPENCODE_DATA_DIR: badDir },
    home,
  });
  assert.equal(badOpenCode.result.status, 0, badOpenCode.result.stderr);
  assert.equal(badOpenCode.result.stderr, '');
  assert.deepEqual(badOpenCode.report.meta.sourcesLoaded, []);
  assert.equal(badOpenCode.report.totals.tokens, 0);
  assert.equal(badOpenCode.report.meta.warnings.length, 1);
  assert.match(badOpenCode.report.meta.warnings[0], /^opencode: Cannot read OpenCode database/);
  assert.match(badOpenCode.report.meta.warnings[0], /node:sqlite:/);
});
