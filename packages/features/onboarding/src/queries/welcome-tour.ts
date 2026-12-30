/**
 * La bienvenida contra el servidor (identity): leer si la persona ya la vio y
 * marcarla. Lo puro está en `model/welcome-tour.ts`.
 */
import { fetchIdentityMe, postWelcomeSeen } from "../../../../platform-client/src/identity";
import { hasBusinessChannels, readPlanAccess } from "../../../../platform-client/src/organization-access";
import { activeWorkspaceContext } from "../../../../session/src/workspace-context";
import {
  localWelcomeSeen,
  needsWelcomeSync,
  rememberWelcomeSeen,
  serverSeen,
  shouldShowWelcome,
  type SessionPlan,
  tourAudience,
  type TourAudience,
} from "../model/welcome-tour";

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

type Welcome = { person: string; show: boolean };

/** La persona de la sesión y si hay que mostrarle la bienvenida; `null` si no se pudo leer (no se muestra). */
export async function readWelcome(): Promise<Welcome | null> {
  const reply = await fetchIdentityMe<unknown>().catch(() => null);
  const person = (reply?.body as { id?: unknown } | null)?.id;
  if (!reply || reply.status !== 200 || typeof person !== "string") return null;
  const server = serverSeen(reply.body);
  const local = localWelcomeSeen(storage(), person);
  // Lo que quedó solo en este navegador se sube ahora; si sigue sin ruta, se intenta en la próxima carga.
  if (needsWelcomeSync(server, local)) void postWelcomeSeen().catch(() => undefined);
  return { person, show: shouldShowWelcome(server, local) };
}

/**
 * Lo leído en esta sesión: el recorrido se remonta cuando oscila el workspace activo y cada montaje volvía a pedir
 * `identity/me`. Solo se guarda una lectura buena; un fallo se reintenta en el siguiente montaje.
 */
let known: Welcome | null = null;
let reading: Promise<Welcome | null> | null = null;

function welcomeOnce(read: () => Promise<Welcome | null>): Promise<Welcome | null> {
  if (known) return Promise.resolve(known);
  reading ??= read().then((welcome) => {
    known = welcome;
    return welcome;
  }).finally(() => { reading = null; });
  return reading;
}

/** Olvida lo leído (otra persona en la misma ventana, o una prueba). */
export function forgetWelcome() {
  known = null;
}

export type TourReaders = { welcome: () => Promise<Welcome | null>; audience: () => Promise<TourAudience> };

/**
 * A quién se le muestra el recorrido y con qué pasos. El plan (`GET /v1/billing/organization`) solo se pide si
 * hay que mostrarlo: a quien ya lo vio no se le gasta una lectura de treasury en cada arranque.
 */
export async function readTour(readers: TourReaders = { welcome: readWelcome, audience: () => readTourAudience() }): Promise<{ person: string; audience: TourAudience } | null> {
  const welcome = await welcomeOnce(readers.welcome);
  if (!welcome?.show) return null;
  return { person: welcome.person, audience: await readers.audience() };
}

/** Marca la bienvenida como vista: primero aquí (para que no se repita) y después en identity. */
export async function markWelcomeSeen(person: string): Promise<void> {
  rememberWelcomeSeen(storage(), person, new Date().toISOString());
  if (known?.person === person) known = { person, show: false };
  await postWelcomeSeen().catch(() => undefined);
}

/** El plan y el rol visibles de la organización activa, para elegir pasos y textos; si la lectura falla, lo que diga la sesión. */
export async function readTourAudience(session?: () => SessionPlan | null, read = readPlanAccess): Promise<TourAudience> {
  const access = await read(activeWorkspaceContext());
  return tourAudience(access, hasBusinessChannels(access), session?.() ?? null);
}
