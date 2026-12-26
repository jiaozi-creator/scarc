import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { initProjectConfig, ScarcStore, type ExperienceIR, type ScarEpisode } from '../packages/core/src/index.js';
import { parseGithubPrReviewComments } from '../packages/adapters/src/github-pr.js';
import { compileEpisodes } from '../packages/compiler/src/index.js';
import {
  buildAnchorsForSkill,
  extractSymbolsFromFile,
  formatDoctorMarkdown,
  healSkillsFromDoctor,
  runDoctor,
} from '../packages/doctor/src/index.js';
import { runCounterfactualEval } from '../packages/eval/src/index.js';
import { extractScarEpisodes } from '../packages/extractor/src/index.js';
import { getGitHookStatus, installGitHook, uninstallGitHook } from '../packages/cli/src/hooks.js';

test('extracts AST symbols & heals renames across Python, Java, Go, and Rust + dependency manifests', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'scarc-multilang-'));
  try {
    fs.writeFileSync(path.join(tmp, 'requirements.txt'), 'fastapi==0.115.0\npydantic>=2.9.0\n', 'utf8');
    fs.writeFileSync(path.join(tmp, 'go.mod'), 'module example.com/app\n\nrequire github.com/gin-gonic/gin v1.10.0\n', 'utf8');
    fs.writeFileSync(
      path.join(tmp, 'pom.xml'),
      '<project><dependencies><dependency><artifactId>spring-boot-starter-web</artifactId><version>3.4.0</version></dependency></dependencies></project>',
      'utf8',
    );
    fs.writeFileSync(path.join(tmp, 'Cargo.toml'), '[dependencies]\ntokio = "1.42.0"\n', 'utf8');

    const pyFile = path.join(tmp, 'service.py');
    fs.writeFileSync(pyFile, 'class AuthService:\n    async def verify_jwt_token(self, token):\n        return token\n', 'utf8');
    const javaFile = path.join(tmp, 'AuthController.java');
    fs.writeFileSync(javaFile, 'public class AuthController {\n  public String handleLogin(String user) {\n    return user;\n  }\n}\n', 'utf8');
    const goFile = path.join(tmp, 'router.go');
    fs.writeFileSync(goFile, 'package main\ntype Server struct { port int }\nfunc (s *Server) StartHttp() {}\n', 'utf8');
    const rsFile = path.join(tmp, 'lib.rs');
    fs.writeFileSync(rsFile, 'pub struct Config { pub port: u16 }\npub async fn connect_pool() {}\n', 'utf8');

    assert.ok(extractSymbolsFromFile(pyFile).some((s) => s.name === 'AuthService.verify_jwt_token' && s.language === 'python'));
    assert.ok(extractSymbolsFromFile(javaFile).some((s) => s.name === 'AuthController.handleLogin' && s.language === 'java'));
    assert.ok(extractSymbolsFromFile(goFile).some((s) => s.name === 'Server.StartHttp' && s.language === 'go'));
    assert.ok(extractSymbolsFromFile(rsFile).some((s) => s.name === 'connect_pool' && s.language === 'rust'));

    const anchors = buildAnchorsForSkill(tmp, ['service.py'], 'verify_jwt_token with fastapi', 4);
    assert.ok(anchors.some((a) => a.kind === 'symbol' && a.symbol === 'AuthService.verify_jwt_token'));
    assert.ok(anchors.some((a) => a.kind === 'dependency' && a.dependency === 'fastapi' && a.filePath === 'requirements.txt'));

    const now = new Date().toISOString();
    const skill: ExperienceIR = {
      id: 'sk_py',
      slug: 'fastapi-jwt-verify',
      category: 'bugfix',
      trigger: { intent: 'Verify JWT in FastAPI', keywords: ['fastapi', 'jwt'], fileGlobs: ['**/*.py'] },
      antiPattern: 'unverified token',
      resolution: 'Always call AuthService.verify_jwt_token',
      anchors,
      evidence: [],
      confidence: 0.9,
      status: 'verified',
      createdAt: now,
      updatedAt: now,
    };

    // Rename Python method & bump fastapi in requirements.txt
    fs.writeFileSync(pyFile, 'class AuthService:\n    async def verify_jwt_access_token(self, token):\n        return token\n', 'utf8');
    fs.writeFileSync(path.join(tmp, 'requirements.txt'), 'fastapi==0.116.1\n', 'utf8');

    const before = runDoctor(tmp, [skill]);
    assert.equal(before.stale, 1);
    const md = formatDoctorMarkdown(before);
    assert.ok(md.includes('<!-- scarc:doctor:comment -->') && md.includes('fastapi-jwt-verify'));

    const healed = healSkillsFromDoctor(tmp, [skill], before, true);
    assert.equal(healed.healedAnchors, 2);
    const after = runDoctor(tmp, healed.updatedSkills);
    assert.equal(after.healthy, 1);
    assert.equal(after.stale, 0);
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {}
  }
});

