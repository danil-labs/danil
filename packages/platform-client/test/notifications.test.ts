import assert from "node:assert/strict";
import { test } from "node:test";
import { ExtensionsApiError, type PluginRailItem } from "../src/extensions.ts";
import {
  NO_NOTICES,
  noticeListOf,
  noticeRailItem,
  noticeSections,
  type NoticeState,
  readNotices,
  readSubjectName,
  resolveNoticeText,
  subjectKey,
  watchNotices,
} from "../src/notifications.ts";

const SCOPE = { context: "ctx_1", workspaceId: "42", orgId: "org_1" };
const needsPerson = (n: number) => ({
  id: `ntf_${String(n).padStart(32, "0")}`,
  plugin_id: "ai.danil.messaging",
  plugin_name: null,
  key: "needs_human",
  icon: "user-round",
  screen: "inbox",
  title: { es: "{subject.name} necesita una persona", en: "{subject.name} needs a person" },
  body: { es: "Pidió hablar con una persona", en: "Asked to talk to a person" },
  subject: { type: "conversation", id: `cnv_${n}`, fallback: { es: "Un cliente", en: "A customer" } },
  opened_at: "2027-01-04T16:30:05.000Z",
});
const DEAL = {
  id: `ntf_${"a".repeat(32)}`,
  plugin_id: "com.acme.crm",
  plugin_name: { es: "Acme CRM", en: "Acme CRM" },
  key: "deal_stuck",
  icon: "briefcase",
  screen: "deals",
  title: { es: "{subject.name} espera tu respuesta", en: "{subject.name} awaits your reply" },
  body: null,
  subject: { type: "object", id: "deal_7", fallback: { es: "Un trato", en: "A deal" }, name_from: { tool: "deal_get", argument: "deal_id", path: "data.name" } },
  opened_at: "2027-01-04T16:31:05.000Z",
};
const listOf = (items: unknown[], groups: unknown[]) => ({ version: 1, total: items.length, groups, items });
const PEOPLE = { plugin_id: "ai.danil.messaging", plugin_name: null, key: "needs_human", title: { es: "Necesitan una persona", en: "Need a person" }, count: 1 };
const DEALS = { plugin_id: "com.acme.crm", plugin_name: { es: "Acme CRM", en: "Acme CRM" }, key: "deal_stuck", title: { es: "Tratos detenidos", en: "Stuck deals" }, count: 1 };
const CAPS = (status = "available") => ({ contract: "mvp-v1", items: [{ name: "notifications", version: 1, status }] });

function web(answer: (path: string, init?: RequestInit) => Response) {
  const paths: string[] = [];
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input)).pathname;
    if (path === "/v1/identity/csrf") return Response.json({ csrf_token: "csrf" });
    paths.push(path);
    return answer(path, init);
  }) as typeof fetch;
  return { paths, deps: { origin: "https://edge.test", fetcher } };
}

test("sin la capacidad anunciada no se pide la lista: no hay campana", async () => {
  for (const body of [CAPS("unavailable"), { items: [] }, {}]) {
    const { paths, deps } = web(() => Response.json(body));
    assert.equal(await readNotices(SCOPE, deps), null);
    assert.deepEqual(paths, ["/v1/capabilities"]);
  }
});

test("la lista se pide con el workspace y la sesión de la persona, y la capacidad una sola vez", async () => {
  const sent: Headers[] = [];
  const { paths, deps } = web((path, init) => {
    if (path === "/v1/capabilities") return Response.json(CAPS());
    sent.push(new Headers(init?.headers));
    return Response.json(listOf([needsPerson(1)], [PEOPLE]));
  });
  assert.equal((await readNotices(SCOPE, deps))?.items.length, 1);
  await readNotices(SCOPE, deps);
  assert.deepEqual(paths, ["/v1/capabilities", "/v1/notifications", "/v1/notifications"]);
  assert.equal(sent[0]?.get("X-Danil-Workspace"), "42");
  assert.equal(sent[0]?.get("X-Danil-Session"), "ctx_1");
});

test("sin permiso o sin ruta se oculta; un 503 se lanza para conservar lo que había", async () => {
  for (const status of [401, 403, 404, 405, 501]) {
    const { deps } = web((path) => (path === "/v1/capabilities" ? Response.json(CAPS()) : Response.json({}, { status })));
    assert.equal(await readNotices(SCOPE, deps), null, String(status));
  }
  const { deps } = web((path) => (path === "/v1/capabilities" ? Response.json(CAPS()) : Response.json({}, { status: 503 })));
  await assert.rejects(readNotices(SCOPE, deps), (e: unknown) => e instanceof ExtensionsApiError && e.status === 503);
});

