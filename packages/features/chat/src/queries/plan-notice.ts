/**
 * Lo que el aviso de vencimiento junto al composer lee y hace: el plan de la organización activa y su saldo
 * (treasury por el borde), reactivar en `/billing`, la descarga de Desktop y volver a la cuenta personal.
 * Lo puro está en `model/plan-notice.ts`.
 */
import { capabilities } from "../../../../host/src/platform";
import { downloadsFor } from "../../../../host/src/downloads";
import { openNativeExternal } from "../../../../host/src/native-workspace-add-link";
import { reactivateHref, WEB_APP_ORIGIN } from "../../../../platform-client/src/billing-route";
import { peekPlanAccess, readCreditsSplit, readPlanAccess } from "../../../../platform-client/src/organization-access";
import { activeWorkspaceContext } from "../../../../session/src/workspace-context";
import { creditsLine, planNotice, type PlanNotice } from "../model/plan-notice";

export type PlanNoticeRead = { notice: PlanNotice; org: string; credits: ReturnType<typeof creditsLine> };

/** El contexto (`X-Danil-Session`) del workspace activo; `null` en Desk, que usa su propia sesión. */
export const noticeContext = () => activeWorkspaceContext();

/** El transporte y el reloj de la lectura compartida; solo las pruebas los cambian. */
export type PlanNoticeReadOptions = Omit<NonNullable<Parameters<typeof readPlanAccess>[2]>, "signal">;

/** El aviso del contexto activo, o `null` si no aplica o treasury no responde (no se avisa a ciegas). */
export async function readPlanNotice(context: string | null, signal?: AbortSignal, options: PlanNoticeReadOptions = {}): Promise<PlanNoticeRead | null> {
  const access = await readPlanAccess(context, null, { ...options, signal });
  const notice = planNotice(access);
  if (!access || !notice) return null;
  const credits = notice.kind === "pro_expired" ? creditsLine(await readCreditsSplit(access, context, { ...options, signal })) : null;
  return { notice, org: access.organization_id, credits };
}

/**
 * El aviso ya decidido con el plan guardado y vigente, sin pedir nada: así un remontaje pinta al momento. `undefined`
 * si hay que leer: no hay plan guardado, o vencido Pro, que además necesita el saldo.
 */
export function peekPlanNotice(context: string | null, now: () => number = Date.now): PlanNoticeRead | null | undefined {
  const access = peekPlanAccess(context, null, now);
  if (!access) return undefined;
  const notice = planNotice(access);
  if (!notice) return null;
  return notice.kind === "pro_expired" ? undefined : { notice, org: access.organization_id, credits: null };
}

/** Cómo lee el aviso: la lectura compartida de treasury y lo ya guardado. Las pruebas de montaje inyectan la suya. */
export type PlanNoticeReader = {
  read: (context: string | null, signal: AbortSignal) => Promise<PlanNoticeRead | null>;
  peek: (context: string | null) => PlanNoticeRead | null | undefined;
};

export const planNoticeReader: PlanNoticeReader = { read: (context, signal) => readPlanNotice(context, signal), peek: (context) => peekPlanNotice(context) };

/** Abre `/billing` de esa organización; en Desk, en el navegador (la compra es web). */
export function reactivate(org: string, plan?: "pro") {
  if (capabilities().nativeWindow) return openNativeExternal(reactivateHref(org, plan, WEB_APP_ORIGIN));
  window.location.assign(reactivateHref(org, plan));
  return Promise.resolve();
}

/** La descarga de Desktop para esta computadora; solo donde se ofrece descargar la app (la web). */
export const desktopDownload = () => (capabilities().appDownloads ? downloadsFor()[0] ?? null : null);

/**
 * Volver a la cuenta personal con el selector de organizaciones de la ventana; `null` si no hay selector o
 * no hay una organización personal distinta de la activa (entonces el aviso no ofrece el botón).
 */
export async function personalSwitch(): Promise<(() => Promise<void>) | null> {
  const open = capabilities().organizations;
  if (!open) return null;
  try {
    const selection = await open();
    if (selection.state().kind !== "ready") await selection.load();
    const state = selection.state();
    if (state.kind !== "ready") return null;
    const personal = state.items.find((item) => item.type === "personal" && item.id !== state.active);
    return personal ? () => selection.choose(personal.id) : null;
  } catch {
    return null;
  }
}
