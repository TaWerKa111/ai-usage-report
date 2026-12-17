# ai-usage-report

![Node.js >= 20](https://img.shields.io/badge/Node.js-%3E%3D20-339933?logo=node.js&logoColor=white)
![Zero dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)
![Offline and private](https://img.shields.io/badge/network-offline-0a7d32)
![License: MIT](https://img.shields.io/badge/license-MIT-blue)

**One private, offline usage report for your AI coding tools.** `ai-usage-report` reads the local session stores of **T3 Code**, **OpenAI Codex CLI**, **Claude Code**, and **OpenCode**, then shows tokens, cache hit rate, recorded and estimated cost, sessions, and model-level trends in your terminal, as JSON, or as CSV.

It runs **entirely locally and offline** with **zero runtime dependencies** and **zero network requests**. It extracts usage metadata and never saves, transmits, or prints prompt or response text.

## Highlights

- **Four local sources, one view:** T3 Code cache, Codex CLI sessions, Claude Code transcripts, and the OpenCode SQLite database.
- **Token accounting:** uncached input, cached input, cache-write input, output, and reasoning tokens, with an overall cache hit rate.
- **Honest cost reporting:** keeps `recordedCostUsd` and `estimatedCostUsd` separate, and marks estimated or unpriced numbers directly in terminal tables.
- **Default source summary:** every terminal report includes a compact per-source table; `--by-source` adds the full token/cost breakdown.
- **Trends and leaderboards:** model table sorted by cost, plus an optional daily trend (`--by-day`).
- **Automation-ready output:** full JSON and CSV exports, stable field names, predictable exit codes.
- **Optional guardrails:** a small JSON policy format for token/cost share limits, absolute cost budgets, and retired-model checks.
- **Privacy by construction:** metadata-only parsing, read-only database access, no telemetry, and no cloud calls.

## Requirements

- **Node.js `>= 20.0.0`** (CI runs on Node 22 and 24).
- OpenCode parsing uses Node's built-in `node:sqlite` on Node 22.13+ / 24. On older Node 20/22 releases, or if `node:sqlite` cannot open the database, it falls back transparently to the `sqlite3` command-line tool in `-readonly` mode. Install `sqlite3` if you use OpenCode on those versions.

There is nothing to `npm install` at runtime.

## Installation

From a checkout of this repository:

```sh
# Option 1: link the CLI globally (no dependencies to download)
npm link

# Option 2: install globally from the folder
npm install -g .

# Option 3: run it directly without installing
node bin/ai-usage-report.mjs --days 7
```

After linking or installing, run:

```sh
ai-usage-report --help
```

## Quick start

```sh
# Last 7 days (UTC, including today) across every local store that exists
ai-usage-report

# Last 30 days with the detailed source breakdown and daily trend
ai-usage-report --days 30 --by-source --by-day

# Machine-readable output
ai-usage-report --json > usage.json
ai-usage-report --csv > usage.csv
```

## Sources and default locations

By default, `--sources all` auto-detects which local stores exist and silently skips the ones that are not present.

| Source | Default location | Environment override | CLI override | What is read |
| --- | --- | --- | --- | --- |
| **T3 Code** (`t3`) | `~/.t3/userdata/usage-summary-cache-v1.json` | `T3_USAGE_CACHE` (full file path) | `--t3-cache <path>` | Pre-aggregated buckets in `entries[].summary.buckets[]`: day, provider, model, token totals, cost, cache savings, sessions, records. |
| **Codex CLI** (`codex`) | `~/.codex/sessions`, or `$CODEX_HOME/sessions` | `CODEX_HOME` (home; `/sessions` is appended) | `--codex-dir <dir>` | Only `session_meta`, `turn_context`, and `event_msg`/`token_count` records from recursive `*.jsonl` files. |
| **Claude Code** (`claude`) | `~/.claude/projects`, or `$CLAUDE_CONFIG_DIR/projects` | `CLAUDE_CONFIG_DIR` (home; `/projects` is appended) | `--claude-dir <dir>` | Only lines carrying `message.usage`, plus model, message/request id, session id, and timestamp, from recursive `*.jsonl` files. |
| **OpenCode** (`opencode`) | `~/.local/share/opencode/opencode.db`, or `$OPENCODE_DATA_DIR/opencode.db` | `OPENCODE_DATA_DIR` (home; `/opencode.db` is appended) | `--opencode-db <path>` | Read-only query of assistant rows in the `message` table with non-null tokens; extracts tokens, cost, provider/model id, session id, and timestamp. |

### Source selection rules

- `--sources t3,codex` (or any comma-separated subset) loads only those sources. A requested store that is missing produces a warning, and the remaining stores still load.
- `--sources all` (or omitting `--sources`) auto-detects all existing stores.
- A store-path flag such as `--t3-cache /path/cache.json` **selects only that source** when `--sources` is omitted. This makes ad-hoc reports and tests predictable.
- To load every store while overriding just one path, combine them: `--sources all --t3-cache /path/cache.json`.
- If `--sources` excludes a store whose path flag was supplied, the flag is ignored and a warning is recorded.

### Parser behavior notes

- **T3 Code:** keeps the latest cached bucket per day, provider, and model, using unfiltered summaries when available. It reads cost as recorded when `costSource` is present and not an "unpriced" marker (or when a numeric `costUsd` is present without `costSource`). Buckets marked `unpriced` fall back to built-in estimation unless `--no-estimate` is set. `cacheSavingsUsd` from T3 is reported as recorded cache savings.
- **Codex CLI:** prefers `payload.info.last_token_usage` on each `token_count` event. Cumulative `total_token_usage` snapshots are compared per session file: repeated identical snapshots are skipped, and when `last_token_usage` is missing or empty the parser uses the monotonic delta (or the new total after a counter reset). Standalone `last_token_usage` advances the cumulative baseline. Events without timestamps update the baseline but are excluded from the report. Uncached input excludes cache reads and writes. Output and reasoning are counted separately when Codex reports inclusive output. Days are derived from event timestamps in UTC.
- **Claude Code:** `input_tokens` is mapped directly to uncached input; `cache_read_input_tokens` and `cache_creation_input_tokens` map to cached input and cache-creation tokens. Streaming duplicates are deduplicated by `message.id` and/or `requestId` aliases: the highest `output_tokens` wins, ties go to the latest timestamp, then to the later line. Usage stays on the earliest UTC day across those updates.
- **OpenCode:** `tokens.input` is uncached input, `tokens.cache.read` is cached input, `tokens.cache.write` is cache-creation input, and `tokens.output` / `tokens.reasoning` map to output and reasoning tokens. `cost` is recorded cost, including an explicit `0`. `time_created` is treated as Unix milliseconds, or as Unix seconds when its absolute value is below `1e12`.

## Usage

```text
ai-usage-report [options]
```

| Option | Default | Description |
| --- | --- | --- |
| `--sources <list>` | `all` | Comma-separated sources: `t3`, `codex`, `claude`, `opencode`, or `all`. `all` auto-detects existing stores. |
| `--days <N>` | `7` | Window size in days ending at `--until` (or today, UTC), inclusive. |
| `--since <YYYY-MM-DD>` | — | Inclusive UTC start day. Overrides the implicit start derived from `--days`. |
| `--until <YYYY-MM-DD>` | today (UTC) | Inclusive UTC end day. `--days N --until D` selects `D - (N - 1) .. D`. |
| `--top <N>` | `15` | Number of model rows shown in the terminal table. JSON and CSV always include all rows. |
| `--by-source` | off | Add a detailed 13-column per-source breakdown table to the terminal report. |
| `--by-day` | off | Add a daily trend table to the terminal report. |
| `--json` | off | Print the complete report as pretty-printed JSON. |
| `--csv` | off | Print one CSV row per model with a header row (`--top` does not limit CSV). |
| `--no-estimate` | estimation on | Disable built-in pricing for records that do not carry a recorded cost. |
| `--guardrails <path>` | — | Evaluate the report against a guardrails JSON policy (see below). |
| `--t3-cache <path>` | see table above | Override the T3 Code usage cache path. |
| `--codex-dir <path>` | see table above | Override the Codex sessions directory. |
| `--claude-dir <path>` | see table above | Override the Claude Code projects directory. |
| `--opencode-db <path>` | see table above | Override the OpenCode SQLite database path. |
| `-h`, `--help` | — | Print help and exit 0. |
| `-v`, `--version` | — | Print the version and exit 0. |

Both `--flag value` and `--flag=value` forms are accepted for options that take a value. `--json` and `--csv` are mutually exclusive.

### Dates and windows

- All dates are **UTC** `YYYY-MM-DD` calendar days and both endpoints are inclusive.
- The default end day is today in UTC. The default start day is `until - (days - 1)`, so `--days 7` means seven calendar days including `until`.
- An explicit `--since` replaces the `--days` start calculation; `--days` still controls nothing else. `meta.days` in the report is the actual inclusive length of the selected window.
- Invalid calendar dates (for example `2026-02-30`) and reversed windows are rejected with exit code 2.
- To analyze an older data dump predictably, pass `--until` (for example `--days 7 --until 2026-02-11`).

### Exit codes

| Code | Meaning |
| --- | --- |
| `0` | Report produced successfully. This includes warnings, skipped/missing sources, and guardrails that are OK or WARN. |
| `1` | A guardrails rule with `severity: "fail"` was violated. The complete report is still written to stdout. Also used for unexpected runtime failures. |
| `2` | Invalid CLI usage, invalid date window, or an unreadable/invalid guardrails policy. |

### Warnings

- Terminal reports include a `Warnings` section.
- JSON reports include warnings in `meta.warnings` and do not write them to stderr.
- CSV output stays valid CSV on stdout; warnings are written to stderr as `ai-usage-report: warning: ...`.
- Parse failures in one source are treated as warnings: other sources still load and the report is still produced.

## Output

A synthetic terminal report (not real usage data) looks like this:

```text
AI Usage Report
===============
Period:              2026-02-10 .. 2026-02-11 (2 days, UTC)
Sources loaded:      t3, codex, claude, opencode
Total tokens:        11.6K (11,610)
Total cost:          ~$2.5423* ($2.5123 recorded, $0.0300 estimated, 2 unpriced records)
Cache hit rate:      39.1%
Sessions / records:  8 / 14
Reported cache savings: $1.2500 (recorded by T3 Code)

Sources
-------
| Source   | Models | Tokens |     Cost$ | CacheHit% | Sessions |
| -------- | -----: | -----: | --------: | --------: | -------: |
| t3       |      3 |   2.5K | ~$2.5150* |     21.4% |        4 |
| codex    |      2 |   3.0K |  ~$0.0052 |     32.7% |        2 |
| claude   |      2 |   4.3K |  ~$0.0098 |     52.5% |        1 |
| opencode |      1 |   1.8K |   $0.0123 |     31.3% |        1 |

Models (top 8 of 8, sorted by cost)
...
```

### Cost markers

- **`~` in front of a cost** means the number includes estimated pricing for at least one record without a recorded cost.
- **`*` after a cost** means the row also contains unpriced records: either `--no-estimate` was used, or the model is not in the built-in pricing table.
- In the `--by-source` breakdown, the `Estimated$` column carries the `*` marker when a source has unpriced records.
- Machine formats are never ambiguous: JSON and CSV always split `recordedCostUsd`, `estimatedCostUsd`, `costUsd`, and `unpricedRecords`/`unpricedTokens`.

### Metric definitions

| Metric | Definition |
| --- | --- |
| `tokens` / `total_tokens` | Sum of uncached input, cached input, cache-write input, output, and reasoning tokens. |
| `inputTotal` | Uncached input + cached input + cache-write input. |
| `cacheHitPct` | `cachedInputTokens / inputTotal * 100`; cache writes count as input but not as cache hits. |
| `costUsd` / `total_cost_usd` | `recordedCostUsd + estimatedCostUsd`. |
| `costStatus` | Per row/source/day/total: `recorded`, `estimated`, `mixed`, `unpriced`, or `none` (no records). |
| `sessions` | Distinct local session ids (Codex/Claude/OpenCode) or T3's reported per-bucket session counts. T3 only stores per-bucket counts, so the same T3 session may be counted in more than one bucket/day. |
| `records` | T3 bucket record counts, Codex accepted `token_count` events, deduplicated Claude usage messages, or OpenCode assistant rows with tokens. |
| `cacheSavingsUsd` | Sum of recorded `cacheSavingsUsd` values from T3 Code buckets; it is not estimated for other sources. |
| `reasoningTokens` | Reported separately and included in total tokens. When Codex reports reasoning as part of output, the parser splits the reported output into separate output and reasoning counts. |

### JSON structure

```jsonc
{
  "meta": {
    "tool": "ai-usage-report",
    "version": "1.0.0",
    "generatedAt": "2026-02-12T00:00:00.000Z",
    "since": "2026-02-10",
    "until": "2026-02-11",
    "days": 2,
    "timezone": "UTC",
    "top": 15,
    "estimateEnabled": true,
    "sourcesRequested": ["t3", "codex", "claude", "opencode"],
    "sourcesLoaded": ["t3", "codex", "claude", "opencode"],
    "warnings": [],
    "privacy": "Reads local token and cost metadata only; ..."
  },
  "totals": {
    "tokens": 11610,
    "inputTotal": 9600,
    "uncachedInputTokens": 5250,
    "cachedInputTokens": 3750,
    "cacheCreationTokens": 600,
    "outputTokens": 1950,
    "reasoningTokens": 60,
    "cacheHitPct": 39.0625,
    "recordedCostUsd": 2.5123,
    "estimatedCostUsd": 0.0300005,
    "costUsd": 2.5423005,
    "costStatus": "mixed",
    "cacheSavingsUsd": 1.25,
    "sessions": 8,
    "records": 14,
    "unpricedRecords": 2,
    "unpricedTokens": 1000
  },
  "sources": [
    {
      "source": "t3",
      "path": "/absolute/path/to/usage-summary-cache-v1.json",
      "modelCount": 3,
      "firstDay": "2026-02-10",
      "lastDay": "2026-02-11",
      "tokens": 2460,
      "tokenSharePct": 21.1886,
      "costUsd": 2.515,
      "costSharePct": 98.9261,
      "costStatus": "mixed",
      "info": { "cacheReadAt": "2026-02-12T01:00:00.000Z", "cacheUntilDay": "2026-02-12" }
      // plus all token and cost fields from totals
    }
  ],
  "models": [
    {
      "source": "t3",
      "provider": "codex",
      "model": "gpt-5",
      "tokens": 460,
      "tokenSharePct": 3.9621,
      "costUsd": 2.5,
      "costSharePct": 98.3361,
      "costStatus": "recorded"
      // plus token fields, cacheHitPct, sessions, records, unpriced counts, cacheSavingsUsd
    }
  ],
  "days": [
    {
      "day": "2026-02-10",
      "tokens": 8460,
      "tokenSharePct": 72.8682,
      "costUsd": 2.5253475,
      "costSharePct": 99.3332
      // plus all token and cost fields from totals
    }
  ],
  "guardrails": null
}
```

- `models` is sorted by total cost descending, then tokens descending, then source/provider/model. It is never truncated by `--top`.
- `sources` are reported in canonical order: `t3`, `codex`, `claude`, `opencode`. Loaded stores with zero usage in the selected window are still listed with zero metrics.
- `days` contains only days with in-window records, sorted ascending. It is always present in JSON, regardless of `--by-day`.
- `guardrails` is `null` unless `--guardrails` is supplied; then it contains the policy name, overall status, summary counts, and evaluated rules.
- JSON includes resolved local store paths under `sources[].path` and parser metadata under `sources[].info`. Remove those before sharing a report if local paths are sensitive. Session ids and prompt text are never included.

### CSV columns

CSV output has one header row followed by one row per model, sorted exactly like `models` in JSON. Header-only output is produced when there are no rows in the period.

```text
source,provider,model,total_tokens,uncached_input_tokens,cached_input_tokens,cache_creation_tokens,output_tokens,reasoning_tokens,cache_hit_pct,token_share_pct,recorded_cost_usd,estimated_cost_usd,total_cost_usd,cost_share_pct,cost_status,cache_savings_usd,sessions,records,unpriced_records,unpriced_tokens
```

Fields containing commas, quotes, CR, or LF are quoted with doubled quotes per RFC 4180 conventions. Numbers are plain numeric strings (no `$`, `~`, `*`, or thousands separators). CSV does not include totals, source, day, or guardrails sections; use `--json` for the full report.

## Guardrails

Guardrails are optional. Pass a JSON policy with `--guardrails <path.json>`; without it, no policy is applied.

```sh
ai-usage-report --days 30 --guardrails examples/guardrails.example.json
```

A complete example is in [examples/guardrails.example.json](examples/guardrails.example.json).

### Policy format

```json
{
  "version": 1,
  "name": "Example engineering usage policy",
  "description": "Optional context shown only in JSON.",
  "rules": [
    {
      "id": "premium-models-share",
      "type": "share",
      "severity": "warn",
      "description": "Keep premium models within 20% of tokens and 40% of spend.",
      "models": ["claude-opus-*", "gpt-5-pro"],
      "maxTokenSharePct": 20,
      "maxCostSharePct": 40
    },
    {
      "id": "frontier-model-budget",
      "type": "cost",
      "severity": "warn",
      "models": ["claude-opus-*", "gpt-5-pro"],
      "maxCostUsd": 100
    },
    {
      "id": "period-budget",
      "type": "cost",
      "severity": "fail",
      "maxCostUsd": 500
    },
    {
      "id": "retired-models",
      "type": "retired",
      "severity": "fail",
      "description": "Replace retired identifiers in your routing configuration.",
      "models": ["claude-3-5-sonnet-*", "gpt-4o-2024-*"]
    }
  ]
}
```

Top-level fields: `version` (optional, must be `1`), `name`, `description`, `rules`, and optional `$schema`. Unknown fields are rejected. Every rule requires a unique `id`, a `type`, and an optional `severity` of `warn` (default) or `fail`.

| Rule type | Required fields | Optional fields | Fails/warns when |
| --- | --- | --- | --- |
| `share` | `models` (non-empty string array) and at least one of `maxTokenSharePct`, `maxCostSharePct` | the other share limit, `severity`, `description` | Matched rows' token share or cost share of the grand total is **strictly greater** than a configured limit. Spending exactly the limit passes. |
| `cost` | `maxCostUsd` (number `>= 0`) | `models` (omit to match every model), `severity`, `description` | Matched rows' `costUsd` (recorded + estimated) is **strictly greater** than `maxCostUsd`. |
| `retired` | `models` (non-empty string array) | `severity`, `description` | Any aggregated model row in the selected period matches a pattern (any usage at all, even a zero-token message). |

- **Model patterns** are case-insensitive globs: `*` matches any run of characters and `?` matches one character. Each pattern is tested against both `model` and `provider/model`, so `anthropic/*` works as a provider-qualified pattern.
- **Shares** use the grand totals of the selected period and all in-period model rows.
- **Results** are reported as `OK`, `WARN`, or `FAIL`. A rule uses its `severity` only when violated. `WARN` keeps exit code 0; any `FAIL` makes the command exit 1 after writing the report.
- **Output:** terminal reports add a `Guardrails` section; JSON adds the `guardrails` object with every rule's status, limits, actuals, matched models, and a message. CSV does not contain guardrails, but the exit code still reflects a `FAIL`.
- **Validation:** unreadable files, invalid JSON, unknown fields, duplicate ids, missing thresholds, and invalid severities fail fast with exit code 2 before any store is scanned.

## Pricing estimator

Sources without recorded costs are priced with a small built-in reference table in [`src/pricing.mjs`](src/pricing.mjs). **These are estimates, not billing truth.** They model list prices in USD per million tokens; always reconcile against vendor invoices for financial decisions.

Representative rates (uncached input / cache read / cache write / output, USD per 1M tokens):

| Model family | Input | Cache read | Cache write | Output |
| --- | ---: | ---: | ---: | ---: |
| Claude Opus 4.5 / 4.6 | 5.00 | 0.50 | 6.25 | 25.00 |
| Claude Opus 4 / 4.1 | 15.00 | 1.50 | 18.75 | 75.00 |
| Claude Sonnet 4.x, 3.7, 3.5 | 3.00 | 0.30 | 3.75 | 15.00 |
| Claude Haiku 4.5+ | 1.00 | 0.10 | 1.25 | 5.00 |
| Claude 3.5 Haiku | 0.80 | 0.08 | 1.00 | 4.00 |
| GPT-5 / GPT-5.x (non-mini/nano/pro) | 1.25 | 0.125 | 0 | 10.00 |
| GPT-5 mini | 0.25 | 0.025 | 0 | 2.00 |
| GPT-5 nano | 0.05 | 0.005 | 0 | 0.40 |
| GPT-4.1 / mini / nano | 2.00 / 0.40 / 0.10 | 0.50 / 0.10 / 0.025 | 0 | 8.00 / 1.60 / 0.40 |
| GPT-4o / GPT-4o mini | 2.50 / 0.15 | 1.25 / 0.075 | 0 | 10.00 / 0.60 |
| o3 / o3-mini / o4-mini | 2.00 / 1.10 / 1.10 | 0.50 / 0.55 / 0.275 | 0 | 8.00 / 4.40 / 4.40 |
| Gemini 2.5 Pro / Flash / Flash-Lite | 1.25 / 0.30 / 0.10 | 0.3125 / 0.03 / 0.01 | 0 | 10.00 / 2.50 / 0.40 |
| DeepSeek Chat / V3 | 0.27 | 0.07 | 0 | 1.10 |
| DeepSeek Reasoner / R1 | 0.55 | 0.14 | 0 | 2.19 |
| DeepSeek V3.2 | 0.28 | 0.028 | 0 | 0.42 |
| Grok 4 / Grok 3 | 3.00 | 0.75 | 0 | 15.00 |

The table in `src/pricing.mjs` also covers Claude 3 Opus/Sonnet/Haiku, GPT-5 Pro, Codex mini, o1/o1-mini, o3-mini, Gemini 2.0/1.5, DeepSeek chat/reasoner variants, and Grok fast/mini/code variants.

Important limitations:

- **Unknown models are left unpriced, never guessed.** Private, renamed, or local models (for example `gpt-oss-20b` or a custom fine-tune) have no price until you add them to `src/pricing.mjs`. They show up as `unpricedRecords` / `unpricedTokens` and with a `*` marker.
- **Name matching** strips provider prefixes, snapshot dates (`-20250514`, `-2025-04-14`), `-latest`, context suffixes like `[1m]`, and punctuation differences. It is intentionally family-based, so a new minor version can inherit the family rate until the table is updated.
- **Not modeled:** long-context/tiered pricing (for example Gemini 2.5 Pro above 200k input tokens), batch or off-peak discounts, regional taxes, reasoning-token premiums, separate 1-hour Anthropic cache writes, or negotiated rates. Anthropic cache writes use the default 5-minute 1.25x input multiplier.
- **Reasoning and output use the same rate.** The estimator charges uncached input, cache reads, cache writes, and the sum of the separate output and reasoning counts.
- **Explicit zero costs are preserved.** OpenCode `cost: 0`, and T3 buckets marked `providerReported` / `modelPriced` with zero cost, count as recorded `$0` rather than being re-estimated. T3 `unpriced` buckets and OpenCode rows without a usable `cost` are estimated unless `--no-estimate` is set.
- **`--no-estimate`** leaves every record without a recorded cost unpriced. Recorded costs are unaffected.

## Privacy and offline guarantees

`ai-usage-report` is designed to be safe to run on a machine full of sensitive work.

- **No network.** The CLI does not import or call `http`, `https`, `http2`, `net`, `tls`, `dns`, `dgram`, `fetch`, WebSocket, or any cloud SDK. There is no telemetry, update check, or remote pricing download.
- **Zero runtime dependencies.** The only imports are Node built-ins. Nothing is fetched or executed from npm at runtime.
- **T3 Code:** reads only the usage cache JSON and only the bucket fields listed above. Prompt text is not present in those fields.
- **Codex and Claude JSONL files:** the parsers read local transcript files and parse lines that may contain usage metadata. Codex looks for `session_meta`, `turn_context`, or `token_count`. Claude looks for `usage`. Parsed lines can also contain prompt or response text. The parsers extract only identifiers, model and provider names, timestamps, and token counts.
- **OpenCode:** opens the SQLite database read-only (`node:sqlite` `readOnly: true` or `sqlite3 -readonly`) and runs one query selecting `session_id`, `time_created`, and `data` for assistant messages with tokens. From the `data` JSON it reads only token counts, cost, provider/model identifiers, and the timestamp; message parts and text are excluded from extracted usage records.
- **No prompt or message text in output.** Unit and end-to-end tests embed sentinel strings in synthetic prompt/content fields and assert that none of the terminal, JSON, or CSV output contains them. Session ids and message/request ids are used only internally for counting and deduplication and are not included in reports.
- **Local paths in JSON.** `sources[].path` and `sources[].info` expose local store paths and parser metadata in JSON to make reports diagnosable. Strip them if you publish a report. Terminal and CSV output do not include local paths.
- **No secrets or credentials.** No API keys, environment tokens, or account identifiers are read.

### T3 Code overlap warning

T3 Code's usage cache can already aggregate Codex and/or OpenCode usage when you run those tools through T3. Loading `--sources all` can therefore show overlapping usage: T3's bucket plus the raw Codex/OpenCode stores. The terminal report prints a note whenever T3 is combined with other loaded sources. Use `--sources` to pick one view:

```sh
ai-usage-report --sources t3                    # T3's own aggregated view
ai-usage-report --sources codex,claude,opencode # raw local stores only
```

## Examples

```sh
# Daily trend and per-source breakdown for the last 30 days
ai-usage-report --days 30 --by-source --by-day

# Isolate one source
ai-usage-report --sources t3 --days 7
ai-usage-report --sources claude --days 30 --top 10

# Raw stores only, excluding the T3 cache
ai-usage-report --sources codex,claude,opencode --days 14

# Fixed period, top 25 models
ai-usage-report --since 2026-02-01 --until 2026-02-28 --top 25

# Use a custom cache file as the only source
ai-usage-report --t3-cache /backup/t3/usage-summary-cache-v1.json --days 7

# Load every store, overriding only the Codex location
ai-usage-report --sources all --codex-dir /backup/.codex/sessions --days 30

# Environment overrides
CODEX_HOME=/backup/.codex ai-usage-report --sources codex --days 30
T3_USAGE_CACHE=/backup/usage.json ai-usage-report --sources t3 --json

# Export full data for a spreadsheet or script
ai-usage-report --days 90 --json > usage.json
ai-usage-report --days 90 --csv > usage.csv

# No pricing estimates: recorded costs only
ai-usage-report --days 7 --no-estimate

# Enforce a policy; exit 1 if a fail-severity rule is violated
ai-usage-report --days 30 --guardrails examples/guardrails.example.json
```

A small automation example:

```sh
if ai-usage-report --days 30 --guardrails examples/guardrails.example.json --json > usage.json; then
  echo "Usage policy passed (warnings may still be present)."
else
  status=$?
  if [ "$status" -eq 1 ]; then
    echo "Usage policy failed; see guardrails.rules in usage.json" >&2
  else
    echo "ai-usage-report could not run (exit $status)" >&2
  fi
fi
```

## Development

```sh
# Run the full test suite (Node's built-in test runner, no dependencies)
npm test
# or
node --test
```

The test suite creates synthetic fixtures in temporary directories for all four sources (including a synthetic SQLite database for OpenCode and a minimal T3 cache), so it never reads your real usage stores and commits no personal logs. It covers:

- all four parsers and their field mappings, recursive walking, malformed/missing data handling;
- Codex cumulative snapshot deduplication and delta fallback, model switching, and UTC day boundaries;
- Claude streaming-update deduplication by `message.id` / `requestId`, including mixed-id updates;
- OpenCode `node:sqlite` reads, forced fallback to the real `sqlite3` CLI when available, and fallback error reporting;
- date-window resolution and filtering, cost classification, session counting, guardrails evaluation and validation;
- terminal, JSON, and CSV rendering, including quoting and `--top` behavior;
- end-to-end CLI runs for flags, help/version, errors, warnings, environment/store overrides, exit codes, and sentinel checks that prompt text never appears in output.

GitHub Actions runs `npm test` on Node 22 and 24 (see [`.github/workflows/ci.yml`](.github/workflows/ci.yml)).

### Project layout

```text
bin/ai-usage-report.mjs        Executable entry point
src/
  cli.mjs                      Argument parsing, store selection, exit codes
  aggregate.mjs                Period resolution, aggregation, report builder
  constants.mjs                Token fields, source names, shared notes
  pricing.mjs                  Built-in reference pricing and cost estimator
  guardrails.mjs               Policy validation, glob matching, evaluation
  format.mjs                   Number formatting, tables, CSV
  render.mjs                   Terminal / JSON / CSV report renderers
  parsers/
    t3.mjs                     T3 Code usage cache
    codex.mjs                  Codex CLI JSONL sessions
    claude.mjs                 Claude Code JSONL transcripts
    opencode.mjs               OpenCode SQLite database (+ sqlite3 fallback)
  utils.mjs                    Dates, numbers, JSONL walking helpers
  version.mjs                  Version loaded from package.json
examples/guardrails.example.json
test/                          Node test suite and synthetic fixtures
.github/workflows/ci.yml       CI on Node 22 and 24
```

## Limitations

- T3's cache stores sessions as per-bucket counts, not ids, so T3 session totals are sums of those counts and can count a session more than once across buckets or days.
- Codex and Claude session files are parsed in full for metadata on each run (no incremental index). This keeps the tool stateless and read-only.
- Claude Code files outside `projects` and Codex rollout files stored outside the sessions directory are not scanned unless you point `--claude-dir` / `--codex-dir` at them.
- Pricing estimates are reference list prices, not invoices. See the pricing limitations above.
- CSV is a flat model-level export; use JSON for totals, per-source, per-day, and guardrails data.

## License

[MIT](LICENSE) © 2026 Gleb Pilikin
