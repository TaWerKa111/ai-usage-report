import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';

import {
  compileModelGlob,
  evaluateGuardrails,
  loadGuardrails,
  matchesModelPatterns,
  validateGuardrailsConfig,
} from '../src/guardrails.mjs';
import { cacheHitPctOf, tokensOf } from '../src/utils.mjs';
import { REPO_ROOT, tempDir, writeFixture } from './helpers.mjs';

function makeRow({
  model = 'gpt-5',
  provider = 'openai',
  uncachedInputTokens = 600,
  cachedInputTokens = 300,
  cacheCreationTokens = 100,
  outputTokens = 0,
  reasoningTokens = 0,
  costUsd = 10,
  records = 1,
  sessions = 1,
} = {}) {
  const tokenFields = {
    uncachedInputTokens,
    cachedInputTokens,
    cacheCreationTokens,
    outputTokens,
    reasoningTokens,
  };
  return {
    source: 'codex',
    provider,
    model,
    ...tokenFields,
    tokens: tokensOf(tokenFields),
    cacheHitPct: cacheHitPctOf(tokenFields),
    costUsd,
    records,
    sessions,
  };
}

function reportFixture() {
  // Grand: 4,000 tokens and $100. gpt-5: 25% tokens / 30% cost. opus: 75% / 70%.
  const rows = [
    makeRow({ model: 'gpt-5', provider: 'openai', uncachedInputTokens: 600, cachedInputTokens: 300, cacheCreationTokens: 100, costUsd: 30, records: 3, sessions: 2 }),
    makeRow({ model: 'claude-opus-4', provider: 'anthropic', uncachedInputTokens: 1000, cachedInputTokens: 1500, cacheCreationTokens: 500, outputTokens: 0, costUsd: 70, records: 4, sessions: 2 }),
  ];
  const totals = {
    tokens: 4000,
    costUsd: 100,
  };
  return { rows, totals };
}

function config(rules, extra = {}) {
  return validateGuardrailsConfig({ version: 1, name: 'Test policy', rules, ...extra }, 'test config');
}

test('glob matching is anchored, case-insensitive, and also checks provider/model', () => {
  assert.equal(compileModelGlob('gpt-5*').test('gpt-5-mini'), true);
  assert.equal(compileModelGlob('gpt-5').test('gpt-50'), false);
  assert.equal(compileModelGlob('gpt-?.5').test('gpt-4.5'), true);
  assert.equal(compileModelGlob('gpt-?.5').test('gpt-4.55'), false);
  assert.equal(matchesModelPatterns('openai', 'GPT-5-MINI', ['gpt-5-mini']), true);
  assert.equal(matchesModelPatterns('anthropic', 'claude-opus-4', ['anthropic/*']), true);
  assert.equal(matchesModelPatterns('openai', 'claude-opus-4', ['anthropic/*']), false);
  assert.equal(matchesModelPatterns('openai', 'claude-opus-4', ['claude-opus-*']), true);
  assert.equal(matchesModelPatterns('openai', 'gpt-5', ['claude-*', 'deepseek-*']), false);
});

test('share rules evaluate token and cost share thresholds with warn/fail severity', () => {
  const { rows, totals } = reportFixture();
  const policy = config([
    {
      id: 'premium-share',
      type: 'share',
      models: ['gpt-5*'],
      maxTokenSharePct: 20,
      maxCostSharePct: 25,
      description: 'Keep gpt-5 usage in check.',
    },
  ]);
  const result = evaluateGuardrails(policy, { rows, totals });
  assert.equal(result.name, 'Test policy');
  assert.equal(result.status, 'WARN');
  assert.equal(result.ok, true);
  assert.deepEqual(result.summary, { ok: 0, warn: 1, fail: 0 });
  const [rule] = result.rules;
  assert.equal(rule.status, 'WARN');
  assert.equal(rule.severity, 'warn');
  assert.equal(rule.tokens, 1000);
  assert.equal(rule.tokenSharePct, 25);
  assert.equal(rule.costUsd, 30);
  assert.equal(rule.costSharePct, 30);
  assert.equal(rule.cacheHitPct, 30); // 300 / (600 + 300 + 100)
  assert.equal(rule.records, 3);
  assert.equal(rule.sessions, 2);
  assert.equal(rule.matchedRows, 1);
  assert.deepEqual(rule.matchedModels, ['gpt-5']);
  assert.equal(rule.maxTokenSharePct, 20);
  assert.equal(rule.maxCostSharePct, 25);
  assert.equal(rule.message, 'tokens 25% > 20% limit, cost 30% > 25% limit');
});

