import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { ExperienceIR } from '../packages/core/src/index.js';
import { buildAnchorsForSkill, healSkillsFromDoctor, runDoctor } from '../packages/doctor/src/index.js';

test('detects missing renamed AST symbol and heals with --adopt-renames + dependency anchor', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'scarc-ast-'));
  try {
    fs.mkdirSync(path.join(tmp, 'src'), { recursive: true });
    fs.writeFileSync(
      path.join(tmp, 'package.json'),
      JSON.stringify({ name: 't', dependencies: { drizzle: '^0.38.0' } }),
      'utf8',
    );
    const dbFile = path.join(tmp, 'src', 'db.ts');
    fs.writeFileSync(
      dbFile,
      `export function buildPoolQuery(id: string) { return 'SELECT ' + id; }\n`,
      'utf8',
    );

    const anchors = buildAnchorsForSkill(tmp, ['src/db.ts'], 'buildPoolQuery with drizzle');
    assert.ok(anchors.some((a) => a.kind === 'symbol' && a.symbol === 'buildPoolQuery'));
    assert.ok(anchors.some((a) => a.kind === 'dependency' && a.dependency === 'drizzle'));

    const now = new Date().toISOString();
    const skill: ExperienceIR = {
      id: 'sk_db',
      slug: 'safe-pool-query',
      category: 'bugfix',
      trigger: { intent: 'DB queries', keywords: ['drizzle'], fileGlobs: ['src/**/*.ts'] },
      antiPattern: 'raw sql',
      resolution: 'use buildPoolQuery',
      anchors,
      evidence: [],
      confidence: 0.85,
      status: 'verified',
      createdAt: now,
      updatedAt: now,
    };

    // Rename symbol and bump dependency version
    fs.writeFileSync(
      dbFile,
      `export function buildSafePoolQuery(id: string) { return 'SELECT $1'; }\n`,
      'utf8',
    );
    fs.writeFileSync(
      path.join(tmp, 'package.json'),
      JSON.stringify({ name: 't', dependencies: { drizzle: '^0.40.0' } }),
      'utf8',
    );

    const before = runDoctor(tmp, [skill]);
    assert.equal(before.stale, 1);
    const symAlert = before.results[0].anchors.find((a) => a.code === 'MISSING_SYMBOL');
    assert.equal(symAlert?.suggestedSymbol, 'buildSafePoolQuery');
    assert.ok(before.results[0].anchors.some((a) => a.code === 'DEPENDENCY_CHANGED'));

    const healed = healSkillsFromDoctor(tmp, [skill], before, true);
    assert.equal(healed.healedAnchors, 2);
    const after = runDoctor(tmp, healed.updatedSkills);
    assert.equal(after.healthy, 1);
    assert.equal(after.stale, 0);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
