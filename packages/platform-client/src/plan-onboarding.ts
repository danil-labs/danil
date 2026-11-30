import { withIdempotencyKey } from "./idempotency.ts";

type Transport = { call(path: string, init?: RequestInit): Promise<Response>; mutation(path: string, init?: RequestInit): Promise<Response> };

/** Un workspace recién creado o listado: solo lo que la bienvenida después de pagar necesita. */
export type PlanWorkspace = { id: string; name?: string; org?: string; engine_workspace_id?: string | null };

const post = (transport: Transport, path: string, body: unknown, key: string) => transport.mutation(path, {
  method: "POST",
  signal: AbortSignal.timeout(15000),
  headers: withIdempotencyKey({ "Content-Type": "application/json" }, key),
  body: JSON.stringify(body),
});

/**
 * Lo que la bienvenida después de pagar (`features/onboarding/PlanWelcome`) le pide al borde, sobre la organización
 * que ya está seleccionada en la sesión:
 * - `POST /v1/identity/organizations/{org}/name` — el nombre real de una organización Team, que se compró con un
 *   nombre provisional (el nombre ya no se pide antes de pagar). Puede no existir aún (404/501): quien llama lo tolera.
 * - `GET /v1/workspaces` y `POST /v1/workspaces` (`placement: organization_machine`) — «Crea tu primer workspace».
 */
export function planOnboarding(transport: Transport) {
  return {
    async renameOrganization(organizationId: string, name: string, key: string): Promise<{ id: string; name: string }> {
      const response = await post(transport, `identity/organizations/${encodeURIComponent(organizationId)}/name`, { name }, key);
      const body = await response.json() as { organization?: { id?: unknown; name?: unknown } };
      const organization = body.organization;
      if (typeof organization?.id !== "string" || typeof organization.name !== "string") throw new Error("organization_rename_invalid_response");
      return { id: organization.id, name: organization.name };
    },
    async workspaces(signal?: AbortSignal): Promise<PlanWorkspace[]> {
      const response = await transport.call("workspaces", { signal: signal ?? AbortSignal.timeout(15000) });
      const body = await response.json() as { items?: unknown; workspaces?: unknown };
      const items = Array.isArray(body.items) ? body.items : Array.isArray(body.workspaces) ? body.workspaces : [];
      return items.filter((item): item is PlanWorkspace => !!item && typeof (item as PlanWorkspace).id === "string");
    },
    async createWorkspace(name: string, key: string): Promise<PlanWorkspace> {
      const response = await post(transport, "workspaces", { name, placement: { kind: "organization_machine" } }, key);
      const body = await response.json() as PlanWorkspace;
      if (typeof body?.id !== "string") throw new Error("workspace_create_invalid_response");
      return body;
    },
  };
}
