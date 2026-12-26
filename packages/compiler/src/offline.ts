import crypto from 'node:crypto';
import path from 'node:path';
import {
  slugify,
  type ExperienceIR,
  type ScarEpisode,
  type SkillCategory,
} from '../../core/src/index.js';
import { buildAnchorsForSkill } from '../../doctor/src/index.js';

const KNOWN_TERMS = [
  'pnpm', 'npm', 'yarn', 'bun', 'axios', 'fetch', 'vitest', 'jest', 'vite', 'webpack',
  'postgres', 'postgresql', 'pgvector', 'sqlite', 'redis', 'prisma', 'drizzle',
  'typescript', 'react', 'next', 'express', 'fastify', 'docker', 'git', 'sql', 'pool', 'auth', 'sse',
];

function extractKeywords(text: string, files: string[]): string[] {
  const found = new Set<string>();
  const lower = text.toLowerCase();
  for (const term of KNOWN_TERMS) {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`, 'i');
    if (re.test(lower)) found.add(term);
  }
  for (const f of files) {
    const base = path.basename(f, path.extname(f)).toLowerCase();
    if (base.length >= 3 && /^[a-z0-9_-]+$/.test(base)) found.add(base);
  }
  return [...found].slice(0, 8);
}

function inferCategory(episode: ScarEpisode, text: string): SkillCategory {
  const lower = text.toLowerCase();
  if (/(pnpm|npm|yarn|axios|fetch|vitest|jest|eslint|prettier|docker)/.test(lower)) return 'tooling';
  if (episode.signalType === 'user_correction') return 'preference';
  if (/(architecture|layer|module|schema|pool|query|service)/.test(lower)) return 'architecture';
  if (episode.passedCommands.length > 0 || episode.failedCommands.length > 0) return 'bugfix';
  return 'workflow';
}

function deriveGlobs(files: string[]): string[] {
  if (files.length === 0) return ['**/*'];
  const globs = new Set<string>();
  for (const f of files.slice(0, 4)) {
    const dir = path.posix.dirname(f.replace(/\\/g, '/'));
    const ext = path.posix.extname(f);
    if (dir && dir !== '.') {
      globs.add(ext ? `${dir}/**/*${ext}` : `${dir}/**/*`);
    } else {
      globs.add(f);
    }
  }
  return [...globs];
}

/**
 * Deterministic 0-token offline compiler that turns a ScarEpisode into a structured ExperienceIR.
 */
export function compileEpisodeOffline(
  episode: ScarEpisode,
  projectRoot: string,
): ExperienceIR {
  const fullText = [
    episode.summaryHint,
    ...episode.events.map((e) => e.content),
    ...episode.failedCommands,
    ...episode.passedCommands,
  ].join('\n');

  const keywords = extractKeywords(fullText, episode.touchedFiles);
  const category = inferCategory(episode, fullText);
  const fileGlobs = deriveGlobs(episode.touchedFiles);

  const userCorrectionEvent = [...episode.events].reverse().find((e) => e.kind === 'user');
  const assistantFixEvent = [...episode.events].reverse().find((e) => e.kind === 'assistant');

  let antiPattern = episode.summaryHint;
  let resolution = assistantFixEvent?.content.split(/\r?\n/)[0]?.trim() || '';

  if (/^(?:done\b|all tests passed|好的|已完成|我已|让我|let me\b)/i.test(resolution)) resolution = '';
  if (episode.signalType === 'user_correction' && userCorrectionEvent) {
    const cleanUser = userCorrectionEvent.content.trim().replace(/\s+/g, ' ');
    antiPattern = `Triggered user correction: ${cleanUser.slice(0, 200)}`;
    resolution =
      resolution && resolution.length >= 12
        ? resolution.slice(0, 240)
        : `Follow developer instruction: ${cleanUser.slice(0, 220)}`;
  } else {
    const failCmd = episode.failedCommands[0];
    const passCmd = episode.passedCommands[0];
    antiPattern = failCmd
      ? `Command \`${failCmd}\` failed with: ${episode.summaryHint}`
      : `Encountered failure: ${episode.summaryHint}`;
    if (!resolution || resolution.length < 12) {
      resolution = passCmd
        ? `Apply fix to ${episode.touchedFiles.join(', ') || 'affected files'} and verify with \`${passCmd}\`.`
        : `Fix root cause in ${episode.touchedFiles.join(', ') || 'affected files'} before proceeding.`;
    }
  }

  const slugSeed =
    keywords.length >= 2
      ? keywords.slice(0, 4).join('-')
      : episode.touchedFiles[0]
        ? `${category}-${path.basename(episode.touchedFiles[0], path.extname(episode.touchedFiles[0]))}`
        : `${category}-${episode.summaryHint.slice(0, 32)}`;

  const slug = slugify(slugSeed);
  const id = `sk_${crypto.createHash('sha1').update(`${slug}:${resolution.slice(0, 80)}`).digest('hex').slice(0, 10)}`;
  const now = new Date().toISOString();

  const anchors = buildAnchorsForSkill(projectRoot, episode.touchedFiles, fullText);

  return {
    id,
    slug,
    category,
    trigger: {
      intent: `Apply when working on ${keywords.slice(0, 4).join(', ') || category} in ${fileGlobs[0]}`,
      keywords,
      fileGlobs,
    },
    antiPattern,
    resolution,
    verificationCmd: episode.passedCommands[0],
    anchors,
    evidence: [
      {
        source: episode.source,
        sessionId: episode.sessionId,
        episodeId: episode.id,
        timestamp: episode.createdAt,
        excerpt: episode.summaryHint,
      },
    ],
    confidence: Math.min(0.95, Math.max(0.55, episode.signalScore)),
    status: 'candidate',
    createdAt: now,
    updatedAt: now,
  };
}
