import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { extractScarEpisodes } from '../packages/extractor/src/state-machine.js';
import { loadCodexSessions } from '../packages/adapters/src/codex.js';
import { loadClaudeCodeSessions } from '../packages/adapters/src/claude.js';
import { recall } from '../packages/emitters/src/recall.js';
import { buildAnchorsForSkill } from '../packages/doctor/src/ast.js';
import { checkAnchor } from '../packages/doctor/src/checker.js';
import { runAgentExperiment, chatClient } from '../packages/eval/src/agent.js';
import type { ExperienceIR, TraceEvent } from '../packages/core/src/types.js';

function workspace(t: test.TestContext) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scarc-next-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function event(id: string, cmd?: string, status?: number): TraceEvent {
  return { id: id + '-' + status, toolCallId: id, sessionId: 'one', timestamp: 'now',
    kind: status === undefined ? 'tool_call' : 'tool_result', source: 'codex',
    toolName: cmd === 'edit' ? 'apply_patch' : 'bash', command: cmd, exitCode: status,
    content: status === 1 ? 'Error: test failure' : 'ok' };
}
const sequence = [event('a','test A'), event('b','test B'), event('b',undefined,1),
  event('a',undefined,1), event('e','edit'), event('e',undefined,0),
  event('c','test A'), event('d','test B'), event('d',undefined,0), event('c',undefined,0)];