test('SQLite FTS5 search ranks skills and semantic clustering deduplicates paraphrased rules', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'scarc-fts-'));
  try {
    const { config } = initProjectConfig(tmp);
    const store = new ScarcStore(tmp);
    const now = new Date().toISOString();

    const ep1: ScarEpisode = {
      id: 'ep_dup_1',
      source: 'claude-code',
      sessionId: 's1',
      signalType: 'user_correction',
      signalScore: 0.85,
      summaryHint: 'Use parameterized SQL queries for postgres pool',
      touchedFiles: ['src/db.ts'],
      failedCommands: [],
      passedCommands: [],
      events: [
        { id: '1', source: 'claude-code', sessionId: 's1', timestamp: now, kind: 'user', content: 'Do not concatenate SQL strings, always use parameterized postgres pool queries.' },
        { id: '2', source: 'claude-code', sessionId: 's1', timestamp: now, kind: 'assistant', content: 'Always use parameterized $1 placeholders with postgres pool queries.' },
      ],
      createdAt: now,
    };

    const ep2: ScarEpisode = {
      id: 'ep_dup_2',
      source: 'codex',
      sessionId: 's2',
      signalType: 'user_correction',
      signalScore: 0.85,
      summaryHint: 'Always use parameterized SQL queries for postgres pool',
      touchedFiles: ['src/query.ts'],
      failedCommands: [],
      passedCommands: [],
      events: [
        { id: '3', source: 'codex', sessionId: 's2', timestamp: now, kind: 'user', content: 'Do not concatenate SQL strings, use parameterized postgres pool queries instead.' },
        { id: '4', source: 'codex', sessionId: 's2', timestamp: now, kind: 'assistant', content: 'Always use parameterized $1 placeholders with postgres pool queries in db modules.' },
      ],
      createdAt: now,
    };

    const compiled = await compileEpisodes({
      projectRoot: tmp,
      config,
      store,
      episodes: [ep1, ep2],
      useLlm: false,
    });

    assert.equal(compiled.deduplicatedCount, 1);
    assert.equal(store.listSkills().length, 1);

    const hits = store.searchSkills('postgres parameterized', 5);
    assert.equal(hits.length, 1);
    assert.equal(hits[0].evidence.length, 2);
    store.close();
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {}
  }
});

