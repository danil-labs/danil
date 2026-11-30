/**
 * La bienvenida de la primera vez: un recorrido corto que se ve **una sola vez
 * por persona**, no por organización ni por computadora. Lo guarda identity
 * (`welcome_seen_at` en `GET /v1/identity/me`, `POST /v1/identity/me/welcome`)
 * para que no se repita entre la web, `/m` y Desk.
 *
 * Regla 10: si `me` todavía no trae el campo o el POST responde 404/501, la
 * marca queda en este navegador (`danil.onboarding.welcome_seen:<persona>`) y
 * se vuelve a mandar en la próxima carga. Nunca bloquea la app.
 */
export const WELCOME_SEEN_KEY = "danil.onboarding.welcome_seen";

export const welcomeSeenKey = (person: string) => `${WELCOME_SEEN_KEY}:${person}`;

/** Los pasos del recorrido, en orden; cada uno es `onboarding.welcome.<paso>.title|body`. */
export const WELCOME_STEPS = ["workspaces", "agents", "channels", "tasks"] as const;
export type WelcomeStep = (typeof WELCOME_STEPS)[number];

/**
 * Lo que dijo el servidor: una fecha (ya la vio), `null` (no la ha visto) o
 * `undefined` (identity todavía no publica el campo: no se sabe).
 */
export type ServerSeen = string | null | undefined;

/** `welcome_seen_at` del cuerpo de `me`, solo si viene bien formado. */
export function serverSeen(body: unknown): ServerSeen {
  if (!body || typeof body !== "object" || !("welcome_seen_at" in body)) return undefined;
  const value = (body as { welcome_seen_at: unknown }).welcome_seen_at;
  if (value === null) return null;
  return typeof value === "string" && value ? value : undefined;
}

/** Se muestra si ni el servidor ni este navegador la tienen marcada. */
export const shouldShowWelcome = (server: ServerSeen, local: boolean) => typeof server !== "string" && !local;

/** Ya se vio aquí pero el servidor no lo sabe: se le vuelve a mandar. */
export const needsWelcomeSync = (server: ServerSeen, local: boolean) => local && typeof server !== "string";

export function localWelcomeSeen(store: Pick<Storage, "getItem"> | null, person: string): boolean {
  try {
    return !!store?.getItem(welcomeSeenKey(person));
  } catch {
    return false;
  }
}

export function rememberWelcomeSeen(store: Pick<Storage, "setItem"> | null, person: string, at: string) {
  try {
    store?.setItem(welcomeSeenKey(person), at);
  } catch {
    // Sin almacenamiento solo queda el servidor; si tampoco responde, puede volver a salir.
  }
}
