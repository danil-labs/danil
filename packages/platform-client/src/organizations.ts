/**
 * El selector de organización (contrato `mvp-v1`, `identity`):
 * `GET /v1/identity/organizations` y `POST /v1/identity/organizations/select`.
 * Lo usan Desk y la web; el transporte se inyecta (Bearer por Rust en Desk, cookie en la web).
 *
 * Tolerante (regla 10): sin la capacidad `identity.organizations` v1, o con un 404/501 (o
 * el `not_available_yet` de Desk), el selector queda oculto y se reintenta solo con backoff;
 * cuando la ruta aparece, funciona sin recompilar. Campos desconocidos se ignoran.
 *
 * Sin APIs del DOM ni de Solid: el reloj y la clave se inyectan; `subscribe` avisa cambios.
 */
import { announces, capabilityList } from "./capabilities.ts";

/**
 * `status` (identity, aditivo): `"active"` o `"blocked"` (suscripción suspendida o terminada); ausente = activa.
 * `features` (identity, aditivo): lo que incluye el plan; ausente = no se sabe, nunca «nada incluido».
 */
export type Organization = { id: string; name: string; plan?: string; role?: string; type?: string; status?: string; features?: readonly string[] };

export type OrganizationSource = {
  /** El cuerpo de `GET /v1/capabilities`; sin esto, la ruta misma dice si existe. */
  capabilities?: () => Promise<unknown>;
  /** El cuerpo de `GET /v1/identity/organizations`. */
  list: () => Promise<unknown>;
  /** `POST /v1/identity/organizations/select` con `Idempotency-Key`. */
  select: (organizationId: string, idempotencyKey: string) => Promise<unknown>;
};

export type OrganizationState =
  | { kind: "hidden" }
  | { kind: "ready"; items: Organization[]; active: string | null; busy: boolean; error: string | null };

export type OrganizationOptions = {
  /** Programa un reintento; devuelve cómo cancelarlo. */
  schedule?: (run: () => void, ms: number) => () => void;
  key?: () => string;
  /** Tras un cambio: releer workspaces y máquinas de la nueva organización. */
  onSelected?: (organization: Organization, workspace: string | null) => void | Promise<void>;
};

const CAPABILITY = "identity.organizations";
const FIRST_MS = 2_000;
const CEILING_MS = 5 * 60_000;
const SELECTION_REQUIRED = "organization_selection_required";

const record = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" ? (v as Record<string, unknown>) : null);
const text = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);

function organizationOf(raw: unknown): Organization | null {
  const r = record(raw);
  const id = text(r?.id);
  if (!r || !id) return null;
  // Solo lo declarado; lo demás se ignora (consumidor tolerante).
  return { id, name: text(r.name) ?? id, ...(text(r.plan) ? { plan: r.plan as string } : {}), ...(text(r.role) ? { role: r.role as string } : {}), ...(text(r.type) ? { type: r.type as string } : {}), ...(text(r.status) ? { status: r.status as string } : {}), ...(Array.isArray(r.features) ? { features: r.features.filter((f): f is string => typeof f === "string") } : {}) };
}

/** Las organizaciones de un cuerpo de `GET /v1/identity/organizations`; lo que no se entiende se descarta. */
export function organizationsOf(body: unknown): Organization[] {
  const items = record(body)?.items;
  return (Array.isArray(items) ? items : []).map(organizationOf).filter((o): o is Organization => o !== null);
}

/** `status` HTTP (web) o `detail` del `invoke` de Desk. */
const statusOf = (e: unknown): number | undefined => {
  const s = record(e)?.status;
  return typeof s === "number" ? s : undefined;
};
const codeOf = (e: unknown): string | undefined => text(record(e)?.code) ?? text(record(e)?.detail);
const hintOf = (e: unknown): number | undefined => {
  const v = record(e)?.retry_after_ms;
  return typeof v === "number" && v >= 0 ? v : undefined;
};

/** Lo que significa «el servidor aún no la tiene / no responde»: se oculta y se reintenta. */
function retriable(e: unknown): boolean {
  const status = statusOf(e);
  if (status !== undefined) return status === 404 || status === 501 || status === 429 || status >= 500 || status === 408;
  const code = codeOf(e);
  return code === "not_available_yet" || code === "unavailable" || code === undefined;
}

/** Un `403 organization_selection_required` de cualquier ruta, en su forma web o de Desk. */
export function isOrganizationSelectionRequired(e: unknown): boolean {
  const status = statusOf(e);
  return (status === undefined || status === 403) && codeOf(e) === SELECTION_REQUIRED;
}

/** `true` si `identity.organizations` está anunciada en v1 y `available` (lectura común con la web y Machines). */
export function announcesOrganizations(body: unknown): boolean {
  return announces(capabilityList(body), CAPABILITY);
}

const defaultSchedule = (run: () => void, ms: number) => {
  const timer = setTimeout(run, ms);
  (timer as unknown as { unref?: () => void }).unref?.();
  return () => clearTimeout(timer);
};

