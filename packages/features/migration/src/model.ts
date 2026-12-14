import { unknownCommand } from "../../../ui/src/lib/errorCode.ts";

export type EngineIdentityMigrationState =
  | "Completed"
  | "Incomplete"
  | "Blocked"
  | "Failed"
  | "completed"
  | "incomplete"
  | "blocked"
  | "failed";

export type EngineIdentityMigrationProgress = {
  units_moved: number;
  paths_rewritten: number;
  worktrees_repaired: number;
  worktrees_total: number;
  claude_folders_renamed: number;
};

export type EngineIdentityMigrationStatus = {
  state: EngineIdentityMigrationState;
  source_id: string;
  target_id: string;
  source_root: string;
  target_root: string;
  machine_id: string | null;
  progress: EngineIdentityMigrationProgress;
  reauth_required: string[];
  tasks_ready: unknown[];
  unmigrated_sources: unknown[];
  worktrees: unknown[];
  problems: string[];
  error_code: string | null;
  error_message: string | null;
  requires_confirmation: boolean;
};

export type MigrationReconnectKind = "account" | "cli" | "mcp" | "integration" | "other";

export type MigrationReconnectItem = {
  id: string;
  label: string;
  kind?: MigrationReconnectKind;
};

export type MigrationProgress = {
  paso?: string;
  completados?: number;
  total?: number;
  porcentaje?: number;
};

/**
 * Unión discriminada exacta de la compuerta de migración en startup.
 * Impide representar estados ilegales (por ejemplo, avance sin migrar o causa sin fallo).
 */
export type MigrationState =
  | { estado: "nada-que-migrar" }
  | { estado: "detectando" }
  | { estado: "migrando"; avance: MigrationProgress }
  | { estado: "requiere-reautenticar"; reconectar: readonly MigrationReconnectItem[] }
  | { estado: "listo" }
  | { estado: "fallido"; causa: string };

const UNSUPPORTED_CODES = new Set([
  "unknown_command",
  "command_not_found",
  "method_not_found",
  "unsupported",
  "not_implemented",
]);

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function asFiniteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function normalizeKind(value: unknown): MigrationReconnectKind | undefined {
  if (value === "account" || value === "cli" || value === "mcp" || value === "integration" || value === "other") {
    return value;
  }
  return undefined;
}

function normalizeReconnectList(raw: unknown): MigrationReconnectItem[] {
  if (!Array.isArray(raw)) return [];
  const items: MigrationReconnectItem[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const entry = raw[i];
    if (typeof entry === "string" && entry.trim().length > 0) {
      const text = entry.trim();
      items.push({ id: text, label: text });
      continue;
    }
    const obj = asRecord(entry);
    if (!obj) continue;
    const label = asString(obj.label) ?? asString(obj.name) ?? asString(obj.id);
    if (!label) continue;
    const id = asString(obj.id) ?? `${label}-${i}`;
    items.push({ id, label, kind: normalizeKind(obj.kind) });
  }
  return items;
}

function normalizeProgress(raw: unknown): MigrationProgress {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return { porcentaje: Math.max(0, Math.min(100, Math.round(raw))) };
  }
  if (typeof raw === "string" && raw.trim().length > 0) {
    return { paso: raw.trim() };
  }
  const obj = asRecord(raw);
  if (!obj) return {};
  const paso = asString(obj.paso) ?? asString(obj.step) ?? asString(obj.message);
  const worktreesTotal = asFiniteNumber(obj.worktrees_total);
  const worktreesRepaired = asFiniteNumber(obj.worktrees_repaired);
  const unitsMoved = asFiniteNumber(obj.units_moved);
  const completados =
    asFiniteNumber(obj.completados) ??
    asFiniteNumber(obj.completed) ??
    asFiniteNumber(obj.done) ??
    (worktreesTotal !== undefined && worktreesTotal > 0 ? worktreesRepaired : unitsMoved);
  const total =
    asFiniteNumber(obj.total) ??
    (worktreesTotal !== undefined && worktreesTotal > 0 ? worktreesTotal : undefined);
  const rawPercent = asFiniteNumber(obj.porcentaje) ?? asFiniteNumber(obj.percent);
  const porcentaje = rawPercent !== undefined ? Math.max(0, Math.min(100, Math.round(rawPercent))) : undefined;
  return { paso, completados, total, porcentaje };
}

function extractStatusCause(obj: Record<string, unknown>, fallback: string): string {
  const message =
    asString(obj.error_message) ??
    asString(obj.causa) ??
    asString(obj.cause) ??
    asString(obj.reason) ??
    asString(obj.error);
  const code = asString(obj.error_code) ?? asString(obj.code);
  if (message && code && !message.includes(code)) return `${message} (${code})`;
  if (message) return message;
  if (code) return code;
  if (Array.isArray(obj.problems)) {
    const firstProblem = obj.problems.map(asString).find((item): item is string => Boolean(item));
    if (firstProblem) return firstProblem;
  }
  return fallback;
}

/** Calcula un porcentaje 0–100 cuando el motor entrega porcentaje o `completados / total`. */
export function formatProgressPercent(avance: MigrationProgress): number | null {
  if (avance.porcentaje !== undefined) return Math.max(0, Math.min(100, Math.round(avance.porcentaje)));
  if (avance.completados !== undefined && avance.total !== undefined && avance.total > 0) {
    return Math.max(0, Math.min(100, Math.round((avance.completados / avance.total) * 100)));
  }
  return null;
}

