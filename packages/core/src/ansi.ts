const isColorEnabled = (): boolean =>
  process.env.NO_COLOR === undefined && process.stdout.isTTY !== false;

const wrap = (code: string, reset: string) => (text: string): string =>
  isColorEnabled() ? `\x1b[${code}m${text}\x1b[${reset}m` : text;

export const ansi = {
  bold: wrap('1', '22'),
  dim: wrap('2', '22'),
  red: wrap('31', '39'),
  green: wrap('32', '39'),
  yellow: wrap('33', '39'),
  blue: wrap('34', '39'),
  magenta: wrap('35', '39'),
  cyan: wrap('36', '39'),
  gray: wrap('90', '39'),
  bgRed: wrap('41', '49'),
  bgGreen: wrap('42', '49'),
  bgYellow: wrap('43', '49'),
};

export function renderBox(title: string, lines: string[], accent: (s: string) => string = ansi.cyan): string {
  const width = Math.min(
    96,
    Math.max(title.length + 6, ...lines.map((l) => stripAnsi(l).length + 4), 56),
  );
  const top = accent(`╭─ ${title} ${'─'.repeat(Math.max(1, width - stripAnsi(title).length - 5))}╮`);
  const bottom = accent(`╰${'─'.repeat(width - 2)}╯`);
  const body = lines.map((line) => {
    const cleanLen = stripAnsi(line).length;
    const pad = Math.max(0, width - 4 - cleanLen);
    return `${accent('│')} ${line}${' '.repeat(pad)} ${accent('│')}`;
  });
  return [top, ...body, bottom].join('\n');
}

export function stripAnsi(str: string): string {
  // eslint-disable-next-line no-control-regex
  return str.replace(/\x1b\[[0-9;]*m/g, '');
}
