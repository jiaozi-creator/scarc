import { spawnSync } from 'node:child_process';
import type { SessionRecord, TraceEvent } from '../../core/src/index.js';

export interface GithubPrReviewComment {
  id: number | string;
  body: string;
  path?: string;
  created_at?: string;
  pull_request_url?: string;
  user?: { login?: string; type?: string };
}

/**
 * Convert GitHub Pull Request review comments into normalized SessionRecords
 * so senior reviewer feedback can be compiled into project SKILL.md rules.
 */
export function parseGithubPrReviewComments(
  comments: GithubPrReviewComment[],
  repoRoot: string,
): SessionRecord[] {
  const byPr = new Map<string, GithubPrReviewComment[]>();

  for (const c of comments) {
    if (!c.body || c.body.trim().length < 10) continue;
    if (c.user?.type === 'Bot' || /\[bot\]$/i.test(c.user?.login ?? '')) continue;
    const prMatch = (c.pull_request_url ?? '').match(/pulls\/(\d+)/);
    const prKey = prMatch ? `pr_${prMatch[1]}` : `pr_comment_${c.id}`;
    const list = byPr.get(prKey) ?? [];
    list.push(c);
    byPr.set(prKey, list);
  }

  const sessions: SessionRecord[] = [];
  for (const [prKey, list] of byPr.entries()) {
    const events: TraceEvent[] = [];
    let idx = 0;

    for (const c of list) {
      const ts = c.created_at || new Date().toISOString();
      const files = c.path ? [c.path] : [];
      const reviewer = c.user?.login ? `@${c.user.login}` : 'reviewer';
      events.push({
        id: `${prKey}_${idx++}`,
        source: 'github-pr',
        sessionId: prKey,
        timestamp: ts,
        kind: 'user',
        content: `[PR Review by ${reviewer}] ${c.body.trim()}`,
        filePaths: files,
      });
      events.push({
        id: `${prKey}_${idx++}`,
        source: 'github-pr',
        sessionId: prKey,
        timestamp: ts,
        kind: 'tool_call',
        toolName: 'apply_patch',
        content: `Address PR review feedback on ${c.path ?? 'repository'}`,
        filePaths: files,
      });
      events.push({
        id: `${prKey}_${idx++}`,
        source: 'github-pr',
        sessionId: prKey,
        timestamp: ts,
        kind: 'tool_result',
        content: 'PR review comment addressed and merged',
        exitCode: 0,
        isError: false,
        filePaths: files,
      });
    }

    if (events.length > 0) {
      sessions.push({
        id: prKey,
        source: 'github-pr',
        cwd: repoRoot,
        updatedAt: list[list.length - 1]?.created_at || new Date().toISOString(),
        events,
      });
    }
  }

  return sessions;
}

/**
 * Fetch recent GitHub PR review comments using the local `gh` CLI (if authenticated).
 * Fails silently and returns [] when `gh` is unavailable or the repo has no GitHub remote.
 */
export function loadGithubPrSessions(repoRoot: string, maxComments = 40): SessionRecord[] {
  const gh = spawnSync(
    'gh',
    ['api', `repos/{owner}/{repo}/pulls/comments?per_page=${Math.min(100, Math.max(1, maxComments))}&sort=updated&direction=desc`],
    { cwd: repoRoot, encoding: 'utf8', timeout: 15_000 },
  );
  if (gh.status !== 0 || !gh.stdout.trim()) return [];

  try {
    const parsed = JSON.parse(gh.stdout) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parseGithubPrReviewComments(parsed as GithubPrReviewComment[], repoRoot);
  } catch {
    return [];
  }
}
