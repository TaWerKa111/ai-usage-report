import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  costFromPricing,
  estimateCostUsd,
  lookupPricing,
  normalizeModelName,
  PRICING_ENTRIES,
} from '../src/pricing.mjs';
import { assertClose } from './helpers.mjs';

test('normalizeModelName strips provider prefixes, snapshots, context suffixes, and punctuation', () => {
  assert.equal(normalizeModelName('anthropic/claude-3.5-sonnet'), 'claude-3-5-sonnet');
  assert.equal(normalizeModelName('claude-3-5-sonnet-20241022'), 'claude-3-5-sonnet');
  assert.equal(normalizeModelName('us.anthropic.claude-3-5-sonnet-20241022-v2:0'), 'us-anthropic-claude-3-5-sonnet-v2-0');
  assert.equal(normalizeModelName('claude-sonnet-4-5-20250929'), 'claude-sonnet-4-5');
  assert.equal(normalizeModelName('gpt-4.1-2025-04-14'), 'gpt-4-1');
  assert.equal(normalizeModelName('openai/gpt-4o[1m]'), 'gpt-4o');
  assert.equal(normalizeModelName('models/gemini-2.5-pro-preview-05-06'), 'gemini-2-5-pro-preview-05-06');
  assert.equal(normalizeModelName('deepseek/deepseek-chat-v3-0324'), 'deepseek-chat-v3-0324');
  assert.equal(normalizeModelName('claude-3-5-sonnet-latest'), 'claude-3-5-sonnet');
  assert.equal(normalizeModelName(''), '');
  assert.equal(normalizeModelName(null), '');
});

test('lookupPricing recognizes common public Claude models', () => {
  const cases = [
    ['claude-3-5-sonnet-20241022', 'claude-3.5-sonnet', 3, 0.3, 3.75, 15],
    ['anthropic/claude-3.5-sonnet', 'claude-3.5-sonnet', 3, 0.3, 3.75, 15],
    ['us.anthropic.claude-3-5-sonnet-20241022-v2:0', 'claude-3.5-sonnet', 3, 0.3, 3.75, 15],
    ['claude-3-5-haiku-20241022', 'claude-3.5-haiku', 0.8, 0.08, 1, 4],
    ['claude-3-7-sonnet-20250219', 'claude-3.7-sonnet', 3, 0.3, 3.75, 15],
    ['claude-sonnet-4-20250514', 'claude-sonnet-4', 3, 0.3, 3.75, 15],
    ['claude-sonnet-4-5-20250929', 'claude-sonnet-4', 3, 0.3, 3.75, 15],
    ['claude-opus-4-20250514', 'claude-opus-4', 15, 1.5, 18.75, 75],
    ['claude-opus-4-1-20250805', 'claude-opus-4', 15, 1.5, 18.75, 75],
    ['claude-opus-4-5-20251101', 'claude-opus-4.5+', 5, 0.5, 6.25, 25],
    ['claude-haiku-4-5-20251001', 'claude-haiku-4.5+', 1, 0.1, 1.25, 5],
    ['claude-3-opus-20240229', 'claude-3-opus', 15, 1.5, 18.75, 75],
    ['claude-3-haiku-20240307', 'claude-3-haiku', 0.25, 0.03, 0.3, 1.25],
  ];
  for (const [model, id, input, cacheRead, cacheWrite, output] of cases) {
    const pricing = lookupPricing(model);
    assert.ok(pricing, `expected pricing for ${model}`);
    assert.equal(pricing.id, id, model);
    assert.equal(pricing.inputPerMTok, input, `${model} input`);
    assert.equal(pricing.cacheReadPerMTok, cacheRead, `${model} cacheRead`);
    assert.equal(pricing.cacheWritePerMTok, cacheWrite, `${model} cacheWrite`);
    assert.equal(pricing.outputPerMTok, output, `${model} output`);
  }
});

