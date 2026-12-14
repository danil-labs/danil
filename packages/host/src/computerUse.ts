import { invokeNative, nativeInternals } from "./native.ts";
import { capabilities } from "./platform.ts";

export type MacPrivacyPane = "screen_capture" | "accessibility";

export type KillSwitchStatus = {
  registered: boolean;
  shortcut: string;
  conflict: boolean;
  detail: string | null;
  supported: boolean;
};

export type KillSwitchFiredEvent = {
  shortcut: string;
  stopped: boolean;
  source?: string | null;
  error?: string | null;
};

const UNAVAILABLE_KILLSWITCH: KillSwitchStatus = {
  registered: false,
  shortcut: "",
  conflict: false,
  detail: null,
  supported: false,
};

export function hasNativeComputerUse(): boolean {
  const caps = capabilities();
  return Boolean(caps.nativeWindow && caps.computerUseNative !== false);
}

/** Decide en `host` (R5) si una tarea o borrador apunta al escritorio nativo. */
export function isNativeComputerUseTarget(options: {
  hasTask: boolean;
  remoteTask: boolean;
  draftMachine: string | null;
}): boolean {
  if (!hasNativeComputerUse()) return false;
  if (options.hasTask) return !options.remoteTask;
  return !options.draftMachine || options.draftMachine === "local";
}

function canInvokeDesktop(): boolean {
  return hasNativeComputerUse() && typeof window !== "undefined" && nativeInternals() !== null;
}

export async function openMacPrivacyPane(pane: MacPrivacyPane): Promise<boolean> {
  if (!canInvokeDesktop()) return false;
  await invokeNative("open_macos_privacy_pane", { pane });
  return true;
}

export async function killSwitchStatus(): Promise<KillSwitchStatus> {
  if (!canInvokeDesktop()) return UNAVAILABLE_KILLSWITCH;
  return invokeNative<KillSwitchStatus>("cua_killswitch_status");
}

export async function focusMainTask(taskId?: string | null): Promise<void> {
  if (!canInvokeDesktop()) return;
  await invokeNative("cua_focus_main", taskId ? { taskId } : {});
}

export async function triggerHudEmergencyStop(): Promise<void> {
  if (!canInvokeDesktop()) return;
  await invokeNative("cua_hud_stop");
}

export async function readHudSnapshot(): Promise<unknown | null> {
  if (!canInvokeDesktop()) return null;
  return invokeNative<unknown | null>("cua_hud_snapshot");
}
