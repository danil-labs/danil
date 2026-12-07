import {
  COMPOSER_ENGINE_DOMAINS,
  type EngineDomain,
  clearEngineQueries,
  invalidateEngineDomain,
  setEngineQueryClient,
} from "../../../engine-client/src/queries.ts";
import { createDanilQueryClient } from "../../../platform-client/src/queries.ts";

export { clearEngineQueries };

/**
 * El único `QueryClient` de la app (Danil Web y Desk): `window-session` lo pasa a la sesión, al riel, a las máquinas
 * y al saldo; las features y `engine-client` lo comparten para las lecturas RPC1 cacheadas.
 */
export const queryClient = createDanilQueryClient();
setEngineQueryClient(queryClient);

if (typeof window !== "undefined") {
  const invalidateDomains = (...domains: readonly EngineDomain[]) => {
    for (const domain of domains) invalidateEngineDomain(queryClient, domain);
  };
  window.addEventListener("harness:encargados", () => invalidateDomains("agents"));
  window.addEventListener("harness:profiles", () => invalidateDomains("agents"));
  window.addEventListener("harness:consentimiento", () => invalidateDomains("providers", "surfaces", "models"));
  window.addEventListener("harness:sources", () => invalidateDomains("slashMenu"));
  window.addEventListener("harness:workspace", () => invalidateDomains("agents", "projects", ...COMPOSER_ENGINE_DOMAINS));
  window.addEventListener("harness:workspace-relisted", () => invalidateDomains("agents", "projects", ...COMPOSER_ENGINE_DOMAINS));
  window.addEventListener("harness:service-gap", () => invalidateDomains("agents", "projects", "liveTurns", ...COMPOSER_ENGINE_DOMAINS));
  window.addEventListener("harness:machines", () => invalidateDomains("agents", "projects", "liveTurns", ...COMPOSER_ENGINE_DOMAINS));
  window.addEventListener("harness:machine-slices", (event: Event) => {
    const changes = (event as CustomEvent<{ changes?: string[] } | null>).detail?.changes ?? [];
    if (changes.includes("projects")) invalidateEngineDomain(queryClient, "projects");
    if (changes.includes("sessions")) invalidateEngineDomain(queryClient, "liveTurns");
  });
}
