import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createRoot, createSignal } from "solid-js";
import {
  approveExtensionProposal,
  clearCachedResolvedExtensions,
  CORE_EXTENSION_ID,
  createConnectorSecretConnection,
  DEFAULT_PLUGIN_RAIL_PREFS,
  EXTENSIONS_CHANGED_EVENT,
  EXTENSIONS_RESOLVED_TTL_MS,
  ExtensionsApiError,
  extractResolvedRailItems,
  getResolvedExtensions,
  installExtension,
  INVENTORY_EXTENSION_ID,
  isSafeHttpsUrl,
  listExtensionProposals,
  listExtensions,
  MAX_PINNED_PLUGIN_RAIL_ITEMS,
  MESSAGING_EXTENSION_ID,
  movePinnedPluginRailItem,
  parsePluginEntryTarget,
  peekExtensionInstallation,
  pinPluginRailItem,
  pluginFrameBaseKey,
  readCachedResolvedExtensions,
  registerPrivateExtension,
  rejectExtensionProposal,
  removeExtension,
  reorderPinnedPluginRailItems,
  resetExtensionsReadCache,
  resolveExtensionInstallation,
  resolvePluginRail,
  resolvePluginRailBadge,
  unpinPluginRailItem,
  type ExtensionCatalogItem,
  type PluginRailItem,
} from "../../../../packages/platform-client/src/extensions.ts";
import { isInventoryProxyPath } from "../../../../packages/platform-client/src/messaging-proxy.ts";
import {
  extensionActionErrorKind,
  extensionAllowedHosts,
  extensionConnectionProvider,
  extensionFaces,
  extensionHasMessagingChannels,
  extensionIsLocalStdio,
  extensionOAuthConnections,
  extensionInstallable,
  extensionUsesAgentConnection,
  agentConnectionView,
  scopeWords,
  extensionRequiresSecretConnection,
  extensionSecretAuthConfig,
  extensionSecretSlot,
  findExtensionByIntent,
  localizedExtensionText,
  parsePrivateExtensionManifestInput,
  partitionExtensions,
  pendingExtensionProposals,
  requiresPlanUpgrade,
  extensionConnectMode,
} from "../../../../packages/features/settings/src/model/extensions.ts";
import {
  resolveExtensionScope,
  watchResolvedExtensions,
  type ResolvedExtensionsState,
} from "../../../../packages/shell/src/shell/extensions-gate-core.ts";
import { loadExtensionsSnapshot } from "../../../../packages/features/settings/src/queries/extensions.ts";

function makeStorage(): Storage {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
    clear: () => map.clear(),
    key: (i: number) => [...map.keys()][i] ?? null,
    get length() {
      return map.size;
    },
  };
}

function jsonResponse(body: unknown, status = 200, contentType = "application/json"): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": contentType },
  });
}

function sampleCatalogItem(overrides: Partial<ExtensionCatalogItem> = {}): ExtensionCatalogItem {
  return {
    id: INVENTORY_EXTENSION_ID,
    slug: "inventory",
    version: "1.0.0",
    publisher: { id: "danil", name: "Danil", tier: "first_party" },
    removable: true,
    default_installed: false,
    plan_minimum: "pro",
    display: {
      name: { es: "Inventario", en: "Inventory" },
      summary: { es: "Catálogos y existencias.", en: "Catalogs and stock." },
    },
    installed: false,
    status: null,
    installation_id: null,
    tools_count: 12,
    has_channel_face: true,
    has_ui_face: true,
    has_connections_face: false,
    ...overrides,
  };
}

test("extensions client covers catalog, proposals, private registration and structured errors", async () => {
  resetExtensionsReadCache();
  const storage = makeStorage();
  const calls: { method: string; url: string; csrf: string | null; idem: string | null; body: unknown }[] = [];

  const fetcher: typeof fetch = async (input, init) => {
    const url = String(input);
    const method = (init?.method ?? "GET").toUpperCase();
    const headers = new Headers(init?.headers);
    const parsedBody = typeof init?.body === "string" && init.body ? JSON.parse(init.body) : null;
    calls.push({
      method,
      url,
      csrf: headers.get("x-csrf-token"),
      idem: headers.get("idempotency-key"),
      body: parsedBody,
    });

    if (url.endsWith("/v1/identity/csrf")) return jsonResponse({ csrf_token: "csrf-ext-1" });
    if (method === "GET" && url.endsWith("/v1/extensions")) {
      return jsonResponse({
        organization_id: "org_1",
        is_admin: true,
        plan: "pro",
        items: [sampleCatalogItem()],
      });
    }
    if (method === "GET" && url.endsWith("/v1/extensions/proposals")) {
      return jsonResponse({
        items: [
          {
            proposal_id: "prop_1",
            extension_id: INVENTORY_EXTENSION_ID,
            requested_by_actor: "task",
            reason: "Necesito consultar stock",
            status: "pending",
            created_at: "2026-12-15T00:00:00Z",
          },
        ],
      });
    }
    if (method === "POST" && url.endsWith("/v1/extensions/ai.danil.inventory/install")) {
      return jsonResponse(
        {
          installation_id: "inst_1",
          organization_id: "org_1",
          extension_id: INVENTORY_EXTENSION_ID,
          version: "1.0.0",
          status: "active",
          connection_id: null,
          tools_sha256: null,
          installed_at: "2026-12-15T00:00:00Z",
          updated_at: "2026-12-15T00:00:00Z",
        },
        201,
      );
    }
    if (method === "POST" && url.endsWith("/v1/extensions/ai.danil.paid/install")) {
      return jsonResponse({ code: "plan_upgrade_required", status: 403 }, 403, "application/problem+json");
    }
    if (method === "DELETE" && url.endsWith("/v1/extensions/ai.danil.core")) {
      return jsonResponse({ code: "extension_not_removable", status: 403 }, 403, "application/problem+json");
    }
    if (method === "POST" && url.endsWith("/v1/extensions/proposals/prop_1:approve")) {
      return jsonResponse({
        proposal: { proposal_id: "prop_1", extension_id: INVENTORY_EXTENSION_ID, requested_by_actor: "task", reason: null, status: "approved", created_at: "2026-12-15T00:00:00Z" },
      });
    }
    if (method === "POST" && url.endsWith("/v1/extensions/proposals/prop_2:reject")) {
      return jsonResponse({
        proposal: { proposal_id: "prop_2", extension_id: INVENTORY_EXTENSION_ID, requested_by_actor: "task", reason: null, status: "rejected", created_at: "2026-12-15T00:00:00Z" },
      });
    }
    if (method === "POST" && url.endsWith("/v1/extensions/private")) {
      return jsonResponse(
        {
          manifest: (parsedBody as { manifest: Record<string, unknown> }).manifest,
          installation: {
            installation_id: "inst_priv",
            organization_id: "org_1",
            extension_id: "org.acme.crm",
            version: "1.0.0",
            status: "active",
            connection_id: null,
            tools_sha256: null,
            installed_at: "2026-12-15T00:00:00Z",
            updated_at: "2026-12-15T00:00:00Z",
          },
        },
        201,
      );
    }
    return jsonResponse({ code: "not_found" }, 404, "application/problem+json");
  };

  const deps = { origin: "https://edge.danil.ai", fetcher, storage };
  const opts = { context: "ctx_1", orgId: "org_1" };

  const catalog = await listExtensions(opts, deps);
  assert.equal(catalog.organization_id, "org_1");
  assert.equal(catalog.is_admin, true);
  assert.equal(catalog.items.length, 1);

  const proposals = await listExtensionProposals(opts, deps);
  assert.equal(proposals.length, 1);
  assert.equal(proposals[0].proposal_id, "prop_1");

  const installed = await installExtension(INVENTORY_EXTENSION_ID, {}, opts, deps);
  assert.equal(installed.status, "active");

  await assert.rejects(
    () => installExtension("ai.danil.paid", {}, opts, deps),
    (err: unknown) => err instanceof ExtensionsApiError && err.status === 403 && err.code === "plan_upgrade_required",
  );

  await assert.rejects(
    () => removeExtension(CORE_EXTENSION_ID, opts, deps),
    (err: unknown) => err instanceof ExtensionsApiError && err.status === 403 && err.code === "extension_not_removable",
  );

  const approved = await approveExtensionProposal("prop_1", opts, deps);
  assert.equal(approved.proposal.status, "approved");

  const rejected = await rejectExtensionProposal("prop_2", opts, deps);
  assert.equal(rejected.proposal.status, "rejected");

  const priv = await registerPrivateExtension({ manifest: { id: "org.acme.crm", version: "1.0.0" } }, opts, deps);
  assert.equal(priv.installation.extension_id, "org.acme.crm");

  const installCall = calls.find((c) => c.url.endsWith("/v1/extensions/ai.danil.inventory/install"));
  assert.ok(installCall?.csrf, "write sends X-CSRF-Token");
  assert.ok(installCall?.idem, "write sends Idempotency-Key");
});

