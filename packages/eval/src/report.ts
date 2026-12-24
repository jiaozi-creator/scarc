import fs from 'node:fs';
import path from 'node:path';
import {
  ansi,
  getScarcDir,
  padEndDisplay,
  renderBox,
  truncateDisplay,
  type EvalRunReport,
} from '../../core/src/index.js';

export function formatEvalMarkdown(report: EvalRunReport): string {
  const modeLabel =
    report.mode === 'llm'
      ? `Live LLM Counterfactual A/B (${report.model ?? 'configured'})`
      : 'Deterministic Worktree Sandbox Replay (0 LLM tokens)';

  const lines = [
    `## scarc Counterfactual Eval Benchmark (\`${report.id}\`)`,
    '',
    `- **Mode**: ${modeLabel}`,
    `- **Tasks Evaluated**: ${report.totalTasks}`,
    `- **Pass@1**: ${report.baselinePassRate}% → **${report.compiledPassRate}%** (${report.passRateLiftPct >= 0 ? '+' : ''}${report.passRateLiftPct}%)`,
    `- **Avg Tokens / Task**: ${report.baselineAvgTokens} → **${report.compiledAvgTokens}** (${report.avgTokenSavedPct >= 0 ? '-' : '+'}${Math.abs(report.avgTokenSavedPct)}%)`,
    '',
    '| Skill | Verification Command | Baseline | With Skill | Token Delta | Verdict |',
    '| --- | --- | :---: | :---: | :---: | :---: |',
  ];

  for (const r of report.results) {
    const baseTag = r.baseline.passed ? 'PASS' : 'FAIL';
    const compTag = r.compiled.passed ? 'PASS' : 'FAIL';
    const tokSign = r.tokenSavedPct >= 0 ? `-${r.tokenSavedPct}%` : `+${Math.abs(r.tokenSavedPct)}%`;
    lines.push(
      `| \`${r.skillSlug}\` | \`${r.verificationCmd}\` | ${baseTag} (${r.baseline.tokensUsed}t) | **${compTag}** (${r.compiled.tokensUsed}t) | ${tokSign} | **${r.verdict.toUpperCase()}** |`,
    );
  }

  lines.push('');
  return lines.join('\n');
}

function escXml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function renderEvalBenchmarkSvg(report: EvalRunReport): string {
  const maxBarW = 240;
  const basePassW = Math.max(4, Math.round((report.baselinePassRate / 100) * maxBarW));
  const compPassW = Math.max(4, Math.round((report.compiledPassRate / 100) * maxBarW));
  const maxTok = Math.max(report.baselineAvgTokens, report.compiledAvgTokens, 1);
  const baseTokW = Math.max(4, Math.round((report.baselineAvgTokens / maxTok) * maxBarW));
  const compTokW = Math.max(4, Math.round((report.compiledAvgTokens / maxTok) * maxBarW));

  const liftText = `${report.passRateLiftPct >= 0 ? '+' : ''}${report.passRateLiftPct}%`;
  const tokText = `${report.avgTokenSavedPct >= 0 ? '-' : '+'}${Math.abs(report.avgTokenSavedPct)}%`;

  return [
    '<svg xmlns="http://www.w3.org/2000/svg" width="680" height="230" viewBox="0 0 680 230">',
    '  <rect width="680" height="230" rx="14" fill="#0d1320" stroke="#25324a" stroke-width="1.5"/>',
    `  <text x="24" y="34" fill="#e6edf7" font-family="ui-monospace,Menlo,Consolas,monospace" font-size="15" font-weight="700">scarc Counterfactual A/B Benchmark · ${escXml(report.id)}</text>`,
    `  <text x="24" y="54" fill="#8b9bb4" font-family="-apple-system,Segoe UI,sans-serif" font-size="12">Mode: ${escXml(report.mode.toUpperCase())} · ${report.totalTasks} isolated worktree task(s)</text>`,
    '  <text x="24" y="92" fill="#e6edf7" font-family="-apple-system,Segoe UI,sans-serif" font-size="13" font-weight="600">Pass@1 Success Rate</text>',
    `  <text x="315" y="92" fill="#34d399" font-family="ui-monospace,monospace" font-size="12" font-weight="700">${escXml(liftText)}</text>`,
    '  <text x="24" y="116" fill="#8b9bb4" font-family="ui-monospace,monospace" font-size="11">Baseline</text>',
    `  <rect x="92" y="105" width="${basePassW}" height="14" rx="4" fill="#fb7185"/>`,
    `  <text x="${98 + basePassW}" y="116" fill="#fb7185" font-family="ui-monospace,monospace" font-size="11">${report.baselinePassRate}%</text>`,
    '  <text x="24" y="142" fill="#8b9bb4" font-family="ui-monospace,monospace" font-size="11">+ Skill</text>',
    `  <rect x="92" y="131" width="${compPassW}" height="14" rx="4" fill="#34d399"/>`,
    `  <text x="${98 + compPassW}" y="142" fill="#34d399" font-family="ui-monospace,monospace" font-size="11">${report.compiledPassRate}%</text>`,
    '  <text x="24" y="176" fill="#e6edf7" font-family="-apple-system,Segoe UI,sans-serif" font-size="13" font-weight="600">Avg Tokens / Task</text>',
    `  <text x="315" y="176" fill="#38bdf8" font-family="ui-monospace,monospace" font-size="12" font-weight="700">${escXml(tokText)}</text>`,
    '  <text x="24" y="198" fill="#8b9bb4" font-family="ui-monospace,monospace" font-size="11">Baseline</text>',
    `  <rect x="92" y="187" width="${baseTokW}" height="12" rx="4" fill="#64748b"/>`,
    `  <text x="${98 + baseTokW}" y="197" fill="#cbd5e1" font-family="ui-monospace,monospace" font-size="11">${report.baselineAvgTokens} tok</text>`,
    '  <text x="24" y="218" fill="#8b9bb4" font-family="ui-monospace,monospace" font-size="11">+ Skill</text>',
    `  <rect x="92" y="207" width="${compTokW}" height="12" rx="4" fill="#38bdf8"/>`,
    `  <text x="${98 + compTokW}" y="217" fill="#38bdf8" font-family="ui-monospace,monospace" font-size="11">${report.compiledAvgTokens} tok</text>`,
    '  <rect x="446" y="78" width="208" height="128" rx="10" fill="#131c2e" stroke="#26344d"/>',
    '  <text x="462" y="102" fill="#8b9bb4" font-family="-apple-system,Segoe UI,sans-serif" font-size="11">VERIFIED LIFT</text>',
    `  <text x="462" y="136" fill="#34d399" font-family="ui-monospace,monospace" font-size="26" font-weight="700">${escXml(liftText)}</text>`,
    '  <text x="462" y="160" fill="#8b9bb4" font-family="-apple-system,Segoe UI,sans-serif" font-size="11">TOKEN SAVINGS</text>',
    `  <text x="462" y="188" fill="#38bdf8" font-family="ui-monospace,monospace" font-size="22" font-weight="700">${escXml(tokText)}</text>`,
    '</svg>',
    '',
  ].join('\n');
}

