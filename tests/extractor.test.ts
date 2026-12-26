import assert from 'node:assert/strict';
import test from 'node:test';
import {
  cleanExtractedPath,
  extractFilePathsFromText,
  isEphemeralPath,
  inferProjectName,
  isSessionInRepoScope,
  normalizeSlashes,
  type TraceEvent,
} from '../packages/core/src/index.js';
import {
  extractScarEpisodes,
  extractUserIntentText,
  isNoiseError,
  pickSummaryHint,
} from '../packages/extractor/src/index.js';

test('filters harness InputValidationError, Codex clipboard headers, and /doctor prompts', () => {
  assert.equal(
    isNoiseError('<tool_use_error>InputValidationError: Write was called with input that could not be parsed</tool_use_error>'),
    true,
  );
  assert.equal(extractUserIntentText('Help me fix the issues reported by /doctor below'), '');
  assert.equal(
    extractUserIntentText('# Files mentioned by the user:\n## codex-clipboard-123\n## My request for Codex:\n不要用 axios，改用原生 fetch'),
    '不要用 axios，改用原生 fetch',
  );
});

test('un-glues escaped tabs like tdocs/ and picks real error lines over Exit code', () => {
  assert.equal(cleanExtractedPath('tdocs/integration/api.md'), 'docs/integration/api.md');
  assert.equal(cleanExtractedPath('tfrontend/README.md'), 'frontend/README.md');
  const { valid } = extractFilePathsFromText('checked\\tdocs/guide.md and tmp/p1.py');
  assert.ok(valid.includes('docs/guide.md'));
  assert.ok(!valid.some((f) => f.includes('tmp/p1.py')));

  assert.equal(
    pickSummaryHint('Exit code 2\nTypeError: Cannot read properties of undefined', 'pnpm test'),
    'TypeError: Cannot read properties of undefined',
  );
  assert.equal(
    pickSummaryHint('Exit code 1', 'pnpm build'),
    'Command failed (Exit code 1): pnpm build',
  );
});

test('filters real Windows CJK user temp paths and system32 scratch cwds', () => {
  assert.equal(
    isEphemeralPath('C:/Users/周欣颖/AppData/Local/Temp/claude/C--WINDOWS-system32/c3fe0191/tasks/bu8fudi8z.output'),
    true,
  );
  assert.equal(isEphemeralPath('AppData/Local/Temp/write_index.py'), true);
  assert.equal(isEphemeralPath('C:/Users/周欣颖/.claude/settings.json'), true);
  assert.equal(isSessionInRepoScope('C:\\WINDOWS\\system32', [], 'E:\\scarc'), false);
  assert.equal(isSessionInRepoScope('E:\\scarc', [], '/e/scarc'), true);
});

test('extracts genuine error_recovery while dropping harness noise', () => {
  const now = new Date().toISOString();
  const events: TraceEvent[] = [
    {
      id: '1',
      source: 'claude-code',
      sessionId: 's1',
      timestamp: now,
      kind: 'tool_result',
      content: '<tool_use_error>InputValidationError: bad JSON</tool_use_error>',
      isError: true,
      exitCode: 1,
    },
    {
      id: '2',
      source: 'claude-code',
      sessionId: 's1',
      timestamp: now,
      kind: 'tool_call',
      toolName: 'bash',
      command: 'pnpm test',
      content: 'pnpm test',
      filePaths: ['src/auth.ts'],
    },
    {
      id: '3',
      source: 'claude-code',
      sessionId: 's1',
      timestamp: now,
      kind: 'tool_result',
      toolName: 'bash',
      content: 'Exit code 1\nAssertionError: JWT secret missing',
      isError: true,
      exitCode: 1,
      filePaths: ['src/auth.ts'],
    },
    {
      id: '4',
      source: 'claude-code',
      sessionId: 's1',
      timestamp: now,
      kind: 'tool_call',
      toolName: 'Edit',
      content: 'load env',
      filePaths: ['src/auth.ts'],
    },
    {
      id: 'rerun', source: 'claude-code', sessionId: 's1', timestamp: now,
      kind: 'tool_call', toolName: 'bash', command: 'pnpm test', content: 'pnpm test',
    },
    {
      id: '5',
      source: 'claude-code',
      sessionId: 's1',
      timestamp: now,
      kind: 'tool_result',
      toolName: 'bash',
      content: 'All tests passed',
      isError: false,
      exitCode: 0,
      filePaths: ['src/auth.ts'],
    },
  ];

  const unrelated = events.map(e => e.id === 'rerun' ? { ...e, command: 'git status' } : e);
  assert.equal(extractScarEpisodes(unrelated).episodes.length, 0);
  assert.equal(extractScarEpisodes(events.filter(e => e.id !== 'rerun')).episodes.length, 0);
  const res = extractScarEpisodes(events);
  assert.equal(res.stats.harnessErrorsDropped, 1);
  assert.equal(res.episodes.length, 1);
  assert.equal(res.episodes[0].signalType, 'error_recovery');
  assert.equal(res.episodes[0].summaryHint, 'AssertionError: JWT secret missing');
});

test('collapses double slashes, blocks URL slicing, agent dirs, Task JSON, and File does not exist probes', () => {
  assert.equal(
    normalizeSlashes('C://Users//alice//.claude//projects//D--minitok//memory//MEMORY.md'),
    'C:/Users/alice/.claude/projects/D--minitok/memory/MEMORY.md',
  );
  assert.equal(
    isEphemeralPath('C://Users//alice//.claude//projects//D--minitok//memory//MEMORY.md'),
    true,
  );
  assert.equal(isEphemeralPath('C:/Users/alice/.codex'), true);

  const { valid } = extractFilePathsFromText(
    'check https://github.com/org/repo and E://FinAI-Java//frontend//src//App.jsx',
  );
  assert.deepEqual(valid, ['E:/FinAI-Java/frontend/src/App.jsx']);
  assert.equal(inferProjectName(undefined, valid), 'FinAI-Java');

  assert.equal(
    isNoiseError('File does not exist. Note: your current working directory is D:\\minitok.'),
    true,
  );
  assert.equal(
    isNoiseError('{"content":"{\\n  \\"tool\\": \\"Task\\",\\n  \\"description\\": \\"Launch a new agent"}'),
    true,
  );
  assert.equal(
    extractUserIntentText('字体过小，换成学院的标 <image name=[Image #1] path="C:\\Users\\a.png">'),
    '字体过小，换成学院的标',
  );
});