test("resolved extensions cache lasts 24h, deduplicates reads and degrades safely when Hub is down", async () => {
  resetExtensionsReadCache();
  const storage = makeStorage();
  let nowMs = 1_700_000_000_000;
  const now = () => nowMs;
  let fetchCount = 0;
  let mode: "without_inventory" | "with_inventory" | "down_503" = "without_inventory";

  const fetcher: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes("/v1/extensions/resolved")) {
      fetchCount++;
      if (mode === "down_503") return jsonResponse({ code: "service_unavailable" }, 503, "application/problem+json");
      const nowSec = Math.floor(nowMs / 1000);
      return jsonResponse({
        jws: "signed.jws",
        document: {
          organization_id: "org_new",
          issued_at: nowSec,
          expires_at: nowSec + 86_400,
          extensions: [
            { extension: CORE_EXTENSION_ID, slug: "core", status: "active" },
            ...(mode === "with_inventory"
              ? [{ extension: INVENTORY_EXTENSION_ID, slug: "inventory", status: "active" }]
              : []),
          ],
        },
      });
    }
    return jsonResponse({}, 404);
  };

  const deps = { origin: "https://edge.danil.ai", fetcher, storage, now };

  // Dos llamadas concurrentes comparten una sola lectura HTTP.
  const [r1, r2] = await Promise.all([
    resolveExtensionInstallation({ extensionId: INVENTORY_EXTENSION_ID, orgId: "org_new", context: "ctx_new" }, deps),
    resolveExtensionInstallation({ extensionId: INVENTORY_EXTENSION_ID, orgId: "org_new", context: "ctx_new" }, deps),
  ]);
  assert.equal(fetchCount, 1);
  assert.equal(r1.installed, false);
  assert.equal(r1.source, "live");
  assert.equal(r2.installed, false);
  assert.equal(peekExtensionInstallation("org_new", INVENTORY_EXTENSION_ID, deps), false);

  // Hub cae (503) dentro de 24 h: usa caché local (false).
  resetExtensionsReadCache();
  mode = "down_503";
  nowMs += 60 * 60 * 1000;
  const fromCache = await resolveExtensionInstallation(
    { extensionId: INVENTORY_EXTENSION_ID, orgId: "org_new", context: "ctx_new" },
    deps,
  );
  assert.equal(fromCache.installed, false);
  assert.equal(fromCache.source, "cache");

  // Pasan más de 24 h sin Hub: la caché caduca y primera parte degrada a visible; terceros a oculto.
  resetExtensionsReadCache();
  nowMs += EXTENSIONS_RESOLVED_TTL_MS;
  assert.equal(readCachedResolvedExtensions("org_new", deps), null);
  const degradedInventory = await resolveExtensionInstallation(
    { extensionId: INVENTORY_EXTENSION_ID, orgId: "org_new", context: "ctx_new" },
    deps,
  );
  assert.equal(degradedInventory.installed, true);
  assert.equal(degradedInventory.source, "degraded_first_party");

  resetExtensionsReadCache();
  const degradedThirdParty = await resolveExtensionInstallation(
    { extensionId: "com.google.calendar", orgId: "org_new", context: "ctx_new" },
    deps,
  );
  assert.equal(degradedThirdParty.installed, false);
  assert.equal(degradedThirdParty.source, "degraded_closed");

  // Con Hub vivo e Inventario instalado, la caché se actualiza a true.
  resetExtensionsReadCache();
  clearCachedResolvedExtensions("org_new", deps);
  mode = "with_inventory";
  const liveInstalled = await getResolvedExtensions({ orgId: "org_new", context: "ctx_new" }, deps);
  assert.equal(liveInstalled.document.extensions.length, 2);
  assert.equal(peekExtensionInstallation("org_new", INVENTORY_EXTENSION_ID, deps), true);
});

