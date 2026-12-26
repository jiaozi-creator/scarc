import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const distDir = path.join(root, 'dist');

fs.rmSync(distDir, { recursive: true, force: true });
fs.mkdirSync(distDir, { recursive: true });

await esbuild.build({
  entryPoints: [path.join(root, 'packages/cli/src/index.ts')],
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  outfile: path.join(distDir, 'cli.mjs'),
  external: ['typescript'],
  sourcemap: false,
  banner: {
    js: '// Bundled by esbuild for npx scarc distribution',
  },
});

const publicSrc = path.join(root, 'packages/ui/public');
const publicDest = path.join(distDir, 'public');
fs.cpSync(publicSrc, publicDest, { recursive: true });

console.log(`Built dist/cli.mjs and copied Studio UI assets to dist/public/`);
