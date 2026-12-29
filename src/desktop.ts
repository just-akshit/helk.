// Minimal frontend bridge for the Tauri v2 desktop shell (Slice 5A).
// Loaded dynamically only when running inside Tauri (__TAURI_INTERNALS__ present),
// so browser/PWA builds incur zero desktop-specific runtime behavior or network calls.

export interface DesktopHost {
  __TAURI_INTERNALS__?: unknown;
}

export function isTauriRuntime(host: DesktopHost = window as unknown as DesktopHost): boolean {
  return Boolean(host && host.__TAURI_INTERNALS__);
}

export function initDesktop(): void {
  if (!isTauriRuntime()) return;
  document.documentElement.dataset.desktop = 'tauri';
}
