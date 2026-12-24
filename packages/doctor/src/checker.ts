import fs from 'node:fs';
import path from 'node:path';
import {
  ansi,
  hashNormalizedText,
  padEndDisplay,
  renderBox,
  truncateDisplay,
  type CodeAnchor,
  type DoctorAnchorResult,
  type DoctorSkillResult,
  type DoctorSummary,
  type ExperienceIR,
} from '../../core/src/index.js';
import { extractSymbolsFromFile, findBestSymbolRename } from './ast.js';

function checkDependencyAnchor(projectRoot: string, anchor: CodeAnchor): DoctorAnchorResult {
  const pkgPath = path.join(projectRoot, anchor.filePath || 'package.json');
  if (!fs.existsSync(pkgPath)) {
    return {
      anchor,
      status: 'stale',
      code: 'MISSING_FILE',
      message: `Missing dependency manifest ${anchor.filePath}`,
    };
  }
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const deps: Record<string, string> = {
      ...(pkg.dependencies ?? {}),
      ...(pkg.devDependencies ?? {}),
    };
    const depName = anchor.dependency ?? '';
    const version = deps[depName];
    if (!version) {
      return {
        anchor,
        status: 'stale',
        code: 'MISSING_DEPENDENCY',
        message: `Dependency "${depName}" is no longer listed in package.json`,
      };
    }
    const currentHash = hashNormalizedText(`${depName}@${version}`);
    if (currentHash !== anchor.contentHash) {
      return {
        anchor,
        status: 'drifted',
        code: 'DEPENDENCY_CHANGED',
        message: `Dependency "${depName}" changed version (${version})`,
        currentHash,
      };
    }
    return {
      anchor,
      status: 'ok',
      code: 'OK',
      message: `Dependency "${depName}" (${version}) verified`,
      currentHash,
    };
  } catch {
    return {
      anchor,
      status: 'stale',
      code: 'MISSING_DEPENDENCY',
      message: `Could not parse ${anchor.filePath}`,
    };
  }
}

export function checkAnchor(projectRoot: string, anchor: CodeAnchor): DoctorAnchorResult {
  if (anchor.kind === 'dependency') {
    return checkDependencyAnchor(projectRoot, anchor);
  }

  const abs = path.isAbsolute(anchor.filePath)
    ? anchor.filePath
    : path.join(projectRoot, anchor.filePath);

  if (!fs.existsSync(abs)) {
    return {
      anchor,
      status: 'stale',
      code: 'MISSING_FILE',
      message: `Referenced file missing: ${anchor.filePath}`,
    };
  }

  if (anchor.kind === 'symbol' && anchor.symbol) {
    const symbols = extractSymbolsFromFile(abs);
    const found = symbols.find((s) => s.name === anchor.symbol);
    if (!found) {
      const suggested = findBestSymbolRename(anchor.symbol, anchor.contentHash, symbols);
      return {
        anchor,
        status: 'stale',
        code: 'MISSING_SYMBOL',
        message: suggested
          ? `Symbol "${anchor.symbol}" not found in ${anchor.filePath} (did it rename to "${suggested}"?)`
          : `Symbol "${anchor.symbol}" not found in ${anchor.filePath}`,
        suggestedSymbol: suggested,
      };
    }
    if (found.contentHash !== anchor.contentHash) {
      return {
        anchor,
        status: 'drifted',
        code: 'CONTENT_DRIFT',
        message: `Symbol "${anchor.symbol}" body changed in ${anchor.filePath}`,
        currentHash: found.contentHash,
      };
    }
    return {
      anchor,
      status: 'ok',
      code: 'OK',
      message: `Symbol "${anchor.symbol}" intact`,
      currentHash: found.contentHash,
    };
  }

  const currentHash = hashNormalizedText(fs.readFileSync(abs, 'utf8'));
  if (currentHash !== anchor.contentHash) {
    return {
      anchor,
      status: 'drifted',
      code: 'CONTENT_DRIFT',
      message: `File content drifted: ${anchor.filePath}`,
      currentHash,
    };
  }
  return {
    anchor,
    status: 'ok',
    code: 'OK',
    message: `File ${anchor.filePath} intact`,
    currentHash,
  };
}