test('parallel failures and out-of-order retries preserve invocation identity', () => {
  const { episodes } = extractScarEpisodes(sequence);
  assert.equal(episodes.length, 2);
  assert.deepEqual(episodes.map(ep => ep.chain), [
    { failed: 'b', edits: ['e'], retried: 'd' }, { failed: 'a', edits: ['e'], retried: 'c' }]);
  assert.deepEqual(episodes[0].passedCommands, ['test B']);
});
test('orphan results, failed edits, unrelated shell successes and early retries cannot prove recovery', () => {
  assert.equal(extractScarEpisodes(sequence.filter(e => e.id !== 'e-0')).episodes.length, 0);
  assert.equal(extractScarEpisodes(sequence.map(e => e.id === 'e-0' ? event('e',undefined,1) : e)).episodes.length, 0);
  assert.equal(extractScarEpisodes([...sequence.slice(0,6), event('z','git status'), event('x',undefined,0)]).episodes.length, 0);
  assert.equal(extractScarEpisodes([...sequence.slice(0,4), sequence[6], sequence[4], sequence[5], sequence[9]]).episodes.length, 0);
});
test('native Claude and Codex JSONL tool IDs survive import', t => {
  const dir = workspace(t);
  const log = path.join(dir,'events.jsonl');
  fs.writeFileSync(log, sequence.map(e => JSON.stringify({ type: 'response_item', payload: {
    type: e.command ? 'function_call' : 'function_call_output', name: e.toolName, call_id: e.toolCallId,
    arguments: JSON.stringify({command:e.command}), output: 'Exit code: ' + e.exitCode } })).join('\n'));
  assert.equal(extractScarEpisodes(loadCodexSessions(dir)[0]).episodes.length, 2);
  fs.writeFileSync(log, sequence.map(e => JSON.stringify({message: {role: e.command ? 'assistant':'user',
    content: [e.command ? {type:'tool_use', name:e.toolName, id:e.toolCallId, input:{command:e.command}}
      : {type:'tool_result',tool_use_id:e.toolCallId,content:e.content,is_error:Boolean(e.exitCode)}]}})).join('\n'));
  assert.equal(extractScarEpisodes(loadClaudeCodeSessions(dir)[0]).episodes.length, 2);
});
function rule(slug:string, text:string, glob='**/*'): ExperienceIR {
  return { id:slug,slug,status:'verified', reviewedAt:'yes', resolution:text, antiPattern:'', confidence:0.9,
    trigger:{intent:'auth',keywords:[],fileGlobs:[glob]}, category:'bugfix', anchors:[],evidence:[],createdAt:'',updatedAt:'' };
}
test('recall prioritizes scope, skips oversized items, counts UTF-8 and suppresses drafts', () => {
  const skills = [rule('large','x'.repeat(600),'src/**'), rule('short','认证','src/**/*.ts'),rule('other','auth')];
  const r = recall([...skills,{...rule('draft','auth'), reviewedAt:undefined}], 'auth','src/api/token.ts',50);
  assert.equal(r.matches[0].slug,'short');
  assert.equal(r.used,Buffer.byteLength(r.context));
  assert.ok(r.used <= 50 && !r.context.includes('draft') && !r.context.includes('large'));
  assert.equal(recall(skills,'auth','',0).context,'');
  assert.equal(recall(skills,'auth','',800,1).matches.length,1);
  assert.throws(() => recall(skills,'auth','',-1));
});
test('checker catches an imported field change without editing the anchored file', t => {
  const dir = workspace(t);
  const file = path.join(dir,'user.ts');
  fs.writeFileSync(file,'export interface User { id: number }');
  fs.writeFileSync(path.join(dir,'service.ts'),"import type {User} from './user.js'; export function getId(u: User){ return u.id; }");
  const [anchor] = buildAnchorsForSkill(dir,['service.ts'],'getId');
  assert.match(anchor.contract!,/number/);
  assert.equal(checkAnchor(dir,anchor).status,'ok');
  fs.writeFileSync(file,'export interface User { id: string | null }');
  const change = checkAnchor(dir,anchor);
  assert.equal(change.code,'TYPE_DRIFT');
  assert.match(change.currentContract!,/string/);
});
test('HTTP Agent loop runs fixed checks across worktrees and retries invalid edits without changing source', async t => {
  const dir = workspace(t);
  const git = (...args: string[]) => execFileSync('git',args,{cwd:dir,encoding:'utf8'});
  git('init','-q');
  fs.writeFileSync(path.join(dir,'answer.cjs'),'module.exports=0');
  fs.writeFileSync(path.join(dir,'check.cjs'),"process.exitCode = require('./answer.cjs') === 42 ? 0 : 1");
  git('add','.');
  git('-c','user.email=test@example.org','-c','user.name=fixture','commit','-qm','fixture');
  const calls:string[] = [];
  const server = http.createServer(async (req,res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const { messages } = JSON.parse(body);
    calls.push(JSON.parse(messages[1].content).guidance);
    const files = messages.length === 2 ? {'check.cjs':'unapproved'} : {'answer.cjs':'module.exports=42'};
    res.end(JSON.stringify({model:'fixture',choices:[{message:{content:JSON.stringify({files})}}],usage:{total_tokens:40}}));
  });
  await new Promise<void>(resolve => server.listen(0,'127.0.0.1',resolve));
  t.after(() => { server.close(); });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const client = chatClient('fixture','http://127.0.0.1:' + address.port);
  const task = { task:'test',instruction:'Return 42',files:['answer.cjs'],check:'check.cjs',trials:2,turns:2 };
  const { summary, log } = await runAgentExperiment(dir,task,'fixture','guide',client);
  assert.deepEqual(calls,['','','guide','guide','guide','guide','','']);
  assert.equal(summary.bothPassed,2);
  assert.equal(summary.tokenSavingsPct,0);
  assert.equal(JSON.parse(fs.readFileSync(log,'utf8').split('\n')[0]).tokens,80);
  assert.equal(fs.readFileSync(path.join(dir,'answer.cjs'),'utf8'),'module.exports=0');
  await assert.rejects(runAgentExperiment(dir,{...task,files:['check.cjs']},'fixture','guide',client),/held out/);
  await assert.rejects(runAgentExperiment(dir,task,'fixture','guide',async () => {throw new Error('offline');}), /offline/);
  assert.equal(git('worktree','list').trim().split('\n').length,1);
});
