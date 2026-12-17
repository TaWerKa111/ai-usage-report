import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

import { SOURCE_NAMES } from './constants.mjs';
import { buildReport, resolvePeriod } from './aggregate.mjs';
import { loadGuardrails } from './guardrails.mjs';
import { loadClaude } from './parsers/claude.mjs';
import { loadCodex } from './parsers/codex.mjs';
import { loadOpenCode } from './parsers/opencode.mjs';
import { loadT3 } from './parsers/t3.mjs';
import { renderCsvReport, renderHumanReport, renderJsonReport } from './render.mjs';
import { isValidDay, utcToday } from './utils.mjs';
import { VERSION } from './version.mjs';

export class CliError extends Error {
  constructor(message, exitCode = 2) {
    super(message);
    this.name = 'CliError';
    this.exitCode = exitCode;
  }
}

const STORE_FLAGS = [
  ['t3', 't3Cache', '--t3-cache'],
  ['codex', 'codexDir', '--codex-dir'],
  ['claude', 'claudeDir', '--claude-dir'],
  ['opencode', 'opencodeDb', '--opencode-db'],
];

const LOADERS = {
  t3: loadT3,
  codex: loadCodex,
  claude: loadClaude,
  opencode: loadOpenCode,
};

const HELP_TEXT = `ai-usage-report ${VERSION} — private, offline AI coding usage report

Usage:
  ai-usage-report [options]

Sources:
  t3        T3 Code usage summary cache
  codex     OpenAI Codex CLI session files
  claude    Claude Code project transcripts
  opencode  OpenCode SQLite database

Options:
  --sources <list>      Comma-separated sources (t3,codex,claude,opencode) or "all".
                        Default: all, auto-detecting existing local stores.
  --days <N>            Window size in days ending at --until/today (default: 7).
  --since <YYYY-MM-DD>  Inclusive UTC start day (overrides the --days start).
  --until <YYYY-MM-DD>  Inclusive UTC end day (default: today, UTC).
  --top <N>             Model rows in the terminal table (default: 15).
  --by-source           Add a detailed per-source breakdown table.
  --by-day              Add a daily trend table.
  --json                Print the full report as JSON (all models).
  --csv                 Print all model rows as CSV (all models).
  --no-estimate         Disable built-in pricing for usage without a recorded cost.
  --guardrails <path>   Validate usage against a custom JSON guardrails policy.
  --t3-cache <path>     Override the T3 Code cache path.
  --codex-dir <path>    Override the Codex sessions directory.
  --claude-dir <path>   Override the Claude Code projects directory.
  --opencode-db <path>  Override the OpenCode database path.
  -h, --help            Show this help.
  -v, --version         Show the version.

Store override notes:
  A store path flag (--t3-cache, --codex-dir, --claude-dir, --opencode-db)
  selects only that source when --sources is omitted. Combine it with
  "--sources all" to load every store, overriding just that one location.

Environment overrides for default store locations:
  T3_USAGE_CACHE, CODEX_HOME, CLAUDE_CONFIG_DIR, OPENCODE_DATA_DIR

Privacy:
  Reads local token and cost metadata only, never prompt or message text, and
  never makes network requests. OpenCode databases are opened read-only.
`;

function parsePositiveInteger(value, flag) {
  const text = String(value).trim();
  if (!/^\d+$/.test(text)) {
    throw new CliError(`${flag} must be a positive integer (got "${value}")`);
  }
  const numeric = Number(text);
  if (!Number.isSafeInteger(numeric) || numeric < 1) {
    throw new CliError(`${flag} must be a positive integer (got "${value}")`);
  }
  return numeric;
}

function parseDay(value, flag) {
  const text = String(value).trim();
  if (!isValidDay(text)) {
    throw new CliError(`${flag} must be a valid date in YYYY-MM-DD format (got "${value}")`);
  }
  return text;
}

function parseSourceList(value) {
  const parts = String(value)
    .split(',')
    .map((part) => part.trim().toLowerCase());
  if (parts.length === 0 || parts.some((part) => part === '')) {
    throw new CliError('--sources must be a comma-separated list of: t3, codex, claude, opencode, or all');
  }
  if (parts.includes('all')) {
    if (parts.length > 1) throw new CliError('--sources "all" cannot be combined with other sources');
    return null;
  }
  const unknown = parts.filter((part) => !SOURCE_NAMES.includes(part));
  if (unknown.length > 0) {
    throw new CliError(
      `unknown source${unknown.length === 1 ? '' : 's'}: ${unknown.join(', ')}. Valid sources: ${SOURCE_NAMES.join(', ')}, all`
    );
  }
  return [...new Set(parts)];
}