test("settings extensions model partitions installed/needs_review/available, plan gate and private manifest", () => {
  const core = sampleCatalogItem({
    id: CORE_EXTENSION_ID,
    slug: "core",
    removable: false,
    default_installed: true,
    plan_minimum: "free",
    installed: true,
    status: "active",
  });
  const drifted = sampleCatalogItem({
    id: "com.google.calendar",
    slug: "google-calendar",
    publisher: { id: "google", tier: "verified" },
    installed: false,
    status: "needs_review",
  });
  const inv = sampleCatalogItem({ installed: false, status: null });

  const { installed, available } = partitionExtensions([inv, drifted, core]);
  assert.deepEqual(installed.map((i) => i.id), [CORE_EXTENSION_ID, "com.google.calendar"]);
  assert.deepEqual(available.map((i) => i.id), [INVENTORY_EXTENSION_ID]);

  assert.equal(requiresPlanUpgrade(inv, "free"), true);
  assert.equal(requiresPlanUpgrade(inv, "pro"), false);
  assert.equal(requiresPlanUpgrade(core, "free"), false);

  const github = sampleCatalogItem({
    id: "ai.danil.github",
    slug: "github",
    plan_minimum: "free",
    installed: true,
    status: "active",
    has_connections_face: true,
    manifest: {
      auth: [{ id: "github_oauth", kind: "oauth2", provider: "github" }],
      connections: [{ id: "github_account", kind: "oauth_account", auth: "github_oauth", providers: ["github"] }],
    },
  });
  const messaging = sampleCatalogItem({
    id: MESSAGING_EXTENSION_ID,
    slug: "messaging",
    installed: true,
    status: "active",
    has_connections_face: true,
    manifest: {
      connections: [{ id: "channels", kind: "messaging_channel", providers: ["whatsapp", "web"] }],
    },
  });
  // En Free ningún plugin de Danil se instala, aunque declare `plan_minimum: "free"`.
  assert.equal(requiresPlanUpgrade(github, "free"), true);
  assert.equal(requiresPlanUpgrade(github, "pro"), false);
  const privateFree = sampleCatalogItem({
    id: "org.acme.crm",
    slug: "crm",
    plan_minimum: "free",
    publisher: { id: "org_acme", name: "Acme", tier: "organization" },
  });
  assert.equal(requiresPlanUpgrade(privateFree, "free"), false);
  assert.deepEqual(extensionOAuthConnections(github), [{ id: "github_account", title: null, providers: ["github"], scopes: [], prerequisite: null }]);
  assert.deepEqual(extensionOAuthConnections(inv), []);

  // Cloudflare declara una cuenta OAuth y token: la cuenta se conecta por OAuth mientras el servidor la ofrezca
  // (`GET /v1/extensions/{id}/connections`); el token sellado solo cuando dice `not_offered`. Nada fijo por proveedor.
  const cloudflare = sampleCatalogItem({
    id: "ai.danil.cloudflare",
    slug: "cloudflare",
    has_connections_face: true,
    manifest: {
      auth: [
        { id: "cloudflare_oauth", kind: "oauth2", provider: "cloudflare", scopes: ["user:read", "account:read"] },
        { id: "cloudflare_token", kind: "secret" },
      ],
      connections: [
        { id: "cloudflare_account", kind: "oauth_account", auth: "cloudflare_oauth", providers: ["cloudflare"] },
        { id: "cloudflare_api_token", kind: "api_token", auth: "cloudflare_token", providers: ["cloudflare"] },
      ],
    },
  });
  assert.deepEqual(extensionOAuthConnections(cloudflare).map((c) => [c.id, c.scopes]), [["cloudflare_account", ["user:read", "account:read"]]]);
  assert.equal(extensionConnectMode(cloudflare, null), "oauth");
  assert.equal(extensionConnectMode(cloudflare, [{ status: "not_connected" }]), "oauth");
  assert.equal(extensionConnectMode(cloudflare, [{ status: "not_offered" }]), "secret");
  const tokenOnly = sampleCatalogItem({
    id: "org.acme.crm",
    slug: "crm",
    has_connections_face: true,
    manifest: { auth: [{ id: "crm_token", kind: "secret" }] },
  });
  assert.equal(extensionConnectMode(tokenOnly, null), "secret");
  const oauthOnly = sampleCatalogItem({
    id: "ai.danil.notes",
    slug: "notes",
    has_connections_face: true,
    manifest: {
      auth: [{ id: "notes_oauth", kind: "oauth2", provider: "notes" }],
      connections: [{ id: "notes_account", kind: "oauth_account", auth: "notes_oauth", providers: ["notes"] }],
      agent_connector: { tools: [{ name: "create_note" }] },
    },
  });
  // Solo OAuth: aunque el servidor no la ofrezca, se abre su diálogo (que explica por qué), nunca un callejón sin salida.
  assert.equal(extensionConnectMode(oauthOnly, [{ status: "not_offered" }]), "oauth");

  // «Usar mi cuenta para los canales»: solo con herramientas de Canal y `oauth2`; quién está designado sale de la instalación.
  assert.equal(extensionUsesAgentConnection(oauthOnly), true);
  assert.equal(extensionUsesAgentConnection(cloudflare), false);
  assert.equal(extensionUsesAgentConnection(inv), false);
  assert.deepEqual(agentConnectionView(oauthOnly, "user_1"), { kind: "none" });
  assert.deepEqual(agentConnectionView({ ...oauthOnly, agent_oauth_subject: "user_1" }, "user_1"), { kind: "me" });
  assert.deepEqual(agentConnectionView({ ...oauthOnly, agent_oauth_subject: "user_2" }, "user_1"), { kind: "other" });
  assert.deepEqual(agentConnectionView({ ...oauthOnly, agent_oauth_subject: "user_2" }, null), { kind: "other" });

  // `installable: false` = «Próximamente»; ausente = se puede instalar.
  assert.equal(extensionInstallable(oauthOnly), true);
  assert.equal(extensionInstallable({ ...oauthOnly, installable: false }), false);

  // Scopes en palabras, sin tabla por proveedor.
  assert.deepEqual(scopeWords("openid"), { key: "settings.extensions.scope.openid" });
  assert.deepEqual(scopeWords("https://www.googleapis.com/auth/calendar.events"), { text: "calendar events" });
  assert.deepEqual(scopeWords("account:read"), { text: "account read" });
  assert.equal(extensionConnectMode(inv, null), null);
  assert.equal(extensionHasMessagingChannels(messaging), true);
  assert.equal(extensionHasMessagingChannels(github), false);
  assert.equal(findExtensionByIntent([inv, github, messaging], "github")?.id, "ai.danil.github");
  assert.equal(findExtensionByIntent([inv, github, messaging], "ai.danil.messaging")?.id, MESSAGING_EXTENSION_ID);

  assert.deepEqual(extensionFaces(inv), ["mcp", "channel", "ui"]);
  assert.equal(localizedExtensionText(inv.display.name, "en-US"), "Inventory");
  assert.equal(localizedExtensionText(inv.display.name, "es-MX"), "Inventario");

  assert.equal(
    pendingExtensionProposals([
      { proposal_id: "1", extension_id: INVENTORY_EXTENSION_ID, requested_by_actor: "task", reason: null, status: "pending", created_at: "" },
      { proposal_id: "2", extension_id: INVENTORY_EXTENSION_ID, requested_by_actor: "task", reason: null, status: "approved", created_at: "" },
    ]).length,
    1,
  );

  assert.equal(extensionActionErrorKind(new ExtensionsApiError(403, "plan_upgrade_required")), "plan_upgrade_required");
  assert.equal(extensionActionErrorKind(new ExtensionsApiError(403, "organization_admin_required")), "organization_admin_required");

  assert.equal(parsePrivateExtensionManifestInput("").ok, false);
  assert.equal(parsePrivateExtensionManifestInput("{bad").ok, false);
  assert.equal(
    parsePrivateExtensionManifestInput(
      JSON.stringify({ id: "org.acme.crm", version: "1.0.0", display: { name: { es: "CRM" } }, servers: [{ runtime: "local_stdio" }] }),
    ).ok,
    false,
  );
  const validManifest = parsePrivateExtensionManifestInput(
    JSON.stringify({
      id: "org.acme.crm",
      version: "1.0.0",
      display: { name: { es: "CRM" }, summary: { es: "Interno" } },
      servers: [{ id: "main", runtime: "remote_mcp", auth: "none", remote_url: "https://mcp.acme.example/mcp" }],
    }),
  );
  assert.equal(validManifest.ok, true);
});

