/**
 * El disco de una máquina visto desde el motor: cuánto le queda a la persona
 * (`storage_status`, plan «disco lleno» E2.4) y el fallo `disk_full` (E2.1).
 *
 * Sin imports a propósito: lo cargan la ventana, la web, `node --test` y el
 * teléfono (`@terminus/design`). Todo es opcional y tolerante: un motor anterior
 * no manda el campo, un nivel desconocido no se pinta y faltar una cifra solo
 * quita las cifras del aviso. Desk no se recompila por un cambio del servidor.
 */

export const STORAGE_LEVELS = ["ok", "warn", "critical", "full"] as const;
export type StorageLevel = (typeof STORAGE_LEVELS)[number];

/** Lo que dijo el motor, ya leído. `null` es «no lo dijo» o «no se entiende». */
export type StorageAlert = {
  level: StorageLevel;
  usedBytes: number | null;
  quotaBytes: number | null;
  /** `quota` (lo publica el host, E0) o `statvfs` (lo midió el motor); cualquier otro texto se conserva. */
  source: string | null;
};

/**
 * El código del cable y la clave con que lo manda el motor (`cli.error.disk_full`,
 * en `cli.json`, que se carga aparte). Lo que se pinta usa `STORAGE_NOTICE_KEYS.full`,
 * la misma frase en `shell.json`, que está desde el primer pintado.
 */
export const DISK_FULL = "disk_full";
export const DISK_FULL_KEY = "cli.error.disk_full";

/** Las claves del aviso, iguales en la ventana, la web y el teléfono (`WORDS`). */
export const STORAGE_NOTICE_KEYS = {
  warn: "shell.machines.storage.warn",
  warnPlain: "shell.machines.storage.warn_plain",
  critical: "shell.machines.storage.critical",
  criticalPlain: "shell.machines.storage.critical_plain",
  full: "shell.machines.storage.full",
} as const;

const RANK: Record<StorageLevel, number> = { ok: 0, warn: 1, critical: 2, full: 3 };
const known = (l: unknown): l is StorageLevel => typeof l === "string" && (STORAGE_LEVELS as readonly string[]).includes(l);
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const bytes = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);

/** Un objeto `{ level, used_bytes?, quota_bytes?, source? }`; cualquier otra forma es `null`. */
export function parseStorageAlert(raw: unknown): StorageAlert | null {
  if (!record(raw) || !known(raw.level)) return null;
  const quota = bytes(raw.quota_bytes);
  return {
    level: raw.level,
    usedBytes: bytes(raw.used_bytes),
    quotaBytes: quota ? quota : null,
    source: typeof raw.source === "string" ? raw.source : null,
  };
}

/**
 * Los discos de `machine_resources.storage`. Es una lista desde siempre y la
 * ventana instalada la recorre: si un motor mandara ahí otra forma, se lee como
 * «sin discos» en lugar de romper el panel.
 */
export const disksOf = <T>(storage: readonly T[] | null | undefined): readonly T[] => (Array.isArray(storage) ? storage : []);

/**
 * El nivel que trae una respuesta del motor: solo `storage_status`, el mismo en
 * `machine_resources` (de `list_workspaces`) y en `status` (plan #480). Nada más
 * cuenta: ni `storage`, que es la lista de discos, ni otras formas.
 */
export function storageAlertOf(answer: unknown): StorageAlert | null {
  return record(answer) ? parseStorageAlert(answer.storage_status) : null;
}

/** Si dos lecturas dicen lo mismo: así un almacén no avisa de un cambio que no hubo. */
export function sameStorageAlert(a: StorageAlert | null | undefined, b: StorageAlert | null | undefined): boolean {
  if (!a || !b) return !a && !b;
  return a.level === b.level && a.usedBytes === b.usedBytes && a.quotaBytes === b.quotaBytes && a.source === b.source;
}

/**
 * Los niveles por máquina con la lectura nueva de una: el mismo objeto si nada
 * cambió, sin la entrada si la respuesta no trae nivel (apagada, motor anterior).
 * Lo comparten el almacén de la ventana y el del teléfono.
 */
