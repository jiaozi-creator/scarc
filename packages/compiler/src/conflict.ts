import crypto from 'node:crypto';
import {
  ansi,
  renderBox,
  type ConflictRecord,
  type ExperienceIR,
  type ResolveAction,
} from '../../core/src/index.js';

const MUTUALLY_EXCLUSIVE_GROUPS: Array<{ domain: string; terms: string[] }> = [
  { domain: 'package-manager', terms: ['npm', 'pnpm', 'yarn', 'bun'] },
  { domain: 'http-client', terms: ['axios', 'fetch', 'got', 'ky', 'superagent'] },
  { domain: 'test-runner', terms: ['jest', 'vitest', 'mocha', 'node:test'] },
  { domain: 'bundler', terms: ['webpack', 'vite', 'esbuild', 'rollup', 'turbopack'] },
  { domain: 'database', terms: ['mysql', 'postgres', 'postgresql', 'sqlite', 'mongodb'] },
  { domain: 'orm', terms: ['prisma', 'drizzle', 'typeorm', 'sequelize', 'mybatis'] },
];

const NEGATIVE_RE = /(不要用|别用|禁止|废弃|弃用|avoid|don't use|do not use|stop using|never use|deprecated)/i;

function extractDomainTerms(text: string): Map<string, Set<string>> {
  const lower = text.toLowerCase();
  const hits = new Map<string, Set<string>>();
  for (const group of MUTUALLY_EXCLUSIVE_GROUPS) {
    for (const term of group.terms) {
      const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`, 'i').test(lower)) {
        const set = hits.get(group.domain) ?? new Set<string>();
        set.add(term);
        hits.set(group.domain, set);
      }
    }
  }
  return hits;
}

function overlapRatio(a: string[], b: string[]): number {
  const sa = new Set(a.map((x) => x.toLowerCase()));
  const sb = new Set(b.map((x) => x.toLowerCase()));
  if (sa.size === 0 || sb.size === 0) return 0;
  let inter = 0;
  for (const item of sa) {
    if (sb.has(item)) inter += 1;
  }
  return inter / Math.min(sa.size, sb.size);
}

/**
 * Detect semantic or tooling conflicts between a newly compiled skill and active existing skills.
 */
export function detectSkillConflicts(
  candidate: ExperienceIR,
  existingSkills: ExperienceIR[],
): ConflictRecord[] {
  const conflicts: ConflictRecord[] = [];
  const candAntiTerms = extractDomainTerms(candidate.antiPattern);
  const candResTerms = extractDomainTerms(candidate.resolution);

  for (const old of existingSkills) {
    if (old.id === candidate.id || old.status === 'deprecated') continue;

    const oldResTerms = extractDomainTerms(old.resolution);
    const oldAntiTerms = extractDomainTerms(old.antiPattern);

    let reason = '';
    let score = 0;

    // Case 1: New skill bans a tool/library that the old skill explicitly recommends
    for (const [domain, oldRecommended] of oldResTerms.entries()) {
      const newBanned = candAntiTerms.get(domain);
      const newRecommended = candResTerms.get(domain);
      if (newBanned) {
        for (const t of oldRecommended) {
          if (newBanned.has(t)) {
            const replacement = newRecommended ? [...newRecommended].join(', ') : 'alternative';
            reason = `Tooling switch in ${domain}: old rule recommends "${t}", new rule forbids "${t}" in favor of "${replacement}".`;
            score = 0.92;
            break;
          }
        }
      }
      if (!reason && newRecommended) {
        const diffOld = [...oldRecommended].filter((t) => !newRecommended.has(t));
        const diffNew = [...newRecommended].filter((t) => !oldRecommended.has(t));
        if (diffOld.length > 0 && diffNew.length > 0) {
          reason = `Competing ${domain} rules: "${diffOld.join(', ')}" vs "${diffNew.join(', ')}".`;
          score = 0.82;
        }
      }
      if (reason) break;
    }

    // Case 2: Old skill forbids what new skill recommends
    if (!reason) {
      for (const [domain, oldBanned] of oldAntiTerms.entries()) {
        const newRecommended = candResTerms.get(domain);
        if (newRecommended) {
          for (const t of newRecommended) {
            if (oldBanned.has(t)) {
              reason = `Direct reversal in ${domain}: old rule avoided "${t}", new rule recommends "${t}".`;
              score = 0.9;
              break;
            }
          }
        }
        if (reason) break;
      }
    }

    // Case 3: High keyword + glob overlap with contradictory polarity
    if (!reason) {
      const kwOverlap = overlapRatio(old.trigger.keywords, candidate.trigger.keywords);
      const globOverlap = overlapRatio(old.trigger.fileGlobs, candidate.trigger.fileGlobs);
      if (kwOverlap >= 0.5 && (globOverlap >= 0.5 || NEGATIVE_RE.test(candidate.antiPattern))) {
        if (old.resolution.toLowerCase() !== candidate.resolution.toLowerCase()) {
          reason = `Overlapping scope (${Math.round(kwOverlap * 100)}% keyword match) with diverging guidance.`;
          score = Number(Math.max(0.65, kwOverlap).toFixed(2));
        }
      }
    }

    if (reason) {
      const id = `cnf_${crypto
        .createHash('sha1')
        .update(`${old.id}:${candidate.id}`)
        .digest('hex')
        .slice(0, 10)}`;
      conflicts.push({
        id,
        oldSkillId: old.id,
        newSkillId: candidate.id,
        reason,
        overlapScore: score,
        status: 'open',
        createdAt: new Date().toISOString(),
      });
    }
  }

  return conflicts;
}

export function applyConflictResolution(
  conflict: ConflictRecord,
  oldSkill: ExperienceIR,
  newSkill: ExperienceIR,
  action: ResolveAction,
): {
  conflict: ConflictRecord;
  oldSkill: ExperienceIR;
  newSkill: ExperienceIR;
} {
  const now = new Date().toISOString();
  if (conflict.status !== 'open' || !['supersede', 'merge', 'keep_old', 'dismiss'].includes(action))
    throw new Error('Expected an open conflict and a supported action.');
  const nextConflict: ConflictRecord = {
    ...conflict,
    status: action === 'dismiss' ? 'dismissed' : 'resolved',
    resolutionAction: action,
    resolvedAt: now,
  };

  if (action === 'supersede') {
    return {
      conflict: nextConflict,
      oldSkill: { ...oldSkill, status: 'deprecated', updatedAt: now },
      newSkill: {
        ...newSkill,
        status: 'candidate', reviewedAt: undefined,
        confidence: Math.min(1, Number((newSkill.confidence + 0.1).toFixed(2))),
        updatedAt: now,
      },
    };
  }

  if (action === 'keep_old') {
    return {
      conflict: nextConflict,
      oldSkill: { ...oldSkill, updatedAt: now },
      newSkill: { ...newSkill, status: 'deprecated', updatedAt: now },
    };
  }

  if (action === 'merge') {
    return {
      conflict: nextConflict,
      oldSkill: { ...oldSkill, status: 'deprecated', updatedAt: now },
      newSkill: {
        ...newSkill,
        resolution: `${newSkill.resolution} (Merged context: ${oldSkill.resolution})`,
        evidence: [...oldSkill.evidence, ...newSkill.evidence],
        status: 'candidate', reviewedAt: undefined,
        confidence: Math.min(1, Number((Math.max(oldSkill.confidence, newSkill.confidence) + 0.1).toFixed(2))),
        updatedAt: now,
      },
    };
  }

  // dismiss: keep both active
  return {
    conflict: nextConflict,
    oldSkill: { ...oldSkill, updatedAt: now },
    newSkill: { ...newSkill, status: 'candidate', updatedAt: now },
  };
}

export function formatConflictTerminal(
  conflict: ConflictRecord,
  oldSkill: ExperienceIR,
  newSkill: ExperienceIR,
): string {
  const lines: string[] = [
    `${ansi.bold('Conflict ID:')} ${ansi.cyan(conflict.id)}   ${ansi.dim(`(score: ${conflict.overlapScore})`)}`,
    `${ansi.bold('Reason:')} ${conflict.reason}`,
    '',
    `${ansi.red(`- OLD [${oldSkill.slug}] (${oldSkill.status})`)}`,
    `  ${ansi.red(oldSkill.resolution)}`,
    '',
    `${ansi.green(`+ NEW [${newSkill.slug}] (${newSkill.status})`)}`,
    `  ${ansi.green(newSkill.resolution)}`,
    '',
    `${ansi.dim(`Resolve: scarc resolve ${conflict.id} --action supersede|keep_old|merge|dismiss`)}`,
  ];
  return renderBox('KNOWLEDGE CONFLICT DIFF', lines, 84, ansi.yellow);
}
