import type {
  CuaPlatformReadiness,
  CuaPolicyView,
  MachinePolicy,
} from "../../../../engine-client/src/computerUse.ts";
import type { ComputerUseStore } from "../../../../session/src/computer-use.ts";

/** Puerto de Control de Pantalla inyectado desde el shell hacia Configuración (R3). */
export type ComputerUseDeAjustes = {
  store: () => ComputerUseStore;
};

const INTERNAL_BINARY_PATTERN = /[\/\\]|\.(?:exe|bin|dylib|so|sh|py|command)$/i;

/** Detecta rutas internas/relativas o binarios para guiar hacia `CFBundleIdentifier` o nombre `.app`. */
export function looksLikeInternalBinaryPath(raw: string): boolean {
  return INTERNAL_BINARY_PATTERN.test(raw.trim());
}

/**
 * Calcula la política al cambiar «Solo observar» sin sobrescribir `blocked_apps`
 * ni `allowed_apps` si `policyView` aún no se ha cargado.
 */
export function applyObserveOnlyToggle(
  policyView: CuaPolicyView | null,
  observeOnly: boolean,
): MachinePolicy | null {
  if (!policyView) return null;
  return {
    ...policyView.policy,
    allow_act: !observeOnly,
    default_mode: observeOnly ? "observe" : "act",
  };
}

export function resolvePermissionCheck(
  direct: boolean | undefined,
  checks: readonly { id: string; status: string }[] | undefined,
  id: string,
): boolean | null {
  if (typeof direct === "boolean") return direct;
  const found = checks?.find((item) => item.id === id);
  if (!found) return null;
  return found.status === "pass";
}

export type MissingMacPermissions = {
  screenRecording: boolean | null;
  accessibility: boolean | null;
  screenRecordingMissing: boolean;
  accessibilityMissing: boolean;
  anyMissing: boolean;
};

/**
 * Determina si en la vista principal de General debe mostrarse el aviso de permisos
 * de macOS. Cuando está desactivado o ambos permisos están concedidos, no estorba.
 */
export function missingMacPermissions(
  enabledOnMachine: boolean,
  readiness: CuaPlatformReadiness | null,
): MissingMacPermissions {
  if (!enabledOnMachine || !readiness) {
    return {
      screenRecording: null,
      accessibility: null,
      screenRecordingMissing: false,
      accessibilityMissing: false,
      anyMissing: false,
    };
  }
  const screenRecording = resolvePermissionCheck(
    readiness.screen_recording,
    readiness.checks,
    "screen_recording",
  );
  const accessibility = resolvePermissionCheck(
    readiness.accessibility,
    readiness.checks,
    "accessibility",
  );
  const isMac = readiness.platform === "macos";
  const screenRecordingMissing =
    screenRecording === false || (isMac && !readiness.ready && screenRecording !== true);
  const accessibilityMissing =
    accessibility === false || (isMac && !readiness.ready && accessibility !== true);
  return {
    screenRecording,
    accessibility,
    screenRecordingMissing,
    accessibilityMissing,
    anyMissing: screenRecordingMissing || accessibilityMissing,
  };
}
