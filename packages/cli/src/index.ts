import { chatClient, runAgentExperiment } from '../../eval/src/agent.js';
import { activeSkills } from '../../emitters/src/publication.js';
import { recall } from '../../emitters/src/recall.js';
import { summarizeObservations } from '../../eval/src/observations.js';
import { compileEpisodeOffline } from '../../compiler/src/offline.js';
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
import { syncPublication, publishDecision, startMcpStdioServer } from '../../emitters/src/index.js';
import {
  formatEvalMarkdown,
  formatEvalTerminal,
  runReplay,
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
${ansi.bold(ansi.cyan('scarc v0.6.0'))} — Review and publish coding lessons\n

${ansi.bold('Commands:')}
  ${ansi.cyan('scarc init')} [--repo <path>]                 Initialize .scarc/config.json & .agents/skills/
  ${ansi.cyan('scarc scan')} [--repo <path>] [--all]         Scan local sessions & extract clean scar episodes (0 tokens)
  ${ansi.cyan('scarc compile')} [--repo <path>] [--llm]      Save local drafts (--dry-run for offline preview)
  ${ansi.cyan('scarc diff')} [--repo <path>]                 Show open red/green Knowledge Conflicts
  ${ansi.cyan('scarc resolve')} <id> --action <mode>         Resolve conflict (supersede | keep_old | merge | dismiss)
  ${ansi.cyan('scarc doctor')} [--fix] [--adopt-renames]     Run TypeScript AST & package.json staleness verification
  scarc recall "query" [--file src/foo.ts] [--budget 800] [--limit 5]
  scarc agent-eval task.json --skill <slug> --model <model> --execute
  scarc results <runs.jsonl>    Summarize paired external Agent runs
  scarc review [slug]          List drafts or inspect a rule before publishing
  scarc approve <slug>         Publish reviewed guidance
  scarc revoke <slug>          Withdraw from generated targets
  scarc sync                   Refresh indexes and withdraw legacy packages
  scarc eval --allow-command "node check.mjs"   Paired script replay
  ${ansi.cyan('scarc mcp')} [--repo <path>]                  Run native stdio MCP Server (Cursor / Claude Code / Codex)
  ${ansi.cyan('scarc ui')} [--port 4177] [--demo]            Launch local scarc Studio web console
  ${ansi.cyan('scarc demo')}                                 Run a synthetic workflow in .scarc-demo/

${ansi.bold('Common Flags:')}
  --repo <path>        Target repository root (default: current working directory)
  --all                Scan sessions across all local projects (group by project)
  --git                Also mine fix/revert commits from git history
  --sources <list>     Comma-separated sources (claude-code,codex,cursor,gemini,git)
  --markdown           Print paired script outcomes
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

  if (command === 'results') {
    console.log(JSON.stringify(summarizeObservations(fs.readFileSync(positionals[0], 'utf8')), null, 2));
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
    if (command === 'compile' && flags.all) throw new Error('--all is scan-only. Compile one project at a time.');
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
      if (flags['dry-run']) {
        for (const ep of allEpisodes.filter(ep => ep.signalScore >= config.minSignalScore))
          console.log('Preview:', compileEpisodeOffline(ep, projectRoot).resolution);
        return;
      }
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
        console.log('Candidates saved locally. Use scarc review, then scarc approve <slug>.');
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
    if (command === 'recall') {
      const result = recall(activeSkills(store), positionals.join(' '), String(flags.file ?? ''),
        Number(flags.budget ?? 800), Number(flags.limit ?? 5));
      console.log(flags.json ? JSON.stringify(result, null, 2) : result.context);
      return;
    }
    if (command === 'agent-eval') {
      const skill = activeSkills(store).find(s => s.slug === flags.skill);
      const model = String(flags.model ?? '');
      if (flags.execute !== true || !skill || !model || !positionals[0])
        throw new Error('Specify task.json, approved --skill, --model and --execute');
      const endpoint = process.env.SCARC_CHAT_URL ?? 'https://api.openai.com/v1/chat/completions';
      const key = process.env.SCARC_CHAT_URL ? process.env.SCARC_CHAT_KEY : process.env.OPENAI_API_KEY;
      if (!key && !['localhost','127.0.0.1','[::1]'].includes(new URL(endpoint).hostname))
        throw new Error('Missing model credentials');
      const task = JSON.parse(fs.readFileSync(positionals[0], 'utf8'));
      const result = await runAgentExperiment(projectRoot, task, model, skill.resolution, chatClient(model, endpoint, key));
      console.log(JSON.stringify(result, null, 2));
      return;
    }
    if (command === 'review') {
      for (const s of store.listSkills()) {
        if (!positionals[0] || s.slug === positionals[0])
          console.log(s.slug, s.status, s.reviewedAt ?? '(unreviewed)', '\n  ' + s.resolution,
            '\n  Check:', s.verificationCmd ?? 'none', '\n  Evidence:', s.evidence.map(e => e.episodeId).join(', '));
      }
      return;
    }
    if (['approve', 'revoke', 'sync'].includes(command)) {
      if (command === 'sync') syncPublication(store, projectRoot, config);
      else publishDecision(store, projectRoot, config, positionals[0], command === 'approve');
      console.log('Updated published skills and indexes.');
      return;
    }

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
      const action = (typeof flags.action === 'string' ? flags.action : '') as ResolveAction;
      if (!cnfId || !action) {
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
      syncPublication(store, projectRoot, config);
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
        }
        syncPublication(store, projectRoot, config);
        summary = runDoctor(projectRoot, store.listSkills(), config.skillsDir);
        console.log(`\n${ansi.green(`Auto-healed ${healed.healedAnchors} anchor(s).`)} Stale remaining: ${summary.stale}`);
      }
      if (summary.stale > 0) process.exitCode = 1;
      return;
    }

    if (command === 'eval') {
      if (flags.llm || flags.promote) throw new Error('Replay cannot run an Agent or promote a skill.');
      const skills = store.listSkills();
      const report = await runReplay({
        projectRoot,
        config,
        skills,
        approvedCommands: [String(flags['allow-command'] ?? '')],
      });
      store.saveEvalRun(report);
      const files = saveEvalReportFiles(projectRoot, report);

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
