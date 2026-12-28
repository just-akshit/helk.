import { defineConfig } from 'vite';
import { fileURLToPath, URL } from 'node:url';

export default defineConfig({
  base: './',
  // Only expose VITE_* vars to client bundles (never secrets/tokens/passphrases).
  envPrefix: 'VITE_',
  resolve: {
    alias: {
      three: fileURLToPath(new URL('./vendor/three/three.module.min.js', import.meta.url)),
    },
  },
  worker: {
    format: 'es',
  },
  server: {
    port: 5173,
    open: false,
  },
  build: {
    target: 'es2022',
    outDir: 'dist',
    emptyOutDir: true,
  },
});
