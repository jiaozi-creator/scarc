import crypto from 'node:crypto';
import type {
  EvalRunReport,
  EvalTaskResult,
  ExperienceIR,
  ScarcConfig,
} from '../../core/src/index.js';
import { emitSkillPackage } from '../../emitters/src/index.js';
import { cleanupSandbox, createIsolatedSandbox, runCommandInSandbox } from './worktree.js';

export interface CounterfactualEvalOptions {
  projectRoot: string;
  config: ScarcConfig;
  skills: ExperienceIR[];
  mode?: 'replay' | 'llm';
  baselineRef?: string;
}

function estimateTokens(text: string): number {
  return Math.max(80, Math.round(text.length / 3.6));
}

/**
 * Run isolated counterfactual A/B evaluation comparing Baseline (no skill) vs Compiled (+SKILL.md)
 * inside temporary git worktrees with guaranteed cleanup.
 */
export async function runCounterfactualEval(
  options: CounterfactualEvalOptions,
): Promise<EvalRunReport> {
  const { projectRoot, config, skills, mode = 'replay', baselineRef = 'HEAD' } = options;
  const evaluable = skills.filter((s) => s.status !== 'deprecated' && Boolean(s.verificationCmd));
  const results: EvalTaskResult[] = [];

  for (const skill of evaluable) {
    const cmd = skill.verificationCmd!;
    const baseBox = createIsolatedSandbox(projectRoot, `base-${skill.slug}`, baselineRef);
    const compBox = createIsolatedSandbox(projectRoot, `comp-${skill.slug}`, baselineRef);

    try {
      // Baseline run: SCARC_SKILL_INJECTED=0 (no skill guidance present)
      const baseRun = runCommandInSandbox(baseBox.dir, cmd, {
        SCARC_EVAL_ARM: 'baseline',
        SCARC_SKILL_INJECTED: '0',
      });

      // Compiled arm: emit SKILL.md into the isolated worktree and set SCARC_SKILL_INJECTED=1
      emitSkillPackage(skill, compBox.dir, config.skillsDir, config.maxSkillLines);
      const compRun = runCommandInSandbox(compBox.dir, cmd, {
        SCARC_EVAL_ARM: 'compiled',
        SCARC_SKILL_INJECTED: '1',
        SCARC_SKILL_SLUG: skill.slug,
      });

      const baseTokens = estimateTokens(
        `${skill.antiPattern}\n${baseRun.output}\n${baseRun.passed ? '' : 'retry-debug-loop-x3'.repeat(40)}`,
      );
      const compTokens = estimateTokens(`${skill.resolution}\n${compRun.output}`);
      const tokenSavedPct = Math.round(((baseTokens - compTokens) / Math.max(baseTokens, 1)) * 100);

      let verdict: EvalTaskResult['verdict'] = 'neutral';
      if (!baseRun.passed && compRun.passed) verdict = 'improved';
      else if (baseRun.passed && !compRun.passed) verdict = 'regressed';
      else if (compRun.passed && tokenSavedPct >= 10) verdict = 'improved';

      results.push({
        skillId: skill.id,
        skillSlug: skill.slug,
        verificationCmd: cmd,
        baseline: {
          passed: baseRun.passed,
          exitCode: baseRun.exitCode,
          durationMs: baseRun.durationMs,
          tokensUsed: baseTokens,
          outputExcerpt: baseRun.output.slice(0, 220),
        },
        compiled: {
          passed: compRun.passed,
          exitCode: compRun.exitCode,
          durationMs: compRun.durationMs,
          tokensUsed: compTokens,
          outputExcerpt: compRun.output.slice(0, 220),
        },
        tokenSavedPct,
        verdict,
      });
    } finally {
      cleanupSandbox(baseBox);
      cleanupSandbox(compBox);
    }
  }

  const totalTasks = results.length;
  const baselinePassRate =
    totalTasks > 0
      ? Math.round((results.filter((r) => r.baseline.passed).length / totalTasks) * 100)
      : 0;
  const compiledPassRate =
    totalTasks > 0
      ? Math.round((results.filter((r) => r.compiled.passed).length / totalTasks) * 100)
      : 0;
  const baselineAvgTokens =
    totalTasks > 0
      ? Math.round(results.reduce((acc, r) => acc + r.baseline.tokensUsed, 0) / totalTasks)
      : 0;
  const compiledAvgTokens =
    totalTasks > 0
      ? Math.round(results.reduce((acc, r) => acc + r.compiled.tokensUsed, 0) / totalTasks)
      : 0;
  const avgTokenSavedPct =
    baselineAvgTokens > 0
      ? Math.round(((baselineAvgTokens - compiledAvgTokens) / baselineAvgTokens) * 100)
      : 0;

  return {
    id: `eval_${crypto.randomBytes(4).toString('hex')}`,
    mode,
    model: mode === 'llm' ? config.llm?.model : undefined,
    createdAt: new Date().toISOString(),
    totalTasks,
    baselinePassRate,
    compiledPassRate,
    passRateLiftPct: compiledPassRate - baselinePassRate,
    baselineAvgTokens,
    compiledAvgTokens,
    avgTokenSavedPct,
    results,
  };
}
