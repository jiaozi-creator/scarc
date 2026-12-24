import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface SandboxHandle {
  dir: string;
  isWorktree: boolean;
  projectRoot: string;
}

export function isGitRepoWithHead(projectRoot: string): boolean {
  const res = spawnSync('git', ['rev-parse', '--verify', 'HEAD'], {
    cwd: projectRoot,
    encoding: 'utf8',
  });
  return res.status === 0;
}

function copyRepoSnapshot(src: string, dest: string): void {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (
      entry.name === '.git' ||
      entry.name === 'node_modules' ||
      entry.name === '.scarc' ||
      entry.name === '.scarc-demo'
    ) {
      continue;
    }
    const from = path.join(src, entry.name);
    const to = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyRepoSnapshot(from, to);
    } else if (entry.isFile()) {
      fs.copyFileSync(from, to);
    }
  }
}

/**
 * Create an isolated git worktree (or clean directory snapshot if not a git repo)
 * so counterfactual A/B evaluation never mutates the user's working tree.
 */
export function createIsolatedSandbox(
  projectRoot: string,
  label: string,
  ref = 'HEAD',
): SandboxHandle {
  const safeLabel = label.replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 32);
  const wtDir = path.join(
    os.tmpdir(),
    `scarc-eval-${safeLabel}-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
  );

  if (isGitRepoWithHead(projectRoot)) {
    const add = spawnSync('git', ['worktree', 'add', '--detach', wtDir, ref], {
      cwd: projectRoot,
      encoding: 'utf8',
    });
    if (add.status === 0) {
      return { dir: wtDir, isWorktree: true, projectRoot };
    }
  }

  copyRepoSnapshot(projectRoot, wtDir);
  return { dir: wtDir, isWorktree: false, projectRoot };
}

export function cleanupSandbox(handle: SandboxHandle): void {
  try {
    if (handle.isWorktree) {
      spawnSync('git', ['worktree', 'remove', '--force', handle.dir], {
        cwd: handle.projectRoot,
        encoding: 'utf8',
      });
      spawnSync('git', ['worktree', 'prune'], {
        cwd: handle.projectRoot,
        encoding: 'utf8',
      });
    }
  } catch {
    // fallback to fs removal
  }
  try {
    if (fs.existsSync(handle.dir)) {
      fs.rmSync(handle.dir, { recursive: true, force: true });
    }
  } catch {
    // ignore Windows file lock edge cases
  }
}

export function runCommandInSandbox(
  sandboxDir: string,
  command: string,
  envExtra: Record<string, string> = {},
  timeoutMs = 30_000,
): { passed: boolean; exitCode: number; durationMs: number; output: string } {
  const started = Date.now();
  const res = spawnSync(command, {
    cwd: sandboxDir,
    shell: true,
    encoding: 'utf8',
    timeout: timeoutMs,
    env: { ...process.env, ...envExtra },
  });
  const durationMs = Date.now() - started;
  const exitCode = typeof res.status === 'number' ? res.status : 1;
  const output = `${res.stdout ?? ''}\n${res.stderr ?? ''}`.trim();
  return {
    passed: exitCode === 0,
    exitCode,
    durationMs,
    output,
  };
}
