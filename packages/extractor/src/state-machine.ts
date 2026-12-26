import crypto from 'node:crypto';
import {
  inferProjectName,
  type ScarEpisode,
  type SessionRecord,
  type SignalType,
  type TraceEvent,
} from '../../core/src/index.js';
import {
  extractUserIntentText,
  filterProjectFiles,
  isNoiseError,
  pickSummaryHint,
} from './noise.js';

const USER_CORRECTION_PATTERNS: RegExp[] = [
  /(不对|错了|不是这样|不要用|不要手动|别用|别再|别改|不能这么|你搞错了|应该用|换成|改用|回滚|撤销|还是报错|报错了|没修好|依然失败|失败了|没生效|不生效|改回)/i,
  /\b(wrong|don't use|do not use|stop using|instead use|switch to|revert|rollback|still failing|still broken|that broke|actually,|no,\s+use)\b/i,
];

const EDIT_TOOL_PATTERNS =
  /(edit|write|patch|apply_patch|replace|sed|str_replace|create_file|update_file|multiedit)/i;
const SHELL_TOOL_PATTERNS = /(shell|bash|exec|run_command|terminal|cmd)/i;

export interface ExtractionStats {
  harnessErrorsDropped: number;
  slashCommandsDropped: number;
  ephemeralPathsDropped: number;
}

export interface ExtractionResult {
  episodes: ScarEpisode[];
  stats: ExtractionStats;
}

function truncateContent(text: string, maxLen = 1400): string {
  if (text.length <= maxLen) return text;
  const head = text.slice(0, Math.floor(maxLen * 0.45));
  const tail = text.slice(-Math.floor(maxLen * 0.45));
  return `${head}\n...[truncated ${text.length - maxLen} chars]...\n${tail}`;
}

function isEditEvent(ev: TraceEvent): boolean {
  if (ev.kind !== 'tool_call') return false;
  return Boolean(ev.toolName && EDIT_TOOL_PATTERNS.test(ev.toolName));
}

function isPassEvent(ev: TraceEvent): boolean {
  if (ev.kind !== 'tool_result') return false;
  if (ev.isError) return false;
  if (typeof ev.exitCode === 'number') return ev.exitCode === 0;
  return /(passed|0 errors|build succeeded|compiled successfully)/i.test(ev.content);
}

interface ActiveWindow {
  signalType: SignalType;
  startIndex: number;
  errorCount: number;
  hasEdit: boolean;
  failedCommands: Set<string>;
  passedCommands: Set<string>;
  touchedFiles: Set<string>;
  rawFilesSeen: number;
  summaryHint: string;
}

// Join by invocation ID before following each failed command independently.
// An edit must finish successfully before the retry starts. Unknown IDs never
// consume another pending shell call, even if the output looks successful.
export function extractScarEpisodes(input: TraceEvent[] | SessionRecord): ExtractionResult {
  const events = Array.isArray(input) ? input : input.events;
  if (!events.some(e => e.toolCallId)) return extractSequential(input);
  const cwd = Array.isArray(input) ? undefined : input.cwd;
  const legacy = events.filter(e => !e.toolCallId || e.kind === 'tool_call' && isEditEvent(e));
  const result = extractSequential(Array.isArray(input) ? legacy : { ...input, events: legacy });
  const pending = new Map<string, { call: TraceEvent; start: number }>();
  const seen = new Set<string>();
  const failed = new Map<string, { trace: TraceEvent[]; last: number; edits: string[] }>();
  let turn = '';
  for (const [i, event] of events.entries()) {
    const scope = JSON.stringify([event.source, event.sessionId]);
    if (scope !== turn || event.kind === 'user') {
      pending.clear();
      failed.clear();
      turn = scope;
    }
    if (!event.toolCallId) {
      if (isEditEvent(event)) {
        for (const w of failed.values()) {
          w.trace.push(event);
          w.edits.push(event.id);
          w.last = i;
        }
      }
      continue;
    }
    const key = JSON.stringify([scope, event.toolCallId]);
    if (event.kind === 'tool_call') {
      if (seen.has(key)) pending.delete(key);
      else pending.set(key, { call: event, start: i });
      seen.add(key);
      continue;
    }
    const pair = pending.get(key);
    if (event.kind !== 'tool_result' || !pair) continue;
    pending.delete(key);
    const { call, start } = pair;
    const output = { ...event, toolName: call.toolName, command: call.command };
    if (isEditEvent(call)) {
      if (event.isError || (event.exitCode !== undefined && event.exitCode !== 0)) continue;
      for (const w of failed.values()) {
        if (start <= w.last) continue;
        const targets = w.trace[0].filePaths ?? [];
        if (targets.length && call.filePaths?.length && !targets.some(p => call.filePaths!.includes(p))) continue;
        w.trace.push(call, output);
        w.edits.push(event.toolCallId);
        w.last = i;
      }
      continue;
    }
    const command = call.command?.trim();
    if (!command || !SHELL_TOOL_PATTERNS.test(call.toolName ?? 'shell')) continue;
    if (isNoiseError(event.content)) { result.stats.harnessErrorsDropped++; continue; }
    const w = failed.get(command);
    if (event.isError || (event.exitCode ?? 0) !== 0 || (!isPassEvent(event) && /error:|exception:|traceback/i.test(event.content))) {
      if (w && start > w.last) {
        w.trace.push(call, output);
        w.last = i;
      } else if (!w) failed.set(command, { trace: [call, output], last: i, edits: [] });
      continue;
    }
    if (!w || !w.edits.length || start <= w.last || !isPassEvent(output)) continue;
    const trace = [...w.trace, call, output];
    const recovered = extractSequential({ id: event.sessionId, source: event.source, cwd,
      updatedAt: event.timestamp, events: trace });
    for (const ep of recovered.episodes) {
      if (!ep.passedCommands.length) continue;
      ep.chain = { failed: w.trace[0].toolCallId!, edits: w.edits, retried: event.toolCallId };
      ep.id = 'scar_' + crypto.createHash('sha256').update(JSON.stringify([scope, ep.chain])).digest('hex').slice(0, 16);
      result.episodes.push(ep);
    }
    failed.delete(command);
  }
  return result;
}

function extractSequential(
  eventsOrSession: TraceEvent[] | SessionRecord,
): ExtractionResult {
  const isSession = !Array.isArray(eventsOrSession);
  const events = isSession ? eventsOrSession.events : eventsOrSession;
  const sessionCwd = isSession ? eventsOrSession.cwd : undefined;

  const episodes: ScarEpisode[] = [];
  const stats: ExtractionStats = {
    harnessErrorsDropped: 0,
    slashCommandsDropped: 0,
    ephemeralPathsDropped: 0,
  };

  let win: ActiveWindow | null = null;
  let lastCommand = '';

  const isErrorEvent = (ev: TraceEvent): boolean => {
    if (ev.kind !== 'tool_result') return false;
    if (isNoiseError(ev.content)) {
      stats.harnessErrorsDropped += 1;
      return false;
    }
    if (ev.isError) return true;
    if (typeof ev.exitCode === 'number' && ev.exitCode !== 0) return true;
    return /(error:|exception:|traceback|failed with exit code|ERR_|TS\d{4}:)/i.test(ev.content);
  };

  const getCorrectionIntent = (ev: TraceEvent): string | null => {
    if (ev.kind !== 'user') return null;
    const intent = extractUserIntentText(ev.content);
    if (!intent) {
      if (ev.content.trim().length > 0) stats.slashCommandsDropped += 1;
      return null;
    }
    if (intent.length < 4) return null;
    if (USER_CORRECTION_PATTERNS.some((re) => re.test(intent))) {
      return intent;
    }
    return null;
  };

  const flushWindow = (endIndex: number, verified: boolean) => {
    if (!win) return;
    const valid =
      (win.signalType === 'error_recovery' && win.hasEdit && verified) ||
      (win.signalType === 'user_correction' && (win.hasEdit || endIndex - win.startIndex >= 1)) ||
      win.errorCount >= 3;

    // Drop episodes that ONLY touched ephemeral/temp files with no real project files
    const hasOnlyEphemeralFiles = win.rawFilesSeen > 0 && win.touchedFiles.size === 0;

    if (valid && !hasOnlyEphemeralFiles) {
      const sliceStart = Math.max(0, win.startIndex - 2);
      const sliceEnd = Math.min(events.length, endIndex + 1);
      const windowEvents = events.slice(sliceStart, sliceEnd).map((e) => ({
        ...e,
        content: truncateContent(e.content),
      }));

      const finalSignal: SignalType =
        win.errorCount >= 3 && verified ? 'retry_thrashing' : win.signalType;

      let score = 0.45;
      if (verified) score += 0.25;
      if (win.hasEdit) score += 0.15;
      if (win.errorCount >= 2) score += 0.1;
      if (win.signalType === 'user_correction') score += 0.1;
      if (win.touchedFiles.size > 0) score += 0.05;

      const first = events[win.startIndex];
      const hash = crypto
        .createHash('sha256')
        .update(`${first.sessionId}:${win.startIndex}:${endIndex}:${win.summaryHint}`)
        .digest('hex')
        .slice(0, 12);

      const touched = [...win.touchedFiles];
      episodes.push({
        id: `scar_${hash}`,
        source: first.source,
        sessionId: first.sessionId,
        projectName: inferProjectName(sessionCwd, touched),
        cwd: sessionCwd,
        signalType: finalSignal,
        signalScore: Math.min(1, Number(score.toFixed(2))),
        summaryHint: win.summaryHint.slice(0, 160),
        touchedFiles: touched,
        failedCommands: [...win.failedCommands],
        passedCommands: [...win.passedCommands],
        events: windowEvents,
        createdAt: first.timestamp || new Date().toISOString(),
      });
    }
    win = null;
  };

  for (let i = 0; i < events.length; i++) {
    const ev = events[i];

    // Do not attach an old command to an edit result or a later unrelated call.
    if (ev.kind === 'tool_call') lastCommand = ev.command?.trim() || '';
    if (ev.kind === 'user') lastCommand = '';
    const resultCommand = ev.kind === 'tool_result' ? ev.command?.trim() || lastCommand : '';
    if (ev.kind === 'tool_result') lastCommand = '';

    const { projectFiles, droppedCount } = filterProjectFiles(ev.filePaths ?? []);
    stats.ephemeralPathsDropped += droppedCount;

    if (!win) {
      const corrIntent = getCorrectionIntent(ev);
      if (corrIntent) {
        win = {
          signalType: 'user_correction',
          startIndex: i,
          errorCount: 0,
          hasEdit: false,
          failedCommands: new Set(),
          passedCommands: new Set(),
          touchedFiles: new Set(projectFiles),
          rawFilesSeen: (ev.filePaths ?? []).length,
          summaryHint: corrIntent.replace(/\s+/g, ' ').slice(0, 160),
        };
      } else if (isErrorEvent(ev)) {
        win = {
          signalType: 'error_recovery',
          startIndex: i,
          errorCount: 1,
          hasEdit: false,
          failedCommands: new Set(resultCommand ? [resultCommand] : []),
          passedCommands: new Set(),
          touchedFiles: new Set(projectFiles),
          rawFilesSeen: (ev.filePaths ?? []).length,
          summaryHint: pickSummaryHint(ev.content, resultCommand),
        };
      }
      continue;
    }

    win.rawFilesSeen += (ev.filePaths ?? []).length;
    for (const f of projectFiles) win.touchedFiles.add(f);

    if (isEditEvent(ev)) {
      win.hasEdit = true;
    } else if (isErrorEvent(ev)) {
      win.errorCount += 1;
      if (resultCommand) win.failedCommands.add(resultCommand);
    } else if (isPassEvent(ev) && win.hasEdit) {
      const original = win.failedCommands.values().next().value;
      const matches = original ? resultCommand === original : win.signalType === 'user_correction';
      if (matches && resultCommand && SHELL_TOOL_PATTERNS.test(ev.toolName ?? 'shell')) {
        win.passedCommands.add(resultCommand);
        flushWindow(i, true);
        continue;
      }
    } else if (ev.kind === 'user' && !getCorrectionIntent(ev)) {
      flushWindow(i - 1, false);
      continue;
    }

    if (!events[win.startIndex].toolCallId && i - win.startIndex >= 25) {
      flushWindow(i, false);
    }
  }

  if (win) flushWindow(events.length - 1, false);
  return { episodes, stats };
}
