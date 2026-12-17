import { T3_OVERLAP_NOTE } from './constants.mjs';
import {
  fmtInt,
  fmtPct,
  fmtTokens,
  fmtUsd,
  formatCostCell,
  renderCsv,
  renderTable,
} from './format.mjs';

export function renderJsonReport(report) {
  return `${JSON.stringify(report, null, 2)}\n`;
}

export function renderCsvReport(report) {
  return renderCsv(report);
}

function describeCost(metrics) {
  const cell = formatCostCell(metrics);
  const notes = [];
  if (metrics.recordedCostUsd > 0) notes.push(`${fmtUsd(metrics.recordedCostUsd)} recorded`);
  if (metrics.estimatedCostUsd > 0) notes.push(`${fmtUsd(metrics.estimatedCostUsd)} estimated`);
  if (
    metrics.recordedCostUsd === 0 &&
    metrics.estimatedCostUsd === 0 &&
    metrics.costStatus === 'recorded'
  ) {
    notes.push('recorded');
  }
  if (metrics.unpricedRecords > 0) {
    notes.push(
      `${fmtInt(metrics.unpricedRecords)} unpriced record${metrics.unpricedRecords === 1 ? '' : 's'}`
    );
  }
  return notes.length > 0 ? `${cell} (${notes.join(', ')})` : cell;
}

function addSectionTitle(lines, title) {
  lines.push(title);
  lines.push('-'.repeat(Math.max(title.length, 3)));
}

/**
 * Render the default human-readable report.
 *
 * @param {object} report Report returned by buildReport.
 * @param {{ bySource?: boolean, byDay?: boolean }} [options]
 */