test('lookupPricing recognizes common OpenAI, Gemini, DeepSeek, and Grok models', () => {
  const cases = [
    ['gpt-4o-2024-08-06', 'gpt-4o', 2.5, 1.25, 0, 10],
    ['openai/gpt-4o-mini', 'gpt-4o-mini', 0.15, 0.075, 0, 0.6],
    ['gpt-4.1-2025-04-14', 'gpt-4.1', 2, 0.5, 0, 8],
    ['gpt-4.1-mini', 'gpt-4.1-mini', 0.4, 0.1, 0, 1.6],
    ['gpt-4.1-nano', 'gpt-4.1-nano', 0.1, 0.025, 0, 0.4],
    ['gpt-5', 'gpt-5', 1.25, 0.125, 0, 10],
    ['gpt-5-2025-08-07', 'gpt-5', 1.25, 0.125, 0, 10],
    ['gpt-5.1-codex', 'gpt-5', 1.25, 0.125, 0, 10],
    ['gpt-5-mini', 'gpt-5-mini', 0.25, 0.025, 0, 2],
    ['gpt-5-nano', 'gpt-5-nano', 0.05, 0.005, 0, 0.4],
    ['o3-2025-04-16', 'o3', 2, 0.5, 0, 8],
    ['o3-mini', 'o3-mini', 1.1, 0.55, 0, 4.4],
    ['o4-mini-2025-04-16', 'o4-mini', 1.1, 0.275, 0, 4.4],
    ['gemini-2.5-pro-preview-05-06', 'gemini-2.5-pro', 1.25, 0.3125, 0, 10],
    ['google/gemini-2.5-flash', 'gemini-2.5-flash', 0.3, 0.03, 0, 2.5],
    ['gemini-2.5-flash-lite', 'gemini-2.5-flash-lite', 0.1, 0.01, 0, 0.4],
    ['gemini-2.0-flash', 'gemini-2.0-flash', 0.1, 0.025, 0, 0.4],
    ['deepseek-chat', 'deepseek-v3', 0.27, 0.07, 0, 1.1],
    ['deepseek/deepseek-v3', 'deepseek-v3', 0.27, 0.07, 0, 1.1],
    ['deepseek-chat-v3-0324', 'deepseek-v3', 0.27, 0.07, 0, 1.1],
    ['deepseek-reasoner', 'deepseek-reasoner', 0.55, 0.14, 0, 2.19],
    ['deepseek-r1', 'deepseek-reasoner', 0.55, 0.14, 0, 2.19],
    ['deepseek-v3.2', 'deepseek-v3.2', 0.28, 0.028, 0, 0.42],
    ['grok-4', 'grok-4', 3, 0.75, 0, 15],
    ['grok-3-mini', 'grok-3-mini', 0.3, 0.075, 0, 0.5],
  ];
  for (const [model, id, input, cacheRead, cacheWrite, output] of cases) {
    const pricing = lookupPricing(model);
    assert.ok(pricing, `expected pricing for ${model}`);
    assert.equal(pricing.id, id, model);
    assert.equal(pricing.inputPerMTok, input, `${model} input`);
    assert.equal(pricing.cacheReadPerMTok, cacheRead, `${model} cacheRead`);
    assert.equal(pricing.cacheWritePerMTok, cacheWrite, `${model} cacheWrite`);
    assert.equal(pricing.outputPerMTok, output, `${model} output`);
  }
});

test('unknown, private, or empty model names return null instead of guessing', () => {
  for (const model of [
    'totally-unknown-model',
    'acme-private-model',
    'internal-lab-model-v3',
    'llama-4-local-preview',
    'gpt-oss-20b',
    'qwen3.5:latest',
    '',
    null,
    undefined,
  ]) {
    assert.equal(lookupPricing(model), null, String(model));
    assert.equal(estimateCostUsd(model, { uncachedInputTokens: 1_000_000 }), null);
  }
});

test('cost estimation applies uncached, cached, cache-write, and output rates without double-billing reasoning', () => {
  const usage = {
    uncachedInputTokens: 1_000,
    cachedInputTokens: 2_000,
    cacheCreationTokens: 500,
    outputTokens: 100,
    reasoningTokens: 9_999_999,
  };
  // 1000*3 + 2000*0.3 + 500*3.75 + 100*15 = 6975 micro-dollars.
  assertClose(assert, estimateCostUsd('claude-3-5-sonnet', usage), 0.006975, 1e-12);

  const pricing = lookupPricing('gpt-4o');
  assertClose(
    assert,
    costFromPricing(
      { uncachedInputTokens: 500_000, cachedInputTokens: 1_000_000, cacheCreationTokens: 0, outputTokens: 100_000 },
      pricing
    ),
    3.5
  );

  assert.equal(costFromPricing(usage, null), null);
  assert.equal(estimateCostUsd('gpt-4o', {}), 0, 'a recognized model with zero usage costs zero');
});

test('pricing table entries are frozen, positive, and internally consistent', () => {
  assert.ok(PRICING_ENTRIES.length >= 20);
  const ids = new Set();
  for (const entry of PRICING_ENTRIES) {
    assert.equal(ids.has(entry.id), false, `duplicate pricing id ${entry.id}`);
    ids.add(entry.id);
    for (const field of ['inputPerMTok', 'cacheReadPerMTok', 'outputPerMTok']) {
      assert.ok(Number.isFinite(entry[field]) && entry[field] > 0, `${entry.id}.${field}`);
    }
    assert.ok(Number.isFinite(entry.cacheWritePerMTok) && entry.cacheWritePerMTok >= 0);
  }
  const pricing = lookupPricing('claude-3-5-sonnet');
  assert.equal(Object.isFrozen(pricing), true);
  assert.equal(Object.isFrozen(PRICING_ENTRIES), true);
});
