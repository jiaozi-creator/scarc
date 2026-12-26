import fs from 'node:fs';
import path from 'node:path';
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
  mode?: 'replay';
  approvedCommands: readonly string[];
  baselineRef?: string;
}

/** Paired command replay only. No model is called and no usage is inferred. */
export async function runReplay(
  options: CounterfactualEvalOptions,
): Promise<EvalRunReport> {
  const { projectRoot, config, skills, mode = 'replay', baselineRef = 'HEAD' } = options;
  const evaluable = skills.filter(s => s.status !== 'deprecated' && s.status !== 'conflict' &&
    s.status !== 'stale' && s.verificationCmd && options.approvedCommands.includes(s.verificationCmd));
  if (!evaluable.length) throw new Error('No matching command. Inspect with review and supply --allow-command "node path/to/check.mjs".');
  const results: EvalTaskResult[] = [];

  for (const skill of evaluable) {
    const cmd = skill.verificationCmd!;
    const baseBox = createIsolatedSandbox(projectRoot, `base-${skill.slug}`, baselineRef);
    let compBox: ReturnType<typeof createIsolatedSandbox> | undefined;
    try {
      compBox = createIsolatedSandbox(projectRoot, 'comp-' + skill.slug, baselineRef);
      for (const box of [baseBox, compBox]) {
        if (!/^[\w-]+$/.test(skill.slug)) throw new Error('Invalid slug');
        const rel = path.relative(box.dir, path.resolve(box.dir, config.skillsDir));
        if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('Invalid skillsDir');
        const folder = path.join(box.dir, rel, skill.slug);
        for (let p = folder; p !== box.dir; p = path.dirname(p)) {
          if (fs.existsSync(p) && fs.lstatSync(p).isSymbolicLink()) throw new Error('Linked skill path');
        }
        // Drop the target package in both disposable worktrees, including committed copies.
        fs.rmSync(folder, { force: true, recursive: true });
      }
      emitSkillPackage(skill, compBox.dir, config.skillsDir, config.maxSkillLines);
      const baseRun = runCommandInSandbox(baseBox.dir, cmd);
      const compRun = runCommandInSandbox(compBox.dir, cmd);
      const verdict = baseRun.passed === compRun.passed ? 'neutral' :
        compRun.passed ? 'improved' : 'regressed';

      results.push({
        skillId: skill.id,
        skillSlug: skill.slug,
        verificationCmd: cmd,
        baseline: {
          passed: baseRun.passed,
          exitCode: baseRun.exitCode,
          durationMs: baseRun.durationMs,
          outputExcerpt: baseRun.output.slice(0, 220),
        },
        compiled: {
          passed: compRun.passed,
          exitCode: compRun.exitCode,
          durationMs: compRun.durationMs,
          outputExcerpt: compRun.output.slice(0, 220),
        },
        verdict,
      });
    } finally {
      cleanupSandbox(baseBox);
      if (compBox) cleanupSandbox(compBox);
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
  return {
    id: `eval_${crypto.randomBytes(4).toString('hex')}`,
    mode,
    schema: 2,
    createdAt: new Date().toISOString(),
    totalTasks,
    baselinePassRate,
    compiledPassRate,
    passRateLiftPct: compiledPassRate - baselinePassRate,
    results,
  };
}