test('runs real counterfactual LLM patch loop inside isolated git worktrees', async () => {
  const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'scarc-llm-eval-'));
  try {
    fs.writeFileSync(path.join(tmpRepo, 'math.mjs'), 'export const add = (a, b) => a - b;\n', 'utf8');
    fs.writeFileSync(
      path.join(tmpRepo, 'test-math.mjs'),
      "import { add } from './math.mjs'; if (add(2, 3) !== 5) { console.error('Expected 5'); process.exit(1); } console.log('PASS');\n",
      'utf8',
    );
    spawnSync('git', ['init'], { cwd: tmpRepo });
    spawnSync('git', ['config', 'user.email', 'test@scarc.dev'], { cwd: tmpRepo });
    spawnSync('git', ['config', 'user.name', 'Test'], { cwd: tmpRepo });
    spawnSync('git', ['add', '.'], { cwd: tmpRepo });
    spawnSync('git', ['commit', '-m', 'buggy math'], { cwd: tmpRepo });

    const { config } = initProjectConfig(tmpRepo);
    const now = new Date().toISOString();
    const skill: ExperienceIR = {
      id: 'sk_math',
      slug: 'fix-add-operator',
      category: 'bugfix',
      trigger: { intent: 'Fix add helper', keywords: ['math'], fileGlobs: ['math.mjs'] },
      antiPattern: 'Using subtraction in add()',
      resolution: 'Return a + b in math.mjs',
      verificationCmd: 'node test-math.mjs',
      anchors: [{ kind: 'file', filePath: 'math.mjs', contentHash: 'abc' }],
      evidence: [],
      confidence: 0.9,
      status: 'candidate',
      createdAt: now,
      updatedAt: now,
    };

    const report = await runCounterfactualEval({
      projectRoot: tmpRepo,
      config,
      skills: [skill],
      mode: 'llm',
      customPatchGenerator: async ({ skillMarkdown }) => {
        if (!skillMarkdown) {
          // Baseline without skill fails to fix the bug and burns more tokens
          return {
            edits: [{ path: 'math.mjs', content: 'export const add = (a, b) => a * b;\n' }],
            tokensUsed: 900,
          };
        }
        // With SKILL.md injected, applies exact fix with fewer tokens
        return {
          edits: [{ path: 'math.mjs', content: 'export const add = (a, b) => a + b;\n' }],
          tokensUsed: 320,
        };
      },
    });

    assert.equal(report.mode, 'llm');
    assert.equal(report.baselinePassRate, 0);
    assert.equal(report.compiledPassRate, 100);
    assert.equal(report.results[0].compiled.patchApplied, true);
    assert.equal(report.results[0].verdict, 'improved');
    assert.ok(report.avgTokenSavedPct >= 60);
    // Original repo file must remain untouched by isolated worktree edits
    assert.ok(fs.readFileSync(path.join(tmpRepo, 'math.mjs'), 'utf8').includes('a - b'));
  } finally {
    try { fs.rmSync(tmpRepo, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {}
  }
});

test('mines GitHub PR review comments and installs/uninstalls post-commit git hook non-destructively', () => {
  const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'scarc-pr-hook-'));
  try {
    spawnSync('git', ['init'], { cwd: tmpRepo });
    const hookFile = path.join(tmpRepo, '.git', 'hooks', 'post-commit');
    fs.mkdirSync(path.dirname(hookFile), { recursive: true });
    fs.writeFileSync(hookFile, '#!/bin/sh\necho "existing-user-hook"\n', 'utf8');

    const installed = installGitHook(tmpRepo);
    assert.equal(installed.installed, true);
    assert.equal(getGitHookStatus(tmpRepo).installed, true);
    const body = fs.readFileSync(hookFile, 'utf8');
    assert.ok(body.includes('existing-user-hook') && body.includes('scarc-hook:start'));

    uninstallGitHook(tmpRepo);
    assert.equal(getGitHookStatus(tmpRepo).installed, false);
    assert.ok(fs.readFileSync(hookFile, 'utf8').includes('existing-user-hook'));

    const prSessions = parseGithubPrReviewComments(
      [
        {
          id: 1,
          body: 'Automated coverage report',
          user: { login: 'codecov[bot]', type: 'Bot' },
          pull_request_url: 'https://api.github.com/repos/org/app/pulls/42',
        },
        {
          id: 2,
          body: "Don't use Axios for SSE streaming; switch to native fetch + ReadableStream.",
          path: 'frontend/src/api/stream.ts',
          user: { login: 'senior-eng', type: 'User' },
          pull_request_url: 'https://api.github.com/repos/org/app/pulls/42',
        },
      ],
      tmpRepo,
    );
    assert.equal(prSessions.length, 1);
    const eps = extractScarEpisodes(prSessions[0]).episodes;
    assert.equal(eps.length, 1);
    assert.equal(eps[0].source, 'github-pr');
    assert.ok(eps[0].touchedFiles.includes('frontend/src/api/stream.ts'));
  } finally {
    try { fs.rmSync(tmpRepo, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {}
  }
});