test("rail entries come dynamically from ui.rail[] in resolved org document and update live on install/remove", async () => {
  resetExtensionsReadCache();
  const storage = makeStorage();

  assert.equal(isInventoryProxyPath("/v1/inventory/catalogs"), true);
  assert.equal(isInventoryProxyPath("/api/v1/inventory/items?limit=10"), true);
  assert.equal(isInventoryProxyPath("/v1/messaging/channels"), false);
  assert.equal(isInventoryProxyPath("/v1/agents/definitions"), false);

  // Entorno mínimo de eventos de ventana para verificar actualización reactiva tras instalar/quitar.
  const target = new EventTarget();
  const prevWindow = (globalThis as { window?: unknown }).window;
  Object.assign(globalThis, {
    window: {
      addEventListener: target.addEventListener.bind(target),
      removeEventListener: target.removeEventListener.bind(target),
      dispatchEvent: target.dispatchEvent.bind(target),
    },
  });

  let inventoryActive = false;
  const fetcher: typeof fetch = async (input, init) => {
    const url = String(input);
    const method = (init?.method ?? "GET").toUpperCase();
    if (url.endsWith("/v1/identity/csrf")) return jsonResponse({ csrf_token: "csrf-live" });
    if (method === "GET" && url.includes("/v1/extensions/resolved")) {
      const nowSec = Math.floor(Date.now() / 1000);
      return jsonResponse({
        jws: "jws",
        document: {
          organization_id: "org_live",
          issued_at: nowSec,
          expires_at: nowSec + 86_400,
          extensions: [
            { extension: CORE_EXTENSION_ID, slug: "core", status: "active" },
            {
              extension: MESSAGING_EXTENSION_ID,
              slug: "messaging",
              status: "active",
              ui: {
                screens: ["inbox", "campaigns"],
                chat: [],
                rail: [
                  {
                    id: "inbox",
                    label: { es: "Inbox", en: "Inbox" },
                    icon: "inbox",
                    screen: "inbox",
                    entry: "https://messaging.danil.ai/?module=inbox&hide_agent_list=1",
                    auth_mode: "bridge",
                    badge: { source: "messaging_unread" },
                  },
                  {
                    id: "campaigns",
                    label: { es: "Campañas", en: "Campaigns" },
                    icon: "megaphone",
                    screen: "campaigns",
                    entry: "https://messaging.danil.ai/?module=campaigns&hide_agent_list=1",
                    auth_mode: "bridge",
                  },
                ],
              },
            },
            ...(inventoryActive
              ? [
                  {
                    extension: INVENTORY_EXTENSION_ID,
                    slug: "inventory",
                    status: "active",
                    ui: {
                      screens: ["catalogo"],
                      chat: [],
                      rail: [
                        {
                          id: "inventory",
                          label: { es: "Inventario", en: "Inventory" },
                          icon: "package",
                          screen: "catalogo",
                          entry: "https://messaging.danil.ai/?module=inventory&hide_agent_list=1",
                          auth_mode: "bridge",
                        },
                      ],
                    },
                  },
                ]
              : []),
          ],
        },
      });
    }
    if (method === "POST" && url.endsWith("/v1/extensions/ai.danil.inventory/install")) {
      inventoryActive = true;
      return jsonResponse(
        {
          installation_id: "inst_live",
          organization_id: "org_live",
          extension_id: INVENTORY_EXTENSION_ID,
          version: "1.0.0",
          status: "active",
          connection_id: null,
          tools_sha256: null,
          installed_at: "",
          updated_at: "",
        },
        201,
      );
    }
    if (method === "DELETE" && url.endsWith("/v1/extensions/ai.danil.inventory")) {
      inventoryActive = false;
      return jsonResponse({
        installation_id: "inst_live",
        organization_id: "org_live",
        extension_id: INVENTORY_EXTENSION_ID,
        version: "1.0.0",
        status: "removed",
        connection_id: null,
        tools_sha256: null,
        installed_at: "",
        updated_at: "",
      });
    }
    return jsonResponse({}, 404);
  };

  const deps = { origin: "https://edge.danil.ai", fetcher, storage };
  const flush = () => new Promise((resolve) => setTimeout(resolve, 25));

  try {
    let dispose: (() => void) | undefined;
    let resolved!: () => ResolvedExtensionsState;
    createRoot((d) => {
      dispose = d;
      const [scope] = createSignal({ contextId: "ctx_live", orgId: "org_live", workspaceId: "1" });
      resolved = watchResolvedExtensions(scope, deps);
    });

    await flush();
    assert.deepEqual(
      resolved().railItems.map((i) => i.key),
      ["ai.danil.messaging:inbox", "ai.danil.messaging:campaigns"],
      "without inventory installed, rail shows only Messaging entries",
    );
    assert.equal(resolved().installedIds.includes(INVENTORY_EXTENSION_ID), false);

    await installExtension(INVENTORY_EXTENSION_ID, {}, { context: "ctx_live", orgId: "org_live" }, deps);
    await flush();
    assert.deepEqual(
      resolved().railItems.map((i) => i.key),
      ["ai.danil.messaging:inbox", "ai.danil.messaging:campaigns", "ai.danil.inventory:inventory"],
      "installing ai.danil.inventory adds Inventory to rail immediately without reload",
    );
    assert.equal(resolved().installedIds.includes(INVENTORY_EXTENSION_ID), true);

    await removeExtension(INVENTORY_EXTENSION_ID, { context: "ctx_live", orgId: "org_live" }, deps);
    await flush();
    assert.deepEqual(
      resolved().railItems.map((i) => i.key),
      ["ai.danil.messaging:inbox", "ai.danil.messaging:campaigns"],
      "removing ai.danil.inventory removes Inventory from rail immediately without reload",
    );

    // Evento de otra organización no debe disparar cambios espurios.
    target.dispatchEvent(new CustomEvent(EXTENSIONS_CHANGED_EVENT, { detail: { orgId: "org_other" } }));
    await flush();
    assert.equal(resolved().installedIds.includes(INVENTORY_EXTENSION_ID), false);

    dispose?.();
  } finally {
    if (prevWindow === undefined) delete (globalThis as { window?: unknown }).window;
    else Object.assign(globalThis, { window: prevWindow });
  }
});

