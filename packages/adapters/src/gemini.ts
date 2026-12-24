import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { extractFilePathsFromText, type SessionRecord, type TraceEvent } from '../../core/src/index.js';

function walkJsonFiles(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkJsonFiles(full, out);
    } else if (entry.isFile() && entry.name.endsWith('.json')) {
      out.push(full);
    }
  }
  return out;
}

export function loadGeminiSessions(customDir?: string): SessionRecord[] {
  const dirs = customDir
    ? [customDir]
    : [path.join(os.homedir(), '.gemini', 'tmp'), path.join(os.homedir(), '.gemini', 'sessions')];

  const sessions: SessionRecord[] = [];
  for (const dir of dirs) {
    for (const file of walkJsonFiles(dir)) {
      if (!file.includes('chat') && !file.includes('session')) continue;
      try {
        const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
        const messages = Array.isArray(parsed.messages)
          ? parsed.messages
          : Array.isArray(parsed.history)
            ? parsed.history
            : [];
        if (messages.length === 0) continue;

        const sessionId = path.basename(file, '.json');
        const cwd = typeof parsed.cwd === 'string' ? parsed.cwd : undefined;
        const events: TraceEvent[] = [];
        let idx = 0;

        for (const m of messages) {
          if (!m || typeof m !== 'object') continue;
          const msg = m as Record<string, unknown>;
          const role = String(msg.type ?? msg.role ?? 'assistant');
          const content =
            typeof msg.content === 'string'
              ? msg.content
              : Array.isArray(msg.parts)
                ? msg.parts.map((p) => (p && typeof p === 'object' && 'text' in p ? String((p as { text?: unknown }).text ?? '') : '')).join('\n')
                : '';
          if (!content.trim()) continue;
          events.push({
            id: `${sessionId}_${idx++}`,
            source: 'gemini',
            sessionId,
            timestamp: typeof msg.timestamp === 'string' ? msg.timestamp : new Date().toISOString(),
            kind: role === 'user' ? 'user' : 'assistant',
            content,
            filePaths: extractFilePathsFromText(content).valid,
          });
        }

        if (events.length > 0) {
          const stat = fs.statSync(file);
          sessions.push({
            id: sessionId,
            source: 'gemini',
            cwd,
            sourceFile: file,
            updatedAt: stat.mtime.toISOString(),
            events,
          });
        }
      } catch {
        // skip non-session json
      }
    }
  }
  return sessions;
}
