import { capabilities } from "../../../host/src/platform.ts";
import { isMac } from "../../../host/src/window.ts";

const ATAJOS = {
  findInTask: { mac: "⌘F", windows: "Ctrl+F", ariaMac: "Meta+F", ariaWindows: "Control+F" },
  search: { mac: "⌘K", windows: "Ctrl+K", ariaMac: "Meta+K", ariaWindows: "Control+K" },
  sidebar: { mac: "⌘B", windows: "Ctrl+B", ariaMac: "Meta+B", ariaWindows: "Control+B" },
  workTree: { mac: "⌘⌥B", windows: "Ctrl+Alt+B", ariaMac: "Meta+Alt+B", ariaWindows: "Control+Alt+B" },
  // Las pestañas del panel derecho de la tarea (`taskTools.ts`).
  panelSubtasks: { mac: "⌘⌥S", windows: "Ctrl+Alt+S", ariaMac: "Meta+Alt+S", ariaWindows: "Control+Alt+S" },
  panelChanges: { mac: "⌘⌥R", windows: "Ctrl+Alt+R", ariaMac: "Meta+Alt+R", ariaWindows: "Control+Alt+R" },
  panelFiles: { mac: "⌘⌥P", windows: "Ctrl+Alt+P", ariaMac: "Meta+Alt+P", ariaWindows: "Control+Alt+P" },
  panelTerminal: { mac: "⌘⌥T", windows: "Ctrl+Alt+T", ariaMac: "Meta+Alt+T", ariaWindows: "Control+Alt+T" },
  panelBrowser: { mac: "⌘⌥N", windows: "Ctrl+Alt+N", ariaMac: "Meta+Alt+N", ariaWindows: "Control+Alt+N" },
  newTask: { mac: "⌘T", windows: "Ctrl+T", ariaMac: "Meta+T", ariaWindows: "Control+T" },
  // Solo rótulo: lo atiende el editor (`CodeEditor.tsx`, `Mod-s`).
  saveFile: { mac: "⌘S", windows: "Ctrl+S", ariaMac: "Meta+S", ariaWindows: "Control+S" },
  // Solo rótulos: los atiende la tarjeta de preguntas, no `accionDeAtajo`.
  advanceQuestion: { mac: "⌘↵", windows: "Ctrl+↵", ariaMac: "Meta+Enter", ariaWindows: "Control+Enter" },
  skipQuestion: { mac: "Esc", windows: "Esc", ariaMac: "Escape", ariaWindows: "Escape" },
  // Solo rótulo: lo atiende la caja (`Chat.tsx`), antes que detener el turno.
  closeSideQuestion: { mac: "Esc", windows: "Esc", ariaMac: "Escape", ariaWindows: "Escape" },
} as const;

const NEW_TASK_WEB = {
  mac: "⇧⌘O",
  windows: "Ctrl+Shift+O",
  ariaMac: "Meta+Shift+O",
  ariaWindows: "Control+Shift+O",
} as const;

const shortcutEntry = (accion: AccionDeAtajo) =>
  accion === "newTask" && !capabilities().nativeWindow ? NEW_TASK_WEB : ATAJOS[accion];

export type AccionDeAtajo = keyof typeof ATAJOS;
export const textoDeAtajo = (accion: AccionDeAtajo) =>
  shortcutEntry(accion)[isMac() ? "mac" : "windows"];
export const ariaDeAtajo = (accion: AccionDeAtajo) =>
  shortcutEntry(accion)[isMac() ? "ariaMac" : "ariaWindows"];

export function accionDeAtajo(e: KeyboardEvent): AccionDeAtajo | null {
  if (!(e.metaKey || e.ctrlKey) || e.defaultPrevented) return null;
  const tecla = e.key.toLowerCase();
  if (e.shiftKey) return !e.altKey && (tecla === "o" || e.code === "KeyO") ? "newTask" : null;
  // Option puede producir «∫» en macOS: con Alt se reconoce la tecla física.
  if (e.altKey) return atajoConAlt(e, tecla);
  if (tecla === "b") return "sidebar";
  if (tecla === "k") return "search";
  if (tecla === "t") return "newTask";
  return null;
}

const PANEL_POR_TECLA: Record<string, AccionDeAtajo> = {
  KeyS: "panelSubtasks",
  KeyR: "panelChanges",
  KeyP: "panelFiles",
  KeyT: "panelTerminal",
  KeyN: "panelBrowser",
};

function atajoConAlt(e: KeyboardEvent, tecla: string): AccionDeAtajo | null {
  if (tecla === "b" || e.code === "KeyB") return "workTree";
  // Ctrl+Alt es AltGr en muchos teclados de Windows y Linux: si la tecla escribe otra letra
  // (ś, ñ, €…) es texto, no un atajo. En macOS Option cambia la letra y manda la tecla física.
  if (!e.metaKey && e.key.length === 1 && !/^[a-z]$/i.test(e.key)) return null;
  return PANEL_POR_TECLA[e.code] ?? null;
}

/**
 * Una flecha con modificador es un atajo de la app, no navegación de lista.
 */
export const flechaDeLista = (e: KeyboardEvent) =>
  !e.metaKey && !e.ctrlKey && !e.altKey;
