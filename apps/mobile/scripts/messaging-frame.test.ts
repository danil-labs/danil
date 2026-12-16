/**
 * El puente de Mensajería en `/m/chats` (`src/lib/messagingFrame.ts`): de dónde viene el
 * `<iframe>`, a qué borde va el proxy, el contexto de teléfono que recibe y cómo se lee cada
 * mensaje, sin colgar nunca una petición.
 *
 *   node --test apps/mobile/scripts/messaging-frame.test.ts
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_EDGE_ORIGIN,
  DEFAULT_MESSAGING_URL,
  FRAME_SANDBOX,
  contextMessage,
  frameState,
  hostContextChanged,
  initializeResult,
  messagingEdgeOrigin,
  messagingUrl,
  postIfFrameMatches,
  proxyError,
  readFrameMessage,
  requestsInventoryModule,
  resolveAllowedMobileFrameUrl,
  safeLink,
  type HostContext,
} from "../src/lib/messagingFrame.ts";

const CONTEXT: HostContext = { orgId: "org_1", workspaceId: "42", dark: true, viewport: { width: 390, height: 700 }, touch: true };
const FRAME = { origin: "https://messaging.danil.ai", window: { id: "frame" } };
const from = (data: unknown, overrides: Partial<{ origin: string; source: unknown }> = {}) => ({
  origin: overrides.origin ?? FRAME.origin,
  source: "source" in overrides ? overrides.source : FRAME.window,
  data,
});

test("el <iframe> solo carga orígenes de Danil Messaging", () => {
  assert.equal(messagingUrl({}), DEFAULT_MESSAGING_URL);
  assert.equal(messagingUrl({ EXPO_PUBLIC_DANIL_MESSAGING_URL: "https://messaging.danil.ai/inbox" }), "https://messaging.danil.ai/inbox");
  // `messaging-staging` se retiró: ya no es un origen de Danil Messaging.
  assert.equal(messagingUrl({ EXPO_PUBLIC_DANIL_MESSAGING_URL: "https://messaging-staging.danil.ai" }), DEFAULT_MESSAGING_URL);
  assert.equal(messagingUrl({ EXPO_PUBLIC_DANIL_MESSAGING_URL: "https://evil.example" }), DEFAULT_MESSAGING_URL);
  assert.equal(messagingUrl({ EXPO_PUBLIC_DANIL_MESSAGING_URL: "no es url" }), DEFAULT_MESSAGING_URL);
});

test("el proxy va al borde de la compilación, solo https", () => {
  assert.equal(messagingEdgeOrigin({}), DEFAULT_EDGE_ORIGIN);
  assert.equal(messagingEdgeOrigin({ EXPO_PUBLIC_DANIL_EDGE_ORIGIN: "https://api.danil.ai/" }), "https://api.danil.ai");
  assert.equal(messagingEdgeOrigin({ EXPO_PUBLIC_DANIL_EDGE_ORIGIN: "http://api.danil.ai" }), DEFAULT_EDGE_ORIGIN);
  assert.equal(messagingEdgeOrigin({ EXPO_PUBLIC_DANIL_EDGE_ORIGIN: "https://u:p@api.danil.ai" }), DEFAULT_EDGE_ORIGIN);
});

test("el contexto lleva organización, workspace, tema y que es un teléfono", () => {
  assert.deepEqual(contextMessage(CONTEXT), {
    type: "danil:context",
    mode: "proxy",
    orgId: "org_1",
    workspaceId: "42",
    theme: "dark",
    platform: "mobile",
    viewport: { width: 390, height: 700 },
    safeAreaInsets: { top: 0, right: 0, bottom: 0, left: 0 },
    deviceCapabilities: { touch: true, hover: false },
  });
  // Lo del teléfono es idéntico en `danil:context` y en `hostContext`: nunca parpadea a null entre los dos.
  const message = contextMessage(CONTEXT);
  const host = hostContextChanged(CONTEXT).params;
  for (const key of ["platform", "viewport", "safeAreaInsets", "deviceCapabilities", "orgId", "workspaceId", "theme"] as const) {
    assert.deepEqual(message[key as keyof typeof message], host[key as keyof typeof host], key);
  }
  const changed = hostContextChanged({ ...CONTEXT, dark: false, viewport: null });
  assert.equal(changed.method, "ui/notifications/host-context-changed");
  assert.equal(changed.params.theme, "light");
  assert.equal(changed.params.platform, "mobile");
  assert.equal("viewport" in changed.params, false);
  assert.deepEqual(changed.params.safeAreaInsets, { top: 0, right: 0, bottom: 0, left: 0 });
  const init = initializeResult(7, CONTEXT);
  assert.equal(init.id, 7);
  assert.equal(init.result.hostCapabilities.proxyHttp, true);
  assert.equal(init.result.hostContext.workspaceId, "42");
  assert.equal(init.result.hostContext.deviceCapabilities.touch, true);

  // Campos aditivos del contrato del puente (G4/G5): se propagan igual en danil:context y hostContext.
  const enriched: HostContext = {
    ...CONTEXT,
    orgName: "Acme",
    orgKind: "organization",
    planKey: "team",
    planLabel: "Business",
    capabilities: ["org-switcher"],
  };
  const enrichedCtx = contextMessage(enriched);
  const enrichedHost = hostContextChanged(enriched).params;
  const enrichedInit = initializeResult(8, enriched).result.hostContext;
  for (const target of [enrichedCtx, enrichedHost, enrichedInit]) {
    assert.equal(target.orgName, "Acme");
    assert.equal(target.orgKind, "organization");
    assert.equal(target.planKey, "team");
    assert.equal(target.planLabel, "Business");
    assert.deepEqual(target.capabilities, ["org-switcher"]);
  }
});

test("solo se escucha a la ventana y al origen exactos del <iframe>", () => {
  assert.deepEqual(readFrameMessage(from({ type: "danil:ready" }), FRAME), { kind: "ready" });
  assert.deepEqual(readFrameMessage(from({ type: "danil:ready" }, { origin: "https://evil.example" }), FRAME), { kind: "ignored" });
  assert.deepEqual(readFrameMessage(from({ type: "danil:ready" }, { source: { id: "otra" } }), FRAME), { kind: "ignored" });
  assert.deepEqual(readFrameMessage(from({ type: "danil:ready" }), { origin: FRAME.origin, window: null }), { kind: "ignored" });
  assert.deepEqual(readFrameMessage(from("texto"), FRAME), { kind: "ignored" });
  assert.deepEqual(readFrameMessage(from({ jsonrpc: "2.0", id: 1, method: "ui/initialize" }), FRAME), { kind: "initialize", id: 1 });
});

test("danil/http se normaliza: sin método es GET y los encabezados que no son texto se caen", () => {
  const msg = readFrameMessage(
    from({ jsonrpc: "2.0", id: "r1", method: "danil/http", params: { path: "/v1/connectors/catalog", headers: { Accept: "application/json", Bad: 3 } } }),
    FRAME,
  );
  assert.deepEqual(msg, { kind: "http", id: "r1", params: { method: "GET", path: "/v1/connectors/catalog", headers: { Accept: "application/json" }, body: undefined } });
  assert.deepEqual(readFrameMessage(from({ jsonrpc: "2.0", method: "danil/http", params: {} }), FRAME), { kind: "ignored" });
});

test("enlaces y descargas del <iframe>: solo https", () => {
  assert.equal(safeLink("https://danil.ai/x"), "https://danil.ai/x");
  for (const raw of ["http://danil.ai", "javascript:alert(1)", "data:text/html,x", "https://u:p@danil.ai", 3, null]) {
    assert.equal(safeLink(raw), null);
  }
  assert.deepEqual(readFrameMessage(from({ method: "ui/open-link", params: { url: "https://danil.ai" } }), FRAME), { kind: "open", url: "https://danil.ai/" });
  assert.deepEqual(readFrameMessage(from({ method: "ui/download", params: { url: "javascript:x" } }), FRAME), { kind: "ignored" });
  assert.deepEqual(readFrameMessage(from({ jsonrpc: "2.0", method: "danil/org-switcher:open" }), FRAME), { kind: "open_org_switcher" });
  assert.deepEqual(readFrameMessage(from({ jsonrpc: "2.0", id: 3, method: "danil/org-switcher:open" }), FRAME), { kind: "open_org_switcher", id: 3 });
  assert.deepEqual(readFrameMessage(from({ method: "danil/org-switcher:open" }), FRAME), { kind: "ignored" });
  assert.deepEqual(readFrameMessage(from({ jsonrpc: "1.0", method: "danil/org-switcher:open" }), FRAME), { kind: "ignored" });
  assert.deepEqual(readFrameMessage(from({ type: "danil/org-switcher:open" }), FRAME), { kind: "ignored" });
  assert.deepEqual(readFrameMessage(from({ jsonrpc: "2.0", method: "danil/org-switcher:open" }, { origin: "https://evil.example" }), FRAME), { kind: "ignored" });
});

test("una petición que no llegó responde error: el <iframe> nunca se queda esperando", () => {
  assert.deepEqual(proxyError(5, new Error("fetch failed"), false), { jsonrpc: "2.0", id: 5, error: { code: -32000, message: "fetch failed" } });
  assert.deepEqual(proxyError(5, new Error("aborted"), true), { jsonrpc: "2.0", id: 5, error: { code: -32001, message: "request_cancelled" } });
  assert.equal(proxyError(5, "x", false).error.message, "proxy_request_failed");
});

test("estados de la pantalla: elegir workspace, sin red, cargando, lista y sin respuesta", () => {
  const base = { orgId: "org_1", workspaceId: "42", workspacesLoading: false, online: true, loaded: false, timedOut: false };
  assert.equal(frameState(base), "loading");
  assert.equal(frameState({ ...base, loaded: true }), "ready");
  assert.equal(frameState({ ...base, timedOut: true }), "timeout");
  assert.equal(frameState({ ...base, loaded: true, timedOut: true }), "ready");
  assert.equal(frameState({ ...base, online: false, loaded: true }), "offline");
  assert.equal(frameState({ ...base, orgId: null, workspaceId: null }), "choose_workspace");
  assert.equal(frameState({ ...base, orgId: null, workspaceId: null, workspacesLoading: true }), "loading");
  assert.equal(frameState({ ...base, orgId: null }), "loading");
  // Con organización pero sin workspace nunca se abre el <iframe> con workspaceId: null.
  assert.equal(frameState({ ...base, workspaceId: null }), "choose_workspace");
  assert.equal(frameState({ ...base, workspaceId: null, workspacesLoading: true }), "loading");
});

test("resolveAllowedMobileFrameUrl valida entry contra manifiesto, origen y compuerta de inventario", () => {
  const manifestEntries = [
    "https://messaging.danil.ai/?module=inbox&hide_agent_list=1",
    "https://messaging.danil.ai/?module=campaigns&hide_agent_list=1",
    "https://crm.example.com/deals",
  ];

  // Acepta entradas válidas del manifiesto o de messaging.danil.ai
  assert.equal(
    resolveAllowedMobileFrameUrl({
      requestedEntry: "https://messaging.danil.ai/?module=campaigns&hide_agent_list=1",
      fallbackUrl: DEFAULT_MESSAGING_URL,
      manifestEntries,
      inventoryInstalled: false,
    }),
    "https://messaging.danil.ai/?module=campaigns&hide_agent_list=1",
  );
  assert.equal(
    resolveAllowedMobileFrameUrl({
      requestedEntry: "https://crm.example.com/deals",
      fallbackUrl: DEFAULT_MESSAGING_URL,
      manifestEntries,
      inventoryInstalled: false,
    }),
    "https://crm.example.com/deals",
  );

  // Bloquea ?module=inventory (incluyendo mayúsculas y parámetro repetido) si ai.danil.inventory no está instalado
  for (const invUrl of [
    "https://messaging.danil.ai/?module=inventory&hide_agent_list=1",
    "https://messaging.danil.ai/?module=INVENTORY",
    "https://messaging.danil.ai/?module=inbox&module=inventory",
  ]) {
    assert.equal(requestsInventoryModule(invUrl), true, `must detect inventory in ${invUrl}`);
    assert.equal(
      resolveAllowedMobileFrameUrl({
        requestedEntry: invUrl,
        fallbackUrl: DEFAULT_MESSAGING_URL,
        manifestEntries,
        inventoryInstalled: false,
      }),
      DEFAULT_MESSAGING_URL,
      `must block ${invUrl} when inventory is not installed`,
    );
  }
  assert.equal(
    resolveAllowedMobileFrameUrl({
      requestedEntry: "https://messaging.danil.ai/?module=inventory&hide_agent_list=1",
      fallbackUrl: DEFAULT_MESSAGING_URL,
      manifestEntries,
      inventoryInstalled: true,
    }),
    "https://messaging.danil.ai/?module=inventory&hide_agent_list=1",
  );

  // Rechaza credenciales, @ vacío, espacios/control, http:, puerto no estándar, IP literal y orígenes ajenos
  for (const bad of [
    "https://user:pass@messaging.danil.ai/?module=inbox",
    "https://@messaging.danil.ai/?module=inbox",
    " https://messaging.danil.ai/?module=inbox",
    "http://messaging.danil.ai/?module=inbox",
    "https://messaging.danil.ai:8443/?module=inbox",
    "https://127.0.0.1/?module=inbox",
    "https://evil.example/?module=inbox",
    "javascript:alert(1)",
  ]) {
    assert.equal(
      resolveAllowedMobileFrameUrl({
        requestedEntry: bad,
        fallbackUrl: DEFAULT_MESSAGING_URL,
        manifestEntries,
        inventoryInstalled: true,
      }),
      DEFAULT_MESSAGING_URL,
      `must reject ${bad}`,
    );
  }

  // readFrameMessage rechaza origen opaco "null"
  assert.deepEqual(
    readFrameMessage(from({ type: "danil:ready" }, { origin: "null" }), { origin: "null", window: FRAME.window }),
    { kind: "ignored" },
  );

  // initializeResult permite desactivar proxyHttp para orígenes externos
  assert.equal(initializeResult(9, CONTEXT, { proxyHttp: false }).result.hostCapabilities.proxyHttp, false);
});

test("postIfFrameMatches impide fugas cross-origin o tras aborto/remontaje en danil/http y SSE", () => {
  const delivered: Array<{ payload: unknown; origin: string }> = [];
  const winA = { postMessage: (payload: unknown, origin: string) => delivered.push({ payload, origin }) };
  const winB = { postMessage: () => { throw new Error("must not post to swapped iframe"); } };

  // Coincide ventana, origen y señal activa -> entrega al origen fijado
  assert.equal(
    postIfFrameMatches(
      { window: winA, origin: "https://messaging.danil.ai" },
      { window: winA, origin: "https://messaging.danil.ai" },
      { aborted: false },
      { ok: 1 },
    ),
    true,
  );
  assert.deepEqual(delivered, [{ payload: { ok: 1 }, origin: "https://messaging.danil.ai" }]);

  // Petición abortada -> descarta respuesta
  assert.equal(
    postIfFrameMatches(
      { window: winA, origin: "https://messaging.danil.ai" },
      { window: winA, origin: "https://messaging.danil.ai" },
      { aborted: true },
      { secret: true },
    ),
    false,
  );

  // Cambio de origen hacia un plugin externo mientras estaba en vuelo -> descarta respuesta
  assert.equal(
    postIfFrameMatches(
      { window: winA, origin: "https://messaging.danil.ai" },
      { window: winB, origin: "https://crm.example.com" },
      { aborted: false },
      { secret: true },
    ),
    false,
  );

  // Remontaje de iframe en el mismo origen -> descarta respuesta de la instancia previa
  assert.equal(
    postIfFrameMatches(
      { window: winA, origin: "https://messaging.danil.ai" },
      { window: winB, origin: "https://messaging.danil.ai" },
      { aborted: false },
      { secret: true },
    ),
    false,
  );

  // Origen opaco "null" -> siempre rechazado
  assert.equal(
    postIfFrameMatches(
      { window: winA, origin: "null" },
      { window: winA, origin: "null" },
      { aborted: false },
      { secret: true },
    ),
    false,
  );
  assert.equal(delivered.length, 1);
});

