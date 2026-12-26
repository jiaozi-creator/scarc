import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { displayWidth, renderBox, stripAnsi, type ExperienceIR } from '../packages/core/src/index.js';
import { applyConflictResolution, detectSkillConflicts } from '../packages/compiler/src/index.js';
import { emitSkillPackage } from '../packages/emitters/src/index.js';

test('detects npm+axios -> pnpm+fetch conflict and resolves via supersede', () => {
  const now = new Date().toISOString();
  const oldSkill: ExperienceIR = {
    id: 'sk_old',
    slug: 'use-npm-axios',
    category: 'tooling',
    trigger: { intent: 'HTTP client', keywords: ['npm', 'axios'], fileGlobs: ['src/**/*'] },
    antiPattern: 'manual xhr',
    resolution: 'Use npm and axios for API requests.',
    anchors: [],
    evidence: [],
    confidence: 0.75,
    status: 'verified',
    createdAt: now,
    updatedAt: now,
  };
  const newSkill: ExperienceIR = {
    id: 'sk_new',
    slug: 'use-pnpm-fetch',
    category: 'tooling',
    trigger: { intent: 'HTTP client', keywords: ['pnpm', 'fetch'], fileGlobs: ['src/**/*'] },
    antiPattern: '不要用 npm 和 axios 了！',
    resolution: 'Always use pnpm and native fetch.',
    anchors: [],
    evidence: [],
    confidence: 0.85,
    status: 'candidate',
    createdAt: now,
    updatedAt: now,
  };

  const conflicts = detectSkillConflicts(newSkill, [oldSkill]);
  assert.equal(conflicts.length, 1);

  const resolved = applyConflictResolution(conflicts[0], oldSkill, newSkill, 'supersede');
  assert.equal(resolved.oldSkill.status, 'deprecated');
  assert.equal(resolved.newSkill.status, 'candidate');
});

test('renders CJK mixed terminal boxes with perfectly aligned borders', () => {
  const box = renderBox('KNOWLEDGE DIFF', ['不要用 npm 和 axios 了！改用 pnpm + fetch'], 60);
  const widths = box.split('\n').map((l) => displayWidth(stripAnsi(l)));
  assert.ok(widths.every((w) => w === widths[0]), `Mismatched row widths: ${widths.join(',')}`);
});

test('emits compliant SKILL.md and references/evidence.md', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'scarc-emit-'));
  try {
    const now = new Date().toISOString();
    const skill: ExperienceIR = {
      id: 'sk_1',
      slug: 'pnpm-native-fetch',
      category: 'tooling',
      trigger: { intent: 'Use native fetch', keywords: ['pnpm', 'fetch'], fileGlobs: ['src/**/*.ts'] },
      antiPattern: 'Using axios',
      resolution: 'Use native fetch in Node 22',
      verificationCmd: 'pnpm test',
      anchors: [],
      evidence: [{ source: 'codex', sessionId: 's1', episodeId: 'ep1', timestamp: now }],
      confidence: 0.9,
      status: 'verified',
      createdAt: now,
      updatedAt: now,
    };
    const out = emitSkillPackage(skill, tmp);
    assert.ok(fs.existsSync(out.skillMdPath));
    assert.ok(fs.existsSync(out.evidencePath));
    const md = fs.readFileSync(out.skillMdPath, 'utf8');
    assert.ok(md.includes('name: pnpm-native-fetch'));
    assert.ok(md.includes('## Verification Command'));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
