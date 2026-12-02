/**
 * La regla única de qué edición abre canales y mensajería: Business (Team con `edition = "business"`) y
 * Enterprise. La usan el riel, el recorrido de bienvenida y el aviso junto al composer. Sin dato, no
 * (fail-closed). Solo decide qué se pinta; la autorización la hace el servicio.
 */
export type PlanEdition = { plan_key: string; edition: string | null };

export function hasBusinessChannels(access: PlanEdition | null): boolean {
  if (!access) return false;
  return access.plan_key === "enterprise" || (access.plan_key === "team" && access.edition === "business");
}
