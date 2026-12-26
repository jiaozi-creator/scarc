import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { initProjectConfig, ScarcStore, type ScarEpisode } from '../packages/core/src/index.js';
import { compileEpisodes } from '../packages/compiler/src/index.js';
import { runCommandInSandbox } from '../packages/eval/src/worktree.js';
import { publishDecision, review, syncPublication, activeSkills, handleMcpRequest } from '../packages/emitters/src/index.js';

test('compile privately, review, publish and revoke without losing manual rules', async () => {
  const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scarc-review-'));
  const { config } = initProjectConfig(projectRoot);
  const store = new ScarcStore(projectRoot);
  const ep: ScarEpisode = {
    id: 'ep_local', sessionId: 'sensitive-session', source: 'codex', signalType: 'error_recovery',
    signalScore: 0.9, summaryHint: 'test failed', touchedFiles: [], failedCommands: ['node test.js'],
    passedCommands: ['node test.js'], events: [], createdAt: new Date().toISOString(),
  };
  try {
    const index = path.join(projectRoot, 'AGENTS.md');
    fs.writeFileSync(index, 'Personal rule\n');
    const input = { projectRoot, config, store, episodes: [ep] };
    const { compiledSkills: [s] } = await compileEpisodes(input);
    const file = path.join(projectRoot, config.skillsDir, s.slug, 'SKILL.md');
    const sync = () => syncPublication(store, projectRoot, config);
    const read = () => JSON.stringify(handleMcpRequest(projectRoot, { jsonrpc: '2.0', id: 1,
      method: 'tools/call', params: { name: 'scarc_get_skill', arguments: { slug: s.slug } } }));
    assert.equal(s.status, 'candidate');
    assert.equal(fs.existsSync(file), false);
    assert.equal(fs.readFileSync(index, 'utf8'), 'Personal rule\n');
    store.upsertSkill({ ...s, status: 'verified' });
    assert.equal(activeSkills(store).length, 0);
    assert.ok(read().includes('not found'));
    review(store, s.slug, true);
    sync();
    await compileEpisodes(input);
    assert.equal(activeSkills(store).length, 1);
    assert.ok(fs.existsSync(file));
    assert.ok(!read().includes('not found'));
    assert.ok(!fs.readFileSync(path.join(path.dirname(file), 'references/evidence.md'), 'utf8').includes(ep.sessionId));
    review(store, s.slug, false);
    sync();
    assert.equal(fs.existsSync(file), false);
    assert.ok(fs.readFileSync(index, 'utf8').startsWith('Personal rule'));
    assert.ok(!fs.readFileSync(index, 'utf8').includes(s.slug));
    fs.writeFileSync(file, 'hand-written skill');
    assert.throws(() => publishDecision(store, projectRoot, config, s.slug, true));
    assert.equal(activeSkills(store).length, 0);
    assert.equal(fs.readFileSync(file, 'utf8'), 'hand-written skill');
    store.upsertSkill({ ...s, status: 'conflict' });
    assert.throws(() => review(store, s.slug, true));
  } finally {
    store.close();
    fs.rmSync(projectRoot, { recursive: true, force: true });
  }
});

test('replay rejects shell expressions, unapproved runtimes and paths outside the worktree', () => {
  for (const command of ['npm test', 'node ../other.js', 'node tool.js && echo done', 'node --x.js'])
    assert.throws(() => runCommandInSandbox('.', command), /Replay requires/);
});
