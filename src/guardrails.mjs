import { readFileSync } from 'node:fs';

import { fmtTokens, fmtUsd } from './format.mjs';
import { cacheHitPctOf, emptyTotals, roundTo, roundUsd, tokensOf } from './utils.mjs';

const TOP_LEVEL_KEYS = new Set(['$schema', 'version', 'name', 'description', 'rules']);
const RULE_TYPES = new Set(['share', 'cost', 'retired']);
const SEVERITIES = new Set(['warn', 'fail']);
const BASE_RULE_KEYS = new Set(['id', 'type', 'severity', 'description', 'models']);
const TYPE_KEYS = {
  share: new Set(['maxTokenSharePct', 'maxCostSharePct']),
  cost: new Set(['maxCostUsd']),
  retired: new Set([]),
};

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function validateModels(value, where, errors, { required }) {
  if (value === undefined) {
    if (required) errors.push(`${where}: "models" is required and must be a non-empty array of patterns`);
    return undefined;
  }
  if (!Array.isArray(value) || value.length === 0) {
    errors.push(`${where}: "models" must be a non-empty array of model patterns`);
    return undefined;
  }
  const patterns = [];
  for (let i = 0; i < value.length; i += 1) {
    if (typeof value[i] !== 'string' || !value[i].trim()) {
      errors.push(`${where}: models[${i}] must be a non-empty string`);
    } else {
      patterns.push(value[i].trim());
    }
  }
  return patterns;
}

/**
 * Validate and normalize a guardrails policy object.
 * Throws Error with every validation problem listed in the message.
 */
export function validateGuardrailsConfig(raw, label = 'guardrails config') {
  const errors = [];
  if (!isPlainObject(raw)) {
    throw new Error(`Invalid ${label}: expected a JSON object with a "rules" array`);
  }

  for (const key of Object.keys(raw)) {
    if (!TOP_LEVEL_KEYS.has(key)) errors.push(`unknown top-level field "${key}"`);
  }

  if (raw.version !== undefined && raw.version !== 1) {
    errors.push('"version" must be 1 when provided');
  }
  if (raw.name !== undefined && typeof raw.name !== 'string') {
    errors.push('"name" must be a string');
  }
  if (raw.description !== undefined && typeof raw.description !== 'string') {
    errors.push('"description" must be a string');
  }
  if (!Array.isArray(raw.rules)) {
    errors.push('"rules" is required and must be an array');
  }

  const rules = [];
  const seenIds = new Set();
  if (Array.isArray(raw.rules)) {
    raw.rules.forEach((rule, index) => {
      const where = `rules[${index}]`;
      if (!isPlainObject(rule)) {
        errors.push(`${where}: each rule must be an object`);
        return;
      }

      const id = typeof rule.id === 'string' ? rule.id.trim() : '';
      if (!id) {
        errors.push(`${where}: "id" is required and must be a non-empty string`);
      } else if (seenIds.has(id)) {
        errors.push(`${where}: duplicate rule id "${id}"`);
      } else {
        seenIds.add(id);
      }

      const type = rule.type;
      if (!RULE_TYPES.has(type)) {
        errors.push(`${where}: "type" must be one of: share, cost, retired`);
        return;
      }

      const severity = rule.severity === undefined ? 'warn' : rule.severity;
      if (!SEVERITIES.has(severity)) {
        errors.push(`${where}: "severity" must be "warn" or "fail"`);
      }

      if (rule.description !== undefined && typeof rule.description !== 'string') {
        errors.push(`${where}: "description" must be a string`);
      }

      const allowed = new Set([...BASE_RULE_KEYS, ...TYPE_KEYS[type]]);
      for (const key of Object.keys(rule)) {
        if (!allowed.has(key)) errors.push(`${where}: unknown field "${key}" for type "${type}"`);
      }

      const normalized = {
        id: id || `rule-${index + 1}`,
        type,
        severity,
        description: typeof rule.description === 'string' ? rule.description.trim() : '',
      };

      if (type === 'share') {
        normalized.models = validateModels(rule.models, where, errors, { required: true }) ?? [];
        const hasTokenLimit = rule.maxTokenSharePct !== undefined;
        const hasCostLimit = rule.maxCostSharePct !== undefined;
        if (!hasTokenLimit && !hasCostLimit) {
          errors.push(`${where}: share rules need "maxTokenSharePct" and/or "maxCostSharePct"`);
        }
        for (const key of ['maxTokenSharePct', 'maxCostSharePct']) {
          if (rule[key] === undefined) continue;
          if (!isFiniteNumber(rule[key]) || rule[key] < 0 || rule[key] > 100) {
            errors.push(`${where}: "${key}" must be a number between 0 and 100`);
          } else {
            normalized[key] = rule[key];
          }
        }
      } else if (type === 'cost') {
        normalized.models = validateModels(rule.models, where, errors, { required: false });
        if (!isFiniteNumber(rule.maxCostUsd) || rule.maxCostUsd < 0) {
          errors.push(`${where}: "maxCostUsd" is required and must be a non-negative number`);
        } else {
          normalized.maxCostUsd = rule.maxCostUsd;
        }
      } else if (type === 'retired') {
        normalized.models = validateModels(rule.models, where, errors, { required: true }) ?? [];
      }

      rules.push(normalized);
    });
  }

  if (errors.length > 0) {
    throw new Error(`Invalid ${label}: ${errors.join('; ')}`);
  }

  return {
    version: 1,
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : 'Custom guardrails',
    description: typeof raw.description === 'string' ? raw.description.trim() : '',
    rules,
  };
}

