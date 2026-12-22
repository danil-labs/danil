/**
 * Lo que el motor dice del agente en el navegador (si está conectado, quién maneja la pestaña) y la
 * aprobación pendiente de un dominio sensible. Sin esos campos (motor anterior) no se pinta nada.
 */
import { createSignal } from "solid-js";
import { browserDecideDomain } from "../../../../engine-client/src/index.ts";

type Control = (run: (sessionId: string) => Promise<unknown>, onFailure?: () => void) => void;

export function createBrowserAgent(control: Control) {
  const [agent, setAgent] = createSignal<{ connected: boolean; controller: "agent" | "person" }>({
    connected: false,
    controller: "person",
  });
  const [approvalDomain, setApprovalDomain] = createSignal<string | null>(null);

  const decideDomain = (allow: boolean) => {
    const domain = approvalDomain();
    if (!domain) return;
    setApprovalDomain(null);
    // Si la decisión no llegó al motor, el agente sigue esperando: la pregunta vuelve.
    control(
      (sessionId) => browserDecideDomain({ sessionId, domain, allow }),
      () => setApprovalDomain(domain),
    );
  };

  const resetAgent = () => {
    setAgent({ connected: false, controller: "person" });
    setApprovalDomain(null);
  };

  /** Lo que el motor dice del agente, venga en la sesión o en un evento. */
  const syncAgent = (from: {
    controller?: "agent" | "person";
    agent_connected?: boolean;
    pending_approval_domain?: string | null;
  }) => {
    if (from.agent_connected !== undefined) {
      setAgent({ connected: from.agent_connected, controller: from.controller ?? "person" });
    }
    // Una navegación que dejó plantada el agente puede pedir permiso cuando él ya se fue;
    // un motor sin ese campo no retiene nada, y ahí la pregunta se va con el agente.
    if (from.pending_approval_domain !== undefined) setApprovalDomain(from.pending_approval_domain);
    else if (from.agent_connected === false) setApprovalDomain(null);
  };

  /** El motor pide permiso para un dominio sensible (`approval_needed`). */
  const askApproval = (domain: string) => setApprovalDomain(domain);

  return { agent, approvalDomain, resetAgent, syncAgent, decideDomain, askApproval };
}
