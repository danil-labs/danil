import { createSignal } from "solid-js";
import { createMcpLoginWaits, mcpLoginFailure, type McpLoginEnded } from "../../../../engine-client/src/mcpLoginWaits.ts";
import { asFailure, type Failure } from "../../../../ui/src/lib/failure.ts";
import { t } from "../../../../ui/src/lib/i18n.ts";
import { mcpLogin } from "./engine-mcp.ts";
import { openExternal } from "./engine-open.ts";

/** Espeja `dialects::claude::mcp_sin_sesion`. */
type PendingServer = { name: string; source: string };
/** El evento `mcp_auth` de una tarea. */
type PendingSignIn = { provider: string; servers: PendingServer[] };

// Por sesión y fuera del componente: el evento llega al arrancar el turno,
// se esté mirando esa tarea o no. Una lista vacía quita la señal.
const [pendingBySession, setPendingBySession] = createSignal<Record<string, PendingSignIn>>({});
// La tarea a la vista: la fija `McpSignInNotice` desde App, y la lee el menú
// de Conexiones del riel, que no sabe de sesiones.
const [activeSession, setActiveSession] = createSignal<string | null>(null);
type Attempt = { session: string; server: string; state: "waiting" | Failure };
const [attempts, setAttempts] = createSignal<Attempt[]>([]);
// `mcp-login` trae la página sin decir de quién es: es del último que la pidió.
const [loginPage, setLoginPage] = createSignal<{ server: string; url: string | null } | null>(null);

export { setActiveSession as setMcpSignInSession };
export const noteMcpLoginUrl = (url: string) => void setLoginPage((page) => page && { ...page, url });
export const mcpLoginUrl = (name: string) => (loginPage()?.server === name ? loginPage()!.url : null);

export function noteMcpSignIn(session: string, text: string) {
  let parsed: PendingSignIn;
  try {
    parsed = JSON.parse(text) as PendingSignIn;
  } catch {
    return;
  }
  setPendingBySession((all) => ({ ...all, [session]: parsed }));
}

const setAttempt = (session: string, server: string, state: Attempt["state"]) =>
  setAttempts((all) => [...all.filter((a) => a.session !== session || a.server !== server), { session, server, state }]);

// El servidor deja de faltar en todas las tareas de ese agente.
function forgetSignedIn(agent: string, server: string) {
  setPendingBySession((all) =>
    Object.fromEntries(
      Object.entries(all).map(([session, p]) => [
        session,
        p.provider === agent ? { ...p, servers: p.servers.filter((s) => s.name !== server) } : p,
      ]),
    ),
  );
}

const failureOf = (what: string) => asFailure({ what, detail: "" });

const closePage = (server: string) => setLoginPage((page) => (page?.server === server ? null : page));

/** El motivo llega a todas las tareas que esperaban ese servidor: comparten la espera. */
function failWaiting(server: string, failure: Failure) {
  setAttempts((all) => all.map((a) => (a.server === server && a.state === "waiting" ? { ...a, state: failure } : a)));
  closePage(server);
}

const waits = createMcpLoginWaits((server, outcome) => {
  if (outcome !== "ok") return failWaiting(server, failureOf(mcpLoginFailure(outcome, server)));
  setAttempts((all) => all.filter((a) => a.server !== server));
  closePage(server);
});

export function noteMcpLoginEnded(end: McpLoginEnded | undefined) {
  if (end?.ok) forgetSignedIn(end.provider, end.server);
  waits.ended(end);
}

const current = () => {
  const s = activeSession();
  return s ? pendingBySession()[s] : undefined;
};
const attemptOf = (name: string) => attempts().find((a) => a.session === activeSession() && a.server === name)?.state;

/** Los servidores de la tarea a la vista que piden sesión. */
export const mcpPendingSignIn = () => current()?.servers ?? [];
export const mcpSignInState = (name: string): "idle" | "waiting" | "retry" => {
  const attempt = attemptOf(name);
  return attempt === "waiting" ? "waiting" : attempt ? "retry" : "idle";
};
/** Por qué no se pudo, de cada servidor que la tarea a la vista sigue pidiendo. */
export const mcpSignInFailures = (): Failure[] =>
  mcpPendingSignIn().map((s) => attemptOf(s.name)).filter((a): a is Failure => !!a && a !== "waiting");

/**
 * El turno no es interactivo y el agente no puede abrir el OAuth; lo corre
 * `mcp_login` con el CLI y la cuenta de la tarea, sin que ningún token pase
 * por aquí. Todo intento acaba en sesión iniciada o en un motivo a la vista.
 */
export async function mcpSignIn(name: string) {
  const session = activeSession();
  if (!session || mcpSignInState(name) === "waiting") return;
  const agent = current()?.provider;
  if (!agent) return void setAttempt(session, name, failureOf(t("mcp.error.sign_in_no_agent", { service: name })));
  setLoginPage({ server: name, url: null });
  setAttempt(session, name, "waiting");
  const drop = waits.start(name);
  try {
    await mcpLogin({ provider: agent, id: name });
  } catch (e) {
    if (drop()) failWaiting(name, asFailure(e));
  }
}

/** La página de autorización que mandó el motor. Si abrirla falla, se dice. */
export async function openMcpLogin(name: string) {
  const target = mcpLoginUrl(name);
  if (!target) return;
  try {
    await openExternal({ target });
  } catch (e) {
    waits.abandon(name);
    failWaiting(name, asFailure(e));
  }
}
