export type ReturnGroup = { context_id: string; org: string; org_name: string | null; email?: string | null; available: readonly { id: string }[] | null; added: ReadonlySet<string> | null };
type AddReturnState = { phase: "pending" | "returned" | "error"; before: string[]; known: string[]; attempt: number; detail?: string; arrived?: (string | null)[] };
/** `already`: el login solo trajo organizaciones que esa misma persona ya tenía conectadas. */
export type AddReturnResult = { ids: string[]; organizations: string[]; already?: true };

const person = (email: string | null | undefined) => email?.trim().toLowerCase() ?? "";
/** Una organización ya conectada lo es por persona: el login la renueva con otro `context_id`. */
export const accountOrgKey = (group: { org: string; email?: string | null }) => `${person(group.email)}\n${group.org}`;
export const isNewAccountOrg = (group: ReturnGroup, before: readonly string[], known: readonly string[] = []) =>
  !before.includes(group.context_id) && !known.includes(accountOrgKey(group));

function detailOf(cause: unknown): string | undefined {
  if (typeof cause === "string" && cause) return cause;
  if (!cause || typeof cause !== "object") return undefined;
  const c = cause as { detail?: unknown; code?: unknown; error?: unknown; what?: { clave?: unknown } };
  if (typeof c.detail === "string" && c.detail) return c.detail;
  if (typeof c.code === "string" && c.code) return c.code;
  if (typeof c.error === "string" && c.error) return c.error;
  if (typeof c.what?.clave === "string" && c.what.clave.startsWith("danil.error.")) return c.what.clave.slice("danil.error.".length);
  return undefined;
}

/** Solo guarda ids públicos en la pestaña; nunca credenciales ni respuestas del borde. */
export function createAccountReturn(changed: () => void, storage?: Pick<Storage, "getItem" | "setItem" | "removeItem">) {
  const key = "danil.account-add.pending";
  let state: AddReturnState | null = null;
  let epoch = 0;
  try { const saved = JSON.parse(storage?.getItem(key) ?? "null"); if (Array.isArray(saved?.before) && saved.before.every((s: unknown) => typeof s === "string") && Date.now() - saved.at < 600_000) state = { phase: "returned", before: saved.before, known: [], attempt: ++epoch }; } catch {}
  const clear = () => { state = null; try { storage?.removeItem(key); } catch {} changed(); };
  const begin = (before: readonly string[], known: readonly string[] = []) => {
    state = { phase: "pending", before: [...before], known: [...known], attempt: ++epoch };
    try { storage?.setItem(key, JSON.stringify({ before, at: Date.now() })); } catch {}
    changed(); return epoch;
  };
  return {
    state: () => state,
    begin, clear,
    /** `arrived`: correos de las sesiones que abrió este login; sin ellos no se afirma que ya estaba. */
    returned: (attempt: number, arrived?: readonly (string | null)[]) => { if (state?.attempt === attempt) { state = { ...state, phase: "returned", ...(arrived ? { arrived: [...arrived] } : {}) }; changed(); } },
    failed: (attempt: number, cause: unknown) => {
      if (state?.attempt !== attempt) return;
      const detail = detailOf(cause);
      if (["cancelled", "access_denied", "expired", "timeout"].includes(detail ?? "")) { clear(); return; }
      state = { ...state, phase: "error", detail }; try { storage?.removeItem(key); } catch {} changed();
    },
    take: (groups: readonly ReturnGroup[] | null): AddReturnResult | null => {
      if (state?.phase !== "returned" || !groups) return null;
      const added = groups.filter((g) => isNewAccountOrg(g, state!.before, state!.known));
      if (!added.length) {
        const people = new Set(state.known.map((key) => key.slice(0, key.indexOf("\n"))));
        if (!state.arrived?.length || !state.arrived.every((email) => people.has(person(email)))) return null;
        clear(); return { ids: [], organizations: [], already: true };
      }
      if (added.some((g) => !g.available || (g.available.length > 0 && !g.added))) return null;
      const ids = [...new Set(added.flatMap((g) => (g.available ?? []).filter((w) => g.added?.has(w.id)).map((w) => w.id)))];
      const organizations = [...new Set(added.map((g) => g.org_name ?? g.org))];
      clear(); return { ids, organizations };
    },
  };
}