/**
 * Traduce la respuesta de `workspaces_startup` (campo `identity_migration`) o un
 * `IdentityMigrationStatus` directo a un miembro válido de `MigrationState`.
 */
export function normalizeMigrationPayload(raw: unknown): MigrationState {
  if (raw === null || raw === undefined) return { estado: "nada-que-migrar" };
  if (typeof raw === "string") return normalizeMigrationPayload({ estado: raw });
  const obj = asRecord(raw);
  if (!obj) return { estado: "nada-que-migrar" };

  if ("identity_migration" in obj) {
    return normalizeMigrationPayload(obj.identity_migration);
  }

  const tag = (asString(obj.estado) ?? asString(obj.state) ?? asString(obj.status) ?? "").toLowerCase();
  switch (tag) {
    case "":
    case "nada-que-migrar":
    case "nothing_to_migrate":
    case "none":
    case "not_needed":
    case "idle":
    case "skipped":
      return { estado: "nada-que-migrar" };
    case "detectando":
    case "detecting":
    case "checking":
    case "scanning":
      return { estado: "detectando" };
    case "incomplete":
      if (asString(obj.error_code) || asString(obj.error_message)) {
        return {
          estado: "fallido",
          causa: extractStatusCause(obj, "migration_incomplete"),
        };
      }
      return { estado: "migrando", avance: normalizeProgress(obj.progress ?? obj.avance ?? obj) };
    case "migrando":
    case "migrating":
    case "running":
    case "in_progress":
      return { estado: "migrando", avance: normalizeProgress(obj.progress ?? obj.avance ?? obj) };
    case "requiere-reautenticar":
    case "reauth_required":
    case "requires_reauth":
    case "needs_reauth":
      return {
        estado: "requiere-reautenticar",
        reconectar: normalizeReconnectList(obj.reauth_required ?? obj.reconectar ?? obj.reconnect ?? obj.items),
      };
    case "listo":
    case "ready":
    case "done":
    case "completed": {
      const reconectar = normalizeReconnectList(obj.reauth_required ?? obj.reconectar ?? obj.reconnect ?? obj.items);
      if (reconectar.length > 0) {
        return { estado: "requiere-reautenticar", reconectar };
      }
      if (obj.requires_confirmation === false) {
        return { estado: "nada-que-migrar" };
      }
      return { estado: "listo" };
    }
    case "blocked":
      return {
        estado: "fallido",
        causa: extractStatusCause(obj, "migration_blocked"),
      };
    case "fallido":
    case "failed":
    case "error":
      return {
        estado: "fallido",
        causa: extractStatusCause(obj, "migration_failed"),
      };
    default:
      return { estado: "fallido", causa: `unexpected_state:${tag}` };
  }
}

/**
 * Huella de una mudanza de identidad ya terminada (`listo` o
 * `requiere-reautenticar`): la misma mudanza vuelve en cada arranque mientras
 * el motor conserve su resultado, y la ventana la muestra una sola vez. Nunca
 * es `null` para lo terminado. `null` para lo que no terminó: eso se muestra siempre.
 */
export function migrationFingerprint(raw: unknown): string | null {
  const obj = typeof raw === "string" ? { estado: raw } : asRecord(raw);
  if (!obj) return null;
  if ("identity_migration" in obj) return migrationFingerprint(obj.identity_migration);
  const { estado } = normalizeMigrationPayload(obj);
  if (estado !== "listo" && estado !== "requiere-reautenticar") return null;
  const source = asString(obj.source_id);
  const target = asString(obj.target_id);
  const root = asString(obj.target_root);
  if (source && target && root) return `${source}>${target}@${root}`;
  // Respaldo sin raíz de destino: `machine_id` no entra porque cambia al iniciar sesión.
  return `${source ?? "?"}>${target ?? "?"}#${asString(obj.source_root) ?? "?"}`;
}

/** Un motor previo que todavía no expone el comando de migración degrada sin bloquear. */
export function isUnsupportedMigrationError(error: unknown): boolean {
  if (unknownCommand(error)) return true;
  if (typeof error === "string") {
    const lower = error.toLowerCase();
    return [...UNSUPPORTED_CODES].some((code) => lower.includes(code));
  }
  const obj = asRecord(error);
  if (obj) {
    const code = (asString(obj.code) ?? "").toLowerCase();
    if (UNSUPPORTED_CODES.has(code)) return true;
    const message = (asString(obj.message) ?? "").toLowerCase();
    if ([...UNSUPPORTED_CODES].some((item) => message.includes(item))) return true;
  }
  if (error instanceof Error) {
    const message = error.message.toLowerCase();
    return [...UNSUPPORTED_CODES].some((code) => message.includes(code));
  }
  return false;
}

/** Extrae una causa legible del error del motor sin perder el código cuando existe. */
export function migrationFailureCause(error: unknown): string {
  if (typeof error === "string" && error.trim().length > 0) return error.trim();
  const obj = asRecord(error);
  if (obj) {
    const detail = asString(obj.causa) ?? asString(obj.message) ?? asString(obj.detail);
    const code = asString(obj.code);
    if (detail && code && !detail.includes(code)) return `${detail} (${code})`;
    if (detail) return detail;
    if (code) return code;
  }
  if (error instanceof Error && error.message.trim().length > 0) return error.message.trim();
  return "migration_failed";
}
