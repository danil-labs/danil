import { createMcpLoginWaits, mcpLoginFailure, type McpLoginEnded } from "../../../../engine-client/src/mcpLoginWaits.ts";
import { t } from "../../../../ui/src/lib/i18n.ts";
import type { Integracion } from "../model/tool-cards.ts";
import type { EstadoDeIntegraciones } from "./integrations-state.ts";
import { connectKnownMcp, disconnectKnownMcp, mcpLogin } from "./tool-cards.ts";

type Estado = Pick<EstadoDeIntegraciones, "agenteDeSesion" | "conocido" | "guardado" | "integraciones" | "setErrores" | "setEstados">;

/** Las tarjetas que son un servidor MCP: conectar, iniciar sesión y decir por qué no se pudo. */
export function createMcpConnector(
  { agenteDeSesion, conocido, guardado, integraciones, setErrores, setEstados }: Estado,
  deps: { cerrada: () => boolean; cargar: () => Promise<void>; explicar: (e: unknown) => string },
) {
  /** Tarjeta → el agente con que se pidió. Quien ya no está aquí, se canceló. */
  const pedidas = new Map<string, string>();

  const esperas = createMcpLoginWaits((_agente, id, final) => {
    if (!pedidas.delete(id) || deps.cerrada()) return;
    if (final !== "ok") setErrores(id, mcpLoginFailure(final, integraciones().find((i) => i.id === id)?.nombre ?? id));
    setEstados(id, { k: "libre" });
  });

  async function conectar(i: Integracion) {
    const c = conocido(i);
    if (!c) return void setErrores(i.id, t("onboarding.tools.unavailable"));
    const agente = agenteDeSesion()?.id ?? "";
    pedidas.set(i.id, agente);
    setEstados(i.id, { k: "conectando" });
    try {
      await connectKnownMcp(i.id);
      if (!pedidas.has(i.id)) return;
      // Lo autoriza el motor para todos los agentes; `provider` solo dice quién lo pidió.
      if (c.pide_sesion) {
        esperas.start(agente, i.id);
        await mcpLogin(agente, i.id);
        return;
      }
    } catch (e) {
      esperas.drop(agente, i.id);
      if (!pedidas.delete(i.id)) return;
      setErrores(i.id, deps.explicar(e));
      setEstados(i.id, { k: "libre" });
      return;
    }
    pedidas.delete(i.id);
    await deps.cargar();
    setEstados(i.id, guardado(i));
  }

  function cancelar(i: Integracion) {
    const agente = pedidas.get(i.id);
    if (agente === undefined) return;
    pedidas.delete(i.id);
    esperas.abandon(agente, i.id);
    void disconnectKnownMcp(i.id).catch(() => {});
  }

  return { conectar, cancelar, termino: (fin: McpLoginEnded | undefined) => esperas.ended(fin) };
}
