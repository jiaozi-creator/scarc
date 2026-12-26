import fs from 'node:fs';
import path from 'node:path';
import { getScarcDir, type EvalRunReport } from '../../core/src/index.js';

export function formatEvalMarkdown(report: EvalRunReport): string {
  return [
    '# Paired command replay',
    'Same script, without and with the target package. No Agent ran. Token usage was not measured.',
    '',
    '| Skill | Without | With | Result |',
    '|---|---|---|---|',
    ...report.results.map(r => ['|', r.skillSlug, '|', r.baseline.passed ? 'PASS' : 'FAIL',
      '|', r.compiled.passed ? 'PASS' : 'FAIL', '|', r.verdict, '|'].join(' ')),
    '',
  ].join('\n');
}

export const formatEvalTerminal = formatEvalMarkdown;

export function renderEvalBenchmarkSvg(report: EvalRunReport): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="680" height="124" viewBox="0 0 680 124">
  <rect width="680" height="124" fill="#122038" rx="12"/>
  <g font-family="sans-serif" fill="white"><text x="24" y="32">Command replay · ${report.totalTasks} checks</text>
  <text x="24" y="68" font-size="22">Without package ${report.baselinePassRate}%  /  With package ${report.compiledPassRate}%</text>
  <text x="24" y="102" fill="#adc6db">No Agent ran. Token usage was not measured.</text></g></svg>`;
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
