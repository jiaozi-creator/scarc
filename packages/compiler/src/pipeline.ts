import {
  type ConflictRecord,
  type ExperienceIR,
  type ScarcConfig,
  type ScarEpisode,
  type ScarcStore,
} from '../../core/src/index.js';
import { emitSkillPackage, emitTargetIndexes } from '../../emitters/src/index.js';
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

    const existingAll = store.listSkills();
    const sameSlug = existingAll.find((s) => s.slug === candidate.slug && s.status !== 'deprecated');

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
        store.upsertSkill(reinforced);
        const emitted = emitSkillPackage(reinforced, projectRoot, config.skillsDir, config.maxSkillLines);
        emittedFiles.push(emitted.skillMdPath);
        compiledSkills.push(reinforced);
        continue;
      } else {
        // Make slug unique so both old and new can participate in Knowledge Diff
        candidate = {
          ...candidate,
          slug: `${candidate.slug}-v2`,
        };
      }
    }

    const detected = detectSkillConflicts(candidate, existingAll);
    if (detected.length > 0) {
      candidate = { ...candidate, status: 'conflict' };
      for (const c of detected) {
        store.upsertConflict(c);
        newConflicts.push(c);
      }
    }

    store.upsertSkill(candidate);
    const emitted = emitSkillPackage(candidate, projectRoot, config.skillsDir, config.maxSkillLines);
    emittedFiles.push(emitted.skillMdPath);
    compiledSkills.push(candidate);
  }

  const indexPaths = emitTargetIndexes(
    store.listSkills(),
    projectRoot,
    config.targets,
    config.skillsDir,
  );
  emittedFiles.push(...indexPaths);

  return { compiledSkills, newConflicts, emittedFiles, usedLlmCount };
}
