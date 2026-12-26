import fs from 'node:fs';
import path from 'node:path';
import type { ExperienceIR, ScarcConfig } from '../../core/src/index.js';

const START_MARKER = '<!-- scarc:skills:start -->';
const END_MARKER = '<!-- scarc:skills:end -->';

function buildIndexMarkdown(skills: ExperienceIR[], skillsDir: string): string {
  const active = skills.filter((s) => s.status === 'verified' && s.reviewedAt);
  const lines: string[] = [
    START_MARKER,
    '## Compiled Project Skills (Managed by scarc)',
    '',
    active.length === 0
      ? '_No active skills compiled yet._'
      : '| Skill | Status | Confidence | Trigger | Path |',
  ];

  if (active.length > 0) {
    lines.push('| --- | :---: | :---: | --- | --- |');
    for (const s of active) {
      lines.push(
        `| \`${s.slug}\` | ${s.status} | ${Math.round(s.confidence * 100)}% | ${s.trigger.intent.replace(/\|/g, '/')} | \`${skillsDir}/${s.slug}/SKILL.md\` |`,
      );
    }
  }
  lines.push(END_MARKER);
  return lines.join('\n');
}

function upsertManagedBlock(filePath: string, block: string, defaultHeader = ''): void {
  for (const p of [filePath, path.dirname(filePath), path.dirname(path.dirname(filePath))]) {
    if (fs.existsSync(p) && fs.lstatSync(p).isSymbolicLink()) throw new Error('Refusing linked target ' + p);
  }
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  let existing = fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : defaultHeader;
  const startIdx = existing.indexOf(START_MARKER);
  const endIdx = existing.indexOf(END_MARKER);

  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    existing =
      existing.slice(0, startIdx) + block + existing.slice(endIdx + END_MARKER.length);
  } else {
    existing = existing.trimEnd() ? `${existing.trimEnd()}\n\n${block}\n` : `${block}\n`;
  }
  fs.writeFileSync(filePath, existing, 'utf8');
}

export function emitTargetIndexes(
  skills: ExperienceIR[],
  projectRoot: string,
  targets: ScarcConfig['targets'],
  skillsDir = '.agents/skills',
): string[] {
  const block = buildIndexMarkdown(skills, skillsDir);
  const written: string[] = [];

  if (targets.includes('agents-md')) {
    const p = path.join(projectRoot, 'AGENTS.md');
    upsertManagedBlock(p, block, '# AGENTS.md\n');
    written.push(p);
  }
  if (targets.includes('claude-md')) {
    const p = path.join(projectRoot, 'CLAUDE.md');
    upsertManagedBlock(p, block, '# CLAUDE.md\n');
    written.push(p);
  }
  if (targets.includes('cursor-rules')) {
    const p = path.join(projectRoot, '.cursor', 'rules', 'scarc-index.mdc');
    const header = '---\ndescription: scarc compiled project skills index\nalwaysApply: true\n---\n';
    upsertManagedBlock(p, block, header);
    written.push(p);
  }

  return written;
}
