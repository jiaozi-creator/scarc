/** Read experiment logs produced by an external Agent harness. Never execute log contents. */
type Attempt = {
  task: string;
  trial: number;
  model: string;
  commit: string;
  check: string;
  arm: 'baseline' | 'skill';
  passed: boolean;
  tokens?: number;
};

function parseAttempt(line: string, number: number): Attempt {
  const a = JSON.parse(line);
  if (!a || ![a.task, a.model, a.commit, a.check].every(v => typeof v === 'string' && v.trim()) ||
      !['baseline', 'skill'].includes(a.arm) || typeof a.passed !== 'boolean' ||
      !Number.isSafeInteger(a.trial) || a.trial < 0 ||
      (a.tokens !== undefined && (!Number.isSafeInteger(a.tokens) || a.tokens < 0)))
    throw new Error('Invalid observation at line ' + number);
  return a;
}

export function summarizeObservations(jsonl: string) {
  const pairs = new Map<string, Partial<Record<Attempt['arm'], Attempt>>>();
  let model = '';
  for (const [i, line] of jsonl.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    const row = parseAttempt(line, i + 1);
    if (model && row.model !== model) throw new Error('Use a single model per report');
    model = row.model;
    const key = JSON.stringify([row.task, row.trial]);
    const pair = pairs.get(key) ?? {};
    if (pair[row.arm]) throw new Error('Duplicate arm for ' + key);
    pair[row.arm] = row;
    pairs.set(key, pair);
  }
  if (!pairs.size) throw new Error('Empty observations');
  let wins = 0, regressions = 0, bothPassed = 0, bothFailed = 0;
  let baseTokens = 0, skillTokens = 0, measuredPairs = 0;
  for (const [key, { baseline: b, skill: s }] of pairs) {
    if (!b || !s || b.commit !== s.commit || b.check !== s.check)
      throw new Error('Missing or mismatched pair ' + key);
    if (s.passed && b.passed) bothPassed++;
    else if (s.passed) wins++;
    else if (b.passed) regressions++;
    else bothFailed++;
    if (b.tokens !== undefined && s.tokens !== undefined) {
      baseTokens += b.tokens;
      skillTokens += s.tokens;
      measuredPairs++;
    }
  }
  const pct = (n: number) => Number((100 * n / pairs.size).toFixed(2));
  return {
    source: 'external-jsonl', model, pairs: pairs.size, wins, regressions, bothPassed, bothFailed,
    baselinePassPct: pct(bothPassed + regressions), skillPassPct: pct(bothPassed + wins),
    deltaPercentagePoints: pct(wins - regressions), measuredPairs,
    tokenSavingsPct: measuredPairs === pairs.size && baseTokens > 0
      ? Number((100 * (baseTokens - skillTokens) / baseTokens).toFixed(2)) : null,
  };
}
