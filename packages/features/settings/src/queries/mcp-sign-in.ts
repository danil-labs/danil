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
// La sesión queda en la cuenta, no en la tarea: por eso va por agente y servidor.
const [attempts, setAttempts] = createSignal<Record<string, "waiting" | Failure>>({});
const [loginUrl, setLoginUrl] = createSignal<string | null>(null);

export { setActiveSession as setMcpSignInSession, setLoginUrl as noteMcpLoginUrl };
export const mcpLoginUrl = loginUrl;

export function noteMcpSignIn(session: string, text: string) {
  let parsed: PendingSignIn;
  try {
    parsed = JSON.parse(text) as PendingSignIn;
  } catch {
    return;
  }
  setPendingBySession((all) => ({ ...all, [session]: parsed }));
}

const attemptKey = (agent: string, name: string) => JSON.stringify([agent, name]);

function setAttempt(agent: string, name: string, next: "waiting" | Failure | null) {
  setAttempts((all) => {
    const { [attemptKey(agent, name)]: _, ...rest } = all;
    return next ? { ...rest, [attemptKey(agent, name)]: next } : rest;
  });
  if (!Object.values(attempts()).includes("waiting")) setLoginUrl(null);
}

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

const waits = createMcpLoginWaits((agent, server, outcome) => {
  if (outcome === "ok") forgetSignedIn(agent, server);
  setAttempt(agent, server, outcome === "ok" ? null : failureOf(mcpLoginFailure(outcome, server)));
});
export const noteMcpLoginEnded = (end: McpLoginEnded | undefined) => waits.ended(end);

const current = () => {
  const s = activeSession();
  return s ? pendingBySession()[s] : undefined;
};
const attemptOf = (name: string) => attempts()[attemptKey(current()?.provider ?? "", name)];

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
  const agent = current()?.provider ?? "";
  if (mcpSignInState(name) === "waiting") return;
  if (!agent) return setAttempt(agent, name, failureOf(t("mcp.error.sign_in_no_agent", { service: name })));
  setLoginUrl(null);
  setAttempt(agent, name, "waiting");
  waits.start(agent, name);
  try {
    await mcpLogin({ provider: agent, id: name });
  } catch (e) {
    waits.drop(agent, name);
    setAttempt(agent, name, asFailure(e));
  }
}

/** La página de autorización que mandó el motor. Si no se abre, se dice. */
export async function openMcpLogin(name: string) {
  const agent = current()?.provider ?? "";
  const target = loginUrl();
  if (!target) return;
  try {
    await openExternal({ target });
  } catch (e) {
    waits.abandon(agent, name);
    setAttempt(agent, name, asFailure(e));
  }
}
