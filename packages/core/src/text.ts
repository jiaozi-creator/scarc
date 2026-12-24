import crypto from 'node:crypto';

const ANSI_RE = /\x1b\[[0-9;]*m/g;

export const ansi = {
  bold: (s: string) => `\x1b[1m${s}\x1b[0m`,
  dim: (s: string) => `\x1b[2m${s}\x1b[0m`,
  red: (s: string) => `\x1b[31m${s}\x1b[0m`,
  green: (s: string) => `\x1b[32m${s}\x1b[0m`,
  yellow: (s: string) => `\x1b[33m${s}\x1b[0m`,
  blue: (s: string) => `\x1b[34m${s}\x1b[0m`,
  magenta: (s: string) => `\x1b[35m${s}\x1b[0m`,
  cyan: (s: string) => `\x1b[36m${s}\x1b[0m`,
};

export function stripAnsi(input: string): string {
  return input.replace(ANSI_RE, '');
}

function isFullWidthCodePoint(cp: number): boolean {
  return (
    cp >= 0x1100 &&
    (cp <= 0x115f ||
      cp === 0x2329 ||
      cp === 0x232a ||
      (cp >= 0x2e80 && cp <= 0x3247 && cp !== 0x303f) ||
      (cp >= 0x3250 && cp <= 0x4dbf) ||
      (cp >= 0x4e00 && cp <= 0xa4c6) ||
      (cp >= 0xa960 && cp <= 0xa97c) ||
      (cp >= 0xac00 && cp <= 0xd7a3) ||
      (cp >= 0xf900 && cp <= 0xfaff) ||
      (cp >= 0xfe10 && cp <= 0xfe19) ||
      (cp >= 0xfe30 && cp <= 0xfe6b) ||
      (cp >= 0xff01 && cp <= 0xff60) ||
      (cp >= 0xffe0 && cp <= 0xffe6) ||
      (cp >= 0x1f300 && cp <= 0x1f9ff))
  );
}

/**
 * ANSI-aware terminal display width supporting CJK double-width characters.
 */
export function displayWidth(input: string): number {
  const plain = stripAnsi(input);
  let width = 0;
  for (const ch of plain) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp === 0) continue;
    width += isFullWidthCodePoint(cp) ? 2 : 1;
  }
  return width;
}

export function truncateDisplay(input: string, maxWidth: number): string {
  if (displayWidth(input) <= maxWidth) return input;
  const plain = stripAnsi(input);
  const budget = Math.max(1, maxWidth - 1);
  let out = '';
  let w = 0;
  for (const ch of plain) {
    const cw = isFullWidthCodePoint(ch.codePointAt(0) ?? 0) ? 2 : 1;
    if (w + cw > budget) break;
    out += ch;
    w += cw;
  }
  return out + '…';
}

export function padEndDisplay(input: string, targetWidth: number): string {
  const w = displayWidth(input);
  if (w >= targetWidth) return input;
  return input + ' '.repeat(targetWidth - w);
}

export function wrapDisplay(input: string, maxWidth: number): string[] {
  const rawLines = input.split(/\r?\n/);
  const out: string[] = [];
  for (const line of rawLines) {
    if (displayWidth(line) <= maxWidth) {
      out.push(line);
      continue;
    }
    // Preserve ANSI cleanly when line fits; wrap plain text for overflowing lines
    const plain = stripAnsi(line);
    let current = '';
    let w = 0;
    for (const ch of plain) {
      const cw = isFullWidthCodePoint(ch.codePointAt(0) ?? 0) ? 2 : 1;
      if (w + cw > maxWidth) {
        out.push(current);
        current = ch;
        w = cw;
      } else {
        current += ch;
        w += cw;
      }
    }
    if (current) out.push(current);
  }
  return out;
}

/**
 * Render an aligned Unicode terminal box even with mixed CJK & ANSI color codes.
 */
export function renderBox(
  title: string,
  bodyLines: string[],
  width = 80,
  borderColor: (s: string) => string = ansi.yellow,
): string {
  const inner = Math.max(24, width - 4);
  const titleText = ` ${truncateDisplay(title, inner - 4)} `;
  const titleW = displayWidth(titleText);
  const rem = Math.max(0, inner + 2 - titleW);
  const top = borderColor(`┌─${titleText}${'─'.repeat(Math.max(0, rem - 1))}┐`);
  const bottom = borderColor(`└${'─'.repeat(inner + 2)}┘`);

  const rows: string[] = [top];
  for (const rawLine of bodyLines) {
    const wrapped = displayWidth(rawLine) <= inner ? [rawLine] : wrapDisplay(rawLine, inner);
    for (const seg of wrapped) {
      const padded = padEndDisplay(seg, inner);
      rows.push(`${borderColor('│')} ${padded} ${borderColor('│')}`);
    }
  }
  rows.push(bottom);
  return rows.join('\n');
}

export function slugify(text: string, maxLen = 56): string {
  const ascii = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-');
  if (ascii.length >= 3) return ascii.slice(0, maxLen).replace(/-+$/, '');
  const hash = crypto.createHash('sha1').update(text).digest('hex').slice(0, 8);
  return `skill-${hash}`;
}

export function hashNormalizedText(text: string): string {
  const normalized = text.replace(/\r\n/g, '\n').replace(/\s+/g, ' ').trim();
  return crypto.createHash('sha256').update(normalized).digest('hex').slice(0, 16);
}
