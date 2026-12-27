import { cpSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

// Static folders and root files fetched at runtime by relative URL (PDF.js worker, textures, fonts, manifest).
const ITEMS = ['assets', 'fonts', 'icons', 'vendor', 'manifest.webmanifest', 'sw.js', '.nojekyll'];
const outDir = resolve('dist');

for (const item of ITEMS) {
  if (!existsSync(item)) continue;
  cpSync(item, resolve(outDir, item), { recursive: true });
}

console.log('Copied static runtime assets into dist/');
