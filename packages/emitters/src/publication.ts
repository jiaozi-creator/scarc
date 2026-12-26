import fs from 'node:fs';
import path from 'node:path';
import type { ExperienceIR, ScarcConfig, ScarcStore } from '../../core/src/index.js';
import { emitSkillPackage } from './skill-md.js';
import { emitTargetIndexes } from './targets.js';

export function isApproved(s: ExperienceIR): boolean {
  return s.status === 'verified' && Boolean(s.reviewedAt);
}

export function activeSkills(store: ScarcStore) {
  const blocked = new Set(store.listConflicts('open').map(c => c.newSkillId));
  return store.listSkills(['verified']).filter(s => isApproved(s) && !blocked.has(s.id));
}

export function review(store: ScarcStore, slug: string, approve: boolean) {
  const skill = store.getSkillBySlug(slug);
  if (!skill) throw new Error('Unknown skill: ' + slug);
  if (approve && (['deprecated', 'stale', 'conflict'].includes(skill.status) ||
    !skill.resolution.trim() || store.listConflicts('open').some(c =>
      c.oldSkillId === skill.id || c.newSkillId === skill.id))) {
    throw new Error('Resolve conflicts, stale anchors or empty guidance before approval.');
  }
  if (!approve && skill.status !== 'verified') throw new Error('Only published or legacy verified skills can be withdrawn.');
  const now = new Date().toISOString();
  store.upsertSkill({ ...skill, status: approve ? 'verified' : 'candidate',
    reviewedAt: approve ? now : undefined, updatedAt: now });
}

// Only touch files carrying this record's generated metadata. Leave user files alone.
export function syncPublication(store: ScarcStore, root: string, config: ScarcConfig) {
  const active = activeSkills(store);
  const pending: Array<() => void> = [];
  const ids = new Set(active.map(s => s.id));
  const dir = path.resolve(root, config.skillsDir);
  const relative = path.relative(root, dir);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('Invalid skillsDir');
  for (const skill of store.listSkills()) {
    if (!/^[\w-]+$/.test(skill.slug)) throw new Error('Invalid skill slug');
    const folder = path.join(dir, skill.slug);
    const file = path.join(folder, 'SKILL.md');
    const evidence = path.join(folder, 'references', 'evidence.md');
    for (let p = folder; p !== path.resolve(root); p = path.dirname(p)) {
      if (fs.existsSync(p) && fs.lstatSync(p).isSymbolicLink()) throw new Error('Linked skill directory');
    }
    for (const p of [file, path.dirname(evidence), evidence]) {
      if (fs.existsSync(p) && fs.lstatSync(p).isSymbolicLink()) throw new Error('Linked skill file');
    }
    const exists = fs.existsSync(file);
    const owned = exists && fs.readFileSync(file, 'utf8').split(/\r?\n/, 10).includes('  scarc_id: ' + skill.id);
    if (!ids.has(skill.id)) {
      if (owned) pending.push(() => fs.unlinkSync(file));
      continue;
    }
    if (exists && !owned) throw new Error('Refusing to overwrite unrelated file: ' + file);
    pending.push(() => emitSkillPackage(skill, root, config.skillsDir, config.maxSkillLines));
  }
  for (const write of pending) write();
  emitTargetIndexes(active, root, config.targets, config.skillsDir);
}

export function publishDecision(store: ScarcStore, root: string, config: ScarcConfig, slug: string, approve: boolean) {
  const previous = store.getSkillBySlug(slug);
  review(store, slug, approve);
  try {
    syncPublication(store, root, config);
  } catch (error) {
    if (previous) store.upsertSkill(previous);
    throw error;
  }
}