test("multi-org boot waits for confirmed active context and never queries ctx_personal (groups[0])", async () => {
  resetExtensionsReadCache();
  const storage = makeStorage();
  const seenContexts: string[] = [];

  const groups = [
    { context_id: "ctx_personal", org: "org_personal" },
    { context_id: "ctx_danil", org: "org_danil" },
    { context_id: "ctx_acme", org: "org_acme" },
  ];

  // Antes de fijarse el contexto activo, no cae a groups[0] (`ctx_personal`).
  assert.deepEqual(resolveExtensionScope({ context: null, groups }), {
    contextId: null,
    orgId: null,
    workspaceId: null,
  });
  assert.deepEqual(resolveExtensionScope({ context: "ctx_danil", groups: [] }), {
    contextId: null,
    orgId: null,
    workspaceId: null,
  });
  assert.deepEqual(resolveExtensionScope({ context: "ctx_danil", groups }), {
    contextId: "ctx_danil",
    orgId: "org_danil",
    workspaceId: null,
  });

  const fetcher: typeof fetch = async (input, init) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    if (url.includes("/v1/extensions/resolved")) {
      seenContexts.push(headers.get("x-danil-session") ?? "-");
      const nowSec = Math.floor(Date.now() / 1000);
      return jsonResponse({
        jws: "jws",
        document: {
          organization_id: "org_danil",
          issued_at: nowSec,
          expires_at: nowSec + 86_400,
          extensions: [
            { extension: CORE_EXTENSION_ID, slug: "core", status: "active" },
            { extension: INVENTORY_EXTENSION_ID, slug: "inventory", status: "active" },
          ],
        },
      });
    }
    return jsonResponse({}, 404);
  };

  const deps = { origin: "https://edge.danil.ai", fetcher, storage };
  const flush = () => new Promise((resolve) => setTimeout(resolve, 25));

  let dispose: (() => void) | undefined;
  let setContext!: (v: string | null) => void;
  let setLoadedGroups!: (v: typeof groups) => void;
  let resolved!: () => ResolvedExtensionsState;

  createRoot((d) => {
    dispose = d;
    const [context, _setContext] = createSignal<string | null>(null);
    const [loadedGroups, _setLoadedGroups] = createSignal<typeof groups>([]);
    setContext = _setContext;
    setLoadedGroups = _setLoadedGroups;
    resolved = watchResolvedExtensions(
      () => resolveExtensionScope({ context: context(), groups: loadedGroups() }),
      deps,
    );
  });

  // Paso 1: llegan los grupos con ctx_personal primero, pero aún sin contexto activo.
  setLoadedGroups(groups);
  await flush();
  assert.deepEqual(seenContexts, [], "must not fetch extensions while active context is null");

  // Paso 2: la sesión confirma ctx_danil como organización activa.
  setContext("ctx_danil");
  await flush();
  assert.deepEqual(seenContexts, ["ctx_danil"], "must fetch exactly once for active org ctx_danil");
  assert.equal(resolved().installedIds.includes(INVENTORY_EXTENSION_ID), true);

  dispose?.();
});

