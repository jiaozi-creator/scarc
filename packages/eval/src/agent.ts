import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { cleanupSandbox, createIsolatedSandbox } from './worktree.js';
import { summarizeObservations } from './observations.js';

export interface Experiment {
  task: string;
  instruction: string;
  files: string[];
  check: string;
  trials: number;
  turns: number;
}

type Turn = { role: 'system' | 'user' | 'assistant'; content: string };
type Reply = { content: string; tokens?: number; model?: string };
export type Complete = (messages: Turn[]) => Promise<Reply>;

export function chatClient(model: string, endpoint: string, key?: string): Complete {
  const url = new URL(endpoint);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname)))
    throw new Error('Use HTTPS or a loopback server');
  return async messages => {
    const response = await fetch(url, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(90000),
      headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: 'Bearer ' + key } : {}) },
      body: JSON.stringify({ model, messages, temperature: 0, max_tokens: 4096 }),
    });
    if (!response.ok) throw new Error('Model HTTP ' + response.status);
    const data = await response.json() as {
      model?: string; choices?: { message?: { content?: string } }[]; usage?: { total_tokens?: number }
    };
    const content = data.choices?.[0]?.message?.content;
    if (typeof content !== 'string') throw new Error('Missing text response');
    return { content, tokens: data.usage?.total_tokens, model: data.model };
  };
}

function localFile(dir: string, name: string) {
  if (!/^[a-zA-Z0-9_][a-zA-Z0-9_./-]*$/.test(name) || name.split('/').some(x => !x || x.startsWith('.')))
    throw new Error('Invalid experiment path');
  const absolute = path.resolve(dir, name);
  for (let p = absolute; p !== dir; p = path.dirname(p))
    if (fs.lstatSync(p).isSymbolicLink()) throw new Error('Linked file refused');
  const stat = fs.statSync(absolute);
  if (!stat.isFile() || stat.size > 64000) throw new Error('Expected a small regular file: ' + name);
  return absolute;
}

function validate(t: Experiment) {
  if (!t || typeof t.task !== 'string' || !t.task.trim() || typeof t.instruction !== 'string' ||
      !t.instruction.trim() || !Array.isArray(t.files) || !t.files.length || t.files.length > 12 ||
      t.files.some(f => typeof f !== 'string' || !/\.(?:js|cjs|mjs|ts|tsx|json)$/.test(f)) ||
      typeof t.check !== 'string' || !/\.(mjs|js|cjs)$/.test(t.check) ||
      !Number.isInteger(t.trials) || t.trials < 1 || t.trials > 20 ||
      !Number.isInteger(t.turns) || t.turns < 1 || t.turns > 8)
    throw new Error('Invalid task, files, check, trials (1–20) or turns (1–8)');
}

