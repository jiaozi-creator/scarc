import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { extractFilePathsFromText, type SessionRecord, type TraceEvent } from '../../core/src/index.js';

function walkJsonlFiles(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkJsonlFiles(full, out);
    } else if (entry.isFile() && entry.name.endsWith('.jsonl')) {
      out.push(full);
    }
  }
  return out;
}

export function loadCodexSessions(customDir?: string): SessionRecord[] {
  const baseDir = customDir ?? path.join(os.homedir(), '.codex', 'sessions');
  const files = walkJsonlFiles(baseDir);
  const sessions: SessionRecord[] = [];

  for (const file of files) {
    try {
      const raw = fs.readFileSync(file, 'utf8');
      const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
      const sessionId = path.basename(file, '.jsonl');
      const events: TraceEvent[] = [];
      let cwd: string | undefined;
      let idx = 0;

      for (const line of lines) {
        let obj: Record<string, unknown>;
        try {
          obj = JSON.parse(line) as Record<string, unknown>;
        } catch {
          continue;
        }
        const timestamp =
          typeof obj.timestamp === 'string' ? obj.timestamp : new Date().toISOString();
        const type = String(obj.type ?? '');
        const payload = (obj.payload ?? obj) as Record<string, unknown>;

        if (type === 'session_meta' && typeof payload.cwd === 'string') {
          cwd = payload.cwd;
          continue;
        }

        if (type === 'response_item') {
          const itemType = String(payload.type ?? '');
          if (itemType === 'message') {
            const role = String(payload.role ?? 'assistant');
            const parts = Array.isArray(payload.content) ? payload.content : [];
            const text = parts
              .map((p) => (p && typeof p === 'object' && 'text' in p ? String((p as { text?: unknown }).text ?? '') : ''))
              .filter(Boolean)
              .join('\n');
            if (text.trim()) {
              events.push({
                id: `${sessionId}_${idx++}`,
                source: 'codex',
                sessionId,
                timestamp,
                kind: role === 'user' ? 'user' : 'assistant',
                content: text,
                filePaths: extractFilePathsFromText(text).valid,
              });
            }
          } else if (itemType === 'function_call' || itemType === 'custom_tool_call') {
            const name = String(payload.name ?? 'shell');
            const argsRaw = String(payload.arguments ?? payload.input ?? '');
            let cmd: string | undefined;
            try {
              const parsed = JSON.parse(argsRaw) as Record<string, unknown>;
              if (typeof parsed.command === 'string') cmd = parsed.command;
              else if (Array.isArray(parsed.command)) cmd = parsed.command.join(' ');
              else if (typeof parsed.cmd === 'string') cmd = parsed.cmd;
            } catch {
              // keep raw args
            }
            events.push({
              id: `${sessionId}_${idx++}`,
              source: 'codex',
              sessionId,
              timestamp,
              kind: 'tool_call',
              toolCallId: typeof payload.call_id === 'string' ? payload.call_id : undefined,
              toolName: name,
              command: cmd,
              content: cmd ?? argsRaw.slice(0, 600),
              filePaths: extractFilePathsFromText(argsRaw).valid,
            });
          } else if (itemType === 'function_call_output' || itemType === 'custom_tool_call_output') {
            const outText = String(payload.output ?? '');
            const exitMatch = outText.match(/(?:exit code|exited with code)[:\s]+(-?\d+)/i);
            const exitCode = exitMatch ? Number(exitMatch[1]) : undefined;
            events.push({
              id: `${sessionId}_${idx++}`,
              source: 'codex',
              sessionId,
              timestamp,
              kind: 'tool_result',
              toolCallId: typeof payload.call_id === 'string' ? payload.call_id : undefined,
              content: outText,
              exitCode,
              isError: exitCode !== undefined && exitCode !== 0,
              filePaths: extractFilePathsFromText(outText).valid,
            });
          }
        }
      }

      if (events.length > 0) {
        const stat = fs.statSync(file);
        sessions.push({
          id: sessionId,
          source: 'codex',
          cwd,
          sourceFile: file,
          updatedAt: stat.mtime.toISOString(),
          events,
        });
      }
    } catch {
      // skip unreadable file
    }
  }

  return sessions;
}
