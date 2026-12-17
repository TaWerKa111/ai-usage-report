import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildReport } from '../src/aggregate.mjs';
import {
  CSV_HEADERS,
  csvEscape,
  fmtInt,
  fmtPct,
  fmtTokens,
  fmtUsd,
  formatCostCell,
  renderCsv,
  renderTable,
} from '../src/format.mjs';
import { validateGuardrailsConfig } from '../src/guardrails.mjs';
import { renderCsvReport, renderHumanReport, renderJsonReport } from '../src/render.mjs';
import { parseCsv } from './helpers.mjs';

const tokenFields = (overrides = {}) => ({
  uncachedInputTokens: 0,
  cachedInputTokens: 0,
  cacheCreationTokens: 0,
  outputTokens: 0,
  reasoningTokens: 0,
  ...overrides,
});

test('number formatters are stable and readable', () => {
  assert.equal(fmtInt(1234567), '1,234,567');
  assert.equal(fmtInt('not-a-number'), '0');
  assert.equal(fmtTokens(0), '0');
  assert.equal(fmtTokens(999), '999');
  assert.equal(fmtTokens(1000), '1.0K');
  assert.equal(fmtTokens(1500), '1.5K');
  assert.equal(fmtTokens(1_234_567), '1.23M');
  assert.equal(fmtTokens(1_234_567_890), '1.23B');
  assert.equal(fmtTokens(2_000_000_000_000), '2.00T');
  assert.equal(fmtTokens(-1500), '-1.5K');

  assert.equal(fmtUsd(0), '$0.00');
  assert.equal(fmtUsd(0.00001), '<$0.0001');
  assert.equal(fmtUsd(0.0001), '$0.0001');
  assert.equal(fmtUsd(1.23456), '$1.2346');
  assert.equal(fmtUsd(12.5), '$12.5000');
  assert.equal(fmtUsd(100), '$100.00');
  assert.equal(fmtUsd(1234.567), '$1234.57');
  assert.equal(fmtUsd('bad'), '$0.00');

  assert.equal(fmtPct(59.1304), '59.1%');
  assert.equal(fmtPct(0), '0.0%');
  assert.equal(fmtPct(12.345, 2), '12.35%');

  assert.equal(formatCostCell({ costUsd: 1.2, estimatedCostUsd: 0, unpricedRecords: 0 }), '$1.2000');
  assert.equal(formatCostCell({ costUsd: 1.7, estimatedCostUsd: 0.5, unpricedRecords: 0 }), '~$1.7000');
  assert.equal(formatCostCell({ costUsd: 0, estimatedCostUsd: 0, unpricedRecords: 2 }), '$0.00*');
  assert.equal(formatCostCell({ costUsd: 1.7, estimatedCostUsd: 0.5, unpricedRecords: 2 }), '~$1.7000*');
});

test('renderTable aligns columns and escapes pipes and newlines', () => {
  const lines = renderTable(
    ['Name', 'Value'],
    [
      ['short', '1'],
      ['long|name', '22'],
      ['multi\nline', '333'],
    ],
    ['left', 'right']
  );
  assert.equal(lines.length, 5);
  assert.equal(lines[0], '| Name       | Value |');
  assert.equal(lines[1], '| ---------- | ----: |');
  assert.equal(lines[2], '| short      |     1 |');
  assert.equal(lines[3], '| long\\|name |    22 |');
  assert.equal(lines[4], '| multi line |   333 |');
  assert.ok(lines.every((line) => !line.endsWith(' ')));
});

test('csvEscape and renderCsv quote commas, quotes, and newlines and expose all documented columns', () => {
  assert.equal(csvEscape('plain'), 'plain');
  assert.equal(csvEscape('a,b'), '"a,b"');
  assert.equal(csvEscape('a"b'), '"a""b"');
  assert.equal(csvEscape('a\nb'), '"a\nb"');
  assert.equal(csvEscape(null), '');

  const report = buildReport({
    sourceResults: [
      {
        source: 't3',
        path: '/fixture.json',
        records: [
          {
            source: 't3',
            day: '2026-02-10',
            provider: 'acme, "inc"',
            model: 'model\nwith, "specials"',
            totals: tokenFields({ uncachedInputTokens: 10, cachedInputTokens: 5, outputTokens: 2 }),
            records: 1,
            sessions: 1,
            sessionId: null,
            hasRecordedCost: true,
            recordedCostUsd: 1.5,
            cacheSavingsUsd: 0.25,
          },
        ],
        info: {},
      },
    ],
    requestedSources: ['t3'],
    since: '2026-02-10',
    until: '2026-02-10',
    generatedAt: '2026-02-11T00:00:00.000Z',
  });

  const csv = renderCsvReport(report);
  assert.equal(csv, renderCsv(report));
  assert.ok(csv.endsWith('\n'));
  assert.ok(csv.includes('"acme, ""inc"""'));
  assert.ok(csv.includes('"model\nwith, ""specials"""'));

  const parsed = parseCsv(csv);
  assert.deepEqual(parsed.header, [...CSV_HEADERS]);
  assert.equal(parsed.rows.length, 1);
  const row = parsed.rows[0];
  assert.equal(row.source, 't3');
  assert.equal(row.provider, 'acme, "inc"');
  assert.equal(row.model, 'model\nwith, "specials"');
  assert.equal(row.total_tokens, '17');
  assert.equal(row.cached_input_tokens, '5');
  assert.equal(row.recorded_cost_usd, '1.5');
  assert.equal(row.estimated_cost_usd, '0');
  assert.equal(row.total_cost_usd, '1.5');
  assert.equal(row.cost_status, 'recorded');
  assert.equal(row.cache_savings_usd, '0.25');
  assert.equal(row.sessions, '1');
  assert.equal(row.records, '1');
  assert.equal(row.unpriced_records, '0');

  const emptyCsv = renderCsv(buildReport({ since: '2026-02-10', until: '2026-02-10', generatedAt: '2026-02-11T00:00:00.000Z' }));
  assert.equal(emptyCsv, `${CSV_HEADERS.join(',')}\n`);
});

