/**
 * El único lugar del front donde vive el nombre anterior del producto (`terminus`).
 *
 * Los clientes leen el nombre nuevo (`danil`) y, hasta la ventana de retiro, aceptan también el anterior:
 * enlaces a tareas, la directiva de visualizaciones del chat y las variables de compilación. Siguen emitiendo
 * lo actual hasta Ola B/C. Pasado `RETIRE_AFTER`, la prueba de vigencia (`legacy-compat.test.ts`) falla y
 * obliga a borrar estos lectores.
 *
 * El guarda `apps/desktop/scripts/guards/no-terminus-literal.mjs` cuenta el literal fuera de este archivo y
 * solo deja que baje. Lo que ya está en la lista de identificadores conservados de `AGENTS.md`
 * (`ai.danil.terminus`, `@danil/{attention,carry,chat,computers,design,fleet,protocol,tasks}`, encabezados `x-terminus-*`…) no se mueve aquí: lo cambia su propia transición.
 *
 * Decisión: danil-workspace `docs/decisions/2026-12-07-excepcion-migracion-identificador-desktop.md`.
 * Sin dependencias: Node, Expo, Vite y el escritorio lo importan igual.
 */

/** El nombre anterior, en minúsculas. */
export const LEGACY_NAME = "terminus";

/** Corte de Ola B (tentativo: se confirma en la decisión al cerrar Ola B; si se mueve, se mueven los dos). */
export const OLA_B_CUTOVER = "2027-01-15";
/** Días de convivencia tras el corte de Ola B. */
export const RETIRE_WINDOW_DAYS = 90;
/** Último día en que los lectores aceptan el nombre anterior: `OLA_B_CUTOVER` + 90 días (tentativo). */
export const RETIRE_AFTER = "2027-04-15";

/** Si los lectores del nombre anterior siguen vigentes en `now`. */
export function legacyCompatActive(now: Date = new Date()): boolean {
  return now.getTime() <= Date.parse(`${RETIRE_AFTER}T23:59:59.999Z`);
}

// --- Enlaces a tareas -------------------------------------------------------------------------------------

/** El esquema que se emite hoy en los enlaces a tareas (`terminus://task?…`) y que se lee hasta el retiro. */
export const LEGACY_TASK_LINK_SCHEME = LEGACY_NAME;
/** El esquema nuevo, que ya se lee (`danil://task?…`). */
export const TASK_LINK_SCHEME = "danil";
/** Los esquemas que se leen en un enlace a tarea, el nuevo primero. */
export const TASK_LINK_SCHEMES: readonly string[] = [TASK_LINK_SCHEME, LEGACY_TASK_LINK_SCHEME];

// --- Directiva de visualizaciones del chat ----------------------------------------------------------------

/** La directiva que escriben hoy los agentes (`::terminus-visual{…}`). */
export const LEGACY_VISUAL_DIRECTIVE = `::${LEGACY_NAME}-visual`;
/** La directiva nueva, que ya se lee (`::danil-visual{…}`). */
export const VISUAL_DIRECTIVE_PREFIX = "::danil-visual";
/** Los prefijos que se leen como directiva, el nuevo primero. */
export const VISUAL_DIRECTIVE_PREFIXES: readonly string[] = [VISUAL_DIRECTIVE_PREFIX, LEGACY_VISUAL_DIRECTIVE];
/** El nombre de la directiva, para armar expresiones: `danil|terminus`. */
export const VISUAL_DIRECTIVE_NAMES = `(?:danil|${LEGACY_NAME})-visual`;

// --- Variables de compilación -----------------------------------------------------------------------------

/** Prefijos nuevos → anteriores: los de compilación y los públicos de Expo. */
const ENV_PREFIXES: readonly (readonly [string, string])[] = [
  ["EXPO_PUBLIC_DANIL_", `EXPO_PUBLIC_${LEGACY_NAME.toUpperCase()}_`],
  ["DANIL_", `${LEGACY_NAME.toUpperCase()}_`],
];

/** La variable anterior de una nueva (`DANIL_WEB_BASE` → `TERMINUS_WEB_BASE`), o `null` si no tiene prefijo nuevo. */
export function legacyEnvName(name: string): string | null {
  for (const [current, legacy] of ENV_PREFIXES) if (name.startsWith(current)) return legacy + name.slice(current.length);
  return null;
}

/** La base con que se sirve la web cuando la compilación no dice otra: las rutas `/terminus` se conservan. */
export const DEFAULT_WEB_BASE = `/${LEGACY_NAME}/`;
