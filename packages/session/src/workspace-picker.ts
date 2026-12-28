import type { WorkspaceAddLink } from "./workspace-add-link.ts";
import * as s from "../../platform-client/src/schema.ts";
import { isPaidPlanKey } from "../../host/src/platform.ts";
import { planOnboarding } from "../../platform-client/src/plan-onboarding.ts";
import type { EdgeTransport } from "../../platform-client/src/edge.ts";
import { workspaceId } from "./platform-workspaces.ts";

const id = s.string({ minLength: 1 });
const workspace = s.object({ account_id: workspaceId, engine_workspace_id: s.nullish(id), name: id });
const catalogState = s.enumOf(["listed", "empty", "unavailable"]);
/**
 * Una organización tal como la devuelve el catálogo de identity (plan modelo Slack § 20).
 * `context_id: null` + `admission_required: true` es una membresía activa que todavía no tiene
 * contexto en este conjunto: se muestra y se admite solo esa. `catalog_state` distingue una
 * lista disponible (`listed`), un vacío confirmado (`empty`) y una comprobación fallida
 * (`unavailable`); en los dos últimos casos `workspaces` es null y no se inventa una lista.
 */
const context = s.object({
  context_id: s.nullish(id),
  org: id,
  org_name: s.nullish(s.string()),
  workspaces: s.nullable(s.array(workspace)),
  admission_required: s.optional(s.boolean()),
  catalog_state: s.optional(catalogState),
  // Aditivos (regla 10): si identity los agrega al catálogo se usan; si no, salen de `identity/sessions`.
  plan: s.catchFallback(s.nullish(s.string()), undefined),
  role: s.catchFallback(s.nullish(s.string()), undefined),
  personal: s.catchFallback(s.optional(s.boolean()), undefined),
  status: s.catchFallback(s.nullish(s.string()), undefined),
  suspension_reason: s.catchFallback(s.nullish(s.string()), undefined),
});
const family = s.object({ session_id: id, sub: id, email: s.nullish(s.string()), contexts: s.array(context) });
const directory = s.object({ version: s.literal(1), items: s.array(family) });
const resumeKey = "danil.web.resume-add-workspace";
export type PickerRow = s.Infer<typeof workspace> & { context: string; session: string; sub: string; org: string; organization: string; email: string };
/** Una organización del catálogo; sin contexto, `admission_required` pide admitirla antes. */
export type PickerOrg = {
  session: string;
  sub: string;
  email: string;
  org: string;
  organization: string;
  context: string | null;
  admission_required: boolean;
  catalog_state: "listed" | "empty" | "unavailable";
  plan?: string | null;
  role?: string | null;
  personal?: boolean;
  status?: string | null;
  suspension_reason?: string | null;
};

/**
 * Qué ofrece el «+» para una organización, en la web y en Desk (P1 de Alejandro y regla 11 de AGENTS.md, 2026-11-30:
 * nada de filas deshabilitadas, Free no ve nada parecido a un workspace sin máquina local).
 */
export type PickerDestination = "workspaces" | "admit" | "create_first" | "hidden";
const ADMIN = new Set(["owner", "admin"]);
/**
 * Suscripción suspendida o terminada: identity expone `status: "blocked"`; treasury emite `terminated` y
 * `suspended` (subscription-lifecycle). Ausente = activa (regla 10).
 */
const INACTIVE = new Set(["blocked", "terminated", "suspended"]);
const inactiveOrganization = (status: string | null | undefined) => INACTIVE.has((status ?? "").trim().toLowerCase());
/**
 * En pausa por falta de pago (subscription-lifecycle, 2026-12-28): se puede agregar para leer y contestar mensajes.
 * identity solo da el motivo con la suspensión en curso; sin él, o con otro, la cuenta sigue sin aparecer.
 */
export const pausedForNonpayment = (org: Pick<PickerOrg, "status" | "suspension_reason">) =>
  inactiveOrganization(org.status) && org.status !== "terminated" && org.suspension_reason === "nonpayment";