export function withStorageAlert(prev: Readonly<Record<string, StorageAlert>>, machine: string, answer: unknown): Readonly<Record<string, StorageAlert>> {
  const alert = storageAlertOf(answer);
  if (sameStorageAlert(prev[machine], alert)) return prev;
  const { [machine]: _gone, ...rest } = prev;
  return alert ? { ...rest, [machine]: alert } : rest;
}

/**
 * Los avisos `warn` cerrados (`máquina → nivel`) que siguen valiendo: uno se
 * olvida en cuanto su máquina cambia de nivel, así que vuelve si regresa a `warn`.
 * El mismo objeto si nada cambió.
 */
export function keepDismissed(closed: Readonly<Record<string, StorageLevel>>, alerts: Readonly<Record<string, StorageAlert | undefined>>): Readonly<Record<string, StorageLevel>> {
  const kept = Object.entries(closed).filter(([machine, level]) => alerts[machine]?.level === level);
  return kept.length === Object.keys(closed).length ? closed : Object.fromEntries(kept);
}

/** La máquina con el peor nivel que no es `ok`; `null` si todas están bien o no dicen. */
export function worstStorage<T extends { alert: StorageAlert | null | undefined }>(entries: readonly T[]): T | null {
  let found: T | null = null;
  for (const e of entries) {
    if (!e.alert || e.alert.level === "ok") continue;
    if (!found || RANK[e.alert.level] > RANK[found.alert!.level]) found = e;
  }
  return found;
}

export type StorageNotice = {
  level: Exclude<StorageLevel, "ok">;
  /** La clave del catálogo; con `usage`, la que lleva `{used}` y `{quota}`. */
  key: string;
  usage: { used: number; quota: number } | null;
  /** Solo `warn` se cierra, hasta que la máquina cambie de nivel; `critical` y `full` se quedan. */
  dismissible: boolean;
  /** `full`: en la tarea, el texto va en lugar del indicador de trabajo. */
  replacesSpinner: boolean;
};

/** Qué aviso corresponde a un nivel; `ok`, ausente o desconocido no avisa. */
export function storageNotice(alert: StorageAlert | null | undefined): StorageNotice | null {
  if (!alert || !known(alert.level) || alert.level === "ok") return null;
  if (alert.level === "full") return { level: "full", key: STORAGE_NOTICE_KEYS.full, usage: null, dismissible: false, replacesSpinner: true };
  const usage = alert.usedBytes !== null && alert.quotaBytes !== null ? { used: alert.usedBytes, quota: alert.quotaBytes } : null;
  const warn = alert.level === "warn";
  const key = warn
    ? (usage ? STORAGE_NOTICE_KEYS.warn : STORAGE_NOTICE_KEYS.warnPlain)
    : (usage ? STORAGE_NOTICE_KEYS.critical : STORAGE_NOTICE_KEYS.criticalPlain);
  return { level: alert.level, key, usage, dismissible: warn, replacesSpinner: false };
}

const isCode = (v: unknown) => v === DISK_FULL || v === DISK_FULL_KEY;

/**
 * Si un fallo del motor es `disk_full`, venga como venga: el código o la clave
 * sola, `{ code }`, `{ message_key }`, el `Failure` (`what.clave`) o envuelto
 * por el proxy o el relay en `detail` (`operation_failed`, `command_failed`).
 * Los adjuntos conservan su propia clave (`disk_quota_exceeded`).
 */
export function isDiskFull(error: unknown): boolean {
  let level: unknown = error;
  for (let i = 0; i < 4 && level != null; i++) {
    if (isCode(level)) return true;
    if (typeof level !== "object") return false;
    const e = level as Record<string, unknown>;
    if (isCode(e.code) || isCode(e.message_key)) return true;
    if (isCode(e.what) || (record(e.what) && isCode(e.what.clave))) return true;
    level = e.detail;
  }
  return false;
}
