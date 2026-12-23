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
  /** Tarjeta → el clic en curso. El que ya no está aquí se canceló o lo reemplazó otro. */
  const pedidos = new Map<string, symbol>();

  const esperas = createMcpLoginWaits((id, final) => {
    if (deps.cerrada()) return;
    // Aunque llegue tarde: quien ya entró no conserva el error de la espera.
    if (final === "ok") setErrores(id, null);
    if (!pedidos.delete(id)) return;
    if (final !== "ok") setErrores(id, mcpLoginFailure(final, integraciones().find((i) => i.id === id)?.nombre ?? id));
    setEstados(id, { k: "libre" });
  });

  async function conectar(i: Integracion) {
    const c = conocido(i);
    if (!c) return void setErrores(i.id, t("onboarding.tools.unavailable"));
    const pedido = Symbol(i.id);
    const vigente = () => pedidos.get(i.id) === pedido;
    let descartar = () => {};
    pedidos.set(i.id, pedido);
    setEstados(i.id, { k: "conectando" });
    try {
      await connectKnownMcp(i.id);
      if (!vigente()) return;
      if (c.pide_sesion) {
        descartar = esperas.start(i.id);
        // Lo autoriza el motor para todos los agentes; `provider` solo dice quién lo pidió.
        await mcpLogin(agenteDeSesion()?.id ?? "", i.id);
        return;
      }
    } catch (e) {
      descartar();
      if (!vigente()) return;
      pedidos.delete(i.id);
      setErrores(i.id, deps.explicar(e));
      setEstados(i.id, { k: "libre" });
      return;
    }
    pedidos.delete(i.id);
    await deps.cargar();
    setEstados(i.id, guardado(i));
  }

  function cancelar(i: Integracion) {
    if (!pedidos.delete(i.id)) return;
    esperas.abandon(i.id);
    void disconnectKnownMcp(i.id).catch(() => {});
  }

  return { conectar, cancelar, termino: (fin: McpLoginEnded | undefined) => esperas.ended(fin) };
}