test('share rules pass at or under the limit, with only one limit, and with no matched usage', () => {
  const { rows, totals } = reportFixture();
  const okPolicy = config([
    { id: 'exact-limit', type: 'share', models: ['gpt-5'], maxTokenSharePct: 25, maxCostSharePct: 30 },
    { id: 'cost-only', type: 'share', models: ['anthropic/*'], maxCostSharePct: 80, severity: 'fail' },
    { id: 'no-usage', type: 'share', models: ['does-not-exist-*'], maxTokenSharePct: 0, maxCostSharePct: 0 },
  ]);
  const result = evaluateGuardrails(okPolicy, { rows, totals });
  assert.equal(result.status, 'OK');
  assert.equal(result.ok, true);
  assert.deepEqual(result.summary, { ok: 3, warn: 0, fail: 0 });
  assert.deepEqual(result.rules.map((rule) => rule.status), ['OK', 'OK', 'OK']);
  assert.equal(result.rules[1].matchedRows, 1);
  assert.equal(result.rules[1].costSharePct, 70);
  assert.equal(result.rules[2].matchedRows, 0);
  assert.deepEqual(result.rules[2].matchedModels, []);
  assert.match(result.rules[2].message, /no matching usage/);

  const failPolicy = config([
    { id: 'too-much', type: 'share', models: ['gpt-5'], maxTokenSharePct: 24, severity: 'fail' },
  ]);
  const failed = evaluateGuardrails(failPolicy, { rows, totals });
  assert.equal(failed.status, 'FAIL');
  assert.equal(failed.ok, false);
  assert.equal(failed.rules[0].status, 'FAIL');
  assert.equal(failed.summary.fail, 1);
});

test('cost rules support scoped and whole-report budgets', () => {
  const { rows, totals } = reportFixture();
  const policy = config([
    { id: 'openai-budget', type: 'cost', models: ['openai/*'], maxCostUsd: 20, severity: 'fail' },
    { id: 'anthropic-budget', type: 'cost', models: ['claude-*'], maxCostUsd: 70 },
    { id: 'total-budget', type: 'cost', maxCostUsd: 99.99, severity: 'fail' },
    { id: 'no-usage-budget', type: 'cost', models: ['nobody/*'], maxCostUsd: 0 },
  ]);
  const result = evaluateGuardrails(policy, { rows, totals });
  assert.equal(result.status, 'FAIL');
  assert.equal(result.ok, false);
  assert.deepEqual(result.summary, { ok: 2, warn: 0, fail: 2 });
  assert.deepEqual(result.rules.map((rule) => rule.status), ['FAIL', 'OK', 'FAIL', 'OK']);

  const [openai, anthropic, total, nobody] = result.rules;
  assert.equal(openai.costUsd, 30);
  assert.equal(openai.maxCostUsd, 20);
  assert.equal(openai.matchedRows, 1);
  assert.match(openai.message, /\$30\.0000 > \$20\.0000 limit/);
  assert.equal(anthropic.costUsd, 70);
  assert.equal(anthropic.status, 'OK', 'spending exactly the limit is allowed');
  assert.match(anthropic.message, /\$70\.0000 <= \$70\.0000 limit/);
  assert.deepEqual(total.models, ['*']);
  assert.equal(total.matchedRows, 2);
  assert.equal(total.costUsd, 100);
  assert.match(total.message, /\$100\.00 > \$99\.9900 limit/);
  assert.equal(nobody.matchedRows, 0);
  assert.equal(nobody.status, 'OK');
  assert.match(nobody.message, /no matching usage/);
});

test('retired rules flag any matching usage and pass when none exists', () => {
  const { rows, totals } = reportFixture();
  const warned = evaluateGuardrails(
    config([{ id: 'retired-opus', type: 'retired', models: ['claude-opus-*'] }]),
    { rows, totals }
  );
  assert.equal(warned.status, 'WARN');
  assert.equal(warned.rules[0].status, 'WARN');
  assert.equal(warned.rules[0].severity, 'warn');
  assert.equal(warned.rules[0].matchedRows, 1);
  assert.deepEqual(warned.rules[0].matchedModels, ['claude-opus-4']);
  assert.match(warned.rules[0].message, /retired model still in use: 3\.0K tokens across 1 row\(s\) \(claude-opus-4\)/);

  const failed = evaluateGuardrails(
    config([
      { id: 'retired-opus', type: 'retired', models: ['claude-opus-*'], severity: 'fail' },
      { id: 'retired-old', type: 'retired', models: ['old-model-*'], severity: 'fail' },
    ]),
    { rows, totals }
  );
  assert.equal(failed.status, 'FAIL');
  assert.deepEqual(failed.rules.map((rule) => rule.status), ['FAIL', 'OK']);
  assert.equal(failed.rules[1].message, 'no usage of retired models');
  assert.equal(failed.summary.fail, 1);
  assert.equal(failed.summary.ok, 1);
});

test('empty policy and zero-grand-total reports evaluate without division errors', () => {
  const emptyPolicy = config([]);
  const { rows, totals } = reportFixture();
  const empty = evaluateGuardrails(emptyPolicy, { rows, totals });
  assert.equal(empty.status, 'OK');
  assert.equal(empty.ok, true);
  assert.deepEqual(empty.rules, []);
  assert.deepEqual(empty.summary, { ok: 0, warn: 0, fail: 0 });

  const policy = config([
    { id: 'share', type: 'share', models: ['*'], maxTokenSharePct: 10 },
    { id: 'cost', type: 'cost', maxCostUsd: 0 },
  ]);
  const zero = evaluateGuardrails(policy, { rows: [], totals: { tokens: 0, costUsd: 0 } });
  assert.equal(zero.status, 'OK');
  assert.equal(zero.rules[0].tokenSharePct, 0);
  assert.equal(zero.rules[0].message, 'tokens 0% <= 10% limit; no matching usage');
  assert.equal(zero.rules[1].status, 'OK');
});

