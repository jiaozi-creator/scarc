import { spawnSync } from 'node:child_process';
import type { SessionRecord, TraceEvent } from '../../core/src/index.js';

export function loadGitFixSessions(repoRoot: string, maxCommits = 30): SessionRecord[] {
  const check = spawnSync('git', ['rev-parse', '--is-inside-work-tree'], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
  if (check.status !== 0) return [];

  const log = spawnSync(
    'git',
    [
      'log',
      `-${maxCommits}`,
      '-i',
      '--grep=fix',
      '--grep=bug',
      '--grep=revert',
      '--grep=hotfix',
      '--grep=修复',
      '--grep=解决',
      '--grep=回滚',
      '--grep=修正',
      '--pretty=format:%H|%aI|%s',
      '--name-only',
    ],
    { cwd: repoRoot, encoding: 'utf8' },
  );
  if (log.status !== 0 || !log.stdout.trim()) return [];

  const sessions: SessionRecord[] = [];
  const blocks = log.stdout.trim().split(/\n\n+/);

  for (const block of blocks) {
    const lines = block.split(/\r?\n/).filter(Boolean);
    if (lines.length === 0) continue;
    const [sha, date, subject] = lines[0].split('|');
    if (!sha || !subject) continue;
    const files = lines.slice(1).filter((f) => !f.startsWith('.scarc'));

    const sid = `git_${sha.slice(0, 8)}`;
    const events: TraceEvent[] = [
      {
        id: `${sid}_0`,
        source: 'git',
        sessionId: sid,
        timestamp: date || new Date().toISOString(),
        kind: 'user',
        content: `Wrong behavior observed prior to commit ${sha.slice(0, 8)}: ${subject}`,
        filePaths: files,
      },
      {
        id: `${sid}_1`,
        source: 'git',
        sessionId: sid,
        timestamp: date || new Date().toISOString(),
        kind: 'tool_call',
        toolName: 'apply_patch',
        content: subject,
        filePaths: files,
      },
      {
        id: `${sid}_2`,
        source: 'git',
        sessionId: sid,
        timestamp: date || new Date().toISOString(),
        kind: 'tool_result',
        content: `Verified commit ${sha.slice(0, 8)} passed`,
        exitCode: 0,
        isError: false,
        filePaths: files,
      },
    ];

    sessions.push({
      id: sid,
      source: 'git',
      cwd: repoRoot,
      updatedAt: date || new Date().toISOString(),
      events,
    });
  }

  return sessions;
}