export function saveEvalReportFiles(projectRoot: string, report: EvalRunReport): {
  jsonPath: string;
  mdPath: string;
  svgPath: string;
} {
  const evalDir = path.join(getScarcDir(projectRoot), 'evals');
  fs.mkdirSync(evalDir, { recursive: true });
  const jsonPath = path.join(evalDir, `${report.id}.json`);
  const mdPath = path.join(evalDir, 'latest-report.md');
  const svgPath = path.join(evalDir, 'benchmark.svg');
  fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
  fs.writeFileSync(mdPath, formatEvalMarkdown(report), 'utf8');
  fs.writeFileSync(svgPath, renderEvalBenchmarkSvg(report), 'utf8');
  return { jsonPath, mdPath, svgPath };
}

export function formatEvalTerminal(report: EvalRunReport): string {
  const modeDesc =
    report.mode === 'llm'
      ? `LIVE LLM A/B (${report.model ?? 'custom'})`
      : 'WORKTREE SANDBOX REPLAY (0 LLM tokens)';

  const liftStr = `${report.passRateLiftPct >= 0 ? '+' : ''}${report.passRateLiftPct}%`;
  const tokStr = `${report.avgTokenSavedPct >= 0 ? '-' : '+'}${Math.abs(report.avgTokenSavedPct)}%`;

  const body: string[] = [
    `${ansi.dim('Mode:')} ${ansi.cyan(modeDesc)}   ${ansi.dim('Tasks:')} ${report.totalTasks}`,
    `${ansi.bold('Pass@1:')} ${ansi.red(`${report.baselinePassRate}%`)} -> ${ansi.green(`${report.compiledPassRate}%`)} (${ansi.green(liftStr)})`,
    `${ansi.bold('Tokens:')} ${report.baselineAvgTokens} -> ${ansi.cyan(String(report.compiledAvgTokens))} avg/task (${ansi.green(tokStr)})`,
    '',
  ];

  for (const r of report.results) {
    const slugCol = padEndDisplay(truncateDisplay(r.skillSlug, 28), 30);
    const baseStr = r.baseline.passed ? ansi.green('PASS') : ansi.red('FAIL');
    const compStr = r.compiled.passed ? ansi.green('PASS') : ansi.red('FAIL');
    const deltaStr =
      r.tokenSavedPct >= 0 ? ansi.green(`-${r.tokenSavedPct}% tok`) : ansi.yellow(`+${Math.abs(r.tokenSavedPct)}% tok`);
    body.push(`${ansi.bold(slugCol)} ${baseStr} -> ${compStr}  ${deltaStr}  [${r.verdict.toUpperCase()}]`);
  }

  return renderBox(`COUNTERFACTUAL EVAL · ${report.id}`, body, 84, ansi.cyan);
}