test('the example guardrails file loads and validates', () => {
  const configPath = join(REPO_ROOT, 'examples', 'guardrails.example.json');
  const loaded = loadGuardrails(configPath);
  assert.equal(loaded.version, 1);
  assert.match(loaded.name, /Example engineering/);
  assert.ok(loaded.rules.length >= 4);
  assert.deepEqual(loaded.rules.map((rule) => rule.type), ['share', 'cost', 'cost', 'retired']);
  assert.equal(loaded.rules[0].severity, 'warn', 'severity defaults to warn when omitted');
});

test('config validation reports every malformed field with context', () => {
  const bad = [
    [null, /expected a JSON object/],
    [[], /expected a JSON object/],
    [{ version: 2, rules: [] }, /"version" must be 1/],
    [{ name: 42, rules: [] }, /"name" must be a string/],
    [{ description: false, rules: [] }, /"description" must be a string/],
    [{ rules: {} }, /"rules" is required and must be an array/],
    [{ rules: [], extra: true }, /unknown top-level field "extra"/],
    [{ rules: [null] }, /rules\[0\]: each rule must be an object/],
    [{ rules: [{ type: 'cost', maxCostUsd: 1 }] }, /"id" is required/],
    [
      { rules: [{ id: 'a', type: 'cost', maxCostUsd: 1 }, { id: 'a', type: 'cost', maxCostUsd: 2 }] },
      /duplicate rule id "a"/,
    ],
    [{ rules: [{ id: 'a', type: 'budget', maxCostUsd: 1 }] }, /"type" must be one of: share, cost, retired/],
    [{ rules: [{ id: 'a', type: 'cost', maxCostUsd: 1, severity: 'error' }] }, /"severity" must be "warn" or "fail"/],
    [{ rules: [{ id: 'a', type: 'cost', maxCostUsd: 1, description: 5 }] }, /"description" must be a string/],
    [{ rules: [{ id: 'a', type: 'cost', maxCostUsd: 1, models: 'gpt-*' }] }, /"models" must be a non-empty array/],
    [{ rules: [{ id: 'a', type: 'cost', maxCostUsd: 1, models: [] }] }, /"models" must be a non-empty array/],
    [{ rules: [{ id: 'a', type: 'cost', maxCostUsd: 1, models: ['ok', ''] }] }, /models\[1\] must be a non-empty string/],
    [{ rules: [{ id: 'a', type: 'cost', maxCostUsd: 1, extra: 1 }] }, /unknown field "extra" for type "cost"/],
    [{ rules: [{ id: 'a', type: 'cost' }] }, /"maxCostUsd" is required/],
    [{ rules: [{ id: 'a', type: 'cost', maxCostUsd: -1 }] }, /"maxCostUsd" is required and must be a non-negative number/],
    [{ rules: [{ id: 'a', type: 'share', models: ['gpt-*'] }] }, /share rules need "maxTokenSharePct" and\/or "maxCostSharePct"/],
    [{ rules: [{ id: 'a', type: 'share', maxTokenSharePct: 10 }] }, /"models" is required/],
    [{ rules: [{ id: 'a', type: 'share', models: ['gpt-*'], maxCostSharePct: 101 }] }, /"maxCostSharePct" must be a number between 0 and 100/],
    [{ rules: [{ id: 'a', type: 'share', models: ['gpt-*'], maxTokenSharePct: -1 }] }, /"maxTokenSharePct" must be a number between 0 and 100/],
    [{ rules: [{ id: 'a', type: 'share', models: ['gpt-*'], maxTokenSharePct: '10' }] }, /"maxTokenSharePct" must be a number between 0 and 100/],
    [{ rules: [{ id: 'a', type: 'retired' }] }, /"models" is required/],
    [{ rules: [{ id: 'a', type: 'retired', models: ['old-*'], maxCostUsd: 5 }] }, /unknown field "maxCostUsd" for type "retired"/],
  ];
  for (const [raw, pattern] of bad) {
    assert.throws(
      () => validateGuardrailsConfig(raw, 'test config'),
      (error) => /^Error: Invalid test config: /.test(String(error)) && pattern.test(error.message),
      `expected validation failure for ${JSON.stringify(raw)}`
    );
  }
});

test('loadGuardrails reports unreadable and non-JSON files clearly', (t) => {
  const dir = tempDir(t);
  assert.throws(() => loadGuardrails(join(dir, 'missing.json')), /Cannot read guardrails config/);
  const badJson = writeFixture(dir, 'bad.json', '{ nope');
  assert.throws(() => loadGuardrails(badJson), /Cannot parse guardrails config .* as JSON/);
  const badShape = writeFixture(dir, 'shape.json', '{"rules":[{"id":"x","type":"cost"}]}');
  assert.throws(() => loadGuardrails(badShape), /Invalid guardrails config .*"maxCostUsd" is required/);
});
