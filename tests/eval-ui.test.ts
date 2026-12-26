import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { initProjectConfig, ScarcStore, type ExperienceIR } from '../packages/core/src/index.js';
import { emitSkillPackage, handleMcpRequest } from '../packages/emitters/src/index.js';
import { renderEvalBenchmarkSvg, runReplay } from '../packages/eval/src/index.js';
import { startStudioServer } from '../packages/ui/src/index.js';

test('runs paired package replay, serves Studio API/SVG, and answers MCP JSON-RPC', async () => {
  const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'scarc-eval-ui-'));
  try {
    fs.writeFileSync(
      path.join(tmpRepo, 'check.mjs'),
      `import fs from 'node:fs';
const file = '.agents/skills/use-pnpm-rule/SKILL.md';
process.exitCode = fs.existsSync(file) && fs.readFileSync(file,'utf8').includes('Use pnpm everywhere') ? 0 : 1;\n`,
      'utf8',
    );
    spawnSync('git', ['init'], { cwd: tmpRepo });
    spawnSync('git', ['config', 'user.email', 'test@scarc.dev'], { cwd: tmpRepo });
    spawnSync('git', ['config', 'user.name', 'Test'], { cwd: tmpRepo });
    spawnSync('git', ['add', '.'], { cwd: tmpRepo });
    spawnSync('git', ['commit', '-m', 'init'], { cwd: tmpRepo });

    const { config } = initProjectConfig(tmpRepo);
    const store = new ScarcStore(tmpRepo);
    const now = new Date().toISOString();
    const candidateSkill: ExperienceIR = {
      id: 'sk_eval_1',
      slug: 'use-pnpm-rule',
      category: 'tooling',
      trigger: { intent: 'Use pnpm', keywords: ['pnpm'], fileGlobs: ['**/*'] },
      antiPattern: 'Using npm',
      resolution: 'Use pnpm everywhere',
      verificationCmd: 'node check.mjs',
      anchors: [],
      evidence: [],
      confidence: 0.8,
      status: 'candidate',
      createdAt: now,
      updatedAt: now,
    };
    store.upsertSkill(candidateSkill);
    emitSkillPackage(candidateSkill, tmpRepo, config.skillsDir, config.maxSkillLines);

    await assert.rejects(runReplay({ projectRoot: tmpRepo, config, skills: [candidateSkill], approvedCommands: [] }));
    const report = await runReplay({
      projectRoot: tmpRepo,
      config,
      skills: store.listSkills(),
      approvedCommands: ['node check.mjs'],
    });
    store.saveEvalRun(report);
    store.close();

    assert.equal(report.totalTasks, 1);
    assert.equal(report.baselinePassRate, 0);
    assert.equal(report.compiledPassRate, 100);
    assert.equal(report.results[0].verdict, 'improved');

    const server = await startStudioServer(tmpRepo, 0);
    try {
      const htmlResp = await fetch(server.url);
      assert.equal(htmlResp.status, 200);
      const html = await htmlResp.text();
      assert.ok(html.includes('scarc Studio'));

      const svg = renderEvalBenchmarkSvg(report);
      assert.ok(svg.includes('<svg') && svg.includes('100%'));
      const svgResp = await fetch(`${server.url}/api/evals/benchmark.svg`);
      assert.equal(svgResp.status, 200);

      assert.equal((await fetch(server.url + '/api/evals/run', { method: 'POST' })).status, 403);
      const approve = await fetch(server.url + '/api/skills/' + candidateSkill.id, {
        method: 'PATCH', headers: { 'content-type': 'application/json' }, body: '{"action":"approve"}',
      });
      assert.equal(approve.status, 200);
      assert.ok((await approve.json() as {skill: ExperienceIR}).skill.reviewedAt);
      const patchResp = await fetch(`${server.url}/api/skills/${candidateSkill.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ resolution: 'Always write pnpm into rule.txt' }),
      });
      assert.equal(patchResp.status, 200);

      const mcpList = handleMcpRequest(tmpRepo, {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'scarc_list_skills', arguments: {} },
      });
      assert.ok(mcpList?.result && !JSON.stringify(mcpList.result).includes('use-pnpm-rule'));
    } finally {
      await server.close();
    }
  } finally {
    fs.rmSync(tmpRepo, { recursive: true, force: true });
  }
});
