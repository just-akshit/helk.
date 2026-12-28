/// <reference types="vite/client" />

// Only non-secret, public build-time config belongs in VITE_* vars.
// Never put bearer tokens or E2E encryption passphrases here — Vite inlines them into dist/.
interface ImportMetaEnv {
  readonly VITE_SYNC_URL?: string;
  readonly VITE_APP_TARGET?: 'web' | 'tauri' | 'ios';
  readonly TAURI_ENV_PLATFORM?: string;
  readonly TAURI_ENV_DEBUG?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