test('renderJsonReport emits pretty JSON with a trailing newline', () => {
  const report = buildReport({ since: '2026-02-10', until: '2026-02-10', generatedAt: '2026-02-11T00:00:00.000Z' });
  const text = renderJsonReport(report);
  assert.ok(text.endsWith('}\n'));
  assert.match(text, /\n  "meta": \{\n/);
  assert.deepEqual(JSON.parse(text), report);
});

function humanFixtureReport() {
  const sourceResults = [
    {
      source: 't3',
      path: '/fixtures/t3.json',
      records: [
        {
          source: 't3',
          day: '2026-02-10',
          provider: 'codex',
          model: 'gpt-5',
          totals: tokenFields({ uncachedInputTokens: 1000 }),
          records: 1,
          sessions: 1,
          sessionId: null,
          hasRecordedCost: true,
          recordedCostUsd: 1,
          cacheSavingsUsd: 0.5,
        },
      ],
      warnings: [],
      info: {},
    },
    {
      source: 'codex',
      path: '/fixtures/codex',
      records: [
        {
          source: 'codex',
          day: '2026-02-10',
          provider: 'openai',
          model: 'gpt-4o',
          totals: tokenFields({ uncachedInputTokens: 1_000_000 }),
          records: 1,
          sessions: null,
          sessionId: 'codex-1',
          hasRecordedCost: false,
          recordedCostUsd: 0,
          cacheSavingsUsd: 0,
        },
        {
          source: 'codex',
          day: '2026-02-10',
          provider: 'openai',
          model: 'unknown-private',
          totals: tokenFields({ uncachedInputTokens: 500 }),
          records: 2,
          sessions: null,
          sessionId: 'codex-2',
          hasRecordedCost: false,
          recordedCostUsd: 0,
          cacheSavingsUsd: 0,
        },
      ],
      warnings: [],
      info: {},
    },
  ];
  const guardrails = validateGuardrailsConfig(
    {
      version: 1,
      name: 'Demo policy',
      description: 'Policy used in renderer tests.',
      rules: [
        {
          id: 'premium-share',
          type: 'share',
          severity: 'fail',
          description: 'Too many tokens on GPT-family models.',
          models: ['gpt-*'],
          maxTokenSharePct: 1,
        },
        { id: 'tiny-budget', type: 'cost', maxCostUsd: 1.5 },
      ],
    },
    'test config'
  );
  return buildReport({
    sourceResults,
    requestedSources: ['t3', 'codex'],
    warnings: ['t3: example load warning'],
    since: '2026-02-10',
    until: '2026-02-10',
    top: 2,
    guardrails,
    generatedAt: '2026-02-11T00:00:00.000Z',
  });
}

test('renderHumanReport includes compact source summary, model table markers, guardrails, warnings, and notes', () => {
  const report = humanFixtureReport();
  const text = renderHumanReport(report);

  assert.match(text, /^AI Usage Report\n===============\n/);
  assert.match(text, /Period: +2026-02-10 \.\. 2026-02-10 \(1 day, UTC\)/);
  assert.match(text, /Sources loaded: +t3, codex/);
  assert.match(text, /Total tokens: +1\.00M \(1,001,500\)/);
  assert.match(text, /Total cost: +~\$3\.5000\* \(\$1\.0000 recorded, \$2\.5000 estimated, 2 unpriced records\)/);
  assert.match(text, /Cache hit rate: +0\.0%/);
  assert.match(text, /Sessions \/ records: +3 \/ 4/);
  assert.match(text, /Reported cache savings: \$0\.5000 \(recorded by T3 Code\)/);

  // Compact source summary is always present.
  assert.match(text, /Sources\n-------\n\| Source \| Models \| Tokens \| +Cost\$ +\| +CacheHit% \| Sessions \|/);
  assert.match(text, /\| t3 +\| +1 \| +1\.0K \| +\$1\.0000 \| +0\.0% \| +1 \|/);
  assert.match(text, /\| codex +\| +2 \| +1\.00M \| +~\$2\.5000\* \| +0\.0% \| +2 \|/);

  // Model table is truncated to --top and sorted by cost.
  assert.match(text, /Models \(top 2 of 3, sorted by cost\)/);
  assert.match(text, /\| codex +\| openai +\| gpt-4o +\| +1\.00M \| +99\.9% \| +~\$2\.5000 \|/);
  assert.match(text, /\| t3 +\| codex +\| gpt-5 +\| +1\.0K \| +0\.1% \| +\$1\.0000 \|/);
  assert.match(text, /\.\.\. 1 more model\(s\) not shown \(500, \$0\.00\); use --top to show more\./);

  // Optional sections are absent unless requested.
  assert.equal(text.includes('Source breakdown'), false);
  assert.equal(text.includes('Daily trend'), false);

  // Guardrails, warnings, and notes.
  assert.match(text, /Guardrails \(Demo policy\)/);
  assert.match(text, /\[FAIL\] premium-share \(share\): tokens 99\.95% > 1% limit/);
  assert.match(text, /Too many tokens on GPT-family models\./);
  assert.match(text, /\[WARN\] tiny-budget \(cost\): \$3\.5000 > \$1\.5000 limit/);
  assert.match(text, /Policy result: FAIL \(0 ok, 1 warn, 1 fail\)/);
  assert.match(text, /Warnings\n--------\n- t3: example load warning/);
  assert.match(text, /Notes\n-----\n- ~ means the cost includes estimated pricing/);
  assert.match(text, /\* means records are unpriced/);
  assert.match(text, /T3 Code's usage cache can include Codex\/OpenCode usage/);
  assert.equal(text.endsWith('\n'), true);
  assert.equal(text.endsWith('\n\n'), false);
});

test('renderHumanReport adds detailed breakdown and daily trend tables only when requested', () => {
  const report = humanFixtureReport();
  const text = renderHumanReport(report, { bySource: true, byDay: true });

  assert.match(text, /Source breakdown\n----------------\n\| Source \| Models \| Tokens \| Uncached \| Cached \| CacheWrite \| Output \| Reasoning \| Recorded\$ \| Estimated\$ \| CacheHit% \| Sessions \| Records \|/);
  assert.match(text, /\| codex +\| +2 \| +1\.00M \| +1\.00M \| +0 .*\| +\$0\.00 \| +\$2\.5000\* \|/);
  assert.match(text, /Daily trend\n-----------\n\| +Day +\| +Tokens +\| +Tok% +\| +Cost\$ +\| +Cost% +\| +CacheHit% +\| +Sessions +\| +Records +\|/);
  assert.match(text, /\| 2026-02-10 \| +1\.00M \| +100\.0% \| +~\$3\.5000\* \| +100\.0% \| +0\.0% \| +3 \| +4 \|/);
});

test('renderHumanReport handles empty reports and empty optional sections', () => {
  const empty = buildReport({
    sourceResults: [],
    requestedSources: ['t3', 'codex', 'claude', 'opencode'],
    warnings: ['No supported local usage stores found'],
    since: '2026-02-10',
    until: '2026-02-16',
    generatedAt: '2026-02-17T00:00:00.000Z',
  });
  const text = renderHumanReport(empty, { bySource: true, byDay: true });
  assert.match(text, /Sources loaded: +none/);
  assert.match(text, /Total cost: +\$0\.00/);
  assert.match(text, /No supported local usage stores were found or loaded\./);
  assert.match(text, /No usage in the selected period\./);
  assert.match(text, /Source breakdown\n----------------\nNo sources loaded\./);
  assert.match(text, /Daily trend\n-----------\nNo daily usage in the selected period\./);
  assert.match(text, /Warnings\n--------\n- No supported local usage stores found/);
  assert.equal(text.includes('Notes'), false);
  assert.equal(text.includes('Guardrails'), false);
});

test('CSV neutralizes formula prefixes and preserves signed numeric cells', () => {
  for (const prefix of ['=', '+', '-', '@', '\t']) {
    assert.equal(csvEscape(prefix + 'text'), "'" + prefix + 'text');
  }
  assert.equal(csvEscape('\rtext'), '"\'\rtext"');
  assert.equal(csvEscape('=SUM(1,2)'), '"\'=SUM(1,2)"');
  assert.equal(csvEscape('-12.34'), '-12.34');
  assert.equal(csvEscape(-1e-9), '-1e-9');
});
