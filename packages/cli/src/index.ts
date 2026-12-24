import fs from 'node:fs';
import path from 'node:path';
import {
  ansi,
  initProjectConfig,
  loadConfig,
  ScarcStore,
  truncateDisplay,
  type AgentSource,
  type ResolveAction,
  type ScarEpisode,
} from '../../core/src/index.js';
import { scanAllSessions } from '../../adapters/src/index.js';
import { extractScarEpisodes } from '../../extractor/src/index.js';
import {
  applyConflictResolution,
  compileEpisodes,
  formatConflictTerminal,
} from '../../compiler/src/index.js';
import { formatDoctorTerminal, healSkillsFromDoctor, runDoctor } from '../../doctor/src/index.js';
import { emitSkillPackage, emitTargetIndexes, startMcpStdioServer } from '../../emitters/src/index.js';
import {
  formatEvalMarkdown,
  formatEvalTerminal,
  runCounterfactualEval,
  saveEvalReportFiles,
} from '../../eval/src/index.js';
import { startStudioServer } from '../../ui/src/index.js';
import { runDemoPipeline } from './demo.js';

function parseArgs(argv: string[]): {
  command: string;
  positionals: string[];
  flags: Record<string, string | boolean>;
} {
  const [command = 'help', ...rest] = argv;
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};

  for (let i = 0; i < rest.length; i++) {
    const token = rest[i];
    if (token.startsWith('--')) {
      const eqIdx = token.indexOf('=');
      if (eqIdx !== -1) {
        flags[token.slice(2, eqIdx)] = token.slice(eqIdx + 1);
      } else {
        const key = token.slice(2);
        const next = rest[i + 1];
        if (next && !next.startsWith('--')) {
          flags[key] = next;
          i += 1;
        } else {
          flags[key] = true;
        }
      }
    } else {
      positionals.push(token);
    }
  }
  return { command, positionals, flags };
}

function printHelp(): void {
  console.log(`
${ansi.bold(ansi.cyan('scarc v0.4.3'))} — Compile coding agent mistakes into verified, self-healing SKILL.md packages

${ansi.bold('Commands:')}
  ${ansi.cyan('scarc init')} [--repo <path>]                 Initialize .scarc/config.json & .agents/skills/
  ${ansi.cyan('scarc scan')} [--repo <path>] [--all]         Scan local sessions & extract clean scar episodes (0 tokens)
  ${ansi.cyan('scarc compile')} [--repo <path>] [--llm]      Compile episodes into SKILL.md + conflict radar + AST anchors
  ${ansi.cyan('scarc diff')} [--repo <path>]                 Show open red/green Knowledge Conflicts
  ${ansi.cyan('scarc resolve')} <id> --action <mode>         Resolve conflict (supersede | keep_old | merge | dismiss)
  ${ansi.cyan('scarc doctor')} [--fix] [--adopt-renames]     Run TypeScript AST & package.json staleness verification
  ${ansi.cyan('scarc eval')} [--markdown] [--promote]        Run isolated git worktree counterfactual A/B benchmark
  ${ansi.cyan('scarc mcp')} [--repo <path>]                  Run native stdio MCP Server (Cursor / Claude Code / Codex)
  ${ansi.cyan('scarc ui')} [--port 4177] [--demo]            Launch local scarc Studio web console
  ${ansi.cyan('scarc demo')}                                 Run full Week 1-4 end-to-end demo in .scarc-demo/

${ansi.bold('Common Flags:')}
  --repo <path>        Target repository root (default: current working directory)
  --all                Scan sessions across all local projects (group by project)
  --git                Also mine fix/revert commits from git history
  --sources <list>     Comma-separated sources (claude-code,codex,cursor,gemini,git)
  --markdown           Print README-ready Markdown table after eval
  --fail-on-regression Exit with status 1 if any evaluated skill regresses (CI gate)
`);
}