test("un Desk que todavía no deja pasar la ruta se queda sin campana, sin error", async () => {
  const deskFetch = (async (_method: string, path: string) => {
    if (path === "/v1/capabilities") return { status: 200, body: CAPS() };
    throw { code: "invalid_request" };
  }) as never;
  assert.equal(await readNotices(SCOPE, { origin: null, deskFetch }), null);
});

test("un aviso mal formado se ignora sin perder los demás", () => {
  const list = noticeListOf(listOf([{ id: "x" }, needsPerson(1), { ...needsPerson(2), title: null }], [PEOPLE, { key: "x" }]));
  assert.deepEqual(list?.items.map((n) => n.subject.id), ["cnv_1"]);
  assert.equal(list?.groups.length, 1);
  assert.equal(noticeListOf({ items: "no" }), null);
});

test("los textos se resuelven en una pasada: un nombre con llaves se enseña tal cual", () => {
  const title = { es: "{subject.name} en {workspace.name}", en: "{subject.name} in {workspace.name}" };
  assert.equal(resolveNoticeText(title, { subject: "{workspace.name}", workspace: "Ventas" }, "es"), "{workspace.name} en Ventas");
  assert.equal(resolveNoticeText({ es: "{count} tratos", en: "{count} deals" }, { count: 3 }, "en"), "3 deals");
});

test("cada aviso declarado es un bloque; con más de cinco dice cuántos faltan, y el plugin ajeno lleva su nombre", () => {
  const people = Array.from({ length: 7 }, (_, i) => needsPerson(i + 1));
  const list = noticeListOf(listOf([...people, DEAL], [{ ...PEOPLE, count: 60 }, DEALS]))!;
  const names = new Map([[subjectKey(list.items[0]!), "María López"]]);
  const [first, second] = noticeSections(list, { lang: "es", names });
  assert.equal(first?.count, 60);
  assert.equal(first?.rows.length, 5);
  assert.equal(first?.hidden, 55);
  assert.equal(first?.rows[0]?.title, "María López necesita una persona");
  assert.equal(first?.rows[1]?.title, "Un cliente necesita una persona");
  assert.equal(first?.rows[0]?.plugin, null);
  assert.equal(second?.rows[0]?.plugin, "Acme CRM");
  assert.equal(second?.rows[0]?.body, null);
  assert.equal(noticeSections(list, { lang: "en" })[1]?.title, "Stuck deals");
});

test("abre la pantalla que declara el aviso; si ya no está, otra del mismo plugin, nunca de otro", () => {
  const rail = [
    { extensionId: "ai.danil.messaging", screen: "campaigns", key: "a" },
    { extensionId: "ai.danil.messaging", screen: "inbox", key: "b" },
  ] as unknown as PluginRailItem[];
  assert.equal(noticeRailItem(rail, { plugin_id: "ai.danil.messaging", screen: "inbox" })?.key, "b");
  assert.equal(noticeRailItem(rail, { plugin_id: "ai.danil.messaging", screen: "otra" })?.key, "a");
  assert.equal(noticeRailItem(rail, { plugin_id: "com.acme.crm", screen: "inbox" }), null);
});

test("el nombre sale de la conversación o de la herramienta que declara el plugin; si falla, queda el respaldo", async () => {
  const list = noticeListOf(listOf([needsPerson(1), DEAL], [PEOPLE, DEALS]))!;
  let args: unknown;
  const { paths, deps } = web((path, init) => {
    if (path.startsWith("/v1/messaging/")) return Response.json({ id: "cnv_1", contact: { display_name: " María\nLópez " } });
    args = JSON.parse(String(init?.body));
    return Response.json({ extension_id: "com.acme.crm", tool: "deal_get", result: { data: { name: "Flotilla Norte" } } });
  });
  assert.equal(await readSubjectName(list.items[0]!, SCOPE, deps), "María López");
  assert.equal(await readSubjectName(list.items[1]!, SCOPE, deps), "Flotilla Norte");
  assert.deepEqual(args, { arguments: { deal_id: "deal_7" } });
  assert.deepEqual(paths, ["/v1/messaging/conversations/cnv_1", "/v1/extensions/com.acme.crm/tools/deal_get:invoke"]);
  const denied = web(() => Response.json({}, { status: 403 }));
  assert.equal(await readSubjectName(list.items[0]!, SCOPE, denied.deps), null);
  assert.equal(await readSubjectName(list.items[1]!, SCOPE, denied.deps), null);
});

