import fs from 'node:fs';
import path from 'node:path';
import type { ExperienceIR } from '../../core/src/index.js';

export interface RenderedSkillPackage {
  markdown: string;
  evidenceMarkdown: string;
  lineCount: number;
}

export function renderSkillMarkdown(
  skill: ExperienceIR,
  maxLines = 450,
): RenderedSkillPackage {
  const frontmatter = [
    '---',
    `name: ${skill.slug}`,
    `description: ${JSON.stringify(skill.trigger.intent)}`,
    'metadata:',
    `  scarc_id: ${skill.id}`,
    `  category: ${skill.category}`,
    `  status: ${skill.status}`,
    `  confidence: ${skill.confidence}`,
    `  updated_at: ${skill.updatedAt}`,
    '---',
  ];

  const body: string[] = [
    '',
    `# ${skill.slug}`,
    '',
    '## When To Apply',
    `- **Intent**: ${skill.trigger.intent}`,
    `- **Keywords**: ${skill.trigger.keywords.join(', ') || 'general'}`,
    `- **File Globs**: ${skill.trigger.fileGlobs.map((g) => `\`${g}\``).join(', ') || '`**/*`'}`,
    '',
    '## Anti-Pattern (Avoid)',
    skill.antiPattern,
    '',
    '## Verified Resolution',
    skill.resolution,
  ];

  if (skill.verificationCmd) {
    body.push('', '## Verification Command', '```bash', skill.verificationCmd, '```');
  }

  if (skill.anchors.length > 0) {
    body.push('', '## Code Anchors (AST Verified)');
    for (const a of skill.anchors) {
      const target =
        a.kind === 'symbol'
          ? `\`${a.filePath}#${a.symbol}\``
          : a.kind === 'dependency'
            ? `\`package.json#${a.dependency}\``
            : `\`${a.filePath}\``;
      body.push(`- [${a.kind}] ${target} (\`${a.contentHash}\`)`);
    }
  }

  body.push('', '## Provenance', 'See `references/evidence.md` for full trace history.');

  const allLines = [...frontmatter, ...body];
  const trimmedLines = allLines.slice(0, maxLines);

  const evidenceLines: string[] = [
    `# Evidence Log for \`${skill.slug}\``,
    '',
    `Total corroborating episodes: ${skill.evidence.length}`,
    '',
  ];
  for (const ev of skill.evidence) {
    evidenceLines.push(`## Episode \`${ev.episodeId}\``);
    evidenceLines.push(`- **Source**: ${ev.source}`);
    evidenceLines.push(`- **Session**: \`${ev.sessionId}\``);
    evidenceLines.push(`- **Timestamp**: ${ev.timestamp}`);
    if (ev.excerpt) {
      evidenceLines.push('', '```text', ev.excerpt, '```');
    }
    evidenceLines.push('');
  }

  return {
    markdown: trimmedLines.join('\n') + '\n',
    evidenceMarkdown: evidenceLines.join('\n') + '\n',
    lineCount: trimmedLines.length,
  };
}

export function emitSkillPackage(
  skill: ExperienceIR,
  projectRoot: string,
  skillsDir = '.agents/skills',
  maxLines = 450,
): { skillMdPath: string; evidencePath: string } {
  const pkgDir = path.join(projectRoot, skillsDir, skill.slug);
  const refsDir = path.join(pkgDir, 'references');
  fs.mkdirSync(refsDir, { recursive: true });

  const rendered = renderSkillMarkdown(skill, maxLines);
  const skillMdPath = path.join(pkgDir, 'SKILL.md');
  const evidencePath = path.join(refsDir, 'evidence.md');
  fs.writeFileSync(skillMdPath, rendered.markdown, 'utf8');
  fs.writeFileSync(evidencePath, rendered.evidenceMarkdown, 'utf8');
  return { skillMdPath, evidencePath };
}