/**
 * - En pausa por falta de pago → sus workspaces (o habilitar el acceso a ellos); nunca crear uno.
 * - Bloqueada por otro motivo o terminada → no aparece.
 * - Sin contexto todavía → «Habilitar acceso», solo si después habrá algo que hacer ahí.
 * - Con workspaces → se listan.
 * - De pago, sin workspaces y la persona es owner o admin → «Crear tu primer workspace» ahí.
 * - Todo lo demás (Free sin máquina, miembro sin permiso, catálogo que no respondió) → no aparece. Free solo ve el
 *   mensaje de Danil Desk y «Contratar un plan»; de pago, además, «Crear workspace».
 */
export function pickerDestination(org: Pick<PickerOrg, "admission_required" | "catalog_state" | "plan" | "role" | "status" | "suspension_reason">, rows: number): PickerDestination {
  if (pausedForNonpayment(org)) {
    if (org.admission_required) return org.catalog_state === "empty" ? "hidden" : "admit";
    return rows > 0 ? "workspaces" : "hidden";
  }
  if (inactiveOrganization(org.status)) return "hidden";
  const canCreate = isPaidPlanKey(org.plan) && ADMIN.has((org.role ?? "").trim().toLowerCase());
  if (org.admission_required) return org.catalog_state === "empty" && !canCreate ? "hidden" : "admit";
  if (rows > 0) return "workspaces";
  if (org.catalog_state !== "empty") return "hidden";
  return canCreate ? "create_first" : "hidden";
}

/** Plan, rol y estado de una organización según lo que la ventana ya leyó (los grupos de sesión). */
export type OrganizationDetails = (session: string, org: string) => { plan?: string | null; role?: string | null; personal?: boolean; status?: string | null; suspension_reason?: string | null } | undefined;
export type WorkspacePicker = ReturnType<typeof webWorkspacePicker>;

function organizationName(org: string, name: string | null | undefined) {
  return name && name !== org ? name : "";
}

