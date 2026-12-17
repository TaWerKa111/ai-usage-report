# ai-usage-report

![Node.js 20+](https://img.shields.io/badge/Node.js-20%2B-339933?style=flat-square&logo=node.js&logoColor=white)
![Zero dependencies](https://img.shields.io/badge/dependencies-0-blue?style=flat-square)
![100% offline](https://img.shields.io/badge/network-offline-black?style=flat-square)
![License: MIT](https://img.shields.io/badge/License-MIT-green?style=flat-square)

**Track your AI coding token spend across T3 Code, Codex, Claude Code, and OpenCode — 100% offline, zero cloud uploads.**

[Русская версия ↓](#русская-версия)

## Why

AI coding tools scatter your usage across local caches, JSONL transcripts, and SQLite databases — while third-party dashboards ask you to upload your logs just to add up the bill. **ai-usage-report** reads those stores on your machine and turns them into one clear terminal report: tokens, cache hit rate, and cost, with no account, no cloud, and no network calls.

- **100% offline & private** — reads local files and extracts usage metadata only; zero network requests, never prints or uploads prompts
- **4 tools, one report** — auto-detects T3 Code, OpenAI Codex CLI, Claude Code, and OpenCode
- **Zero dependencies** — pure Node.js ESM (`node:sqlite` built in on Node 22.13+/24), instant startup
- **Cost, cache hit & guardrails** — built-in pricing estimates, cache hit rate, JSON/CSV export, and optional budget guardrails

## Quick Start

```sh
git clone https://github.com/TaWerKa111/ai-usage-report.git
cd ai-usage-report
npm link
```

Then, from the repo, run any of these:

```sh
ai-usage-report --days 7                                      # last 7 days, all stores
ai-usage-report --sources codex,claude --days 30              # pick your sources
ai-usage-report --days 14 --by-day                            # daily trend
ai-usage-report --days 30 --json > usage.json                 # full JSON report
ai-usage-report --days 30 --guardrails examples/guardrails.example.json  # exit 1 on FAIL
```

Example output (synthetic 7-day report):

```text
AI Usage Report
===============
Period:              2026-12-11 .. 2026-12-17 (7 days, UTC)
Sources loaded:      t3, codex, claude, opencode
Total tokens:        4.82M (4,820,150)
Total cost:          ~$18.4200* ($16.2000 recorded, $2.2200 estimated, 1 unpriced record)
Cache hit rate:      62.4%
Sessions / records:  128 / 1,942
```

<details>
<summary>All CLI flags &amp; environment variables</summary>

| Flag | Default | What it does |
| --- | --- | --- |
| `--sources <list>` | `all` | Comma-separated `t3`, `codex`, `claude`, `opencode`, or `all` (auto-detect existing stores). |
| `--days <N>` | `7` | Window size in days ending at `--until`/today, inclusive. |
| `--since <YYYY-MM-DD>` | — | Inclusive UTC start day; overrides the `--days` start. |
| `--until <YYYY-MM-DD>` | today (UTC) | Inclusive UTC end day. |
| `--top <N>` | `15` | Model rows in the terminal table; JSON and CSV always include all models. |
| `--by-source` | off | Add the detailed 13-column per-source breakdown. |
| `--by-day` | off | Add the daily trend table. |
| `--json` | off | Print the full report as JSON. |
| `--csv` | off | Print one CSV row per model with a header. |
| `--no-estimate` | off | Disable built-in pricing for records without a recorded cost. |
| `--guardrails <path>` | — | Check the report against a JSON policy; exit `1` on a `fail`-severity violation. |
| `--t3-cache <path>` | default path | Override the T3 Code usage cache path. |
| `--codex-dir <path>` | default path | Override the Codex sessions directory. |
| `--claude-dir <path>` | default path | Override the Claude Code projects directory. |
| `--opencode-db <path>` | default path | Override the OpenCode SQLite database path. |
| `-h`, `--help` | — | Show help and exit. |
| `-v`, `--version` | — | Show the version and exit. |

`--json` and `--csv` cannot be combined. All dates are UTC and inclusive. Value options accept `--flag value` and `--flag=value`. A store path flag selects only that source when `--sources` is omitted; add `--sources all` to load every store while overriding one location. Exit codes: `0` report produced (including warnings and `WARN` guardrails), `1` guardrails `FAIL` or runtime error, `2` invalid usage/date/policy.

| Source | Default local path | Environment override |
| --- | --- | --- |
| T3 Code (`t3`) | `~/.t3/userdata/usage-summary-cache-v1.json` | `T3_USAGE_CACHE` (full file path) |
| Codex CLI (`codex`) | `~/.codex/sessions` | `CODEX_HOME` (`/sessions` is appended) |
| Claude Code (`claude`) | `~/.claude/projects` | `CLAUDE_CONFIG_DIR` (`/projects` is appended) |
| OpenCode (`opencode`) | `~/.local/share/opencode/opencode.db` | `OPENCODE_DATA_DIR` (`/opencode.db` is appended) |

OpenCode uses built-in `node:sqlite` on Node 22.13+/24; on older Node 20/22 releases, or if it cannot open the database, it falls back to `sqlite3 -readonly`, so install `sqlite3` to include OpenCode there. Full policy example: [`examples/guardrails.example.json`](examples/guardrails.example.json). Built-in prices are reference estimates, not invoices; unpriced models are marked `*`. JSON reports include local store paths under `sources[].path` — strip them before sharing. T3's cache may include Codex/OpenCode usage run through T3, so `--sources all` can overlap; use `--sources` to isolate a view.

</details>

---

## Русская версия

**Следите за расходом токенов AI-инструментов в T3 Code, Codex, Claude Code и OpenCode — полностью офлайн, без загрузки данных в облако.**

### Почему

AI-инструменты хранят статистику в разных локальных кэшах, JSONL-транскриптах и SQLite-базах, а сторонние дашборды просят выгрузить логи. **ai-usage-report** читает эти файлы прямо на вашем компьютере и собирает один понятный отчёт в терминале: токены, cache hit rate и стоимость — без аккаунта, облака и сетевых запросов.

- **100% офлайн и приватно** — читает локальные файлы и извлекает только метаданные использования; ноль сетевых запросов, промпты не выводятся и не загружаются
- **4 инструмента — один отчёт** — T3 Code, OpenAI Codex CLI, Claude Code и OpenCode определяются автоматически
- **Ноль зависимостей** — чистый Node.js ESM (`node:sqlite` в Node 22.13+/24), мгновенный запуск
- **Стоимость, cache hit и guardrails** — встроенная оценка цен, доля попаданий в кэш, экспорт в JSON/CSV и опциональные лимиты бюджета

### Быстрый старт

```sh
git clone https://github.com/TaWerKa111/ai-usage-report.git
cd ai-usage-report
npm link
ai-usage-report --days 7                                      # всё за 7 дней
ai-usage-report --sources codex,claude --days 30              # только нужные источники
ai-usage-report --days 30 --json > usage.json                 # полный JSON
ai-usage-report --days 30 --guardrails examples/guardrails.example.json  # проверка бюджета
```

### Основные флаги

- `--sources t3,codex,claude,opencode` — выбрать источники; по умолчанию `all` сам находит существующие. `--days N`, `--since`, `--until` — период в UTC (по умолчанию 7 дней).
- `--by-source` / `--by-day` / `--top N` — детализация по источникам, тренд по дням и число моделей в таблице.
- `--json` / `--csv` — экспорт для скриптов и таблиц; `--no-estimate` — только записанная стоимость.
- `--guardrails <path>` — проверить лимиты по JSON-политике; при нарушении `fail`-правила выход с кодом `1`. `--t3-cache`, `--codex-dir`, `--claude-dir`, `--opencode-db` — свои пути к хранилищам.

Полный список флагов и переменных окружения — в блоке «All CLI flags & environment variables» выше. Цены встроенного оценщика — справочные, а не счёт от провайдера. В JSON попадают локальные пути к хранилищам (`sources[].path`) — удалите их перед публикацией отчёта. Кэш T3 может включать использование Codex/OpenCode, запущенных через T3, поэтому `--sources all` иногда даёт пересечение; выбирайте источники через `--sources`.

Лицензия: [MIT](LICENSE).