async function main(): Promise<void> {
  const { command, positionals, flags } = parseArgs(process.argv.slice(2));
  const workspaceRoot = process.cwd();
  const projectRoot = flags.demo
    ? path.join(workspaceRoot, '.scarc-demo')
    : typeof flags.repo === 'string'
      ? path.resolve(flags.repo)
      : workspaceRoot;

  if (command === 'help' || command === '--help' || command === '-h') {
    printHelp();
    return;
  }

  if (command === 'demo') {
    await runDemoPipeline(workspaceRoot);
    return;
  }

  if (command === 'init') {
    const res = initProjectConfig(projectRoot);
    console.log(`${ansi.green('Initialized scarc')} at ${ansi.cyan(res.configPath)}`);
    return;
  }

  if (command === 'mcp') {
    startMcpStdioServer(projectRoot);
    return;
  }

  if (command === 'ui') {
    if (flags.demo && !fs.existsSync(projectRoot)) {
      await runDemoPipeline(workspaceRoot);
    }
    const port = typeof flags.port === 'string' ? Number(flags.port) || 4177 : 4177;
    const srv = await startStudioServer(projectRoot, port);
    console.log(`${ansi.bold(ansi.green('scarc Studio running'))} at ${ansi.cyan(srv.url)}`);
    console.log(`${ansi.dim(`Project: ${projectRoot}  (Press Ctrl+C to stop)`)}`);
    return;
  }

  const config = loadConfig(projectRoot);

  if (command === 'scan' || command === 'compile') {
    const sources =
      typeof flags.sources === 'string'
        ? (flags.sources.split(',').map((s) => s.trim()) as AgentSource[])
        : undefined;

    const scanRes = scanAllSessions({
      repoRoot: projectRoot,
      config,
      allProjects: Boolean(flags.all),
      includeGit: Boolean(flags.git),
      sources,
    });

    const allEpisodes: ScarEpisode[] = [];
    let harnessDropped = 0;
    let slashDropped = 0;
    let ephemeralDropped = 0;

    for (const session of scanRes.sessions) {
      const extracted = extractScarEpisodes(session);
      allEpisodes.push(...extracted.episodes);
      harnessDropped += extracted.stats.harnessErrorsDropped;
      slashDropped += extracted.stats.slashCommandsDropped;
      ephemeralDropped += extracted.stats.ephemeralPathsDropped;
    }

    allEpisodes.sort((a, b) => b.signalScore - a.signalScore);

    const srcSummary = Object.entries(scanRes.countsBySource)
      .filter(([, count]) => count > 0)
      .map(([name, count]) => `${name}:${count}`)
      .join(', ');

    console.log(
      `${ansi.bold('Scanned')} ${scanRes.sessions.length}/${scanRes.totalDiscovered} session(s) ${srcSummary ? `(${srcSummary})` : ''}` +
        (scanRes.skippedOutOfScope > 0 ? ansi.dim(` · skipped ${scanRes.skippedOutOfScope} out-of-scope`) : ''),
    );
    console.log(
      `${ansi.dim('Noise filtered:')} harness=${harnessDropped}, slash=${slashDropped}, ephemeralPaths=${ephemeralDropped}`,
    );
    console.log(`${ansi.bold('Extracted')} ${ansi.green(String(allEpisodes.length))} clean scar episode(s).\n`);

    const top = allEpisodes.slice(0, 12);
    for (let i = 0; i < top.length; i++) {
      const ep = top[i];
      const projTag = flags.all && ep.projectName ? ansi.magenta(`[${ep.projectName}] `) : '';
      const files = ep.touchedFiles.slice(0, 2).join(', ');
      console.log(
        `  ${ansi.cyan(`#${i + 1}`)} ${ansi.bold(ep.signalScore.toFixed(2))} ${ansi.yellow(ep.signalType.padEnd(15))} ${projTag}${truncateDisplay(ep.summaryHint, 86)}` +
          (files ? `\n      ${ansi.dim(`files: ${files}`)}` : ''),
      );
    }

    if (command === 'compile') {
      const store = new ScarcStore(projectRoot);
      try {
        const res = await compileEpisodes({
          projectRoot,
          config,
          store,
          episodes: allEpisodes,
          useLlm: Boolean(flags.llm),
        });
        console.log(
          `\n${ansi.green('Compiled')} ${res.compiledSkills.length} skill(s) (LLM used: ${res.usedLlmCount}), ` +
            `${ansi.yellow(`${res.newConflicts.length} conflict(s)`)} detected.`,
        );
        for (const c of res.newConflicts) {
          const oldS = store.getSkillById(c.oldSkillId);
          const newS = store.getSkillById(c.newSkillId);
          if (oldS && newS) console.log(formatConflictTerminal(c, oldS, newS));
        }
      } finally {
        store.close();
      }
    }
    return;
  }

  const store = new ScarcStore(projectRoot);
  try {
    if (command === 'diff') {
      const conflicts = store.listConflicts('open');
      if (conflicts.length === 0) {
        console.log(ansi.green('No open knowledge conflicts.'));
        return;
      }
      for (const c of conflicts) {
        const oldS = store.getSkillById(c.oldSkillId);
        const newS = store.getSkillById(c.newSkillId);
        if (oldS && newS) console.log(formatConflictTerminal(c, oldS, newS));
      }
      return;
    }

    if (command === 'resolve') {
      const cnfId = positionals[0];
      const action = (typeof flags.action === 'string' ? flags.action : 'supersede') as ResolveAction;
      if (!cnfId) {
        console.error(ansi.red('Usage: scarc resolve <conflict-id> --action supersede|keep_old|merge|dismiss'));
        process.exitCode = 1;
        return;
      }
      const conflict = store.getConflictById(cnfId);
      if (!conflict) {
        console.error(ansi.red(`Conflict not found: ${cnfId}`));
        process.exitCode = 1;
        return;
      }
      const oldS = store.getSkillById(conflict.oldSkillId);
      const newS = store.getSkillById(conflict.newSkillId);
      if (!oldS || !newS) {
        console.error(ansi.red('Linked skills could not be loaded.'));
        process.exitCode = 1;
        return;
      }
      const resolved = applyConflictResolution(conflict, oldS, newS, action);
      store.upsertConflict(resolved.conflict);
      store.upsertSkill(resolved.oldSkill);
      store.upsertSkill(resolved.newSkill);
      emitSkillPackage(resolved.oldSkill, projectRoot, config.skillsDir, config.maxSkillLines);
      emitSkillPackage(resolved.newSkill, projectRoot, config.skillsDir, config.maxSkillLines);
      emitTargetIndexes(store.listSkills(), projectRoot, config.targets, config.skillsDir);
      console.log(`${ansi.green('Resolved')} ${cnfId} with action ${ansi.cyan(action)}.`);
      return;
    }

    if (command === 'doctor') {
      const skills = store.listSkills();
      let summary = runDoctor(projectRoot, skills, config.skillsDir);
      console.log(formatDoctorTerminal(summary));
      if (flags.fix) {
        const healed = healSkillsFromDoctor(projectRoot, skills, summary, Boolean(flags['adopt-renames']));
        for (const s of healed.updatedSkills) {
          store.upsertSkill(s);
          emitSkillPackage(s, projectRoot, config.skillsDir, config.maxSkillLines);
        }
        emitTargetIndexes(store.listSkills(), projectRoot, config.targets, config.skillsDir);
        summary = runDoctor(projectRoot, store.listSkills(), config.skillsDir);
        console.log(`\n${ansi.green(`Auto-healed ${healed.healedAnchors} anchor(s).`)} Stale remaining: ${summary.stale}`);
      }
      if (summary.stale > 0) process.exitCode = 1;
      return;
    }

    if (command === 'eval') {
      const skills = store.listSkills();
      const report = await runCounterfactualEval({
        projectRoot,
        config,
        skills,
        mode: flags.llm ? 'llm' : 'replay',
      });
      store.saveEvalRun(report);
      const files = saveEvalReportFiles(projectRoot, report);

      if (flags.promote) {
        for (const r of report.results) {
          if (r.verdict === 'improved') {
            const s = store.getSkillById(r.skillId);
            if (s && s.status !== 'verified') {
              const promoted = { ...s, status: 'verified' as const, updatedAt: new Date().toISOString() };
              store.upsertSkill(promoted);
              emitSkillPackage(promoted, projectRoot, config.skillsDir, config.maxSkillLines);
            }
          }
        }
      }

      if (flags.markdown) {
        console.log(formatEvalMarkdown(report));
      } else {
        console.log(formatEvalTerminal(report));
        console.log(`\nSaved reports: ${ansi.cyan(files.mdPath)} & ${ansi.cyan(files.svgPath)}`);
      }
      if (flags['fail-on-regression'] && report.results.some((r) => r.verdict === 'regressed')) {
        process.exitCode = 1;
      }
      return;
    }

    console.error(ansi.red(`Unknown command: ${command}`));
    printHelp();
    process.exitCode = 1;
  } finally {
    store.close();
  }
}

main().catch((err) => {
  console.error(ansi.red(err instanceof Error ? err.stack ?? err.message : String(err)));
  process.exitCode = 1;
});
