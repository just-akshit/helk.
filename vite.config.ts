import { defineConfig } from 'vite';
import { fileURLToPath, URL } from 'node:url';

const host = process.env.TAURI_DEV_HOST;

export default defineConfig({
  base: './',
  // Keep Rust/Tauri compiler output visible during dev.
  clearScreen: false,
  // Only expose VITE_* (and Tauri v2 build metadata) to client bundles — never secrets/tokens/passphrases.
  envPrefix: ['VITE_', 'TAURI_ENV_*'],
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
    strictPort: true,
    host: host || false,
    open: false,
  },
  build: {
    // Supported by desktop browsers, Tauri webviews, and iOS 16+ WKWebView.
    target: 'es2022',
    outDir: 'dist',
    emptyOutDir: true,
  },
});
