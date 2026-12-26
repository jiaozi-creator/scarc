import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { extractFilePathsFromText, type SessionRecord, type TraceEvent } from '../../core/src/index.js';

function defaultCursorDbCandidates(): string[] {
  const home = os.homedir();
  const candidates: string[] = [];
  if (process.platform === 'win32' && process.env.APPDATA) {
    candidates.push(path.join(process.env.APPDATA, 'Cursor', 'User', 'globalStorage', 'state.vscdb'));
  }
  candidates.push(
    path.join(home, 'Library', 'Application Support', 'Cursor', 'User', 'globalStorage', 'state.vscdb'),
    path.join(home, '.config', 'Cursor', 'User', 'globalStorage', 'state.vscdb'),
  );
  return candidates;
}

export function loadCursorSessions(customDb?: string): SessionRecord[] {
  const dbPath = customDb ?? defaultCursorDbCandidates().find((p) => fs.existsSync(p));
  if (!dbPath || !fs.existsSync(dbPath)) return [];

  const tmpCopy = path.join(os.tmpdir(), `scarc-cursor-${process.pid}-${Date.now()}.vscdb`);
  const sessions: SessionRecord[] = [];
  let db: DatabaseSync | null = null;

  try {
    fs.copyFileSync(dbPath, tmpCopy);
    db = new DatabaseSync(tmpCopy, { readOnly: true });

    const tables = (
      db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as Array<{ name: string }>
    ).map((r) => r.name);

    const bySession = new Map<string, TraceEvent[]>();

    if (tables.includes('cursorDiskKV')) {
      const rows = db
        .prepare("SELECT key, value FROM cursorDiskKV WHERE key LIKE 'bubbleId:%' OR key LIKE 'composerData:%' LIMIT 400")
        .all() as Array<{ key: string; value: string | Uint8Array | null }>;

      let idx = 0;
      for (const row of rows) {
        if (!row.value) continue;
        const rawStr = typeof row.value === 'string' ? row.value : Buffer.from(row.value).toString('utf8');
        let obj: Record<string, unknown>;
        try {
          obj = JSON.parse(rawStr) as Record<string, unknown>;
        } catch {
          continue;
        }
        const parts = row.key.split(':');
        const sid = parts[1] ?? 'cursor-default';
        const list = bySession.get(sid) ?? [];
        const ts = typeof obj.createdAt === 'string' ? obj.createdAt : new Date().toISOString();

        const text = typeof obj.text === 'string' ? obj.text : '';
        if (text.trim()) {
          const isUser = obj.type === 1 || obj.role === 'user';
          list.push({
            id: `${sid}_${idx++}`,
            source: 'cursor',
            sessionId: sid,
            timestamp: ts,
            kind: isUser ? 'user' : 'assistant',
            content: text,
            filePaths: extractFilePathsFromText(text).valid,
          });
        }

        const tfd = obj.toolFormerData as Record<string, unknown> | undefined;
        if (tfd && typeof tfd === 'object') {
          const toolName = String(tfd.name ?? 'cursor_tool');
          const rawArgs = String(tfd.rawArgs ?? '');
          const resultStr = String(tfd.result ?? '');
          const toolCallId = String(tfd.toolCallId ?? tfd.id ?? '') || undefined;
          let command: string | undefined;
          try {
            const args = JSON.parse(rawArgs);
            if (typeof args.command === 'string') command = args.command;
          } catch { /* Some historical entries are plain text. */ }
          if (rawArgs) {
            list.push({
              id: `${sid}_${idx++}`,
              source: 'cursor',
              sessionId: sid,
              timestamp: ts,
              kind: 'tool_call', toolCallId, command,
              toolName,
              content: rawArgs.slice(0, 600),
              filePaths: extractFilePathsFromText(rawArgs).valid,
            });
          }
          if (resultStr) {
            const hasErr = /(?:^|\n)\s*(?:error:|typeerror:|referenceerror:|syntaxerror:|traceback \(most recent|command failed|exit code[:\s]+[1-9]|ERR_[A-Z_]+|TS\d{4}:)/i.test(resultStr);
            list.push({
              id: `${sid}_${idx++}`,
              source: 'cursor',
              sessionId: sid,
              timestamp: ts,
              kind: 'tool_result', toolCallId,
              toolName,
              content: resultStr,
              isError: hasErr,
              exitCode: hasErr ? 1 : 0,
              filePaths: extractFilePathsFromText(resultStr).valid,
            });
          }
        }

        bySession.set(sid, list);
      }
    } else if (tables.includes('ItemTable')) {
      const rows = db
        .prepare("SELECT key, value FROM ItemTable WHERE key LIKE '%chat%' OR key LIKE '%composer%' LIMIT 60")
        .all() as Array<{ key: string; value: string | Uint8Array | null }>;
      for (const row of rows) {
        if (!row.value) continue;
        const rawStr = typeof row.value === 'string' ? row.value : Buffer.from(row.value).toString('utf8');
        if (rawStr.length < 20) continue;
        const sid = row.key.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 48);
        bySession.set(sid, [
          {
            id: `${sid}_0`,
            source: 'cursor',
            sessionId: sid,
            timestamp: new Date().toISOString(),
            kind: 'user',
            content: rawStr.slice(0, 2000),
            filePaths: extractFilePathsFromText(rawStr).valid,
          },
        ]);
      }
    }

    for (const [sid, events] of bySession.entries()) {
      if (events.length > 0) {
        sessions.push({
          id: sid,
          source: 'cursor',
          sourceFile: dbPath,
          updatedAt: new Date().toISOString(),
          events,
        });
      }
    }
  } catch {
    // ignore locked or corrupt db
  } finally {
    try {
      db?.close();
    } catch {
      // ignore
    }
    try {
      if (fs.existsSync(tmpCopy)) fs.unlinkSync(tmpCopy);
    } catch {
      // ignore
    }
  }

  return sessions;
}