test("plugin rail model enforces max 5 pinned entries, overflow to More, pinning, unpinning and reordering", () => {
  const mk = (id: string, ext = "ai.danil.test"): PluginRailItem => ({
    key: `${ext}:${id}`,
    extensionId: ext,
    extensionSlug: ext.split(".").pop() ?? ext,
    id,
    label: { es: id, en: id },
    icon: "plug",
    screen: id,
    entry: `https://ext.danil.ai/?module=${id}`,
    authMode: "bridge",
  });

  const seven = [mk("a"), mk("b"), mk("c"), mk("d"), mk("e"), mk("f"), mk("g")];
  const initial = resolvePluginRail(seven, DEFAULT_PLUGIN_RAIL_PREFS, MAX_PINNED_PLUGIN_RAIL_ITEMS);
  assert.deepEqual(initial.pinned.map((i) => i.id), ["a", "b", "c", "d", "e"]);
  assert.deepEqual(initial.more.map((i) => i.id), ["f", "g"]);
  assert.equal(initial.canPinMore, false);

  // Attempting to pin a 6th hits the cap
  const overCap = pinPluginRailItem(seven, DEFAULT_PLUGIN_RAIL_PREFS, "ai.danil.test:f");
  assert.equal(overCap.limitReached, true);

  // Unpin "b" -> moves to More and frees a slot; does NOT auto-pin "f" without explicit user action
  const afterUnpin = unpinPluginRailItem(seven, DEFAULT_PLUGIN_RAIL_PREFS, "ai.danil.test:b");
  const resolvedAfterUnpin = resolvePluginRail(seven, afterUnpin);
  assert.equal(resolvedAfterUnpin.pinned.length, 4);
  assert.equal(resolvedAfterUnpin.canPinMore, true);
  assert.deepEqual(resolvedAfterUnpin.pinned.map((i) => i.id), ["a", "c", "d", "e"]);
  assert.equal(resolvedAfterUnpin.pinned.some((i) => i.id === "b"), false);
  assert.equal(resolvedAfterUnpin.pinned.some((i) => i.id === "f"), false);
  assert.deepEqual(resolvedAfterUnpin.more.map((i) => i.id), ["b", "f", "g"]);

  // Pinning "g" into the freed 5th slot succeeds
  const afterPinG = pinPluginRailItem(seven, afterUnpin, "ai.danil.test:g");
  assert.equal(afterPinG.limitReached, false);
  const resolvedAfterPinG = resolvePluginRail(seven, afterPinG.prefs);
  assert.deepEqual(resolvedAfterPinG.pinned.map((i) => i.id), ["a", "c", "d", "e", "g"]);
  assert.deepEqual(resolvedAfterPinG.more.map((i) => i.id), ["b", "f"]);
  assert.equal(resolvedAfterPinG.canPinMore, false);

  // A newly installed plugin "h" still auto-pins when a slot is free
  const eight = [...seven, mk("h")];
  const resolvedWithNew = resolvePluginRail(eight, afterUnpin);
  assert.deepEqual(resolvedWithNew.pinned.map((i) => i.id), ["a", "c", "d", "e", "h"]);

  // Reordering pinned entries preserves order
  const reordered = reorderPinnedPluginRailItems(seven, afterPinG.prefs, [
    "ai.danil.test:e",
    "ai.danil.test:a",
    "ai.danil.test:c",
    "ai.danil.test:d",
    "ai.danil.test:g",
  ]);
  const moved = movePinnedPluginRailItem(seven, reordered, "ai.danil.test:a", "up");
  assert.equal(resolvePluginRail(seven, moved).pinned[0]?.id, "a");
  assert.equal(resolvePluginRail(seven, moved).pinned[1]?.id, "e");

  // isSafeHttpsUrl matches httpsStandardUrl contract (no http, credentials, @, control/whitespace, non-standard port, literal IP or localhost)
  assert.equal(isSafeHttpsUrl("https://messaging.danil.ai/?module=inbox"), true);
  for (const bad of [
    "http://evil.example/",
    "https://user:pass@messaging.danil.ai/",
    "https://@messaging.danil.ai/",
    " https://messaging.danil.ai/",
    "https://messaging.danil.ai/\n",
    "https://messaging.danil.ai:8443/",
    "https://127.0.0.1/",
    "https://[::1]/",
    "https://localhost/app",
    `https://${"a".repeat(60)}.${"b".repeat(60)}.${"c".repeat(60)}.${"d".repeat(60)}.${"e".repeat(20)}.com/`,
  ]) {
    assert.equal(isSafeHttpsUrl(bad), false, `must reject ${bad}`);
  }

  // pluginFrameBaseKey unifies trailing slash for messaging zero-reload and separates distinct paths
  assert.equal(
    pluginFrameBaseKey("https://messaging.danil.ai", "messaging"),
    pluginFrameBaseKey("https://messaging.danil.ai/", "messaging"),
  );
  assert.notEqual(
    pluginFrameBaseKey("https://app.example.com/a", "app"),
    pluginFrameBaseKey("https://app.example.com/b", "app"),
  );

  // extractResolvedRailItems ignores insecure http:// URLs and inactive extensions
  const extracted = extractResolvedRailItems({
    extensions: [
      {
        extension: "ai.danil.bad",
        slug: "bad",
        status: "active",
        ui: {
          rail: [
            {
              id: "http",
              label: { es: "Bad" },
              icon: "plug",
              screen: "s",
              entry: "http://evil.example/",
              auth_mode: "bridge",
            },
          ],
        },
      },
      {
        extension: "ai.danil.removed",
        slug: "removed",
        status: "removed",
        ui: {
          rail: [
            {
              id: "gone",
              label: { es: "Gone" },
              icon: "plug",
              screen: "s",
              entry: "https://ok.example/",
              auth_mode: "bridge",
            },
          ],
        },
      },
      {
        extension: "mx.cliente.erp",
        slug: "erp",
        publisher_tier: "organization",
        status: "active",
        ui: {
          rail: [
            {
              id: "erp",
              label: { es: "ERP" },
              icon: "plug",
              screen: "s",
              entry: "https://erp.example/",
              auth_mode: "bridge",
            },
          ],
        },
      },
    ],
  });
  assert.deepEqual(extracted, []);

  // parsePluginEntryTarget extracts module and hide_agent_list cleanly
  const target = parsePluginEntryTarget("https://messaging.danil.ai/?module=inventory&hide_agent_list=1");
  assert.equal(target.origin, "https://messaging.danil.ai");
  assert.equal(target.module, "inventory");
  assert.equal(target.hideAgentList, true);
  assert.equal(target.baseUrl, "https://messaging.danil.ai/");
});

