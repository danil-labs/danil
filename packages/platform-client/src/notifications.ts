/**
 * La campana (`GET /v1/notifications`, `danil-contracts` `platform/notifications-v1`): lo que hoy necesita que alguien
 * haga algo en el workspace activo, igual en Web, Desk y teléfono.
 *
 * No conoce ningún plugin: los textos, el ícono y la pantalla vienen de lo que cada uno declara en su manifiesto. El
 * nombre del cliente no viaja en el aviso; se lee aquí con la sesión de la persona, y si no se puede queda el texto de
 * respaldo del plugin.
 */
import { announces, type CapabilityList, capabilityList } from "./capabilities.ts";
import { ExtensionsApiError, type ExtensionsCallOptions, type ExtensionsTransportDeps, invokeExtensionTool, type PluginRailItem, sendExtensionsRequest } from "./extensions.ts";
import { sharedReads } from "./shared-read.ts";

export type NoticeText = { es: string; en: string };
export type NoticeSubject = {
  type: string;
  id: string;
  fallback: NoticeText;
  /** Herramienta de lectura del propio plugin que da el nombre de un `object`. */
  name_from?: { tool: string; argument: string; path: string };
};
export type Notice = {
  id: string;
  plugin_id: string;
  /** Solo en plugins que no son de Danil: se muestra siempre junto al aviso. */
  plugin_name: NoticeText | null;
  key: string;
  icon: string;
  screen: string;
  title: NoticeText;
  body: NoticeText | null;
  subject: NoticeSubject;
  opened_at: string;
};
export type NoticeGroup = { plugin_id: string; plugin_name: NoticeText | null; key: string; title: NoticeText; count: number };
export type NoticeList = { total: number; groups: NoticeGroup[]; items: Notice[] };
export type NoticeScope = Pick<ExtensionsCallOptions, "context" | "workspaceId" | "orgId">;
export type NoticeLang = "es" | "en";

export const NOTIFICATIONS_CAPABILITY = "notifications";
export const NOTICE_POLL_MS = 60_000;
/** Cuántos de un grupo se enseñan antes de mandar a la pantalla del plugin. */
export const NOTICES_PER_GROUP = 5;
const CAPABILITY_FRESH_MS = 5 * 60_000;
/** Al volver a la ventana o abrir la campana no se repite una lectura recién hecha. */
const MIN_GAP_MS = 5_000;
const NAME_MAX = 80;

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown): v is string => typeof v === "string" && v.length > 0;
const textOf = (v: unknown): NoticeText | null => (isObject(v) && text(v.es) ? { es: v.es, en: text(v.en) ? v.en : v.es } : null);

function subjectOf(v: unknown): NoticeSubject | null {
  if (!isObject(v) || !text(v.type) || !text(v.id)) return null;
  const fallback = textOf(v.fallback);
  if (!fallback) return null;
  const from = v.name_from;
  const name_from = isObject(from) && text(from.tool) && text(from.argument) && text(from.path) ? { tool: from.tool, argument: from.argument, path: from.path } : undefined;
  return { type: v.type, id: v.id, fallback, ...(name_from ? { name_from } : {}) };
}

function noticeOf(v: unknown): Notice | null {
  if (!isObject(v) || !text(v.id) || !text(v.plugin_id) || !text(v.key) || !text(v.screen) || !text(v.opened_at)) return null;
  const title = textOf(v.title);
  const subject = subjectOf(v.subject);
  if (!title || !subject) return null;
  return { id: v.id, plugin_id: v.plugin_id, plugin_name: textOf(v.plugin_name), key: v.key, icon: text(v.icon) ? v.icon : "", screen: v.screen, title, body: textOf(v.body), subject, opened_at: v.opened_at };
}

function groupOf(v: unknown): NoticeGroup | null {
  if (!isObject(v) || !text(v.plugin_id) || !text(v.key) || !Number.isInteger(v.count) || (v.count as number) < 1) return null;
  const title = textOf(v.title);
  return title ? { plugin_id: v.plugin_id, plugin_name: textOf(v.plugin_name), key: v.key, title, count: v.count as number } : null;
}

/** La respuesta del borde; un aviso mal formado se ignora sin perder los demás. `null` si no es una lista. */
export function noticeListOf(body: unknown): NoticeList | null {
  if (!isObject(body) || !Array.isArray(body.items) || !Array.isArray(body.groups)) return null;
  const items = body.items.map(noticeOf).filter((n): n is Notice => n !== null);
  const groups = body.groups.map(groupOf).filter((g): g is NoticeGroup => g !== null);
  return { total: Number.isInteger(body.total) ? (body.total as number) : items.length, groups, items };
}