/** Read, parse, and validate a guardrails JSON file. */
export function loadGuardrails(filePath) {
  let text;
  try {
    text = readFileSync(filePath, 'utf8');
  } catch (error) {
    throw new Error(`Cannot read guardrails config "${filePath}": ${error.message}`);
  }
  let raw;
  try {
    raw = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch (error) {
    throw new Error(`Cannot parse guardrails config "${filePath}" as JSON: ${error.message}`);
  }
  return validateGuardrailsConfig(raw, `guardrails config "${filePath}"`);
}

/** Convert a glob pattern (* and ?) to an anchored, case-insensitive RegExp. */
export function compileModelGlob(pattern) {
  const source = String(pattern)
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.');
  return new RegExp(`^${source}$`, 'i');
}

/** True when provider/model matches any glob pattern against model or provider/model. */
export function matchesModelPatterns(provider, model, patterns) {
  const targets = [String(model ?? ''), `${provider ?? ''}/${model ?? ''}`];
  return patterns.some((pattern) => {
    const regex = compileModelGlob(pattern);
    return targets.some((target) => regex.test(target));
  });
}

function sumRows(rows) {
  const totals = emptyTotals();
  let records = 0;
  let sessions = 0;
  let costUsd = 0;
  for (const row of rows) {
    for (const field of Object.keys(totals)) totals[field] += row[field] ?? 0;
    records += row.records ?? 0;
    sessions += row.sessions ?? 0;
    costUsd += row.costUsd ?? 0;
  }
  return { totals, records, sessions, costUsd };
}

function formatLimitPct(value) {
  return `${Number(value.toFixed(2))}%`;
}

/**
 * Evaluate a normalized guardrails policy against aggregated model rows.
 *
 * @param {object} config Normalized config from validateGuardrailsConfig.
 * @param {{ rows: object[], totals: object }} report Aggregated model rows and grand totals.
 */
export function evaluateGuardrails(config, { rows, totals }) {
  const grandTokens = totals?.tokens ?? 0;
  const grandCost = totals?.costUsd ?? 0;

  const evaluated = config.rules.map((rule) => {
    const hasModelFilter = Array.isArray(rule.models) && rule.models.length > 0;
    const matched = hasModelFilter
      ? rows.filter((row) => matchesModelPatterns(row.provider, row.model, rule.models))
      : rows;
    const { totals: matchedTotals, records, sessions, costUsd: rawCost } = sumRows(matched);
    const tokens = tokensOf(matchedTotals);
    const costUsd = roundUsd(rawCost);
    const tokenSharePct = roundTo(grandTokens > 0 ? (tokens / grandTokens) * 100 : 0, 4);
    const costSharePct = roundTo(grandCost > 0 ? (costUsd / grandCost) * 100 : 0, 4);
    const cacheHitPct = roundTo(cacheHitPctOf(matchedTotals), 4);
    const matchedModels = [...new Set(matched.map((row) => row.model))].sort();

    const base = {
      id: rule.id,
      type: rule.type,
      severity: rule.severity,
      status: 'OK',
      description: rule.description ?? '',
      models: hasModelFilter ? rule.models : ['*'],
      matchedModels,
      matchedRows: matched.length,
      tokens,
      tokenSharePct,
      costUsd,
      costSharePct,
      cacheHitPct,
      sessions,
      records,
    };

    let violated = false;
    let message = '';

    if (rule.type === 'share') {
      const checks = [];
      if (rule.maxTokenSharePct !== undefined) {
        const exceeded = tokenSharePct > rule.maxTokenSharePct;
        violated ||= exceeded;
        checks.push(
          `tokens ${formatLimitPct(tokenSharePct)} ${exceeded ? '>' : '<='} ${formatLimitPct(rule.maxTokenSharePct)} limit`
        );
      }
      if (rule.maxCostSharePct !== undefined) {
        const exceeded = costSharePct > rule.maxCostSharePct;
        violated ||= exceeded;
        checks.push(
          `cost ${formatLimitPct(costSharePct)} ${exceeded ? '>' : '<='} ${formatLimitPct(rule.maxCostSharePct)} limit`
        );
      }
      message = checks.join(', ');
      if (matched.length === 0) message += '; no matching usage';
      for (const key of ['maxTokenSharePct', 'maxCostSharePct']) {
        if (rule[key] !== undefined) base[key] = rule[key];
      }
    } else if (rule.type === 'cost') {
      violated = costUsd > rule.maxCostUsd;
      base.maxCostUsd = rule.maxCostUsd;
      message = `${fmtUsd(costUsd)} ${violated ? '>' : '<='} ${fmtUsd(rule.maxCostUsd)} limit`;
      if (matched.length === 0) message += '; no matching usage';
    } else if (rule.type === 'retired') {
      violated = matched.length > 0;
      if (violated) {
        message = `retired model still in use: ${fmtTokens(tokens)} tokens across ${matched.length} row(s)`;
        if (matchedModels.length > 0) message += ` (${matchedModels.join(', ')})`;
      } else {
        message = 'no usage of retired models';
      }
    }

    base.status = violated ? rule.severity.toUpperCase() : 'OK';
    base.message = message;
    return base;
  });

  const summary = { ok: 0, warn: 0, fail: 0 };
  for (const rule of evaluated) {
    if (rule.status === 'OK') summary.ok += 1;
    else if (rule.status === 'WARN') summary.warn += 1;
    else summary.fail += 1;
  }
  const overall = summary.fail > 0 ? 'FAIL' : summary.warn > 0 ? 'WARN' : 'OK';

  return {
    name: config.name,
    description: config.description ?? '',
    status: overall,
    ok: summary.fail === 0,
    summary,
    rules: evaluated,
  };
}
