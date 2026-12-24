import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { loadGitFixSessions } from '../packages/adapters/src/git.js';
import { extractScarEpisodes } from '../packages/extractor/src/index.js';

test('mines both English and Chinese fix commits from git history', () => {
  const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'scarc-git-'));
  try {
    spawnSync('git', ['init'], { cwd: tmpRepo });
    spawnSync('git', ['config', 'user.email', 'test@scarc.dev'], { cwd: tmpRepo });
    spawnSync('git', ['config', 'user.name', 'Test'], { cwd: tmpRepo });

    fs.writeFileSync(path.join(tmpRepo, 'README.md'), '# app\n', 'utf8');
    spawnSync('git', ['add', '.'], { cwd: tmpRepo });
    spawnSync('git', ['commit', '-m', 'chore: initial commit'], { cwd: tmpRepo });

    fs.writeFileSync(path.join(tmpRepo, 'cors.ts'), 'export const origins = ["https://app.vercel.app"];\n', 'utf8');
    spawnSync('git', ['add', '.'], { cwd: tmpRepo });
    spawnSync('git', ['commit', '-m', 'fix: allow vercel frontend origin'], { cwd: tmpRepo });

    fs.writeFileSync(path.join(tmpRepo, 'auth.ts'), 'export const ttl = 3600;\n', 'utf8');
    spawnSync('git', ['add', '.'], { cwd: tmpRepo });
    spawnSync('git', ['commit', '-m', '修复：刷新令牌过期判断错误'], { cwd: tmpRepo });

    const sessions = loadGitFixSessions(tmpRepo, 10);
    assert.equal(sessions.length, 2);

    const episodes = sessions.flatMap((s) => extractScarEpisodes(s).episodes);
    assert.equal(episodes.length, 2);
    assert.ok(episodes.some((e) => e.summaryHint.includes('allow vercel frontend origin')));
    assert.ok(episodes.some((e) => e.summaryHint.includes('刷新令牌过期判断错误')));
  } finally {
    fs.rmSync(tmpRepo, { recursive: true, force: true });
  }
});
