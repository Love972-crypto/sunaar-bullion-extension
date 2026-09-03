import { build } from 'esbuild';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const dist = resolve(root, 'dist');

await mkdir(dist, { recursive: true });

await Promise.all([
  build({
    entryPoints: [resolve(root, 'src/background/index.js')],
    outfile: resolve(dist, 'background.js'),
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: ['chrome120'],
    minify: true,
    legalComments: 'none',
  }),
  build({
    entryPoints: [resolve(root, 'src/content/index.js')],
    outfile: resolve(dist, 'content.js'),
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: ['chrome120'],
    minify: true,
    legalComments: 'none',
  }),
  build({
    entryPoints: [resolve(root, 'src/content/navigation-ready.js')],
    outfile: resolve(dist, 'navigation-ready.js'),
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: ['chrome120'],
    minify: true,
    legalComments: 'none',
  }),
  build({
    entryPoints: [resolve(root, 'src/content/arihant-success-probe.js')],
    outfile: resolve(dist, 'arihant-success-probe.js'),
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: ['chrome120'],
    minify: true,
    legalComments: 'none',
  }),
]);

console.log('Extension service worker, Arihant monitor, success probe and navigation probe bundled.');
