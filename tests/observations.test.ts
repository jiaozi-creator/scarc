import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeObservations } from '../packages/eval/src/observations.js';

const base = { task: 'one', trial: 1, arm: 'baseline', model: 'demo', commit: 'rev', check: 'suite', passed: false, tokens: 100 };
const skill = { ...base, arm: 'skill', passed: true, tokens: 80 };
const run = (...rows: unknown[]) => summarizeObservations(rows.map(r => JSON.stringify(r)).join('\n'));

test('external traces use actual paired totals and count regressions', () => {
  assert.equal(run(base, skill).tokenSavingsPct, 20);
  const summary = run(skill, base, { ...base, trial: 2, passed: true }, { ...skill, trial: 2, passed: false });
  assert.equal(summary.deltaPercentagePoints, 0);
  assert.equal(summary.regressions, 1);
  assert.equal(summary.wins, 1);
});

test('missing usage is unknown and mismatched observations fail closed', () => {
  assert.equal(run(base, { ...skill, tokens: undefined }).tokenSavingsPct, null);
  assert.throws(() => run(base));
  assert.throws(() => run(skill, base, base));
  for (const change of [{ commit: 'other' }, { model: 'other' }, { check: 'other' }, { tokens: -10 }, { passed: 'yes' }])
    assert.throws(() => run(base, { ...skill, ...change }));
});
