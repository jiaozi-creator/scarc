import fs from 'node:fs';
import path from 'node:path';
import type { ScarcConfig } from './types.js';

export function getScarcDir(projectRoot: string): string {
  return path.join(projectRoot, '.scarc');
}

export function getConfigPath(projectRoot: string): string {
  return path.join(getScarcDir(projectRoot), 'config.json');
}

export function defaultConfig(projectRoot: string): ScarcConfig {
  return {
    projectName: path.basename(path.resolve(projectRoot)) || 'project',
    skillsDir: '.agents/skills',
    maxSkillLines: 450,
    minSignalScore: 0.5,
    targets: ['agents-md', 'claude-md', 'cursor-rules'],
    adapters: {
      includeGit: false,
    },
    llm: {
      provider: 'openai',
      model: 'gpt-4o-mini',
      apiKeyEnv: 'OPENAI_API_KEY',
    },
  };
}

export function loadConfig(projectRoot: string): ScarcConfig {
  const base = defaultConfig(projectRoot);
  const cfgPath = getConfigPath(projectRoot);
  if (!fs.existsSync(cfgPath)) return base;
  try {
    const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as Partial<ScarcConfig>;
    return {
      ...base,
      ...parsed,
      adapters: { ...base.adapters, ...(parsed.adapters ?? {}) },
      llm: { ...base.llm, ...(parsed.llm ?? {}) },
    };
  } catch {
    return base;
  }
}

export function saveConfig(projectRoot: string, config: ScarcConfig): string {
  const dir = getScarcDir(projectRoot);
  fs.mkdirSync(dir, { recursive: true });
  const cfgPath = getConfigPath(projectRoot);
  fs.writeFileSync(cfgPath, JSON.stringify(config, null, 2) + '\n', 'utf8');
  return cfgPath;
}

export function initProjectConfig(projectRoot: string): { config: ScarcConfig; configPath: string } {
  const config = loadConfig(projectRoot);
  const configPath = saveConfig(projectRoot, config);
  fs.mkdirSync(path.join(projectRoot, config.skillsDir), { recursive: true });
  return { config, configPath };
}
