/** APIs nativas de escritorio fuera del arranque web (solo cargadas en Desk o bajo demanda). */
export { getVersion } from "@tauri-apps/api/app";
export { join, tempDir } from "@tauri-apps/api/path";
export { getCurrentWebview } from "@tauri-apps/api/webview";
export { getCurrentWindow } from "@tauri-apps/api/window";