/** Parse command-line arguments. Throws CliError for invalid usage. */
export function parseArgs(argv) {
  const opts = {
    days: 7,
    since: null,
    until: null,
    top: 15,
    bySource: false,
    byDay: false,
    format: 'human',
    estimate: true,
    guardrailsPath: null,
    sources: null,
    sourcesSpecified: false,
    t3Cache: null,
    codexDir: null,
    claudeDir: null,
    opencodeDb: null,
    help: false,
    version: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    let arg = argv[i];
    let inlineValue = null;
    if (arg.startsWith('--')) {
      const equals = arg.indexOf('=');
      if (equals !== -1) {
        inlineValue = arg.slice(equals + 1);
        arg = arg.slice(0, equals);
      }
    }

    const takeValue = () => {
      if (inlineValue !== null) {
        const value = inlineValue;
        inlineValue = null;
        return value;
      }
      if (i + 1 >= argv.length) throw new CliError(`missing value for ${arg}`);
      i += 1;
      return argv[i];
    };
    const rejectValue = () => {
      if (inlineValue !== null) throw new CliError(`${arg} does not take a value`);
    };
    const takePath = () => {
      const value = takeValue();
      if (!String(value).trim()) throw new CliError(`${arg} requires a non-empty path`);
      return String(value).trim();
    };

    switch (arg) {
      case '-h':
      case '--help':
        rejectValue();
        return { help: true };
      case '-v':
      case '--version':
        rejectValue();
        return { version: true };
      case '--sources': {
        const value = takeValue();
        opts.sources = parseSourceList(value);
        opts.sourcesSpecified = true;
        break;
      }
      case '--days':
        opts.days = parsePositiveInteger(takeValue(), '--days');
        break;
      case '--since':
        opts.since = parseDay(takeValue(), '--since');
        break;
      case '--until':
        opts.until = parseDay(takeValue(), '--until');
        break;
      case '--top':
        opts.top = parsePositiveInteger(takeValue(), '--top');
        break;
      case '--by-source':
        rejectValue();
        opts.bySource = true;
        break;
      case '--by-day':
        rejectValue();
        opts.byDay = true;
        break;
      case '--json':
        rejectValue();
        if (opts.format === 'csv') throw new CliError('--json and --csv cannot be used together');
        opts.format = 'json';
        break;
      case '--csv':
        rejectValue();
        if (opts.format === 'json') throw new CliError('--json and --csv cannot be used together');
        opts.format = 'csv';
        break;
      case '--no-estimate':
        rejectValue();
        opts.estimate = false;
        break;
      case '--guardrails':
        opts.guardrailsPath = takePath();
        break;
      case '--t3-cache':
        opts.t3Cache = takePath();
        break;
      case '--codex-dir':
        opts.codexDir = takePath();
        break;
      case '--claude-dir':
        opts.claudeDir = takePath();
        break;
      case '--opencode-db':
        opts.opencodeDb = takePath();
        break;
      default:
        if (arg.startsWith('-')) throw new CliError(`unknown option: ${arg}`);
        throw new CliError(`unexpected argument: ${arg}`);
    }
  }

  return opts;
}

/** Resolve default and overridden local store locations. */
export function resolveStorePaths(opts, env = process.env) {
  const home = env.HOME || env.USERPROFILE || homedir();

  const t3Path =
    opts.t3Cache ??
    (env.T3_USAGE_CACHE || join(home, '.t3', 'userdata', 'usage-summary-cache-v1.json'));
  const codexPath =
    opts.codexDir ?? join(env.CODEX_HOME || join(home, '.codex'), 'sessions');
  const claudePath =
    opts.claudeDir ?? join(env.CLAUDE_CONFIG_DIR || join(home, '.claude'), 'projects');
  const opencodePath =
    opts.opencodeDb ??
    join(env.OPENCODE_DATA_DIR || join(home, '.local', 'share', 'opencode'), 'opencode.db');

  return {
    t3: resolve(t3Path),
    codex: resolve(codexPath),
    claude: resolve(claudePath),
    opencode: resolve(opencodePath),
  };
}

/**
 * Decide which sources to scan, in canonical order.
 * Also reports whether missing stores should produce warnings.
 */
