import { createEffect, createMemo, createSignal, on, onCleanup, untrack, type Accessor } from "solid-js";
import { capabilities } from "../../../host/src/platform";
import { peekPlanAccess, readPlanAccess, type PlanAccess } from "../../../platform-client/src/organization-access.ts";
import { activeWorkspaceContext } from "../../../session/src/workspace-context.ts";
import { requiresChannelsUpgrade } from "./business-channels-rule.ts";
import { resolveActivePlatformContext } from "./session-groups";

export type ChannelsPlanState = {
  /** Plan de billing resuelto del contexto activo (`null` si aún no responde o no hay contexto). */
  access: Accessor<PlanAccess | null>;
  /** `true` si el plan conocido del contexto activo requiere mejorar plan (Free o suscripción no activa). */
  upgradeRequired: Accessor<boolean>;
  /** Organización activa del contexto actual para enfocar `/billing?org=<orgId>` al mejorar plan. */
  orgId: Accessor<string | null>;
};

/**
 * Lee el plan de la organización del workspace activo (`GET /v1/billing/organization`, compartido por contexto
 * en `organization-access.ts`) para Web y Desk. No oculta entradas del riel: solo informa si conectar un canal
 * nuevo requiere organización Pro o superior.
 */
export function createChannelsPlanState(
  workspace: Accessor<string | null | undefined>,
): ChannelsPlanState {
  const [access, setAccess] = createSignal<PlanAccess | null>(null);
  const scope = () => {
    const ws = workspace();
    const context = activeWorkspaceContext();
    // Sin workspace ni contexto activo no se pide nada: evita leer una organización ajena durante el arranque.
    if (!ws && !context) return null;
    const resolved = resolveActivePlatformContext(ws, context);
    const ctx = context ?? resolved.contextId;
    if (ctx) return { context: ctx, key: ctx };
    return capabilities().nativeWindow && ws
      ? { context: null, key: `desk|${ws}` }
      : null;
  };
  // `createMemo` iguala claves primitivas: cambios ajenos en `sessionGroups` o `workspace` no reabren ni abortan la lectura.
  const scopeKey = createMemo(() => scope()?.key ?? null);
  createEffect(
    on(
      scopeKey,
      () => {
        const current = untrack(scope);
        if (!current) {
          setAccess(null);
          return;
        }
        const orgNow = () => untrack(() => resolveActivePlatformContext(workspace(), current.context).orgId);
        const cached = peekPlanAccess(current.context, orgNow());
        if (cached) {
          setAccess(cached);
          return;
        }
        const stop = new AbortController();
        onCleanup(() => stop.abort());
        void readPlanAccess(current.context, null, { signal: stop.signal }).then((next) => {
          if (stop.signal.aborted) return;
          const expectedOrg = orgNow();
          setAccess(next && expectedOrg && next.organization_id !== expectedOrg ? null : next);
        });
      },
    ),
  );
  return {
    access,
    upgradeRequired: () => requiresChannelsUpgrade(access()),
    orgId: () => access()?.organization_id ?? resolveActivePlatformContext(workspace(), activeWorkspaceContext()).orgId ?? null,
  };
}
