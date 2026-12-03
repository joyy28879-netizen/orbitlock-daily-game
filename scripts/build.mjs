/**
 * Build script for OrbitLock Daily (Reddit Devvit Web bundle):
 * 1. Syncs `lib/game-engine.mjs` -> `public/lib/game-engine.mjs` so `public/` is 100% self-contained.
 * 2. Bundles `src/server/devvit-entry.mjs` -> `dist/server/index.cjs` via esbuild (CommonJS, node22).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const srcEngine = path.join(ROOT, 'lib', 'game-engine.mjs');
const destEngineDir = path.join(ROOT, 'public', 'lib');
const destEngine = path.join(destEngineDir, 'game-engine.mjs');

fs.mkdirSync(destEngineDir, { recursive: true });
fs.copyFileSync(srcEngine, destEngine);

const distServerDir = path.join(ROOT, 'dist', 'server');
const outFile = path.join(distServerDir, 'index.cjs');
fs.rmSync(distServerDir, { recursive: true, force: true });
fs.mkdirSync(distServerDir, { recursive: true });

await esbuild.build({
  entryPoints: [path.join(ROOT, 'src', 'server', 'devvit-entry.mjs')],
  bundle: true,
  minify: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  outfile: outFile,
  logLevel: 'info',
});

const stat = fs.statSync(outFile);
console.log(
  `Built Devvit Web bundle: public/lib/game-engine.mjs + dist/server/index.cjs (${(
    stat.size / 1024
  ).toFixed(1)} KB)`
);
