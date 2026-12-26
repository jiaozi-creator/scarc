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

function extractText(val: unknown): string {
  if (typeof val === 'string') return val;
  if (Array.isArray(val)) {
    return val
      .map((item) => {
        if (typeof item === 'string') return item;
        if (item && typeof item === 'object' && 'text' in item) {
          return String((item as { text?: unknown }).text ?? '');
        }
        return '';
      })
      .filter(Boolean)
      .join('\n');
  }
  return '';
}

export function loadClaudeCodeSessions(customDir?: string): SessionRecord[] {
  const baseDir = customDir ?? path.join(os.homedir(), '.claude', 'projects');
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
        if (!cwd && typeof obj.cwd === 'string') {
          cwd = obj.cwd;
        }
        const timestamp =
          typeof obj.timestamp === 'string' ? obj.timestamp : new Date().toISOString();
        const msg = (obj.message ?? obj) as Record<string, unknown>;
        const role = String(msg.role ?? obj.type ?? '');
        const content = msg.content;

        if (Array.isArray(content)) {
          for (const block of content) {
            if (!block || typeof block !== 'object') continue;
            const b = block as Record<string, unknown>;
            const bType = String(b.type ?? '');
            if (bType === 'tool_use') {
              const inputObj = (b.input ?? {}) as Record<string, unknown>;
              const cmd = typeof inputObj.command === 'string' ? inputObj.command : undefined;
              const fp =
                typeof inputObj.file_path === 'string'
                  ? inputObj.file_path
                  : typeof inputObj.path === 'string'
                    ? inputObj.path
                    : undefined;
              const rawStr = JSON.stringify(inputObj);
              const extracted = extractFilePathsFromText(fp ? `${fp} ${rawStr}` : rawStr).valid;
              events.push({
                id: `${sessionId}_${idx++}`,
                source: 'claude-code',
                sessionId,
                timestamp,
                kind: 'tool_call',
                toolCallId: typeof b.id === 'string' ? b.id : undefined,
                toolName: String(b.name ?? 'tool'),
                command: cmd,
                content: cmd ?? rawStr.slice(0, 600),
                filePaths: extracted,
              });
            } else if (bType === 'tool_result') {
              const text = extractText(b.content);
              const extracted = extractFilePathsFromText(text).valid;
              const exitMatch = text.match(/exit code[:\s]+(-?\d+)/i);
              events.push({
                id: `${sessionId}_${idx++}`,
                source: 'claude-code',
                sessionId,
                timestamp,
                kind: 'tool_result',
                toolCallId: typeof b.tool_use_id === 'string' ? b.tool_use_id : undefined,
                content: text,
                isError: Boolean(b.is_error),
                exitCode: exitMatch ? Number(exitMatch[1]) : b.is_error ? 1 : 0,
                filePaths: extracted,
              });
            } else if (bType === 'text' && typeof b.text === 'string' && b.text.trim()) {
              const extracted = extractFilePathsFromText(b.text).valid;
              events.push({
                id: `${sessionId}_${idx++}`,
                source: 'claude-code',
                sessionId,
                timestamp,
                kind: role === 'user' ? 'user' : 'assistant',
                content: b.text,
                filePaths: extracted,
              });
            }
          }
        } else if (typeof content === 'string' && content.trim()) {
          const extracted = extractFilePathsFromText(content).valid;
          events.push({
            id: `${sessionId}_${idx++}`,
            source: 'claude-code',
            sessionId,
            timestamp,
            kind: role === 'user' ? 'user' : 'assistant',
            content,
            filePaths: extracted,
          });
        }
      }

      if (events.length > 0) {
        const stat = fs.statSync(file);
        sessions.push({
          id: sessionId,
          source: 'claude-code',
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
