import {
  isSessionInRepoScope,
  isSystemScratchCwd,
  toRepoRelativePath,
  type AgentSource,
  type ScarcConfig,
  type SessionRecord,
} from '../../core/src/index.js';
import { loadClaudeCodeSessions } from './claude.js';
import { loadCodexSessions } from './codex.js';
import { loadCursorSessions } from './cursor.js';
import { loadGeminiSessions } from './gemini.js';
import { loadGitFixSessions } from './git.js';

export * from './claude.js';
export * from './codex.js';
export * from './cursor.js';
export * from './gemini.js';
export * from './git.js';

export interface ScanSessionsOptions {
  repoRoot: string;
  config?: ScarcConfig;
  allProjects?: boolean;
  includeGit?: boolean;
  sources?: AgentSource[];
}

export interface ScanSessionsResult {
  sessions: SessionRecord[];
  totalDiscovered: number;
  skippedOutOfScope: number;
  countsBySource: Record<AgentSource, number>;
}

export function scanAllSessions(options: ScanSessionsOptions): ScanSessionsResult {
  const allowed = options.sources ? new Set(options.sources) : null;
  const adaptersCfg = options.config?.adapters ?? {};
  const includeGit = options.includeGit ?? adaptersCfg.includeGit ?? false;

  const discovered: SessionRecord[] = [];
  if (!allowed || allowed.has('claude-code')) {
    discovered.push(...loadClaudeCodeSessions(adaptersCfg.claudeDir));
  }
  if (!allowed || allowed.has('codex')) {
    discovered.push(...loadCodexSessions(adaptersCfg.codexDir));
  }
  if (!allowed || allowed.has('cursor')) {
    discovered.push(...loadCursorSessions(adaptersCfg.cursorDb));
  }
  if (!allowed || allowed.has('gemini')) {
    discovered.push(...loadGeminiSessions(adaptersCfg.geminiDir));
  }
  if (includeGit && (!allowed || allowed.has('git'))) {
    discovered.push(...loadGitFixSessions(options.repoRoot));
  }

  const countsBySource: Record<AgentSource, number> = {
    'claude-code': 0,
    codex: 0,
    cursor: 0,
    gemini: 0,
    git: 0,
  };

  let skippedOutOfScope = 0;
  const scoped: SessionRecord[] = [];

  for (const session of discovered) {
    if (isSystemScratchCwd(session.cwd)) {
      skippedOutOfScope += 1;
      continue;
    }

    const touchedFiles = session.events.flatMap((e) => e.filePaths ?? []);
    if (!options.allProjects && !isSessionInRepoScope(session.cwd, touchedFiles, options.repoRoot)) {
      skippedOutOfScope += 1;
      continue;
    }

    const normalizedEvents = session.events.map((ev) => ({
      ...ev,
      filePaths: ev.filePaths?.map((f) =>
        options.allProjects ? f : toRepoRelativePath(f, options.repoRoot),
      ),
    }));

    countsBySource[session.source] += 1;
    scoped.push({
      ...session,
      events: normalizedEvents,
    });
  }

  return {
    sessions: scoped,
    totalDiscovered: discovered.length,
    skippedOutOfScope,
    countsBySource,
  };
}
