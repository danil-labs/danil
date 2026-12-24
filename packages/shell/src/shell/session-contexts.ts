import { probeIdentityMe } from "../../../platform-client/src/identity.ts";
import { addSessionAccount } from "./add-session-account.ts";
import { createSessionEmptyState, refusalEmptyReason } from "./session-empty.ts";

export type { ContextGroup, ContextInvoke, ContextReply, SessionStatus } from "./session-context-types.ts";

import type { ContextGroup, ContextInvoke, ContextReply, SessionFamily, SessionStatus } from "./session-context-types.ts";
import { WORKSPACES_ADOPT_PATH } from "../../../platform-client/src/workspaces.ts";
import { signOutPlatform } from "../../../features/settings/src/queries/free-router-session.ts";

function contextGroups(status: SessionStatus | null): ContextGroup[] | null {
  if (!status || !Array.isArray(status.sessions)) return null;
  const seen = new Set<string>();
  return status.sessions.flatMap((s) => s.contexts.flatMap((c) => {
    if (!c.context_id || !c.org || seen.has(c.context_id)) return [];
    seen.add(c.context_id);
    return [{ ...c, family: s.family, email: s.email, available_contexts: s.available_contexts, ...(s.sub ? { sub: s.sub } : {}), ...(s.expired ? { expired: true as const } : {}) }];
  }));
}

/**
 * El portador se queda en Rust; una lectura vieja nunca repone un contexto cerrado.
 * `onClosed`: la persona cerró la sesión de esos contextos (o de esas personas): lo que el riel recordaba de ellos sale.
 */