type Vars = { subject?: string; workspace?: string; count?: number };
/** Una sola pasada: un nombre que contenga llaves se enseña tal cual. Lo que no se puede resolver se quita. */
export function resolveNoticeText(value: NoticeText, vars: Vars, lang: NoticeLang): string {
  return value[lang].replace(/\{(subject\.name|workspace\.name|count)\}/g, (_, name: string) =>
    name === "subject.name" ? vars.subject ?? "" : name === "workspace.name" ? vars.workspace ?? "" : String(vars.count ?? "")).replace(/ {2,}/g, " ").trim();
}

export type NoticeRow = { notice: Notice; title: string; body: string | null; plugin: string | null; openedAt: number };
export type NoticeSection = { key: string; title: string; count: number; rows: NoticeRow[]; hidden: number };

const groupKey = (n: { plugin_id: string; key: string }) => `${n.plugin_id}\n${n.key}`;
export const subjectKey = (n: Notice) => `${n.plugin_id}\n${n.subject.type}\n${n.subject.id}`;

/** Lo que se pinta: un bloque por aviso declarado, en el orden del servidor, con los nombres que ya se conocen. */
export function noticeSections(list: NoticeList, options: { lang: NoticeLang; workspace?: string | null; names?: ReadonlyMap<string, string> }): NoticeSection[] {
  const { lang } = options;
  const workspace = options.workspace ?? undefined;
  return list.groups.map((group) => {
    const all = list.items.filter((n) => groupKey(n) === groupKey(group));
    const rows = all.slice(0, NOTICES_PER_GROUP).map((notice): NoticeRow => {
      const vars = { subject: options.names?.get(subjectKey(notice)) ?? notice.subject.fallback[lang], workspace };
      return { notice, title: resolveNoticeText(notice.title, vars, lang), body: notice.body ? resolveNoticeText(notice.body, vars, lang) : null, plugin: notice.plugin_name?.[lang] ?? null, openedAt: Date.parse(notice.opened_at) };
    });
    return { key: groupKey(group), title: resolveNoticeText(group.title, { count: group.count, workspace }, lang), count: group.count, rows, hidden: Math.max(0, group.count - rows.length) };
  });
}

/** La pantalla del plugin que abre el aviso, entre las que la persona tiene en su menú; `null` si ya no está. */
export function noticeRailItem(items: readonly PluginRailItem[], notice: Pick<Notice, "plugin_id" | "screen">): PluginRailItem | null {
  const own = items.filter((item) => item.extensionId === notice.plugin_id);
  return own.find((item) => item.screen === notice.screen) ?? own[0] ?? null;
}

/** Sin la ruta, sin permiso o sin el servicio: no hay campana. Lo demás es un fallo pasajero. */
const ABSENT = new Set([400, 401, 403, 404, 405, 501]);
const absent = (error: unknown) => error instanceof ExtensionsApiError && (ABSENT.has(error.status) || error.code === "route_unavailable" || error.code === "not_available_yet");

const capabilities = new WeakMap<object, { at: number; list: Promise<CapabilityList | null> }>();
const DEFAULT_DEPS: ExtensionsTransportDeps = {};
/** Las que la app ya leyó al arrancar, para no pedirlas otra vez; `undefined` si no las tiene. */
export type KnownCapabilities = () => CapabilityList | null | undefined;
async function announced(deps: ExtensionsTransportDeps, known?: KnownCapabilities): Promise<boolean> {
  const shared = known?.();
  if (shared !== undefined) return announces(shared, NOTIFICATIONS_CAPABILITY);
  const now = (deps.now ?? Date.now)();
  let kept = capabilities.get(deps);
  if (!kept || now - kept.at >= CAPABILITY_FRESH_MS) {
    const list = sendExtensionsRequest<unknown>("GET", "/v1/capabilities", undefined, {}, deps).then(capabilityList);
    kept = { at: now, list };
    capabilities.set(deps, kept);
    list.catch(() => { if (capabilities.get(deps)?.list === list) capabilities.delete(deps); });
  }
  return announces(await kept.list, NOTIFICATIONS_CAPABILITY);
}

/** Los avisos abiertos; `null` si el borde no los ofrece. Un fallo pasajero se lanza: quien llama conserva lo que tenía. */
export async function readNotices(scope: NoticeScope & { signal?: AbortSignal }, deps: ExtensionsTransportDeps = DEFAULT_DEPS, known?: KnownCapabilities): Promise<NoticeList | null> {
  try {
    if (!(await announced(deps, known))) return null;
    const list = noticeListOf(await sendExtensionsRequest<unknown>("GET", "/v1/notifications", undefined, scope, deps));
    if (!list) throw new ExtensionsApiError(502, "invalid_response");
    return list;
  } catch (error) {
    if (absent(error)) return null;
    throw error;
  }
}

