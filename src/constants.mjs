export const TOOL_NAME = 'ai-usage-report';

/** Canonical source order used everywhere in reports. */
export const SOURCE_NAMES = ['t3', 'codex', 'claude', 'opencode'];

export const TOKEN_FIELDS = [
  'uncachedInputTokens',
  'cachedInputTokens',
  'cacheCreationTokens',
  'outputTokens',
  'reasoningTokens',
];

export const COST_SOURCES = ['recorded', 'estimated', 'unpriced'];

export const PRIVACY_NOTE =
  'Reads local token and cost metadata only; never reads prompt or message text and never makes network requests.';

export const T3_OVERLAP_NOTE =
  "T3 Code's usage cache can include Codex/OpenCode usage when those tools run through T3; totals may overlap. Use --sources to isolate a view.";
