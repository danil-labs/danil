import { hasBusinessChannels, type PlanEdition } from "../../../platform-client/src/plan-rules.ts";

/**
 * Si el riel enseña las entradas de canales. En Desk (`nativeWindow`) siempre: `danil_edge_fetch` de Rust todavía
 * no admite `GET /v1/billing/organization` en su lista cerrada, y leerlo ocultaría los canales a todo Business y
 * Enterprise de Desk (dictamen de @security-reviewer, 2026-12-02). En la web, solo Business y Enterprise.
 */
export const showsBusinessChannels = (nativeWindow: boolean, access: PlanEdition | null | undefined) => nativeWindow || hasBusinessChannels(access ?? null);
