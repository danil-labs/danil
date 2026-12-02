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

/** La persona de la sesión y si hay que mostrarle la bienvenida; `null` si no se pudo leer (no se muestra). */
export async function readWelcome(): Promise<{ person: string; show: boolean } | null> {
  const reply = await fetchIdentityMe<unknown>().catch(() => null);
  const person = (reply?.body as { id?: unknown } | null)?.id;
  if (!reply || reply.status !== 200 || typeof person !== "string") return null;
  const server = serverSeen(reply.body);
  const local = localWelcomeSeen(storage(), person);
  // Lo que quedó solo en este navegador se sube ahora; si sigue sin ruta, se intenta en la próxima carga.
  if (needsWelcomeSync(server, local)) void postWelcomeSeen().catch(() => undefined);
  return { person, show: shouldShowWelcome(server, local) };
}

/** Marca la bienvenida como vista: primero aquí (para que no se repita) y después en identity. */
export async function markWelcomeSeen(person: string): Promise<void> {
  rememberWelcomeSeen(storage(), person, new Date().toISOString());
  await postWelcomeSeen().catch(() => undefined);
}

/** El plan y el rol visibles de la organización activa, para elegir pasos y textos; sin dato, `personal`. */
export async function readTourAudience(): Promise<TourAudience> {
  const access = await readPlanAccess(activeWorkspaceContext());
  return tourAudience(access, hasBusinessChannels(access));
}
