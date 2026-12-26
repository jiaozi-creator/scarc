import {
  type ConflictRecord,
  type ExperienceIR,
  type ScarcConfig,
  type ScarEpisode,
  type ScarcStore,
} from '../../core/src/index.js';
import { detectSkillConflicts } from './conflict.js';
import { compileEpisodeWithLlm } from './llm.js';
import { compileEpisodeOffline } from './offline.js';

export interface CompilePipelineOptions {
  projectRoot: string;
  config: ScarcConfig;
  store: ScarcStore;
  episodes: ScarEpisode[];
  useLlm?: boolean;
}

export interface CompilePipelineResult {
  compiledSkills: ExperienceIR[];
  newConflicts: ConflictRecord[];
  emittedFiles: string[];
  usedLlmCount: number;
}

export async function compileEpisodes(
  options: CompilePipelineOptions,
): Promise<CompilePipelineResult> {
  const { projectRoot, config, store, episodes, useLlm = false } = options;
  const compiledSkills: ExperienceIR[] = [];
  const newConflicts: ConflictRecord[] = [];
  const emittedFiles: string[] = [];
  let usedLlmCount = 0;

  const byId = new Map(store.listSkills().map(skill => [skill.id, skill]));
  const bySlug = new Map([...byId.values()].map(skill => [skill.slug, skill]));
  function save(skill: ExperienceIR) {
    store.upsertSkill(skill);
    byId.set(skill.id, skill);
    bySlug.set(skill.slug, skill);
  }

  for (const ep of episodes) {
    if (ep.signalScore < config.minSignalScore) continue;
    store.upsertEpisode(ep);

    let candidate: ExperienceIR;
    if (useLlm) {
      const res = await compileEpisodeWithLlm(ep, projectRoot, config);
      candidate = res.skill;
      if (res.usedLlm) usedLlmCount += 1;
    } else {
      candidate = compileEpisodeOffline(ep, projectRoot);
    }

    candidate = { ...candidate, status: 'candidate', reviewedAt: undefined };
    const known = byId.get(candidate.id);
    if (known?.evidence.some(e => e.episodeId === ep.id)) continue;
    const sameSlug = known ?? bySlug.get(candidate.slug);
    if (sameSlug) {
      const sameGuidance =
        sameSlug.resolution.toLowerCase() === candidate.resolution.toLowerCase();
      if (sameGuidance) {
        // Reinforce existing skill instead of duplicating
        const hasEp = sameSlug.evidence.some((e) => e.episodeId === ep.id);
        const reinforced: ExperienceIR = {
          ...sameSlug,
          confidence: Math.min(1, Number((sameSlug.confidence + (hasEp ? 0 : 0.08)).toFixed(2))),
          evidence: hasEp ? sameSlug.evidence : [...sameSlug.evidence, ...candidate.evidence],
          updatedAt: new Date().toISOString(),
        };
        save(reinforced);
        compiledSkills.push(reinforced);
        continue;
      } else {
        let version = 2;
        while (bySlug.has(candidate.slug + '-v' + version)) version++;
        const slug = candidate.slug + '-v' + version;
        candidate = { ...candidate, slug, id: known ? candidate.id + '-v' + version : candidate.id };
      }
    }

    const detected = detectSkillConflicts(candidate, [...byId.values()]);
    if (detected.length > 0) {
      candidate = { ...candidate, status: 'conflict' };
      for (const c of detected) {
        store.upsertConflict(c);
        newConflicts.push(c);
      }
    }

    save(candidate);
    compiledSkills.push(candidate);
  }

  return { compiledSkills, newConflicts, emittedFiles, usedLlmCount };
}
