import type { ExperienceIR } from '../../core/src/index.js';
import { isApproved } from './publication.js';

function words(text: string) {
  const parts = text.toLowerCase().split(/[^\p{L}\p{N}_]+/u).filter(t => t.length > 1);
  for (const word of [...parts]) {
    if (/\p{Script=Han}/u.test(word)) {
      for (let i = 1; i < word.length; i++) parts.push(word.slice(i - 1, i + 1));
    }
  }
  return new Set(parts);
}

function matches(glob: string, file: string) {
  if (!file || !glob || ['**/*', '**', '*'].includes(glob)) return false;
  const pattern = glob.replaceAll('\\', '/').split(/(\*\*\/|\*\*|\*)/).map(t =>
    t === '**/' ? '(?:.*/)?' : t === '**' ? '.*' : t === '*' ? '[^/]*' :
    t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('');
  return new RegExp('^' + pattern + '$', 'i').test(file.replaceAll('\\', '/'));
}

export function recall(skills: ExperienceIR[], query: string, file = '', budget = 800, limit = 5) {
  if (!Number.isSafeInteger(budget) || budget < 0 || budget > 100000 ||
      !Number.isSafeInteger(limit) || limit < 1 || limit > 50) throw new Error('Budget 0–100000, limit 1–50');
  const q = words(query + ' ' + file);
  const scored = skills.filter(isApproved).map(s => {
    const scope = s.trigger.fileGlobs.some(g => matches(g, file));
    const keys = words([s.slug, ...s.trigger.keywords].join(' '));
    const intent = words(s.trigger.intent);
    const body = words(s.resolution + ' ' + s.antiPattern);
    const hits = [...q].filter(t => keys.has(t) || intent.has(t) || body.has(t));
    const score = hits.reduce((n, t) => n + (keys.has(t) ? 6 : intent.has(t) ? 3 : 1), scope ? 12 : 0);
    return { slug: s.slug, score, hits, scope, confidence: s.confidence,
      text: '## ' + s.slug + '\n' + s.resolution.trim() };
  }).filter(s => s.score > 0).sort((a,b) => b.score - a.score || b.confidence - a.confidence || a.slug.localeCompare(b.slug));
  const matchesOut = [];
  let context = '', used = 0;
  for (const item of scored) {
    if (matchesOut.length >= limit) break;
    const chunk = (context ? '\n\n' : '') + item.text;
    // Conservative token upper bound for byte-level tokenizers, including separators.
    const cost = Buffer.byteLength(chunk, 'utf8');
    if (used + cost > budget) continue;
    matchesOut.push({ ...item, cost });
    used += cost;
    context += chunk;
  }
  return { budget, unit: 'utf8-bytes', used, omitted: scored.length - matchesOut.length, matches: matchesOut, context };
}
