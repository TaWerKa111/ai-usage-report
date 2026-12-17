/**
 * Built-in reference pricing for common public models.
 *
 * Rates are USD per 1,000,000 tokens and are estimates only. They are compiled
 * from public vendor list prices and do not include negotiated discounts,
 * batch/off-peak rates, regional taxes, long-context surcharges, or price
 * changes made after this table was written. Use --no-estimate or plug in a
 * source's recorded costs when exact billing matters.
 *
 * Conventions:
 * - `input` is the uncached input rate (cache miss).
 * - `cacheRead` is the discounted cached-input rate.
 * - `cacheWrite` is the cache-creation premium (Anthropic uses 1.25x input for
 *   the default 5-minute cache; most other providers charge 0).
 * - `output` is the output rate. Reasoning tokens are assumed to be included
 *   in provider output-token counts and are not charged a second time.
 */

const PRICING_TABLE = Object.freeze([
  // ---------------------------------------------------------------------------
  // Anthropic Claude
  // ---------------------------------------------------------------------------
  {
    id: 'claude-opus-4.5+',
    label: 'Claude Opus 4.5 / 4.6',
    pattern: /claude-(?:opus-4-[5-9]|4-[5-9]-opus)(?:-|$)/,
    inputPerMTok: 5.0,
    cacheReadPerMTok: 0.5,
    cacheWritePerMTok: 6.25,
    outputPerMTok: 25.0,
  },
  {
    id: 'claude-opus-4',
    label: 'Claude Opus 4 / 4.1',
    pattern: /claude-(?:opus-4(?:-1)?|4(?:-1)?-opus)(?:-|$)/,
    inputPerMTok: 15.0,
    cacheReadPerMTok: 1.5,
    cacheWritePerMTok: 18.75,
    outputPerMTok: 75.0,
  },
  {
    id: 'claude-sonnet-4',
    label: 'Claude Sonnet 4.x',
    pattern: /claude-(?:sonnet-4(?:-[5-9])?|4(?:-[5-9])?-sonnet)(?:-|$)/,
    inputPerMTok: 3.0,
    cacheReadPerMTok: 0.3,
    cacheWritePerMTok: 3.75,
    outputPerMTok: 15.0,
  },
  {
    id: 'claude-haiku-4.5+',
    label: 'Claude Haiku 4.5+',
    pattern: /claude-(?:haiku-4-[5-9]|4-[5-9]-haiku)(?:-|$)/,
    inputPerMTok: 1.0,
    cacheReadPerMTok: 0.1,
    cacheWritePerMTok: 1.25,
    outputPerMTok: 5.0,
  },
  {
    id: 'claude-3.7-sonnet',
    label: 'Claude 3.7 Sonnet',
    pattern: /claude-(?:3-7-sonnet|sonnet-3-7)(?:-|$)/,
    inputPerMTok: 3.0,
    cacheReadPerMTok: 0.3,
    cacheWritePerMTok: 3.75,
    outputPerMTok: 15.0,
  },
  {
    id: 'claude-3.5-sonnet',
    label: 'Claude 3.5 Sonnet',
    pattern: /claude-(?:3-5-sonnet|sonnet-3-5)(?:-|$)/,
    inputPerMTok: 3.0,
    cacheReadPerMTok: 0.3,
    cacheWritePerMTok: 3.75,
    outputPerMTok: 15.0,
  },
  {
    id: 'claude-3.5-haiku',
    label: 'Claude 3.5 Haiku',
    pattern: /claude-(?:3-5-haiku|haiku-3-5)(?:-|$)/,
    inputPerMTok: 0.8,
    cacheReadPerMTok: 0.08,
    cacheWritePerMTok: 1.0,
    outputPerMTok: 4.0,
  },
  {
    id: 'claude-3-opus',
    label: 'Claude 3 Opus',
    pattern: /claude-3-opus(?:-|$)/,
    inputPerMTok: 15.0,
    cacheReadPerMTok: 1.5,
    cacheWritePerMTok: 18.75,
    outputPerMTok: 75.0,
  },
  {
    id: 'claude-3-sonnet',
    label: 'Claude 3 Sonnet',
    pattern: /claude-3-sonnet(?:-|$)/,
    inputPerMTok: 3.0,
    cacheReadPerMTok: 0.3,
    cacheWritePerMTok: 3.75,
    outputPerMTok: 15.0,
  },
  {
    id: 'claude-3-haiku',
    label: 'Claude 3 Haiku',
    pattern: /claude-3-haiku(?:-|$)/,
    inputPerMTok: 0.25,
    cacheReadPerMTok: 0.03,
    cacheWritePerMTok: 0.3,
    outputPerMTok: 1.25,
  },

  // ---------------------------------------------------------------------------
  // OpenAI
  // ---------------------------------------------------------------------------
  {
    id: 'gpt-5-pro',
    label: 'GPT-5 Pro',
    pattern: /(?:^|-)gpt-5(?:-\d+)?-pro(?:-|$)/,
    inputPerMTok: 15.0,
    cacheReadPerMTok: 15.0,
    cacheWritePerMTok: 0,
    outputPerMTok: 120.0,
  },
  {
    id: 'gpt-5-nano',
    label: 'GPT-5 nano',
    pattern: /(?:^|-)gpt-5(?:-\d+)?-nano(?:-|$)/,
    inputPerMTok: 0.05,
    cacheReadPerMTok: 0.005,
    cacheWritePerMTok: 0,
    outputPerMTok: 0.4,
  },
  {
    id: 'gpt-5-mini',
    label: 'GPT-5 mini',
    pattern: /(?:^|-)gpt-5(?:-\d+)?-mini(?:-|$)/,
    inputPerMTok: 0.25,
    cacheReadPerMTok: 0.025,
    cacheWritePerMTok: 0,
    outputPerMTok: 2.0,
  },
  {
    id: 'gpt-5',
    label: 'GPT-5 family',
    pattern: /(?:^|-)gpt-5(?:-\d+)?(?:-codex|-chat-latest)?(?:-|$)/,
    inputPerMTok: 1.25,
    cacheReadPerMTok: 0.125,
    cacheWritePerMTok: 0,
    outputPerMTok: 10.0,
  },
  {
    id: 'codex-mini',
    label: 'Codex mini',
    pattern: /(?:^|-)codex-mini(?:-|$)/,
    inputPerMTok: 1.5,
    cacheReadPerMTok: 0.375,
    cacheWritePerMTok: 0,
    outputPerMTok: 6.0,
  },
  {
    id: 'gpt-4.1-nano',
    label: 'GPT-4.1 nano',
    pattern: /(?:^|-)gpt-4-1-nano(?:-|$)/,
    inputPerMTok: 0.1,
    cacheReadPerMTok: 0.025,
    cacheWritePerMTok: 0,
    outputPerMTok: 0.4,
  },
  {
    id: 'gpt-4.1-mini',
    label: 'GPT-4.1 mini',
    pattern: /(?:^|-)gpt-4-1-mini(?:-|$)/,
    inputPerMTok: 0.4,
    cacheReadPerMTok: 0.1,
    cacheWritePerMTok: 0,
    outputPerMTok: 1.6,
  },
  {
    id: 'gpt-4.1',
    label: 'GPT-4.1',
    pattern: /(?:^|-)gpt-4-1(?:-|$)/,
    inputPerMTok: 2.0,
    cacheReadPerMTok: 0.5,
    cacheWritePerMTok: 0,
    outputPerMTok: 8.0,
  },
  {
    id: 'gpt-4o-mini',
    label: 'GPT-4o mini',
    pattern: /(?:^|-)gpt-4o-mini(?:-|$)/,
    inputPerMTok: 0.15,
    cacheReadPerMTok: 0.075,
    cacheWritePerMTok: 0,
    outputPerMTok: 0.6,
  },
  {
    id: 'gpt-4o',
    label: 'GPT-4o',
    pattern: /(?:^|-)gpt-4o(?:-|$)/,
    inputPerMTok: 2.5,
    cacheReadPerMTok: 1.25,
    cacheWritePerMTok: 0,
    outputPerMTok: 10.0,
  },
  {
    id: 'o4-mini',
    label: 'o4-mini',
    pattern: /(?:^|-)o4-mini(?:-|$)/,
    inputPerMTok: 1.1,
    cacheReadPerMTok: 0.275,
    cacheWritePerMTok: 0,
    outputPerMTok: 4.4,
  },
  {
    id: 'o3-mini',
    label: 'o3-mini',
    pattern: /(?:^|-)o3-mini(?:-|$)/,
    inputPerMTok: 1.1,
    cacheReadPerMTok: 0.55,
    cacheWritePerMTok: 0,
    outputPerMTok: 4.4,
  },
  {
    id: 'o3',
    label: 'o3',
    pattern: /(?:^|-)o3(?:-|$)/,
    inputPerMTok: 2.0,
    cacheReadPerMTok: 0.5,
    cacheWritePerMTok: 0,
    outputPerMTok: 8.0,
  },
  {
    id: 'o1-mini',
    label: 'o1-mini',
    pattern: /(?:^|-)o1-mini(?:-|$)/,
    inputPerMTok: 1.1,
    cacheReadPerMTok: 0.55,
    cacheWritePerMTok: 0,
    outputPerMTok: 4.4,
  },
  {
    id: 'o1',
    label: 'o1',
    pattern: /(?:^|-)o1(?:-|$)/,
    inputPerMTok: 15.0,
    cacheReadPerMTok: 7.5,
    cacheWritePerMTok: 0,
    outputPerMTok: 60.0,
  },

  // ---------------------------------------------------------------------------
  // Google Gemini
  // ---------------------------------------------------------------------------
  {
    id: 'gemini-2.5-pro',
    label: 'Gemini 2.5 Pro',
    pattern: /(?:^|-)gemini-2-5-pro(?:-|$)/,
    inputPerMTok: 1.25,
    cacheReadPerMTok: 0.3125,
    cacheWritePerMTok: 0,
    outputPerMTok: 10.0,
  },
  {
    id: 'gemini-2.5-flash-lite',
    label: 'Gemini 2.5 Flash-Lite',
    pattern: /(?:^|-)gemini-2-5-flash-lite(?:-|$)/,
    inputPerMTok: 0.1,
    cacheReadPerMTok: 0.01,
    cacheWritePerMTok: 0,
    outputPerMTok: 0.4,
  },
  {
    id: 'gemini-2.5-flash',
    label: 'Gemini 2.5 Flash',
    pattern: /(?:^|-)gemini-2-5-flash(?:-|$)/,
    inputPerMTok: 0.3,
    cacheReadPerMTok: 0.03,
    cacheWritePerMTok: 0,
    outputPerMTok: 2.5,
  },
  {
    id: 'gemini-2.0-flash-lite',
    label: 'Gemini 2.0 Flash-Lite',
    pattern: /(?:^|-)gemini-2-0-flash-lite(?:-|$)/,
    inputPerMTok: 0.075,
    cacheReadPerMTok: 0.01875,
    cacheWritePerMTok: 0,
    outputPerMTok: 0.3,
  },
  {
    id: 'gemini-2.0-flash',
    label: 'Gemini 2.0 Flash',
    pattern: /(?:^|-)gemini-2-0-flash(?:-|$)/,
    inputPerMTok: 0.1,
    cacheReadPerMTok: 0.025,
    cacheWritePerMTok: 0,
    outputPerMTok: 0.4,
  },
  {
    id: 'gemini-1.5-pro',
    label: 'Gemini 1.5 Pro',
    pattern: /(?:^|-)gemini-1-5-pro(?:-|$)/,
    inputPerMTok: 1.25,
    cacheReadPerMTok: 0.3125,
    cacheWritePerMTok: 0,
    outputPerMTok: 5.0,
  },
  {
    id: 'gemini-1.5-flash',
    label: 'Gemini 1.5 Flash',
    pattern: /(?:^|-)gemini-1-5-flash(?:-|$)/,
    inputPerMTok: 0.075,
    cacheReadPerMTok: 0.01875,
    cacheWritePerMTok: 0,
    outputPerMTok: 0.3,
  },

  // ---------------------------------------------------------------------------
  // DeepSeek
  // ---------------------------------------------------------------------------
  {
    id: 'deepseek-reasoner',
    label: 'DeepSeek Reasoner / R1',
    pattern: /(?:^|-)deepseek-(?:reasoner|r1)(?:-|$)/,
    inputPerMTok: 0.55,
    cacheReadPerMTok: 0.14,
    cacheWritePerMTok: 0,
    outputPerMTok: 2.19,
  },
  {
    id: 'deepseek-v3.2',
    label: 'DeepSeek V3.2',
    pattern: /(?:^|-)deepseek-(?:chat-)?v3-2(?:-|$)/,
    inputPerMTok: 0.28,
    cacheReadPerMTok: 0.028,
    cacheWritePerMTok: 0,
    outputPerMTok: 0.42,
  },
  {
    id: 'deepseek-v3',
    label: 'DeepSeek Chat / V3',
    pattern: /(?:^|-)deepseek-(?:chat|v3)(?:-|$)/,
    inputPerMTok: 0.27,
    cacheReadPerMTok: 0.07,
    cacheWritePerMTok: 0,
    outputPerMTok: 1.1,
  },

  // ---------------------------------------------------------------------------
  // xAI Grok
  // ---------------------------------------------------------------------------
  {
    id: 'grok-code-fast',
    label: 'Grok Code Fast',
    pattern: /(?:^|-)grok-code-fast(?:-|$)/,
    inputPerMTok: 0.2,
    cacheReadPerMTok: 0.02,
    cacheWritePerMTok: 0,
    outputPerMTok: 1.5,
  },
  {
    id: 'grok-4-fast',
    label: 'Grok 4 Fast',
    pattern: /(?:^|-)grok-4-fast(?:-|$)/,
    inputPerMTok: 0.2,
    cacheReadPerMTok: 0.05,
    cacheWritePerMTok: 0,
    outputPerMTok: 0.5,
  },
  {
    id: 'grok-4',
    label: 'Grok 4',
    pattern: /(?:^|-)grok-4(?:-|$)/,
    inputPerMTok: 3.0,
    cacheReadPerMTok: 0.75,
    cacheWritePerMTok: 0,
    outputPerMTok: 15.0,
  },
  {
    id: 'grok-3-mini',
    label: 'Grok 3 mini',
    pattern: /(?:^|-)grok-3-mini(?:-|$)/,
    inputPerMTok: 0.3,
    cacheReadPerMTok: 0.075,
    cacheWritePerMTok: 0,
    outputPerMTok: 0.5,
  },
  {
    id: 'grok-3',
    label: 'Grok 3',
    pattern: /(?:^|-)grok-3(?:-|$)/,
    inputPerMTok: 3.0,
    cacheReadPerMTok: 0.75,
    cacheWritePerMTok: 0,
    outputPerMTok: 15.0,
  },
]);