const hash = (value: string) => createHash('sha256').update(value).digest('hex');
async function attempt(root: string, commit: string, task: Experiment, guidance: string, complete: Complete) {
  const box = createIsolatedSandbox(root, 'agent', commit);
  try {
    if (!box.isWorktree) throw new Error('Agent evaluation requires a detached Git worktree');
    const dir = box.dir;
    const check = localFile(dir, task.check);
    const inputs = task.files.map(file => {
      const p = localFile(dir, file);
      if (p.toLowerCase() === check.toLowerCase()) throw new Error('Check must be held out');
      return [file, fs.readFileSync(p, 'utf8')];
    });
    const messages: Turn[] = [
      { role: 'system', content: 'Edit the supplied files. Return only JSON {"files":{"relative/path":"entire replacement text"}}. Do not change tests. You may retry on failure.' },
      { role: 'user', content: JSON.stringify({ task: task.instruction, files: Object.fromEntries(inputs), guidance }) },
    ];
    const checkHash = hash(fs.readFileSync(check, 'utf8'));
    let tokens: number | undefined = 0;
    let observedModel: string | undefined;
    const trace: { turn: number; outcome: string; changed: string[] }[] = [];
    for (let turn = 1; turn <= task.turns; turn++) {
      const reply = await complete(messages);
      if (reply.model && observedModel && observedModel !== reply.model) throw new Error('Model changed during task');
      observedModel ??= reply.model;
      tokens = tokens !== undefined && Number.isSafeInteger(reply.tokens) && reply.tokens! >= 0
        ? tokens + reply.tokens! : undefined;
      messages.push({ role: 'assistant', content: reply.content });
      let files: Record<string, unknown> = {};
      try { files = JSON.parse(reply.content.trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/g, '')).files; }
      catch { /* Retry format errors within the same turn budget. */ }
      if (!files || typeof files !== 'object' || Array.isArray(files) || !Object.keys(files).length ||
        Object.entries(files).some(([f, text]) => !task.files.includes(f) || typeof text !== 'string' || Buffer.byteLength(text) > 64000)) {
        trace.push({ turn, outcome: 'invalid-edit', changed: [] });
        messages.push({ role: 'user', content: 'Invalid edit. Return only JSON replacements for the supplied files.' });
        continue;
      }
      for (const [name, content] of Object.entries(files)) fs.writeFileSync(localFile(dir, name), String(content));
      if (hash(fs.readFileSync(check, 'utf8')) !== checkHash) throw new Error('Check changed');
      const child = spawnSync(process.execPath, ['--permission', '--allow-fs-read=' + dir, check], {
        cwd: dir, shell: false, timeout: 15000, maxBuffer: 128000, encoding: 'utf8',
        env: { SystemRoot: process.env.SystemRoot, LANG: 'C' },
      });
      if (child.error || child.status === null) throw new Error('Acceptance process failed or timed out');
      const passed = child.status === 0;
      trace.push({ turn, outcome: passed ? 'passed' : 'failed', changed: Object.keys(files) });
      if (passed) break;
      // Do not leak held-out assertions, absolute paths or output into model prompts.
      messages.push({ role: 'user', content: 'Acceptance failed. Reconsider edge cases and return a corrected edit.' });
    }
    return { passed: trace.at(-1)?.outcome === 'passed', trace, tokens, observedModel, check: checkHash };
  } finally {
    cleanupSandbox(box);
  }
}

export async function runAgentExperiment(root: string, task: Experiment, model: string, guidance: string, complete: Complete) {
  validate(task);
  if (!model.trim() || !guidance.trim()) throw new Error('Model and reviewed guidance required');
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  if (git('rev-parse', '--show-prefix')) throw new Error('Use the Git project root');
  const commit = git('rev-parse', '--verify', 'HEAD');
  const id = randomUUID();
  const out = path.join(root, '.scarc', 'experiments', id);
  fs.mkdirSync(out, { recursive: true });
  const log = path.join(out, 'runs.jsonl');
  const metadata = { id, task: task.task, model, commit, trials: task.trials, turns: task.turns,
    guidanceHash: hash(guidance), taskHash: hash(JSON.stringify(task)), createdAt: new Date().toISOString() };
  fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(metadata, null, 2));
  for (let trial = 1; trial <= task.trials; trial++) {
    const arms = trial % 2 ? ['baseline', 'skill'] : ['skill', 'baseline'];
    for (const arm of arms) {
      const started = Date.now();
      const result = await attempt(root, commit, task, arm === 'skill' ? guidance : '', complete);
      const row = { ...metadata, trial, arm, ...result, model: result.observedModel ?? model, elapsedMs: Date.now() - started };
      fs.appendFileSync(log, JSON.stringify(row) + '\n');
    }
  }
  const summary = { ...summarizeObservations(fs.readFileSync(log, 'utf8')), source: 'agent-ab' };
  fs.writeFileSync(path.join(out, 'summary.json'), JSON.stringify({ ...metadata, ...summary }, null, 2));
  return { log, summary };
}
