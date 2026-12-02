import { hasBusinessChannels, type PlanEdition } from "../../../platform-client/src/plan-rules.ts";

/**
 * Si el riel filtra las entradas de canales por plan. Apagado por decisión explícita de Alejandro (2026-12-02):
 * Canales, Conectores, Inventario y Campañas se ven en todos los planes junto con Inbox, en la web y en Desk,
 * hasta que se defina si se bloquean. Con `true` vuelve la regla de abajo.
 */
export const CHANNELS_PLAN_GATE_ENABLED = false;

/**
 * Si el riel enseña las entradas de canales. Sin el filtro (`CHANNELS_PLAN_GATE_ENABLED`), siempre. En Desk (`nativeWindow`) siempre: `danil_edge_fetch` de Rust todavía
 * no admite `GET /v1/billing/organization` en su lista cerrada, y leerlo ocultaría los canales a todo Business y
 * Enterprise de Desk (dictamen de @security-reviewer, 2026-12-02). En la web, solo Business y Enterprise.
 */
export const showsBusinessChannels = (nativeWindow: boolean, access: PlanEdition | null | undefined) =>
  !CHANNELS_PLAN_GATE_ENABLED || nativeWindow || hasBusinessChannels(access ?? null);
