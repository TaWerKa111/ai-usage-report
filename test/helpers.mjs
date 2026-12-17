import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
export const CLI_PATH = join(REPO_ROOT, 'bin', 'ai-usage-report.mjs');

const STORE_ENV_KEYS = ['T3_USAGE_CACHE', 'CODEX_HOME', 'CLAUDE_CONFIG_DIR', 'OPENCODE_DATA_DIR'];

/** Create a temp directory that is removed when the test finishes. */
export function tempDir(t, prefix = 'ai-usage-report-test-') {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Write a UTF-8 file, creating parent directories as needed. */
export function writeFixture(root, relativePath, content) {
  const fullPath = join(root, relativePath);
  mkdirSync(dirname(fullPath), { recursive: true });
  writeFileSync(fullPath, content);
  return fullPath;
}

/** Write newline-delimited JSON from objects or raw strings. */
export function writeJsonl(root, relativePath, entries) {
  const content = entries
    .map((entry) => (typeof entry === 'string' ? entry : JSON.stringify(entry)))
    .join('\n');
  return writeFixture(root, relativePath, `${content}\n`);
}

export function writeJson(root, relativePath, value) {
  return writeFixture(root, relativePath, `${JSON.stringify(value, null, 2)}\n`);
}

/** Build a clean environment without ambient usage-store overrides. */
export function cleanEnv(extra = {}) {
  const env = { ...process.env };
  for (const key of STORE_ENV_KEYS) delete env[key];
  return { ...env, ...extra };
}

/** Run the real CLI through the current Node binary. */
export function runCli(args, { env = {}, home = null, cwd = REPO_ROOT } = {}) {
  const merged = cleanEnv(env);
  if (home) {
    merged.HOME = home;
    merged.USERPROFILE = home;
  }
  const result = spawnSync(process.execPath, [CLI_PATH, ...args], {
    cwd,
    env: merged,
    encoding: 'utf8',
  });
  return {
    status: result.status,
    signal: result.signal,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
    error: result.error ?? null,
  };
}

/**
 * Create a synthetic OpenCode SQLite database with a `message` table.
 * Pass `minimal: true` to create only (session_id, time_created, data), which
 * proves the parser does not rely on any other column.
 */
export async function createOpenCodeDb(dbPath, rows, { minimal = false } = {}) {
  mkdirSync(dirname(dbPath), { recursive: true });
  let DatabaseSync = null;
  try {
    ({ DatabaseSync } = await import('node:sqlite'));
  } catch {
    DatabaseSync = null;
  }

  const rowData = (row) => (typeof row.data === 'string' ? row.data : JSON.stringify(row.data));

  if (DatabaseSync) {
    const db = new DatabaseSync(dbPath);
    try {
      if (minimal) {
        db.exec('CREATE TABLE message (session_id TEXT, time_created INTEGER NOT NULL, data TEXT NOT NULL)');
        const insert = db.prepare('INSERT INTO message (session_id, time_created, data) VALUES (?, ?, ?)');
        for (const row of rows) insert.run(row.session_id ?? null, row.time_created, rowData(row));
      } else {
        db.exec(`
          CREATE TABLE message (
            id TEXT PRIMARY KEY,
            session_id TEXT,
            time_created INTEGER NOT NULL,
            time_updated INTEGER,
            data TEXT NOT NULL
          )
        `);
        const insert = db.prepare(
          'INSERT INTO message (id, session_id, time_created, time_updated, data) VALUES (?, ?, ?, ?, ?)'
        );
        rows.forEach((row, index) => {
          insert.run(row.id ?? `msg_${index}`, row.session_id ?? null, row.time_created, row.time_created, rowData(row));
        });
      }
    } finally {
      db.close();
    }
    return;
  }

  // Fallback for environments without node:sqlite but with the sqlite3 CLI.
  const sqlQuote = (value) =>
    value === null || value === undefined ? 'NULL' : `'${String(value).replace(/'/g, "''")}'`;
  const statements = minimal
    ? ['CREATE TABLE message (session_id TEXT, time_created INTEGER NOT NULL, data TEXT NOT NULL);']
    : [
        'CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT, time_created INTEGER NOT NULL, time_updated INTEGER, data TEXT NOT NULL);',
      ];
  rows.forEach((row, index) => {
    const data = rowData(row);
    if (minimal) {
      statements.push(
        `INSERT INTO message (session_id, time_created, data) VALUES (${sqlQuote(row.session_id ?? null)}, ${Number(row.time_created)}, ${sqlQuote(data)});`
      );
    } else {
      const id = row.id ?? `msg_${index}`;
      statements.push(
        `INSERT INTO message (id, session_id, time_created, time_updated, data) VALUES (${sqlQuote(id)}, ${sqlQuote(row.session_id ?? null)}, ${Number(row.time_created)}, ${Number(row.time_created)}, ${sqlQuote(data)});`
      );
    }
  });
  const result = spawnSync('sqlite3', [dbPath], {
    input: statements.join('\n'),
    encoding: 'utf8',
  });
  if (result.status !== 0) {
    throw new Error(`Unable to create fixture SQLite DB: ${result.stderr || result.error?.message}`);
  }
}

/** Small assertion helper for approximate floating point comparisons. */
export function assertClose(assert, actual, expected, epsilon = 1e-9, message = '') {
  assert.ok(
    Math.abs(actual - expected) <= epsilon,
    `${message || 'values differ'}: expected ${expected}, got ${actual}`
  );
}

/** Parse CSV produced by the CLI into header + rows (handles quoted fields). */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (inQuotes) {
      if (char === '"' && text[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (char === '"') {
        inQuotes = false;
      } else {
        field += char;
      }
    } else if (char === '"') {
      inQuotes = true;
    } else if (char === ',') {
      row.push(field);
      field = '';
    } else if (char === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (char !== '\r') {
      field += char;
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  const [header, ...data] = rows;
  return {
    header,
    rows: data.map((values) => Object.fromEntries(header.map((name, i) => [name, values[i]]))),
  };
}