export function selectSources(opts) {
  const overridden = STORE_FLAGS.filter(([, key]) => opts[key] !== null).map(([source]) => source);

  // Explicit subset, e.g. --sources t3,codex
  if (opts.sources !== null) {
    return {
      requested: SOURCE_NAMES.filter((source) => opts.sources.includes(source)),
      autoDetectAll: false,
      warnOnMissing: true,
      impliedByOverrides: false,
    };
  }

  // Explicit --sources all or plain default: auto-detect every store.
  if (opts.sourcesSpecified) {
    return {
      requested: [...SOURCE_NAMES],
      autoDetectAll: true,
      warnOnMissing: false,
      impliedByOverrides: false,
    };
  }

  // A custom store path with no --sources selects just that store.
  if (overridden.length > 0) {
    const requested = SOURCE_NAMES.filter((source) => overridden.includes(source));
    return {
      requested,
      autoDetectAll: false,
      warnOnMissing: true,
      impliedByOverrides: true,
    };
  }

  return {
    requested: [...SOURCE_NAMES],
    autoDetectAll: true,
    warnOnMissing: false,
    impliedByOverrides: false,
  };
}

function writeCliError(stderr, message) {
  stderr.write(`ai-usage-report: ${message}\n\nRun "ai-usage-report --help" for usage.\n`);
}

/**
 * Run the CLI. Returns the process exit code:
 * 0 success, 1 guardrails FAIL or unexpected runtime error, 2 usage/config error.
 */
export async function main(argv = process.argv.slice(2), io = {}) {
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;
  const env = io.env ?? process.env;
  const now = io.now ?? (() => new Date());

  let opts;
  try {
    opts = parseArgs(argv);
  } catch (error) {
    if (error instanceof CliError) {
      writeCliError(stderr, error.message);
      return error.exitCode;
    }
    throw error;
  }

  if (opts.help) {
    stdout.write(HELP_TEXT);
    return 0;
  }
  if (opts.version) {
    stdout.write(`${VERSION}\n`);
    return 0;
  }

  try {
    let guardrails = null;
    if (opts.guardrailsPath !== null) {
      try {
        guardrails = loadGuardrails(opts.guardrailsPath);
      } catch (error) {
        throw new CliError(error instanceof Error ? error.message : String(error));
      }
    }

    const current = now();
    const period = (() => {
      try {
        return resolvePeriod({
          days: opts.days,
          since: opts.since,
          until: opts.until,
          today: utcToday(current),
        });
      } catch (error) {
        throw new CliError(error instanceof Error ? error.message : String(error));
      }
    })();

    const paths = resolveStorePaths(opts, env);
    const selection = selectSources(opts);
    const warnings = [];

    for (const [source, key, flag] of STORE_FLAGS) {
      if (opts[key] !== null && !selection.requested.includes(source)) {
        warnings.push(`${flag} was provided but source "${source}" is not selected by --sources; ignoring it.`);
      }
    }

    const loaded = [];
    let anyStoreAvailable = false;

    for (const source of selection.requested) {
      const storePath = paths[source];
      if (!existsSync(storePath)) {
        if (selection.warnOnMissing) {
          warnings.push(`${source}: store not found at ${storePath} (skipped)`);
        }
        continue;
      }

      anyStoreAvailable = true;
      try {
        const result = await LOADERS[source](storePath);
        loaded.push({ ...result, path: storePath });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        warnings.push(`${source}: ${message}`);
      }
    }

    if (!anyStoreAvailable && selection.autoDetectAll) {
      warnings.push(
        'No supported local usage stores found (looked for T3 Code, Codex, Claude Code, and OpenCode).'
      );
    }

    const report = buildReport({
      sourceResults: loaded,
      requestedSources: selection.requested,
      warnings,
      since: period.since,
      until: period.until,
      estimate: opts.estimate,
      top: opts.top,
      guardrails,
      generatedAt: current.toISOString(),
    });

    if (opts.format === 'json') {
      stdout.write(renderJsonReport(report));
    } else if (opts.format === 'csv') {
      stdout.write(renderCsvReport(report));
      for (const warning of report.meta.warnings) {
        stderr.write(`ai-usage-report: warning: ${warning}\n`);
      }
    } else {
      stdout.write(renderHumanReport(report, { bySource: opts.bySource, byDay: opts.byDay }));
    }

    return report.guardrails && report.guardrails.summary.fail > 0 ? 1 : 0;
  } catch (error) {
    if (error instanceof CliError) {
      writeCliError(stderr, error.message);
      return error.exitCode;
    }
    const message = error instanceof Error ? error.message : String(error);
    stderr.write(`ai-usage-report: ${message}\n`);
    return 1;
  }
}