export function createOrganizationSelection(source: OrganizationSource, options: OrganizationOptions = {}) {
  const schedule = options.schedule ?? defaultSchedule;
  const key = options.key ?? (() => crypto.randomUUID());
  let state: OrganizationState = { kind: "hidden" };
  let needed = false;
  let attempt = 0;
  let cancel: (() => void) | null = null;
  let pending: { id: string; key: string } | null = null;
  // `identity.organizations` no se retira: confirmada una vez, las recargas no vuelven a pedir `capabilities`.
  let capabilitiesConfirmed = false;
  /** El `select` en curso: otro llega después, no se pierde (el retorno de un pago mientras se elige la única). */
  let inflight: Promise<void> | null = null;
  const listeners = new Set<() => void>();
  const emit = () => listeners.forEach((l) => l());
  const set = (next: OrganizationState) => {
    state = next;
    emit();
  };

  function retryLater(hint?: number) {
    cancel?.();
    const wait = Math.min(CEILING_MS, Math.max(FIRST_MS * 2 ** Math.min(attempt, 16), hint ?? 0));
    attempt++;
    cancel = schedule(() => {
      cancel = null;
      void load();
    }, wait);
  }

  async function load(): Promise<void> {
    try {
      if (!capabilitiesConfirmed && source.capabilities) {
        if (!announcesOrganizations(await source.capabilities())) {
          set({ kind: "hidden" });
          retryLater();
          return;
        }
        capabilitiesConfirmed = true;
      }
      const body = record(await source.list());
      const items = organizationsOf(body);
      const announced = text(body?.active_organization_id);
      const active = announced && items.some((o) => o.id === announced) ? announced : null;
      attempt = 0;
      set({ kind: "ready", items, active, busy: false, error: null });
      if (!active && items.length === 1) await choose(items[0].id);
      else if (!active && items.length > 1) {
        needed = true;
        emit();
      }
    } catch (e) {
      if (!retriable(e)) {
        // Sin sesión o un rechazo del contrato: no hay selector, y no se martillea.
        set({ kind: "hidden" });
        return;
      }
      if (state.kind !== "ready") set({ kind: "hidden" });
      retryLater(hintOf(e));
    }
  }

  async function choose(id: string): Promise<void> {
    while (inflight) await inflight.catch(() => {});
    const run = chooseNow(id);
    inflight = run;
    try { await run; } finally { if (inflight === run) inflight = null; }
  }

  /** Nunca rechaza: un fallo queda en `state.error`. */
  async function chooseNow(id: string): Promise<void> {
    if (state.kind !== "ready" || state.busy) return;
    if (state.active === id && !pending) {
      needed = false;
      emit();
      return;
    }
    // La misma intención conserva su clave: repetirla tras una respuesta perdida es idempotente.
    if (pending?.id !== id) pending = { id, key: key() };
    const before = state;
    set({ ...before, busy: true, error: null });
    try {
      const reply = record(await source.select(pending.id, pending.key));
      const organization = organizationOf(reply?.organization) ?? before.items.find((o) => o.id === id) ?? { id, name: id };
      const workspace = text(reply?.workspace) ?? null;
      pending = null;
      needed = false;
      // La respuesta trae la organización elegida: una recién creada (el retorno de un pago Team) entra en
      // la lista al instante, sin releer `organizations` (que aún puede no conocerla).
      const items = before.items.some((o) => o.id === organization.id)
        ? before.items.map((o) => (o.id === organization.id ? { ...o, ...organization } : o))
        : [...before.items, organization];
      set({ ...before, items, active: organization.id, busy: false, error: null });
      await options.onSelected?.(organization, workspace);
    } catch (e) {
      const status = statusOf(e);
      // Un 4xx definitivo descarta la intención; red o 5xx la conservan para reintentar con la misma clave.
      if (status !== undefined && status >= 400 && status < 500 && status !== 408 && status !== 429) pending = null;
      set({ ...before, busy: false, error: codeOf(e) ?? "unavailable" });
    }
  }

  return {
    state: () => state,
    /** Se muestra con al menos una organización; con una sola, solo su nombre. */
    visible: () => state.kind === "ready" && state.items.length > 0,
    /** Hay que elegir: abre el selector. */
    needed: () => needed,
    load,
    choose,
    /** Para cualquier llamada: un `403 organization_selection_required` abre el selector. */
    report(e: unknown): boolean {
      if (!isOrganizationSelectionRequired(e)) return false;
      needed = true;
      emit();
      if (state.kind === "hidden") void load();
      return true;
    },
    /** Un nombre ya guardado en identity: se actualiza en la lista sin releerla ni tocar la activa. */
    rename(id: string, name: string) {
      if (state.kind !== "ready" || !state.items.some((o) => o.id === id)) return;
      set({ ...state, items: state.items.map((o) => (o.id === id ? { ...o, name } : o)) });
    },
    dismiss() {
      needed = false;
      emit();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    stop() {
      cancel?.();
      cancel = null;
      capabilitiesConfirmed = false;
    },
  };
}

export type OrganizationSelection = ReturnType<typeof createOrganizationSelection>;
