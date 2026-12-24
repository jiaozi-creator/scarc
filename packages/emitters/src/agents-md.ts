import fs from 'node:fs';
import path from 'node:path';
import type { ExperienceIR } from '../../core/src/types.js';

const START_MARKER = '<!-- scarc:start (auto-generated — do not edit inside this block) -->';
const END_MARKER = '<!-- scarc:end -->';

function buildManagedBlock(experiences: ExperienceIR[]): string {
  const active = experiences.filter((e) => e.status === 'verified' || e.status === 'candidate');
  const rows = active.map(
    (e) =>
      `- **\`${e.slug}\`** (${e.category}, confidence ${e.confidence}): ${e.trigger.intent} -> See \`.agents/skills/${e.slug}/SKILL.md\``,
  );

  return [
    START_MARKER,
    '## Compiled Engineering Skills (Managed by `scarc`)',
    '',
    ...(rows.length > 0
      ? rows
      : ['- _No compiled skills yet. Run `scarc compile` to distill local agent sessions._']),
    END_MARKER,
  ].join('\n');
}

/**
 * Safely injects or updates a managed block inside `AGENTS.md` (preserving user-written sections).
 */
export function emitAgentsMd(experiences: ExperienceIR[], projectRoot: string): string {
  const targetPath = path.join(projectRoot, 'AGENTS.md');
  const block = buildManagedBlock(experiences);

  if (!fs.existsSync(targetPath)) {
    fs.writeFileSync(targetPath, `# Project Agent Instructions\n\n${block}\n`, 'utf8');
    return targetPath;
  }

  const current = fs.readFileSync(targetPath, 'utf8');
  const startIdx = current.indexOf(START_MARKER);
  const endIdx = current.indexOf(END_MARKER);

  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    const updated =
      current.slice(0, startIdx) +
      block +
      current.slice(endIdx + END_MARKER.length);
    fs.writeFileSync(targetPath, updated, 'utf8');
  } else {
    fs.writeFileSync(targetPath, `${current.trimEnd()}\n\n${block}\n`, 'utf8');
  }

  return targetPath;
}

/**
 * Optionally emits a Cursor `.cursor/rules/scarc.mdc` rule index.
 */
export function emitCursorRules(experiences: ExperienceIR[], projectRoot: string): string {
  const rulesDir = path.join(projectRoot, '.cursor', 'rules');
  fs.mkdirSync(rulesDir, { recursive: true });
  const targetPath = path.join(rulesDir, 'scarc.mdc');
  const active = experiences.filter((e) => e.status === 'verified' || e.status === 'candidate');

  const content = [
    '---',
    'description: Verified engineering rules compiled by scarc from past coding sessions',
    'alwaysApply: true',
    '---',
    '',
    '# Compiled Project Rules (`scarc`)',
    '',
    ...active.flatMap((e) => [
      `## ${e.slug}`,
      `- **Avoid**: ${e.antiPattern}`,
      `- **Do instead**: ${e.resolution}`,
      ...(e.verificationCmd ? [`- **Verify**: \`${e.verificationCmd}\``] : []),
      '',
    ]),
  ].join('\n');

  fs.writeFileSync(targetPath, content, 'utf8');
  return targetPath;
}
