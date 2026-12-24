import { isProjectFile } from '../../core/src/index.js';

const HARNESS_ERROR_PATTERNS: RegExp[] = [
  /<tool_use_error>\s*InputValidationError:/i,
  /was called with input that could not be parsed/i,
  /invalid tool call|schema validation failed/i,
  /malformed json in tool arguments/i,
  /"content"\s*:\s*"\{\\n\s*\\"tool\\"/i,
  /File does not exist\.\s*Note:\s*your current working directory/i,
];

export function isNoiseError(content: string): boolean {
  return HARNESS_ERROR_PATTERNS.some((re) => re.test(content));
}

/**
 * Strip Codex clipboard headers, inline <image ...> tags, and slash-command diagnostics
 * so correction regexes only inspect the developer's actual intent.
 */
export function extractUserIntentText(raw: string): string {
  const trimmed = raw
    .replace(/<image\b[^>]*>/gi, ' ')
    .trim();
  if (!trimmed) return '';
  if (/^Help me fix the issues reported by \/doctor\b/i.test(trimmed)) return '';
  if (/^<command-(?:name|message|args)>/i.test(trimmed)) return '';
  if (/^\/(?:doctor|clear|compact|help|status|login|logout)\b/i.test(trimmed)) return '';

  const myReqMatch = trimmed.match(/##\s*My request(?: for Codex)?\s*:\s*([\s\S]*)/i);
  if (myReqMatch) return myReqMatch[1].trim();

  if (/^# Files mentioned by the user:/i.test(trimmed)) {
    const bodyLines = trimmed.split(/\r?\n/).filter(
      (line) =>
        !/^#+\s*Files mentioned by the user:/i.test(line) &&
        !/^##\s*codex-clipboard-/i.test(line) &&
        !/^##\s+[\w./\\-]+$/.test(line) &&
        line.trim().length > 0,
    );
    return bodyLines.join('\n').trim();
  }

  return trimmed;
}

/**
 * Skip hollow first lines like "Exit code 1" and locate the real error line or command.
 */
export function pickSummaryHint(content: string, lastCommand?: string): string {
  const lines = content
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const meaningful =
    lines.find((l) => !/^(?:process exited with |exit code[:\s]+-?\d+|[=-]{3,})$/i.test(l)) ??
    lines.find((l) => /(?:error|exception|failed|cannot|not found|traceback|assert)/i.test(l));

  if (meaningful) return meaningful.slice(0, 160);
  if (lastCommand) {
    return `Command failed (${lines[0] ?? 'non-zero exit'}): ${lastCommand}`.slice(0, 160);
  }
  return (lines[0] ?? 'Command error').slice(0, 160);
}

export function filterProjectFiles(files: string[]): {
  projectFiles: string[];
  droppedCount: number;
} {
  const projectFiles: string[] = [];
  let droppedCount = 0;
  for (const f of files) {
    if (isProjectFile(f)) {
      projectFiles.push(f);
    } else {
      droppedCount += 1;
    }
  }
  return { projectFiles, droppedCount };
}
