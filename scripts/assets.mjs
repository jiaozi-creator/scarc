import { copyFileSync, mkdirSync, readdirSync } from 'node:fs';
const dest = 'dist/packages/ui/public';
mkdirSync(dest, { recursive: true });
for (const file of readdirSync('packages/ui/public')) {
  copyFileSync('packages/ui/public/' + file, dest + '/' + file);
}

mkdirSync('dist/examples/agent', { recursive: true });
for (const file of ['task.json', 'defaults.cjs', 'accept.cjs']) {
  copyFileSync('examples/agent/' + file, 'dist/examples/agent/' + file);
}