test("loadExtensionsSnapshot propagates 500 from /v1/extensions/proposals and degrades only on 404/403", async () => {
  const storage = makeStorage();
  let proposalsStatus = 500;
  const fetcher: typeof fetch = async (input) => {
    const url = String(input);
    if (url.endsWith("/v1/extensions")) {
      return jsonResponse({
        organization_id: "org_1",
        is_admin: true,
        plan: "pro",
        items: [sampleCatalogItem()],
      });
    }
    if (url.endsWith("/v1/extensions/proposals")) {
      return jsonResponse(
        { code: proposalsStatus === 500 ? "internal_error" : proposalsStatus === 403 ? "forbidden" : "not_found" },
        proposalsStatus,
        "application/problem+json",
      );
    }
    return jsonResponse({}, 404);
  };

  const deps = { origin: "https://edge.danil.ai", fetcher, storage };
  const opts = { context: "ctx_1", orgId: "org_1" };

  await assert.rejects(
    () => loadExtensionsSnapshot(opts, deps),
    (err: unknown) => err instanceof ExtensionsApiError && err.status === 500,
    "500 on proposals must not be swallowed as empty list",
  );

  proposalsStatus = 404;
  const on404 = await loadExtensionsSnapshot(opts, deps);
  assert.deepEqual(on404.proposals, []);
  assert.equal(on404.catalog.items.length, 1);

  proposalsStatus = 403;
  const on403 = await loadExtensionsSnapshot(opts, deps);
  assert.deepEqual(on403.proposals, []);
});

test("watchResolvedExtensions isolates org switches after danil:extensions-changed and exposes degraded source", async () => {
  resetExtensionsReadCache();
  const storage = makeStorage();
  const listeners = new Map<string, Set<(ev: Event) => void>>();
  const prevWindow = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = {
    addEventListener(type: string, cb: (ev: Event) => void) {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(cb);
    },
    removeEventListener(type: string, cb: (ev: Event) => void) {
      listeners.get(type)?.delete(cb);
    },
    dispatchEvent(ev: Event) {
      for (const cb of listeners.get(ev.type) ?? []) cb(ev);
      return true;
    },
  };

  let resolveOrgB!: (res: Response) => void;
  let orgBDegraded = false;
  const fetcher: typeof fetch = async (_input, init) => {
    const headers = init?.headers as Record<string, string> | undefined;
    const ctx = headers?.["X-Danil-Session"] ?? "";
    if (ctx === "ctx_a") {
      return jsonResponse({
        document: {
          schema_version: 1,
          organization_id: "org_a",
          surface: "session",
          issued_at: "2026-12-16T00:00:00Z",
          expires_at: "2026-12-17T00:00:00Z",
          extensions: [
            {
              extension: MESSAGING_EXTENSION_ID,
              slug: "messaging",
              status: "active",
              ui: {
                rail: [
                  {
                    id: "inbox",
                    label: { es: "Inbox", en: "Inbox" },
                    icon: "inbox",
                    screen: "inbox",
                    entry: "https://messaging.danil.ai/?module=inbox&hide_agent_list=1",
                    auth_mode: "bridge",
                  },
                ],
              },
            },
          ],
        },
      });
    }
    if (orgBDegraded) {
      return jsonResponse({ code: "service_unavailable" }, 503, "application/problem+json");
    }
    return new Promise<Response>((resolve) => {
      resolveOrgB = resolve;
    });
  };

  const deps = { origin: "https://edge.danil.ai", fetcher, storage };
  const flush = () => new Promise((resolve) => setTimeout(resolve, 25));

  let dispose: (() => void) | undefined;
  let setOrg!: (v: { contextId: string; orgId: string; workspaceId: null }) => void;
  let resolved!: () => ResolvedExtensionsState;

  try {
    createRoot((d) => {
      dispose = d;
      const [scope, _setScope] = createSignal<{ contextId: string; orgId: string; workspaceId: null }>({
        contextId: "ctx_a",
        orgId: "org_a",
        workspaceId: null,
      });
      setOrg = _setScope;
      resolved = watchResolvedExtensions(() => scope(), deps);
    });

    await flush();
    assert.equal(resolved().orgId, "org_a");
    assert.equal(resolved().source, "live");
    assert.equal(resolved().railItems.length, 1);

    // Emit danil:extensions-changed once on org_a (bumps internal tick > 0)
    (globalThis as { window: { dispatchEvent: (e: Event) => void } }).window.dispatchEvent(
      new CustomEvent(EXTENSIONS_CHANGED_EVENT, { detail: { orgId: "org_a" } }),
    );
    await flush();
    assert.equal(resolved().orgId, "org_a");

    // Switch to org_b whose fetch is still in flight -> must NOT leak org_a's railItems
    setOrg({ contextId: "ctx_b", orgId: "org_b", workspaceId: null });
    await flush();
    assert.equal(resolved().orgId, "org_b");
    assert.equal(resolved().ready, false);
    assert.deepEqual(resolved().railItems, []);
    assert.deepEqual(resolved().installedIds, []);

    resolveOrgB(
      jsonResponse({
        document: {
          schema_version: 1,
          organization_id: "org_b",
          surface: "session",
          issued_at: "2026-12-16T00:00:00Z",
          expires_at: "2026-12-17T00:00:00Z",
          extensions: [{ extension: CORE_EXTENSION_ID, slug: "core", status: "active" }],
        },
      }),
    );
    await flush();
    assert.equal(resolved().ready, true);
    assert.equal(resolved().source, "live");
    assert.deepEqual(resolved().installedIds, [CORE_EXTENSION_ID]);

    // Switch to org_c with Hub 503 and no cache -> exposes source: "degraded"
    orgBDegraded = true;
    setOrg({ contextId: "ctx_c", orgId: "org_c", workspaceId: null });
    await flush();
    assert.equal(resolved().ready, true);
    assert.equal(resolved().source, "degraded");
  } finally {
    dispose?.();
    if (prevWindow === undefined) delete (globalThis as { window?: unknown }).window;
    else (globalThis as { window?: unknown }).window = prevWindow;
  }
});