export function webWorkspacePicker(transport: EdgeTransport, options: { details?: OrganizationDetails; store: Storage; takeHarnessWorkspace?: () => WorkspaceAddLink | null; connect?: () => Promise<void>; signIn?: (organization: string) => void; added?: () => void }) {
  const subscribers = new Set<() => void>();
  async function catalog() {
    const body = directory.parse(await (await transport.call("identity/sessions/catalog")).json());
    const rows: PickerRow[] = [];
    const organizations: PickerOrg[] = [];
    const seen = new Set<string>();
    let partial = false;
    for (const f of body.items) for (const c of f.contexts) {
      const admission = c.admission_required === true || !c.context_id;
      // Una organización sin contexto se muestra una vez; su lista se conoce tras admitirla.
      if (c.context_id) {
        if (seen.has(c.context_id)) throw new Error("ambiguous_catalog_context");
        seen.add(c.context_id);
      }
      const state = c.catalog_state ?? (c.workspaces ? "listed" : "unavailable");
      // El catálogo trae plan, rol y estado (identity, aditivo); mientras no, los grupos de sesión ya cargados.
      const more = options.details?.(f.session_id, c.org);
      // El motivo va con el estado de la misma lectura: nunca se mezcla uno viejo con un estado nuevo.
      const commercial = c.status ? c : more;
      organizations.push({
        session: f.session_id, sub: f.sub, email: f.email ?? "", org: c.org,
        organization: organizationName(c.org, c.org_name), context: c.context_id ?? null,
        admission_required: admission, catalog_state: state,
        plan: c.plan ?? more?.plan ?? null, role: c.role ?? more?.role ?? null,
        personal: c.personal ?? more?.personal, status: commercial?.status ?? null, suspension_reason: commercial?.suspension_reason ?? null,
      });
      if (admission || !c.context_id) continue;
      if (!c.workspaces) { partial = true; continue; }
      for (const w of c.workspaces) rows.push({ ...w, context: c.context_id, session: f.session_id, sub: f.sub, org: c.org, organization: organizationName(c.org, c.org_name), email: f.email ?? "" });
    }
    return { rows, organizations, partial };
  }
  async function admitted(chosen: PickerRow) {
    const { rows } = await catalog();
    // El id de la cuenta basta para elegir: `engine_workspace_id: null` solo omite la preferencia
    // del motor, nunca bloquea. `workspace_not_available` es que la fila ya no está en el catálogo.
    const row = rows.find(w => w.session === chosen.session && w.context === chosen.context && w.sub === chosen.sub && w.org === chosen.org && w.account_id === chosen.account_id);
    if (!row) throw new Error("workspace_not_available");
    return row;
  }
  return {
    catalog,
    takeHarnessWorkspace: () => options.takeHarnessWorkspace?.() ?? null,
    canConnect: Boolean(options.connect),
    async connect() {
      if (!options.connect) return;
      options.store.setItem(resumeKey, "1");
      try { await options.connect(); } catch (error) { options.store.removeItem(resumeKey); throw error; }
    },
    /**
     * Admite solo esa organización sin tocar las demás (POST /v1/identity/contexts). Si la
     * organización exige SSO o MFA, el borde responde 409 organization_auth_required: se deja la
     * marca para reabrir el selector al volver y se manda el login con `organization_id`, para que
     * AuthKit no pregunte la organización otra vez.
     */
    async admit(entry: PickerOrg, { resume = true } = {}): Promise<"admitted" | "redirected"> {
      // Desde el aviso «Vuelve a entrar» no se reabre el «+» al volver del login.
      if (resume) options.store.setItem(resumeKey, "1");
      try {
        await transport.mutation("identity/contexts", {
          method: "POST",
          headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() },
          body: JSON.stringify({ organization: entry.org, session_id: entry.session }),
        });
      } catch (error) {
        const code = (error as { code?: unknown } | null)?.code;
        if (code === "organization_auth_required" && options.signIn) {
          options.signIn(entry.org);
          return "redirected";
        }
        options.store.removeItem(resumeKey);
        throw error;
      }
      // Admisión sin salir de la página: no hay retorno que reabra el selector.
      options.store.removeItem(resumeKey);
      for (const fn of subscribers) fn();
      return "admitted";
    },
    /**
     * «Crear tu primer workspace» en una organización de pago sin workspaces (owner o admin): el mismo
     * `planOnboarding().createWorkspace` de la bienvenida post-pago (`edgeUntil`, `organization_machine`), con el
     * contexto de esa organización. `created` puede no tener fila todavía (sin `engine_workspace_id`): ya existe.
     */
    async createFirst(entry: PickerOrg, name: string, key: string): Promise<{ row: PickerRow | null }> {
      if (!entry.context) throw new Error("workspace_context_required");
      const context = entry.context;
      const scoped = {
        call: (path: string, init?: RequestInit) => transport.call(path, { ...init, headers: { ...(init?.headers as Record<string, string> | undefined), "X-Danil-Session": context } }),
        mutation: (path: string, init?: RequestInit) => transport.mutation(path, { ...init, headers: { ...(init?.headers as Record<string, string> | undefined), "X-Danil-Session": context } }),
      };
      const created = await planOnboarding(scoped).createWorkspace(name, key);
      const { rows } = await catalog().catch(() => ({ rows: [] as PickerRow[] }));
      for (const fn of subscribers) fn();
      return { row: rows.find(row => row.context === context && String(row.account_id) === String(created.id) && row.engine_workspace_id) ?? null };
    },
    resume() {
      const resume = options.store.getItem(resumeKey) === "1";
      if (resume) options.store.removeItem(resumeKey);
      return resume;
    },
    subscribe(fn: () => void) { subscribers.add(fn); return () => { subscribers.delete(fn); }; },
    /**
     * Agregar es del riel (plan web varias sesiones § 2.1): se comprueba que la fila siga en el
     * catálogo y `apply` la agrega a `added` de su contexto y la abre en el cliente. No hay
     * `workspaces/select`: abrir un workspace no escribe nada global en el servidor.
     */
    async add(chosen: PickerRow, apply: (row: PickerRow) => Promise<void>) {
      const row = await admitted(chosen);
      await apply(row);
      options.added?.();
      for (const fn of subscribers) fn();
    },
  };
}

export function distinguish(rows: readonly PickerRow[], row: PickerRow) {
  const same = rows.filter(w => w.name === row.name);
  if (same.length < 2) return "";
  const labels = new Set(same.map(w => w.organization));
  if (row.organization && same.filter(w => w.organization === row.organization).length === 1) return row.organization;
  return [labels.size > 1 ? row.organization : "", row.email].filter(Boolean).join(" · ");
}
