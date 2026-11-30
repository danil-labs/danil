/**
 * Regla 5 de Alejandro (2026-11-30): el nombre de una organización Team NO se pide antes de pagar. El checkout D-P15
 * (`intent: "new_organization"`) va sin `organization_name`: treasury reserva la organización con su nombre
 * provisional y, al volver del pago, la bienvenida pregunta «¿Cómo se llama tu organización?» y la renombra.
 *
 * Qué checkouts son de una organización nueva sin nombre se guarda en `localStorage` (sobrevive a la vuelta de
 * Stripe y a cerrar la pestaña): la bienvenida lo pregunta mientras siga pendiente. Propuesto: que identity marque
 * la organización como «sin nombre» y la pregunta se reabra desde el servidor (auditoría B-FR-2).
 */
const KEY = "danil.billing.naming";
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function local(): Store | null {
  try { return typeof localStorage === "undefined" ? null : localStorage; } catch { return null; }
}

function read(store: Store | null): string[] {
  try {
    const value: unknown = JSON.parse(store?.getItem(KEY) ?? "[]");
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && /^bchk_[0-9A-Za-z]{16,40}$/.test(item)) : [];
  } catch { return []; }
}

function write(store: Store | null, ids: string[]) {
  try {
    if (ids.length) store?.setItem(KEY, JSON.stringify(ids.slice(-10)));
    else store?.removeItem(KEY);
  } catch { /* Sin almacenamiento la bienvenida no pregunta el nombre; la organización queda con el provisional. */ }
}

/** Al crear el checkout de una organización nueva: su nombre se pregunta al volver del pago. */
export function rememberOrganizationNaming(checkoutId: string, store: Store | null = local()) {
  const ids = read(store).filter(id => id !== checkoutId);
  write(store, [...ids, checkoutId]);
}

export function organizationNamingPending(checkoutId: string, store: Store | null = local()): boolean {
  return read(store).includes(checkoutId);
}

/** Ya tiene nombre (o la persona lo dejó): no se vuelve a preguntar. */
export function settleOrganizationNaming(checkoutId: string, store: Store | null = local()) {
  write(store, read(store).filter(id => id !== checkoutId));
}