/**
 * Normalize provider-specific model identifiers so snapshot dates, provider
 * prefixes, context-window suffixes, and punctuation differences do not stop
 * a match. Examples that all normalize to the same family key:
 *   anthropic/claude-3.5-sonnet
 *   claude-3-5-sonnet-20241022
 *   us.anthropic.claude-3-5-sonnet-20241022-v2:0
 */
export function normalizeModelName(model) {
  let name = String(model ?? '').trim().toLowerCase();
  if (!name) return '';
  name = name.split('/').pop() ?? '';
  name = name.replace(/\[[^\]]*\]\s*$/, '');
  name = name.replace(/[._:@\s]+/g, '-');
  // Snapshot dates such as -20250514 or -2025-04-14.
  name = name.replace(/-(?:19|20)\d{6}(?=-|$)/g, '');
  name = name.replace(/-(?:19|20)\d{2}-\d{2}-\d{2}(?=-|$)/g, '');
  name = name.replace(/-latest(?=-|$)/g, '');
  name = name.replace(/-+/g, '-').replace(/^-|-$/g, '');
  return name;
}

/**
 * Look up reference pricing for a model name.
 * Returns a frozen price record or null when the model is not recognized.
 */
export function lookupPricing(model) {
  const normalized = normalizeModelName(model);
  if (!normalized) return null;
  for (const entry of PRICING_TABLE) {
    if (entry.pattern.test(normalized)) {
      return Object.freeze({
        id: entry.id,
        label: entry.label,
        model: normalized,
        inputPerMTok: entry.inputPerMTok,
        cacheReadPerMTok: entry.cacheReadPerMTok,
        cacheWritePerMTok: entry.cacheWritePerMTok,
        outputPerMTok: entry.outputPerMTok,
      });
    }
  }
  return null;
}

