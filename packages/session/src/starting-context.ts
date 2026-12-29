/**
 * Con qué organización se abre Danil cuando nadie la nombró (ADR 2026-12-06), igual en la web y en `/m/`: la de un
 * enlace, si no la última activa guardada en el servidor (`default_context` del conjunto), si no la última que recuerda
 * este navegador, si no la personal y si no la primera del conjunto. `null` solo sin ninguna.
 */
export function startingContext<T extends { personal: boolean }>(
  all: readonly T[],
  hints: { linked?: T; server?: T; remembered?: T } = {},
): T | null {
  return hints.linked ?? hints.server ?? hints.remembered ?? all.find((c) => c.personal) ?? all[0] ?? null;
}
