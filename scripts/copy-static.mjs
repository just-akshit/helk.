import { cpSync, existsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Static folders and root files fetched at runtime by relative URL (PDF.js worker, textures, fonts, manifest).
// Note: Vite already bundles assets/catalogue/*.txt into dist/assets/, so we exclude it from the copy.
// Folio's root sw.js precaches unbuilt ./js/*.js paths, so we emit a minimal dist/sw.js instead of copying it.
const ITEMS = ['assets', 'fonts', 'icons', 'vendor', 'manifest.webmanifest', '.nojekyll'];
const outDir = resolve('dist');

const catalogueDir = resolve('assets', 'catalogue');

for (const item of ITEMS) {
  if (!existsSync(item)) continue;
  cpSync(item, resolve(outDir, item), {
    recursive: true,
    filter: (src) => {
      const abs = resolve(src);
      return abs !== catalogueDir && !abs.startsWith(`${catalogueDir}/`);
    },
  });
}

// Minimal runtime-caching SW for the built dist/ bundle (avoids broken precache lists of unbuilt ./js/* paths).
const sw = `const CACHE = 'helk-v1';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith(
    caches.match(req, { ignoreSearch: true }).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok && res.type === 'basic') {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy));
      }
      return res;
    }).catch(() => (req.mode === 'navigate' ? caches.match('./') : Response.error()))),
  );
});
`;
writeFileSync(resolve(outDir, 'sw.js'), sw);

console.log('Copied static runtime assets into dist/ (skipped assets/catalogue) and generated dist/sw.js');