const cleanName = (v: unknown): string | null => {
  const name = typeof v === "string" ? v.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim() : typeof v === "number" ? String(v) : "";
  return name ? name.slice(0, NAME_MAX) : null;
};
const at = (value: unknown, path: string): unknown => path.split(".").reduce<unknown>((v, key) => (isObject(v) && Object.hasOwn(v, key) ? v[key] : undefined), value);

/** De quién o de qué trata, leído con la sesión de la persona; `null` si no se puede. Un fallo pasajero se lanza, para volver a intentar. */
export async function readSubjectName(notice: Notice, scope: NoticeScope, deps: ExtensionsTransportDeps = DEFAULT_DEPS): Promise<string | null> {
  const { subject } = notice;
  try {
    if (subject.type === "conversation") {
      // Aparte: la campana está siempre montada y no debe cargar el puente de Mensajería al abrir la app.
      const { readConversation } = await import("./messaging-proxy.ts");
      return cleanName(at(await readConversation(subject.id, scope, deps), "contact.display_name"));
    }
    if (!subject.name_from) return null;
    const { tool, argument, path } = subject.name_from;
    // El Hub contesta `{ extension_id, tool, result }`.
    return cleanName(at(await invokeExtensionTool(notice.plugin_id, tool, { [argument]: subject.id }, scope, deps), `result.${path}`));
  } catch (error) {
    if (absent(error)) return null;
    throw error;
  }
}

/** `list: null` = sin campana. `stale`: la última lectura falló y se enseña lo anterior. */
export type NoticeState = { list: NoticeList | null; names: ReadonlyMap<string, string>; stale: boolean };
export const NO_NOTICES: NoticeState = { list: null, names: new Map(), stale: false };

export type NoticeWatch = { refresh(): void; stop(): void };
type WatchOptions = {
  scope: NoticeScope;
  deps?: ExtensionsTransportDeps;
  capabilities?: KnownCapabilities;
  onState: (state: NoticeState) => void;
  /** La página: con ella oculta no se pregunta, y al volver sí. */
  page?: Pick<Document, "visibilityState" | "addEventListener" | "removeEventListener"> | null;
};

/** Sigue los avisos de un workspace hasta `stop()`. Otro workspace es otro `watchNotices`: nunca se mezclan. */
export function watchNotices(options: WatchOptions): NoticeWatch {
  const { scope, onState } = options;
  const deps = options.deps ?? DEFAULT_DEPS;
  const now = deps.now ?? Date.now;
  const page = options.page === undefined ? (typeof document === "undefined" ? null : document) : options.page;
  const abort = new AbortController();
  const names = new Map<string, string>();
  const asked = sharedReads<string | null>((key) => {
    const notice = state.list?.items.find((n) => subjectKey(n) === key);
    return notice ? readSubjectName(notice, scope, deps) : Promise.resolve(null);
  }, { freshMs: CAPABILITY_FRESH_MS });
  let state = NO_NOTICES;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = false;
  let lastAt = Number.NEGATIVE_INFINITY;
  const emit = (next: NoticeState) => { if (!abort.signal.aborted) onState((state = next)); };

  async function fillNames(list: NoticeList) {
    const shown = noticeSections(list, { lang: "es" }).flatMap((section) => section.rows.map((row) => row.notice));
    const wanted = [...new Set(shown.map(subjectKey))];
    const before = names.size;
    let changed = false;
    await Promise.all(wanted.map(async (key) => {
      const name = await asked.read(key).catch(() => null);
      if (name && names.get(key) !== name) { names.set(key, name); changed = true; }
    }));
    if ((changed || names.size !== before) && state.list) emit({ ...state, names: new Map(names) });
  }

  async function read() {
    if (running || abort.signal.aborted) return;
    running = true;
    lastAt = now();
    clearTimeout(timer);
    try {
      const list = await readNotices({ ...scope, signal: abort.signal }, deps, options.capabilities);
      emit({ list, names: new Map(names), stale: false });
      if (list?.items.length) void fillNames(list);
    } catch {
      if (state.list) emit({ ...state, stale: true });
    } finally {
      running = false;
      if (!abort.signal.aborted) timer = setTimeout(tick, NOTICE_POLL_MS);
    }
  }
  const visible = () => !page || page.visibilityState !== "hidden";
  const tick = () => { if (visible()) void read(); };
  const refresh = () => { if (visible() && now() - lastAt >= MIN_GAP_MS) void read(); };
  page?.addEventListener("visibilitychange", refresh);
  tick();
  return {
    refresh,
    stop() {
      abort.abort();
      clearTimeout(timer);
      page?.removeEventListener("visibilitychange", refresh);
    },
  };
}
