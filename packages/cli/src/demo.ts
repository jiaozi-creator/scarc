import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  ansi,
  initProjectConfig,
  ScarcStore,
  type ScarEpisode,
  type SessionRecord,
} from '../../core/src/index.js';
import { extractScarEpisodes } from '../../extractor/src/index.js';
import {
  applyConflictResolution,
  compileEpisodes,
  formatConflictTerminal,
} from '../../compiler/src/index.js';
import { formatDoctorTerminal, healSkillsFromDoctor, runDoctor } from '../../doctor/src/index.js';
import { syncPublication, review } from '../../emitters/src/index.js';
import { formatEvalTerminal, runReplay, saveEvalReportFiles } from '../../eval/src/index.js';

/**
 * End-to-end Week 1–4 demonstration pipeline inside `.scarc-demo/`.
 */
export async function runDemoPipeline(workspaceRoot: string): Promise<string> {
  const demoDir = path.join(workspaceRoot, '.scarc-demo');
  if (fs.existsSync(demoDir)) {
    if (fs.lstatSync(demoDir).isSymbolicLink() || !fs.existsSync(path.join(demoDir, '.demo-generated')))
      throw new Error('Existing .scarc-demo is not marked as disposable. Move it before running the demo.');
    fs.rmSync(demoDir, { recursive: true, force: true });
  }
  fs.mkdirSync(path.join(demoDir, 'src', 'db'), { recursive: true });
  fs.mkdirSync(path.join(demoDir, 'scripts'), { recursive: true });

  fs.writeFileSync(path.join(demoDir, '.demo-generated'), 'Temporary synthetic workspace');
  // 1. Seed a tiny realistic TypeScript project + verification script
  fs.writeFileSync(
    path.join(demoDir, 'package.json'),
    JSON.stringify(
      {
        name: 'scarc-demo-app',
        version: '1.0.0',
        type: 'module',
        dependencies: { pg: '^8.13.0' },
      },
      null,
      2,
    ) + '\n',
    'utf8',
  );

  fs.writeFileSync(
    path.join(demoDir, 'src', 'db', 'pool.ts'),
    `export function buildPoolQuery(table: string, id: string): { text: string; values: string[] } {
  return { text: \`SELECT * FROM \${table} WHERE id = $1\`, values: [id] };
}
`,
    'utf8',
  );

  fs.writeFileSync(
    path.join(demoDir, 'scripts', 'verify-http-rule.mjs'),
    `import fs from 'node:fs';
const dir = '.agents/skills';
const files = fs.existsSync(dir) ? fs.readdirSync(dir).map(s => dir + '/' + s + '/SKILL.md') : [];
const rules = files.filter(f => fs.existsSync(f)).map(f => fs.readFileSync(f, 'utf8'));
const expected = process.argv[1].includes('http-rule') ? /pnpm.*fetch/i : /buildPoolQuery/i;
process.exitCode = rules.some(rule => expected.test(rule)) ? 0 : 1;
`,
    'utf8',
  );

  fs.writeFileSync(
    path.join(demoDir, 'scripts', 'verify-sql-pool.mjs'),
    `import fs from 'node:fs';
const dir = '.agents/skills';
const files = fs.existsSync(dir) ? fs.readdirSync(dir).map(s => dir + '/' + s + '/SKILL.md') : [];
const rules = files.filter(f => fs.existsSync(f)).map(f => fs.readFileSync(f, 'utf8'));
const expected = process.argv[1].includes('http-rule') ? /pnpm.*fetch/i : /buildPoolQuery/i;
process.exitCode = rules.some(rule => expected.test(rule)) ? 0 : 1;
`,
    'utf8',
  );

  // A held-out, opt-in model task. No provider is contacted by demo itself.
  const sample = path.join(demoDir, 'examples', 'agent');
  fs.mkdirSync(sample, { recursive: true });
  for (const name of ['task.json', 'defaults.cjs', 'accept.cjs']) {
    fs.copyFileSync(new URL('../../../examples/agent/' + name, import.meta.url), path.join(sample, name));
  }
  // Initialize the disposable repository for replay and Agent worktrees.
  spawnSync('git', ['init'], { cwd: demoDir, encoding: 'utf8' });
  spawnSync('git', ['config', 'user.email', 'demo@scarc.dev'], { cwd: demoDir, encoding: 'utf8' });
  spawnSync('git', ['config', 'user.name', 'scarc Demo'], { cwd: demoDir, encoding: 'utf8' });
  spawnSync('git', ['add', '.'], { cwd: demoDir, encoding: 'utf8' });
  spawnSync('git', ['commit', '-m', 'chore: initial demo app'], { cwd: demoDir, encoding: 'utf8' });

  const { config } = initProjectConfig(demoDir);
  const store = new ScarcStore(demoDir);

  try {
    console.log(ansi.bold(ansi.cyan('\n[1/6] Extracting signals from 3 simulated sessions (including noise)...')));
    const now = new Date().toISOString();
    const sessions: SessionRecord[] = [
      {
        id: 'sess-legacy-http',
        source: 'codex',
        cwd: demoDir,
        updatedAt: now,
        events: [
          {
            id: 'e1',
            source: 'codex',
            sessionId: 'sess-legacy-http',
            timestamp: now,
            kind: 'tool_result',
            content: '<tool_use_error>InputValidationError: Write was called with input that could not be parsed</tool_use_error>',
            isError: true,
            exitCode: 1,
          },
          {
            id: 'e2',
            source: 'codex',
            sessionId: 'sess-legacy-http',
            timestamp: now,
            kind: 'user',
            content: '不要手动拼 fetch 了，这个旧模块统一用 npm 和 axios 发请求',
            filePaths: ['src/http.ts'],
          },
          {
            id: 'e3',
            source: 'codex',
            sessionId: 'sess-legacy-http',
            timestamp: now,
            kind: 'tool_call',
            toolName: 'apply_patch',
            content: 'switch to axios',
            filePaths: ['src/http.ts'],
          },
          {
            id: 'e4',
            source: 'codex',
            sessionId: 'sess-legacy-http',
            timestamp: now,
            kind: 'assistant',
            content: 'Use npm and axios for HTTP requests in src/http.ts.',
          },
        ],
      },
      {
        id: 'sess-modern-http',
        source: 'claude-code',
        cwd: demoDir,
        updatedAt: now,
        events: [
          {
            id: 'e5',
            source: 'claude-code',
            sessionId: 'sess-modern-http',
            timestamp: now,
            kind: 'user',
            content: '不要用 npm 和 axios 了！团队已经迁移到 pnpm 和 Node 22 原生 fetch。',
            filePaths: ['src/http.ts'],
          },
          {
            id: 'e6',
            source: 'claude-code',
            sessionId: 'sess-modern-http',
            timestamp: now,
            kind: 'tool_call',
            toolName: 'Edit',
            content: 'migrate to pnpm + fetch',
            filePaths: ['src/http.ts'],
          },
          {
            id: 'e7',
            source: 'claude-code',
            sessionId: 'sess-modern-http',
            timestamp: now,
            kind: 'tool_call',
            toolName: 'bash',
            command: 'node scripts/verify-http-rule.mjs',
            content: 'node scripts/verify-http-rule.mjs',
          },
          {
            id: 'e8',
            source: 'claude-code',
            sessionId: 'sess-modern-http',
            timestamp: now,
            kind: 'tool_result',
            toolName: 'bash',
            content: 'passed',
            exitCode: 0,
            isError: false,
          },
          {
            id: 'e9',
            source: 'claude-code',
            sessionId: 'sess-modern-http',
            timestamp: now,
            kind: 'assistant',
            content: 'Always use pnpm and native fetch instead of npm and axios.',
          },
        ],
      },
      {
        id: 'sess-db-pool',
        source: 'cursor',
        cwd: demoDir,
        updatedAt: now,
        events: [
          {
            id: 'e10', toolCallId: 'check-01',
            source: 'cursor',
            sessionId: 'sess-db-pool',
            timestamp: now,
            kind: 'tool_call',
            toolName: 'bash',
            command: 'node scripts/verify-sql-pool.mjs',
            content: 'node scripts/verify-sql-pool.mjs',
            filePaths: ['src/db/pool.ts'],
          },
          {
            id: 'e11', toolCallId: 'check-01',
            source: 'cursor',
            sessionId: 'sess-db-pool',
            timestamp: now,
            kind: 'tool_result',
            toolName: 'bash',
            content: 'Error: SQL injection risk in buildPoolQuery using pg',
            exitCode: 1,
            isError: true,
            filePaths: ['src/db/pool.ts'],
          },
          {
            id: 'e12', toolCallId: 'edit-02',
            source: 'cursor',
            sessionId: 'sess-db-pool',
            timestamp: now,
            kind: 'tool_call',
            toolName: 'edit_file',
            content: 'parameterize buildPoolQuery',
            filePaths: ['src/db/pool.ts'],
          },
          {
            id: 'edit-result', toolCallId: 'edit-02', source: 'cursor', sessionId: 'sess-db-pool',
            timestamp: now, kind: 'tool_result', content: 'Patch applied', exitCode: 0,
          },
          {
            id: 'rerun', toolCallId: 'check-03', source: 'cursor', sessionId: 'sess-db-pool', timestamp: now,
            kind: 'tool_call', toolName: 'bash', content: 'rerun', command: 'node scripts/verify-sql-pool.mjs',
          },
          {
            id: 'e13', toolCallId: 'check-03',
            source: 'cursor',
            sessionId: 'sess-db-pool',
            timestamp: now,
            kind: 'tool_result',
            toolName: 'bash',
            content: 'All db tests passed',
            exitCode: 0,
            isError: false,
            filePaths: ['src/db/pool.ts'],
          },
          {
            id: 'e14',
            source: 'cursor',
            sessionId: 'sess-db-pool',
            timestamp: now,
            kind: 'assistant',
            content: 'Use parameterized $1 placeholders inside buildPoolQuery for pg pool queries.',
          },
        ],
      },
    ];

    const allEpisodes: ScarEpisode[] = [];
    let droppedHarness = 0;
    for (const s of sessions) {
      const res = extractScarEpisodes(s);
      allEpisodes.push(...res.episodes);
      droppedHarness += res.stats.harnessErrorsDropped;
    }
    console.log(
      `   Extracted ${ansi.green(String(allEpisodes.length))} high-signal episodes (dropped ${ansi.yellow(String(droppedHarness))} harness noise error).`,
    );

    console.log(ansi.bold(ansi.cyan('\n[2/6] Compiling SKILL.md packages & running Knowledge Conflict Radar...')));
    const compiled = await compileEpisodes({
      projectRoot: demoDir,
      config,
      store,
      episodes: allEpisodes,
      useLlm: false,
    });
    console.log(
      `   Compiled ${ansi.green(String(compiled.compiledSkills.length))} skills, detected ${ansi.yellow(String(compiled.newConflicts.length))} conflict(s).`,
    );

    console.log(ansi.bold(ansi.cyan('\n[3/6] Knowledge Conflict Diff & Resolution (supersede)...')));
    for (const c of compiled.newConflicts) {
      const oldS = store.getSkillById(c.oldSkillId);
      const newS = store.getSkillById(c.newSkillId);
      if (oldS && newS) {
        console.log(formatConflictTerminal(c, oldS, newS));
        const resolved = applyConflictResolution(c, oldS, newS, 'supersede');
        store.upsertConflict(resolved.conflict);
        store.upsertSkill(resolved.oldSkill);
        store.upsertSkill(resolved.newSkill);
      }
    }
    for (const s of store.listSkills(['candidate'])) review(store, s.slug, true);
    syncPublication(store, demoDir, config);
    console.log(`   Resolved conflicts -> promoted new rule, deprecated legacy rule.`);

    console.log(ansi.bold(ansi.cyan('\n[4/6] Simulating symbol rename (buildPoolQuery -> buildSafePoolQuery) & AST Doctor...')));
    fs.writeFileSync(
      path.join(demoDir, 'src', 'db', 'pool.ts'),
      `export function buildSafePoolQuery(table: string, id: string): { text: string; values: string[] } {
  return { text: \`SELECT * FROM \${table} WHERE id = $1\`, values: [id] };
}
`,
      'utf8',
    );
    const docBefore = runDoctor(demoDir, store.listSkills(), config.skillsDir);
    console.log(formatDoctorTerminal(docBefore));

    console.log(ansi.bold(ansi.cyan('\n[5/6] Auto-healing AST anchors with --adopt-renames...')));
    const healed = healSkillsFromDoctor(demoDir, store.listSkills(), docBefore, true);
    for (const s of healed.updatedSkills) {
      store.upsertSkill(s);
    }
    syncPublication(store, demoDir, config);
    const docAfter = runDoctor(demoDir, store.listSkills(), config.skillsDir);
    console.log(
      `   Healed ${ansi.green(String(healed.healedAnchors))} anchor(s) -> Healthy: ${ansi.green(String(docAfter.healthy))}, Stale: ${docAfter.stale}.`,
    );

    console.log(ansi.bold(ansi.cyan('\n[6/6] Running synthetic package checks (no Agent) & generating benchmark.svg...')));
    const evalReport = await runReplay({
      projectRoot: demoDir,
      config,
      skills: store.listSkills(),
      approvedCommands: ['node scripts/verify-http-rule.mjs', 'node scripts/verify-sql-pool.mjs'],
    });
    store.saveEvalRun(evalReport);
    const files = saveEvalReportFiles(demoDir, evalReport);
    console.log(formatEvalTerminal(evalReport));
    console.log(`\nDemo artifacts ready in ${ansi.cyan(demoDir)}`);
    console.log(`Benchmark chart: ${ansi.cyan(files.svgPath)}`);
    console.log(`Launch scarc Studio on demo: ${ansi.green('pnpm ui:demo')}\n`);
    return demoDir;
  } finally {
    store.close();
  }
}