export function createSessionContexts(rpc: ContextInvoke, changed: () => void, onStatus?: (status: SessionStatus | null) => void, onClosed?: (gone: { contexts: string[]; persons: string[]; scopes?: { personId: string; organizationId: string }[] }) => void) {
  let groups: ContextGroup[] | null = null;
  let families: SessionFamily[] = [];
  let epoch = 0;
  let unsupported = false;
  let ready = false;
  let defaultContext: string | null = null;
  let connected = false;
  const empty = createSessionEmptyState();
  const notify = () => changed();
  async function refresh() {
    const read = ++epoch;
    try {
      const status = await rpc<SessionStatus>("danil_session_status");
      if (read !== epoch) return;
      const hasSessions = Array.isArray(status.sessions);
      // Un refresco transitorio sin `sessions` (caída momentánea o sin red) no borra los grupos ya cargados.
      if (!hasSessions && groups !== null && (connected || groups.length > 0) && (status.state === "connected" || Boolean(status.error))) {
        onStatus?.(status);
        ready = true;
        notify();
        return;
      }
      onStatus?.(status);
      ready = true;
      defaultContext = status.default_context ?? null;
      connected = status.state === "connected";
      if (unsupported && status.sessions?.some((f) => f.contexts.length)) {
        const context = status.sessions.flatMap((f) => f.contexts)[0].context_id;
        await probeIdentityMe(rpc, context);
        if (read !== epoch) return;
      }
      families = status.sessions ?? [];
      const removedScopes = (status.removed ?? []).flatMap((item) => {
        const prev = groups?.find((g) => g.context_id === item.context_id);
        const personId = prev?.sub ?? families.find((f) => f.family === prev?.family)?.sub;
        const organizationId = prev?.org ?? item.org;
        return personId && organizationId ? [{ personId, organizationId }] : [];
      });
      if (removedScopes.length) onClosed?.({ contexts: [], persons: [], scopes: removedScopes });
      empty.update({ ...status, removed: status.removed?.map((item) => ({ ...item, org: groups?.find((g) => g.context_id === item.context_id)?.org_name ?? item.org })) });
      for (const c of families.flatMap((f) => f.expired ? f.contexts : [])) empty.note(c.context_id, { status: 401, empty_reason: "session_expired" });
      groups = contextGroups(status)?.filter((g) => !empty.excludes(g.context_id)) ?? null;
      unsupported = false;
      notify();
    } catch {
      if (read === epoch) { onStatus?.(null); ready = true; notify(); }
    }
  }
  // Adoptar exige la llave de quien llama (Rust lo rechaza sin ella): inventarla aquí rompería sus reintentos.
  const callerKey = (method: string, path: string, key?: string) =>
    key || !(method === "POST" && path === WORKSPACES_ADOPT_PATH) ? { idempotencyKey: key ?? crypto.randomUUID() } : {};
  const send = async (context: string, method: string, path: string, body?: unknown, idempotencyKey?: string, optionalRoute = false): Promise<ContextReply> => {
    if (unsupported) throw { detail: "session_echo_mismatch" };
    const group = groups?.find((g) => g.context_id === context);
    if (!group) throw { detail: "session_not_in_set" };
    try {
      const reply = await rpc<ContextReply>("danil_edge_fetch", { method, path, context, ...(body === undefined ? {} : { body }), ...(method === "GET" ? {} : callerKey(method, path, idempotencyKey)) });
      if (!groups?.some((g) => g.context_id === context)) throw { detail: "session_not_in_set" };
      if (empty.note(context, reply)) notify();
      return empty.reason(context) ? { ...reply, body: undefined, empty_reason: empty.reason(context) } : reply;
    } catch (e) {
      const reason = refusalEmptyReason(e);
      if (reason) {
        const reply = { status: reason === "organization_access_denied" ? 403 : 200, empty_reason: reason };
        if (empty.note(context, reply)) notify();
        return reply;
      }
      if (!optionalRoute && (e as { detail?: string } | null)?.detail === "session_echo_mismatch") {
        unsupported = true;
        notify();
      }
      throw e;
    }
  };
  async function close(target: { context: string } | { family: string }) {
    // El Router gratis suelta antes a quien sale, y solo a quien sale: las demás cuentas de la ventana conservan el suyo.
    const family = "family" in target ? target.family : groups?.find((g) => g.context_id === target.context)?.family;
    const sub = families.find((f) => f.family === family)?.sub;
    const org = "context" in target ? groups?.find((g) => g.context_id === target.context)?.org : undefined;
    const logout = () => rpc("danil_sign_out", target);
    await (sub ? signOutPlatform(logout, { sub, ...(org ? { org } : {}) }) : logout());
    ++epoch;
    const closing = groups?.filter((g) => "context" in target ? g.context_id === target.context : g.family === target.family) ?? [];
    const persons = "family" in target ? families.filter((f) => f.family === target.family && f.sub).map((f) => f.sub as string) : [];
    const scopes = closing.flatMap((g) => {
      const personId = g.sub ?? families.find((f) => f.family === g.family)?.sub;
      return personId && g.org ? [{ personId, organizationId: g.org }] : [];
    });
    onClosed?.({ contexts: closing.map((g) => g.context_id), persons, scopes });
    groups = groups?.filter((g) => "context" in target ? g.context_id !== target.context : g.family !== target.family) ?? null;
    families = families.map((f) => ({ ...f, contexts: f.contexts.filter((c) => groups?.some((g) => g.context_id === c.context_id)) }));
    notify();
    await refresh();
  }
  return {
    refresh, send, close,
    sendOptional: (context: string, method: string, path: string, body?: unknown, key?: string) => send(context, method, path, body, key, true),
    defaultContext: () => defaultContext,
    noteOrganizationProblem: (context: string) => { if (empty.note(context, { status: 403, empty_reason: "organization_selection_required" })) notify(); },
    /** Lo que otra vía (las máquinas de la web) supo de un contexto: vencido, o que volvió a contestar. */
    noteContext: (context: string, expired: boolean) => { if (empty.note(context, expired ? { status: 401, empty_reason: "session_expired" } : { status: 200 })) notify(); },
    closeEmail: async (email: string | null, fallbackFamily: string) => {
      const ids = email ? families.filter((f) => f.email?.trim().toLowerCase() === email.trim().toLowerCase()).map((f) => f.family) : [fallbackFamily];
      for (const family of ids) await close({ family });
    },
    ready: () => ready, connected: () => connected,
    groups: () => unsupported ? null : groups,
    families: () => families,
    emptyReason: empty.reason, removed: empty.removed, dismissRemoved: (context: string) => { empty.dismiss(context); changed(); },
    addAccount: () => addSessionAccount(rpc, refresh, () => groups, () => families),
  };
}
