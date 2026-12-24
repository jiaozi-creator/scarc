import fs from 'node:fs';
import path from 'node:path';

export function normalizeSlashes(input: string): string {
  return input
    .replace(/\\/g, '/')
    .replace(/(?<![A-Za-z0-9_])([A-Za-z]:)\/{2,}/g, '$1/')
    .replace(/(^|[^:])\/{2,}/g, '$1/');
}

/**
 * Un-glue literal escaped whitespace sequences (\t, \n, \r) before scanning logs for paths.
 * Preserves Windows drive paths like C:\temp or D:\new\file.ts.
 */
export function normalizeEscapesForPathScan(raw: string): string {
  return raw
    .replace(/(?<!\b[A-Za-z]:)(?<![A-Za-z0-9_])\\+[tnr](?=[A-Za-z0-9_./-])/g, ' ')
    .replace(/[\t\r\n]+/g, ' ');
}

/**
 * Normalize a path for cross-platform equality/prefix comparison.
 * Handles MINGW64 paths (/e/scarc -> e:/scarc) and Windows drive casing (E:\scarc -> e:/scarc).
 */
export function normalizeForCompare(rawPath: string): string {
  let p = rawPath.trim().replace(/^["'`]+|["'`]+$/g, '');
  const mingwMatch = p.match(/^\/([A-Za-z])(\/.*|$)/);
  if (mingwMatch) {
    p = `${mingwMatch[1].toLowerCase()}:${mingwMatch[2] || '/'}`;
  }
  p = normalizeSlashes(p);
  if (/^[A-Za-z]:\//.test(p)) {
    p = p[0].toLowerCase() + p.slice(1);
  }
  p = p.replace(/\/+$/, '');
  return process.platform === 'win32' ? p.toLowerCase() : p;
}

const EPHEMERAL_PATH_PATTERNS: RegExp[] = [
  /(?:^|\/)tmp\//i,
  /(?:^|\/)temp\//i,
  /(?:^|\/)appdata\/local\/temp\//i,
  /(?:^|\/)tasks\/[\w-]+\.output$/i,
  /codex-clipboard-[\w.-]+/i,
  /\.vscdb(?:-wal|-shm)?$/i,
  /(?:^|\/)\.scarc(?:-demo)?\//i,
  /(?:^|\/)node_modules\//i,
  /(?:^|\/)\.git\//i,
  /(?:^|\/)users\/[^/]+\/tmp_/i,
  /(?:^|\/)tmp_[\w.-]+\.(?:py|js|ts|mjs|cjs|sh|txt|log|json)$/i,
  /(?:^|\/)c--windows-system32(?:\/|$)/i,
  /^[a-z]:\/windows\/system32(?:\/|$)/i,
];

const AGENT_INTERNAL_PATHS: RegExp[] = [
  /(?:^|\/)\.(?:claude|codex|gemini|cursor)(?:\/|$)/i,
];

export function isSystemScratchCwd(cwd?: string): boolean {
  if (!cwd) return false;
  const norm = normalizeForCompare(cwd);
  return (
    /^[a-z]:\/windows(?:\/system32)?$/i.test(norm) ||
    /\/appdata\/local\/temp(?:\/|$)/i.test(norm) ||
    norm === '/tmp' ||
    norm.startsWith('/tmp/')
  );
}

export function isEphemeralPath(filePath: string): boolean {
  const cleaned = normalizeSlashes(filePath.trim());
  if (!cleaned || cleaned.length < 2 || cleaned.length > 260) return true;
  if (/^(?:https?|wss?|ftp|file):\/\//i.test(cleaned)) return true;
  if (EPHEMERAL_PATH_PATTERNS.some((re) => re.test(cleaned))) return true;
  if (AGENT_INTERNAL_PATHS.some((re) => re.test(cleaned))) return true;
  return false;
}

export function isProjectFile(filePath: string): boolean {
  return !isEphemeralPath(filePath);
}

export function cleanExtractedPath(raw: string): string {
  let p = raw.trim().replace(/^["'`(<\[]+|["'`>),;:\]]+$/g, '');
  p = normalizeSlashes(p);
  p = p.replace(
    /^[tnr](?=(?:src|docs|frontend|backend|packages|apps|tests|test|scripts|lib|components|pages|server|client|api|config|public)\/)/,
    '',
  );
  p = p.replace(/^\.\//, '');
  return p;
}

export function extractFilePathsFromText(raw: string): {
  valid: string[];
  ephemeralFiltered: number;
} {
  // Strip URLs first so https://github.com never gets sliced into fake Windows drive path s://github.com
  const scanned = normalizeEscapesForPathScan(raw).replace(
    /\b(?:https?|wss?|ftp|file):\/\/[^\s"'`<>\)\]]+/gi,
    ' ',
  );
  const pattern =
    /(?:(?<![A-Za-z0-9_])[A-Za-z]:[\\/][\w .@+~\u4e00-\u9fff\\/-]+\.[A-Za-z0-9]{1,8}|(?<![A-Za-z0-9_:\/])(?:[\w.-]+\/)+[\w.-]+\.[A-Za-z0-9]{1,8})/g;

  const found = new Set<string>();
  let ephemeralFiltered = 0;

  let match: RegExpExecArray | null;
  while ((match = pattern.exec(scanned)) !== null) {
    const cleaned = cleanExtractedPath(match[0]);
    if (!cleaned) continue;
    if (/^\d+\.\d+/.test(cleaned)) continue;
    if (/^(?:AppData|Users)\//i.test(cleaned)) {
      ephemeralFiltered += 1;
      continue;
    }
    if (isEphemeralPath(cleaned)) {
      ephemeralFiltered += 1;
      continue;
    }
    found.add(cleaned);
  }

  return { valid: [...found], ephemeralFiltered };
}

export function toRepoRelativePath(filePath: string, repoRoot: string): string {
  const normFile = normalizeForCompare(filePath);
  const normRepo = normalizeForCompare(repoRoot);
  if (normFile.startsWith(normRepo + '/')) {
    const rawNorm = normalizeSlashes(filePath);
    const repoRawNorm = normalizeSlashes(repoRoot).replace(/\/+$/, '');
    const sliced = rawNorm.slice(repoRawNorm.length + 1);
    return sliced || path.basename(filePath);
  }
  return cleanExtractedPath(filePath);
}

export function isSessionInRepoScope(
  sessionCwd: string | undefined,
  touchedFiles: string[],
  repoRoot: string,
): boolean {
  if (isSystemScratchCwd(sessionCwd)) return false;

  const isAlreadyExplicitRoot = /^(?:[A-Za-z]:[\\/]|\/[A-Za-z](?:\/|$))/.test(repoRoot.trim());
  const normRepo = normalizeForCompare(isAlreadyExplicitRoot ? repoRoot : path.resolve(repoRoot));
  const repoName = path.posix.basename(normRepo);

  if (sessionCwd) {
    const normCwd = normalizeForCompare(sessionCwd);
    if (normCwd === normRepo || normCwd.startsWith(normRepo + '/') || normRepo.startsWith(normCwd + '/')) {
      return true;
    }
    return false;
  }

  const absPaths = touchedFiles.filter((f) => /^(?:[A-Za-z]:[\\\/]|\/)/.test(f));
  if (absPaths.length > 0) {
    return absPaths.some((f) => {
      const nf = normalizeForCompare(f);
      return nf === normRepo || nf.startsWith(normRepo + '/');
    });
  }

  const relPaths = touchedFiles.filter((f) => !isEphemeralPath(f));
  if (relPaths.length > 0) {
    if (relPaths.some((rel) => fs.existsSync(path.join(repoRoot, rel)))) {
      return true;
    }
    if (repoName && relPaths.some((rel) => normalizeForCompare(rel).includes(`/${repoName}/`))) {
      return true;
    }
  }

  return false;
}

const GENERIC_CONTAINER_DIRS = new Set([
  'users', 'home', 'var', 'tmp', 'temp', 'appdata', 'program files', 'windows',
  'web', 'code', 'projects', 'project', 'work', 'workspace', 'dev', 'repos', 'github', 'desktop', 'documents',
]);

export function inferProjectName(cwd?: string, touchedFiles: string[] = []): string {
  if (cwd) {
    const norm = normalizeSlashes(cwd).replace(/\/+$/, '');
    const base = path.posix.basename(norm);
    if (base) return base;
  }
  for (const f of touchedFiles) {
    const norm = normalizeSlashes(f);
    const stripped = norm.replace(/^[A-Za-z]:\//, '').replace(/^\//, '');
    const segs = stripped.split('/').filter(Boolean);
    // Drop filename at the end
    const dirs = segs.length > 1 ? segs.slice(0, -1) : segs;
    for (let i = 0; i < dirs.length; i++) {
      const seg = dirs[i];
      if (seg.toLowerCase() === 'users' || seg.toLowerCase() === 'home') {
        i += 1; // skip username segment too
        continue;
      }
      if (!GENERIC_CONTAINER_DIRS.has(seg.toLowerCase())) {
        return seg;
      }
    }
  }
  return 'unknown-project';
}
