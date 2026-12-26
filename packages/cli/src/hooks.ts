import fs from 'node:fs';
import path from 'node:path';

const HOOK_START = '# >>> scarc-hook:start >>>';
const HOOK_END = '# <<< scarc-hook:end <<<';

function getPostCommitPath(projectRoot: string): string {
  return path.join(projectRoot, '.git', 'hooks', 'post-commit');
}

export interface HookStatus {
  isGitRepo: boolean;
  installed: boolean;
  hookPath: string;
}

export function getGitHookStatus(projectRoot: string): HookStatus {
  const gitDir = path.join(projectRoot, '.git');
  const hookPath = getPostCommitPath(projectRoot);
  if (!fs.existsSync(gitDir)) {
    return { isGitRepo: false, installed: false, hookPath };
  }
  if (!fs.existsSync(hookPath)) {
    return { isGitRepo: true, installed: false, hookPath };
  }
  const content = fs.readFileSync(hookPath, 'utf8');
  return {
    isGitRepo: true,
    installed: content.includes(HOOK_START) && content.includes(HOOK_END),
    hookPath,
  };
}

/**
 * Install a non-destructive Git post-commit hook that silently compiles fix commits
 * into .agents/skills/ without blocking the developer's terminal.
 */
export function installGitHook(projectRoot: string, scarcCommand = 'npx --no-install scarc'): HookStatus {
  const status = getGitHookStatus(projectRoot);
  if (!status.isGitRepo) {
    throw new Error(`Not a Git repository: ${projectRoot}`);
  }

  fs.mkdirSync(path.dirname(status.hookPath), { recursive: true });
  let existing = fs.existsSync(status.hookPath)
    ? fs.readFileSync(status.hookPath, 'utf8')
    : '#!/bin/sh\n';

  const block = [
    HOOK_START,
    '# Silently compile fix/revert commits into .agents/skills/ without blocking git commit',
    'LAST_MSG=$(git log -1 --pretty=%s 2>/dev/null || true)',
    'if printf "%s" "$LAST_MSG" | grep -Eiq "(fix|bug|revert|hotfix|修复|解决|回滚)"; then',
    `  (${scarcCommand} compile --repo "$(pwd)" --git >/dev/null 2>&1 &) || true`,
    'fi',
    HOOK_END,
  ].join('\n');

  const startIdx = existing.indexOf(HOOK_START);
  const endIdx = existing.indexOf(HOOK_END);
  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    existing = existing.slice(0, startIdx) + block + existing.slice(endIdx + HOOK_END.length);
  } else {
    existing = existing.trimEnd() + '\n\n' + block + '\n';
  }

  fs.writeFileSync(status.hookPath, existing, { encoding: 'utf8', mode: 0o755 });
  try {
    fs.chmodSync(status.hookPath, 0o755);
  } catch {
    // chmod may be a no-op on Windows
  }
  return { isGitRepo: true, installed: true, hookPath: status.hookPath };
}

export function uninstallGitHook(projectRoot: string): HookStatus {
  const status = getGitHookStatus(projectRoot);
  if (!status.isGitRepo || !fs.existsSync(status.hookPath)) {
    return { ...status, installed: false };
  }

  const existing = fs.readFileSync(status.hookPath, 'utf8');
  const startIdx = existing.indexOf(HOOK_START);
  const endIdx = existing.indexOf(HOOK_END);
  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    const cleaned = (existing.slice(0, startIdx) + existing.slice(endIdx + HOOK_END.length)).trim();
    if (!cleaned || cleaned === '#!/bin/sh') {
      fs.unlinkSync(status.hookPath);
    } else {
      fs.writeFileSync(status.hookPath, cleaned + '\n', 'utf8');
    }
  }
  return { isGitRepo: true, installed: false, hookPath: status.hookPath };
}
