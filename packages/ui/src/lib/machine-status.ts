/**
 * Fachada de estados de máquina sobre el catálogo único (`./status/`).
 * Conserva `classifyMachineFailure` y `machineFailureView` mientras migran sus consumidores.
 */
import { word } from "../words.ts";
import {
  classifyMachineFailure,
  extractMachineErrorCode,
  type FormattedMachineFailure,
  isMachineTransportError,
  type MachineFailureAction,
  type MachineFailureContext,
  type MachineFailureTone,
  type MachineFailureView,
  type MachineLifecycleKind,
} from "./machine-status-core.ts";

export * from "./status/index.ts";
export {
  classifyMachineFailure,
  extractMachineErrorCode,
  isMachineTransportError,
  type FormattedMachineFailure,
  type MachineFailureAction,
  type MachineFailureContext,
  type MachineFailureTone,
  type MachineFailureView,
  type MachineLifecycleKind,
};

export function machineFailureView(
  error: unknown,
  lang: "es" | "en",
  ctx: MachineFailureContext = {},
): FormattedMachineFailure | null {
  const view = classifyMachineFailure(error, ctx);
  if (!view) return null;
  const fallbackName = lang === "en" ? "your machine" : "tu máquina";
  const params = view.params
    ? { ...view.params, name: ctx.machineName?.trim() || fallbackName }
    : undefined;
  return {
    kind: view.kind,
    tone: view.tone,
    message: word(lang, view.messageKey, params),
    ...(view.action ? { action: view.action } : {}),
  };
}