export function runDoctor(
  projectRoot: string,
  skills: ExperienceIR[],
  skillsDir = '.agents/skills',
): DoctorSummary {
  const activeSkills = skills.filter((s) => s.status !== 'deprecated');
  const results: DoctorSkillResult[] = [];
  let healthy = 0;
  let drifted = 0;
  let stale = 0;

  for (const skill of activeSkills) {
    const skillMdPath = path.join(projectRoot, skillsDir, skill.slug, 'SKILL.md');
    const skillFileExists = fs.existsSync(skillMdPath);
    const anchorResults = skill.anchors.map((a) => checkAnchor(projectRoot, a));

    let status: DoctorSkillResult['status'] = 'healthy';
    if (anchorResults.some((r) => r.status === 'stale')) {
      status = 'stale';
      stale += 1;
    } else if (anchorResults.some((r) => r.status === 'drifted')) {
      status = 'drifted';
      drifted += 1;
    } else {
      healthy += 1;
    }

    results.push({
      skillId: skill.id,
      slug: skill.slug,
      status,
      skillFileExists,
      anchors: anchorResults,
    });
  }

  return {
    checkedAt: new Date().toISOString(),
    totalSkills: activeSkills.length,
    healthy,
    drifted,
    stale,
    results,
  };
}

export function healSkillsFromDoctor(
  projectRoot: string,
  skills: ExperienceIR[],
  summary: DoctorSummary,
  adoptRenames = false,
): { updatedSkills: ExperienceIR[]; healedAnchors: number } {
  const byId = new Map(skills.map((s) => [s.id, s]));
  const updatedSkills: ExperienceIR[] = [];
  let healedAnchors = 0;

  for (const sr of summary.results) {
    const skill = byId.get(sr.skillId);
    if (!skill) continue;

    let changed = false;
    let stillStale = false;
    const nextAnchors: CodeAnchor[] = [];

    for (const res of sr.anchors) {
      if (res.status === 'drifted' && res.currentHash) {
        nextAnchors.push({ ...res.anchor, contentHash: res.currentHash });
        healedAnchors += 1;
        changed = true;
      } else if (res.status === 'stale' && adoptRenames && res.suggestedSymbol) {
        const abs = path.join(projectRoot, res.anchor.filePath);
        const sym = extractSymbolsFromFile(abs).find((s) => s.name === res.suggestedSymbol);
        if (sym) {
          nextAnchors.push({
            ...res.anchor,
            symbol: sym.name,
            contentHash: sym.contentHash,
          });
          healedAnchors += 1;
          changed = true;
        } else {
          nextAnchors.push(res.anchor);
          stillStale = true;
        }
      } else {
        nextAnchors.push(res.anchor);
        if (res.status === 'stale') stillStale = true;
      }
    }

    if (changed) {
      updatedSkills.push({
        ...skill,
        anchors: nextAnchors,
        status: stillStale ? 'stale' : skill.status === 'stale' ? 'verified' : skill.status,
        updatedAt: new Date().toISOString(),
      });
    }
  }

  return { updatedSkills, healedAnchors };
}

export function formatDoctorTerminal(summary: DoctorSummary): string {
  const lines: string[] = [
    `${ansi.bold('Skills Checked:')} ${summary.totalSkills}   ${ansi.green(`Healthy: ${summary.healthy}`)}   ${ansi.yellow(`Drifted: ${summary.drifted}`)}   ${ansi.red(`Stale: ${summary.stale}`)}`,
    '',
  ];

  for (const r of summary.results) {
    const badge =
      r.status === 'healthy'
        ? ansi.green('HEALTHY')
        : r.status === 'drifted'
          ? ansi.yellow('DRIFTED')
          : ansi.red('STALE  ');
    lines.push(`${badge} ${ansi.bold(padEndDisplay(truncateDisplay(r.slug, 36), 38))} (${r.anchors.length} anchors)`);
    for (const a of r.anchors) {
      if (a.status === 'ok') continue;
      const codeStr = a.status === 'stale' ? ansi.red(`[${a.code}]`) : ansi.yellow(`[${a.code}]`);
      lines.push(`   ${codeStr} ${a.message}`);
    }
  }

  return renderBox(
    'AST STALENESS DOCTOR',
    lines,
    84,
    summary.stale > 0 ? ansi.red : summary.drifted > 0 ? ansi.yellow : ansi.green,
  );
}