/** Estimate cost in USD from normalized token counts and a pricing record. */
export function costFromPricing(totals, pricing) {
  if (!pricing) return null;
  const uncached = Math.max(0, Number(totals?.uncachedInputTokens) || 0);
  const cached = Math.max(0, Number(totals?.cachedInputTokens) || 0);
  const cacheWrite = Math.max(0, Number(totals?.cacheCreationTokens) || 0);
  const output = Math.max(0, Number(totals?.outputTokens) || 0);
  const reasoning = Math.max(0, Number(totals?.reasoningTokens) || 0);
  return (
    (uncached * pricing.inputPerMTok +
      cached * pricing.cacheReadPerMTok +
      cacheWrite * pricing.cacheWritePerMTok +
      (output + reasoning) * pricing.outputPerMTok) /
    1_000_000
  );
}

/**
 * Estimate cost in USD for a model and normalized token totals.
 * Returns null when the model has no reference price.
 */
export function estimateCostUsd(model, totals) {
  const pricing = lookupPricing(model);
  if (!pricing) return null;
  return costFromPricing(totals, pricing);
}

/** Public read-only view of the pricing table, useful for docs and tests. */
export const PRICING_ENTRIES = Object.freeze(
  PRICING_TABLE.map((entry) =>
    Object.freeze({
      id: entry.id,
      label: entry.label,
      inputPerMTok: entry.inputPerMTok,
      cacheReadPerMTok: entry.cacheReadPerMTok,
      cacheWritePerMTok: entry.cacheWritePerMTok,
      outputPerMTok: entry.outputPerMTok,
    })
  )
);