test("resolvePluginRailBadge resolves messaging_unread and bridge sources without engine attention", () => {
  const inboxItem: PluginRailItem = {
    key: "ai.danil.messaging:inbox",
    extensionId: MESSAGING_EXTENSION_ID,
    extensionSlug: "messaging",
    id: "inbox",
    label: { es: "Inbox", en: "Inbox" },
    icon: "inbox",
    screen: "inbox",
    entry: "https://messaging.danil.ai/?module=inbox&hide_agent_list=1",
    authMode: "bridge",
    badge: { source: "messaging_unread" },
  };
  const bridgeItem: PluginRailItem = {
    ...inboxItem,
    key: "com.acme.crm:deals",
    extensionId: "com.acme.crm",
    extensionSlug: "crm",
    id: "deals",
    badge: { source: "bridge" },
  };
  const noBadgeItem: PluginRailItem = {
    ...inboxItem,
    key: "ai.danil.messaging:campaigns",
    id: "campaigns",
    badge: undefined,
  };

  assert.equal(resolvePluginRailBadge(inboxItem, 7, { "ai.danil.messaging:inbox": 3 }), 7);
  assert.equal(resolvePluginRailBadge(inboxItem, 0, { "ai.danil.messaging:inbox": 3 }), 0);
  assert.equal(resolvePluginRailBadge(inboxItem, undefined, { "ai.danil.messaging:inbox": 4 }), 4);
  assert.equal(resolvePluginRailBadge(bridgeItem, 99, { "com.acme.crm:deals": 5 }), 5);
  assert.equal(resolvePluginRailBadge(bridgeItem, 99, {}), 0);
  assert.equal(resolvePluginRailBadge(noBadgeItem, 99, { "ai.danil.messaging:campaigns": 5 }), 0);
});

test("generic extension helpers detect secret-auth, local_stdio, pending_consent and seal secret connections", async () => {
  const secretExt = sampleCatalogItem({
    id: "ai.danil.cloudflare",
    slug: "cloudflare",
    installed: false,
    status: "pending_consent",
    has_connections_face: true,
    manifest: {
      permissions: { hosts: ["mcp.cloudflare.com", "api.cloudflare.com"] },
      auth: [{ id: "cloudflare_token", kind: "secret", slots: [{ name: "api_token", inject: { as: "bearer", name: "Authorization" } }] }],
      servers: [
        { id: "cf_mcp", runtime: "remote_mcp" },
        { id: "cf_api", runtime: "http_template" },
      ],
      connections: [{ id: "cloudflare_account", kind: "api_token", providers: ["cloudflare"] }],
    },
  });
  const localExt = sampleCatalogItem({
    id: "ai.danil.libreoffice",
    slug: "libreoffice",
    install_scope: "personal",
    installed: false,
    status: null,
    manifest: {
      install_scope: "personal",
      servers: [{ id: "office", runtime: "local_stdio" }],
    },
  });

  assert.equal(extensionRequiresSecretConnection(secretExt), true);
  assert.equal(extensionRequiresSecretConnection(localExt), false);
  assert.equal(extensionIsLocalStdio(localExt), true);
  assert.equal(extensionIsLocalStdio(secretExt), false);
  assert.deepEqual(extensionAllowedHosts(secretExt), ["mcp.cloudflare.com", "api.cloudflare.com"]);
  assert.equal(extensionConnectionProvider(secretExt), "cloudflare");
  assert.equal(extensionSecretSlot(secretExt), "api_token");
  assert.deepEqual(extensionSecretAuthConfig(secretExt), { type: "bearer", slot: "api_token" });

  const partitioned = partitionExtensions([secretExt, localExt]);
  assert.deepEqual(
    partitioned.installed.map((i) => i.id),
    ["ai.danil.cloudflare"],
    "pending_consent extensions appear in installed section for completion",
  );
  assert.deepEqual(
    partitioned.available.map((i) => i.id),
    ["ai.danil.libreoffice"],
  );

  let postedBody: unknown = null;
  let postedUrl = "";
  const fetcher: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url.endsWith("/v1/identity/csrf")) return jsonResponse({ csrf_token: "csrf_test_1" });
    if (url.endsWith("/v1/connectors/connections") && init?.method === "POST") {
      postedUrl = url;
      postedBody = JSON.parse(String(init.body));
      return jsonResponse(
        { connection_id: "11111111-1111-4111-8111-111111111111", provider: "cloudflare", state: "connected", version: 1 },
        201,
      );
    }
    return jsonResponse({}, 404);
  };

  const saved = await createConnectorSecretConnection(
    {
      provider: "cloudflare",
      secrets: { api_token: "cf_demo_token_not_real" },
      auth: { type: "bearer", slot: "api_token" },
      allowed_hosts: ["mcp.cloudflare.com", "api.cloudflare.com"],
    },
    { context: "ctx_demo" },
    { origin: "https://edge.danil.ai", fetcher },
  );
  assert.equal(postedUrl, "https://edge.danil.ai/v1/connectors/connections");
  assert.equal(saved.connection_id, "11111111-1111-4111-8111-111111111111");
  assert.deepEqual((postedBody as { auth: unknown }).auth, { type: "bearer", slot: "api_token" });
  assert.deepEqual((postedBody as { allowed_hosts: string[] }).allowed_hosts, [
    "mcp.cloudflare.com",
    "api.cloudflare.com",
  ]);
});

test("libreoffice manifest is opt-in recommended for business and listExtensions preserves recommendation fields", async () => {
  const manifestUrl = new URL("../../../../plugins/ai.danil.libreoffice/extension.json", import.meta.url);
  const manifest = JSON.parse(readFileSync(manifestUrl, "utf8")) as Record<string, unknown>;
  assert.equal(manifest.id, "ai.danil.libreoffice");
  assert.equal(manifest.default_installed, false);
  assert.equal(manifest.removable, true);
  assert.equal("default_installed_editions" in manifest, false);
  assert.deepEqual(manifest.recommended_editions, ["business"]);
  assert.deepEqual(manifest.agent_connector, { tools: [] });

  const libreofficeItem = sampleCatalogItem({
    id: "ai.danil.libreoffice",
    slug: "libreoffice",
    default_installed: false,
    recommended_editions: ["business"],
    recommended: true,
    installed: false,
    status: null,
  });
  const legacyItem = sampleCatalogItem({
    id: "ai.danil.legacy",
    slug: "legacy",
    default_installed: false,
    default_installed_editions: ["business"],
  });

  const fetcher: typeof fetch = async () =>
    jsonResponse({
      organization_id: "org_biz",
      is_admin: true,
      plan: "team",
      edition: "business",
      items: [libreofficeItem, legacyItem],
    });

  const catalog = await listExtensions(
    { context: "ctx_biz", orgId: "org_biz" },
    { origin: "https://edge.danil.ai", fetcher },
  );
  assert.equal(catalog.edition, "business");
  assert.deepEqual(catalog.items[0]?.recommended_editions, ["business"]);
  assert.equal(catalog.items[0]?.recommended, true);
  assert.deepEqual(catalog.items[1]?.default_installed_editions, ["business"]);
});