const settle = async () => { for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r)); };
function page() {
  const heard = new Set<() => void>();
  return {
    visibilityState: "visible" as DocumentVisibilityState,
    addEventListener: (_: string, fn: () => void) => void heard.add(fn),
    removeEventListener: (_: string, fn: () => void) => void heard.delete(fn),
    show(state: DocumentVisibilityState) { this.visibilityState = state; for (const fn of heard) fn(); },
    heard,
  };
}

test("seguir los avisos: pinta con respaldo, luego con nombre, y un fallo conserva la lista marcada como vieja", async () => {
  let clock = 0;
  let status = 200;
  const { deps } = web((path) => {
    if (path === "/v1/capabilities") return Response.json(CAPS());
    if (path === "/v1/notifications") return status === 200 ? Response.json(listOf([needsPerson(1)], [PEOPLE])) : Response.json({}, { status });
    return Response.json({ contact: { display_name: "María López" } });
  });
  const seen: NoticeState[] = [];
  const watch = watchNotices({ scope: SCOPE, deps: { ...deps, now: () => clock }, onState: (s) => seen.push(s), page: page() as never });
  await settle();
  assert.equal(seen[0]?.names.size, 0);
  assert.equal([...seen.at(-1)!.names.values()][0], "María López");
  status = 503;
  clock += 10_000;
  watch.refresh();
  await settle();
  assert.equal(seen.at(-1)?.stale, true);
  assert.equal(seen.at(-1)?.list?.items.length, 1);
  watch.stop();
});

test("con la página oculta no pregunta, al volver sí, y al parar deja de oír y de avisar", async () => {
  const { paths, deps } = web((path) => Response.json(path === "/v1/capabilities" ? CAPS() : listOf([], [])));
  const view = page();
  view.visibilityState = "hidden";
  const seen: NoticeState[] = [];
  const watch = watchNotices({ scope: SCOPE, deps, onState: (s) => seen.push(s), page: view as never });
  await settle();
  assert.deepEqual(paths, []);
  view.show("visible");
  view.show("visible");
  await settle();
  assert.equal(paths.filter((p) => p === "/v1/notifications").length, 1);
  watch.stop();
  assert.equal(view.heard.size, 0);
  const before = seen.length;
  view.show("visible");
  await settle();
  assert.equal(seen.length, before);
  assert.deepEqual(NO_NOTICES.list, null);
});

test("con las capacidades que la app ya leyó no las vuelve a pedir, y sin `notifications` no pide nada", async () => {
  const { paths, deps } = web(() => Response.json(listOf([], [])));
  assert.deepEqual(await readNotices(SCOPE, deps, () => new Set(["notifications"])), { items: [], groups: [], total: 0 });
  assert.deepEqual(paths, ["/v1/notifications"]);
  assert.equal(await readNotices(SCOPE, deps, () => new Set(["machines"])), null);
  assert.equal(await readNotices(SCOPE, deps, () => null), null);
  assert.equal(paths.length, 1);
});

test("un nombre que falló de forma pasajera se vuelve a pedir; uno negado, no", async () => {
  for (const [status, asks] of [[503, 2], [403, 1]] as const) {
    let clock = 0;
    let first = true;
    const { paths, deps } = web((path) => {
      if (path === "/v1/notifications") return Response.json(listOf([needsPerson(1)], [PEOPLE]));
      if (first) { first = false; return Response.json({}, { status }); }
      return Response.json({ contact: { display_name: "María\u202e López" } });
    });
    const seen: NoticeState[] = [];
    const watch = watchNotices({ scope: SCOPE, deps: { ...deps, now: () => clock }, capabilities: () => new Set(["notifications"]), onState: (s) => seen.push(s), page: page() as never });
    await settle();
    assert.equal(seen.at(-1)?.names.size, 0);
    clock += 10_000;
    watch.refresh();
    await settle();
    assert.equal(paths.filter((p) => p.startsWith("/v1/messaging/")).length, asks);
    assert.deepEqual([...seen.at(-1)!.names.values()], status === 503 ? ["María López"] : []);
    watch.stop();
  }
});