export function renderHumanReport(report, options = {}) {
  const { meta, totals } = report;
  const lines = [];

  lines.push('AI Usage Report');
  lines.push('===============');
  lines.push(`Period:              ${meta.since} .. ${meta.until} (${meta.days} day${meta.days === 1 ? '' : 's'}, UTC)`);
  lines.push(`Sources loaded:      ${meta.sourcesLoaded.length > 0 ? meta.sourcesLoaded.join(', ') : 'none'}`);
  lines.push(`Total tokens:        ${fmtTokens(totals.tokens)} (${fmtInt(totals.tokens)})`);
  lines.push(`Total cost:          ${describeCost(totals)}`);
  lines.push(`Cache hit rate:      ${fmtPct(totals.cacheHitPct)}`);
  lines.push(`Sessions / records:  ${fmtInt(totals.sessions)} / ${fmtInt(totals.records)}`);
  if (totals.cacheSavingsUsd > 0) {
    lines.push(`Reported cache savings: ${fmtUsd(totals.cacheSavingsUsd)} (recorded by T3 Code)`);
  }
  lines.push('');

  // Compact per-source summary: always present in the default view.
  addSectionTitle(lines, 'Sources');
  if (report.sources.length === 0) {
    lines.push('No supported local usage stores were found or loaded.');
  } else {
    const rows = report.sources.map((source) => [
      source.source,
      String(source.modelCount),
      fmtTokens(source.tokens),
      formatCostCell(source),
      fmtPct(source.cacheHitPct),
      fmtInt(source.sessions),
    ]);
    lines.push(
      ...renderTable(
        ['Source', 'Models', 'Tokens', 'Cost$', 'CacheHit%', 'Sessions'],
        rows,
        ['left', 'right', 'right', 'right', 'right', 'right']
      )
    );
  }
  lines.push('');

  const modelRows = report.models;
  const shown = modelRows.slice(0, meta.top);
  const modelTitle = `Models (top ${shown.length} of ${modelRows.length}, sorted by cost)`;
  addSectionTitle(lines, modelTitle);
  if (modelRows.length === 0) {
    lines.push('No usage in the selected period.');
  } else {
    const tableRows = shown.map((row) => [
      row.source,
      row.provider,
      row.model,
      fmtTokens(row.tokens),
      fmtPct(row.tokenSharePct),
      formatCostCell(row),
      fmtPct(row.costSharePct),
      fmtPct(row.cacheHitPct),
      fmtInt(row.sessions),
    ]);
    lines.push(
      ...renderTable(
        ['Source', 'Provider', 'Model', 'Tokens', 'Tok%', 'Cost$', 'Cost%', 'CacheHit%', 'Sessions'],
        tableRows,
        ['left', 'left', 'left', 'right', 'right', 'right', 'right', 'right', 'right']
      )
    );
    if (modelRows.length > shown.length) {
      const rest = modelRows.slice(shown.length);
      const restTokens = rest.reduce((sum, row) => sum + row.tokens, 0);
      const restCost = rest.reduce((sum, row) => sum + row.costUsd, 0);
      lines.push(
        `... ${rest.length} more model(s) not shown (${fmtTokens(restTokens)}, ${fmtUsd(restCost)}); use --top to show more.`
      );
    }
  }
  lines.push('');

  if (options.bySource) {
    addSectionTitle(lines, 'Source breakdown');
    if (report.sources.length === 0) {
      lines.push('No sources loaded.');
    } else {
      const rows = report.sources.map((source) => [
        source.source,
        String(source.modelCount),
        fmtTokens(source.tokens),
        fmtTokens(source.uncachedInputTokens),
        fmtTokens(source.cachedInputTokens),
        fmtTokens(source.cacheCreationTokens),
        fmtTokens(source.outputTokens),
        fmtTokens(source.reasoningTokens),
        fmtUsd(source.recordedCostUsd),
        `${fmtUsd(source.estimatedCostUsd)}${source.unpricedRecords > 0 ? '*' : ''}`,
        fmtPct(source.cacheHitPct),
        fmtInt(source.sessions),
        fmtInt(source.records),
      ]);
      lines.push(
        ...renderTable(
          [
            'Source',
            'Models',
            'Tokens',
            'Uncached',
            'Cached',
            'CacheWrite',
            'Output',
            'Reasoning',
            'Recorded$',
            'Estimated$',
            'CacheHit%',
            'Sessions',
            'Records',
          ],
          rows,
          [
            'left',
            'right',
            'right',
            'right',
            'right',
            'right',
            'right',
            'right',
            'right',
            'right',
            'right',
            'right',
            'right',
          ]
        )
      );
    }
    lines.push('');
  }

  if (options.byDay) {
    addSectionTitle(lines, 'Daily trend');
    if (report.days.length === 0) {
      lines.push('No daily usage in the selected period.');
    } else {
      const rows = report.days.map((day) => [
        day.day,
        fmtTokens(day.tokens),
        fmtPct(day.tokenSharePct),
        formatCostCell(day),
        fmtPct(day.costSharePct),
        fmtPct(day.cacheHitPct),
        fmtInt(day.sessions),
        fmtInt(day.records),
      ]);
      lines.push(
        ...renderTable(
          ['Day', 'Tokens', 'Tok%', 'Cost$', 'Cost%', 'CacheHit%', 'Sessions', 'Records'],
          rows,
          ['left', 'right', 'right', 'right', 'right', 'right', 'right', 'right']
        )
      );
    }
    lines.push('');
  }

  if (report.guardrails) {
    const policy = report.guardrails;
    addSectionTitle(lines, `Guardrails (${policy.name})`);
    for (const rule of policy.rules) {
      lines.push(`[${rule.status}] ${rule.id} (${rule.type}): ${rule.message}`);
      if (rule.description) lines.push(`       ${rule.description}`);
    }
    lines.push(
      `Policy result: ${policy.status} (${policy.summary.ok} ok, ${policy.summary.warn} warn, ${policy.summary.fail} fail)`
    );
    lines.push('');
  }

  if (meta.warnings.length > 0) {
    addSectionTitle(lines, 'Warnings');
    for (const warning of meta.warnings) {
      lines.push(`- ${String(warning).replace(/\s*\r?\n\s*/g, ' ')}`);
    }
    lines.push('');
  }

  const notes = [];
  if (totals.estimatedCostUsd > 0) {
    notes.push('~ means the cost includes estimated pricing for usage without a recorded cost.');
  }
  if (totals.unpricedRecords > 0) {
    notes.push(
      '* means records are unpriced (pricing disabled with --no-estimate, or the model is not in the pricing table).'
    );
  }
  if (meta.sourcesLoaded.includes('t3') && meta.sourcesLoaded.length > 1) {
    notes.push(T3_OVERLAP_NOTE);
  }
  if (notes.length > 0) {
    addSectionTitle(lines, 'Notes');
    for (const note of notes) lines.push(`- ${note}`);
  }

  return `${lines.join('\n').replace(/\n+$/, '')}\n`;
}
