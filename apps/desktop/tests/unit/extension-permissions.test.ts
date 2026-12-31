import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { accountConnection, connectionById, optionalAccountFor, optionalAccounts } from "../../../../packages/features/settings/src/model/extension-accounts.ts";
import { connectionPermissions } from "../../../../packages/features/settings/src/model/extension-permissions.ts";
import {
  extensionConnectMode,
  extensionDirectWrites,
  extensionMarkSource,
  extensionOAuthConnections,
  extensionSecretTitle,
  manifestDirectWrites,
} from "../../../../packages/features/settings/src/model/extensions.ts";
import type { ExtensionCatalogItem } from "../../../../packages/platform-client/src/extensions.ts";
import { pluginMarkOf } from "../../../../packages/ui/src/pluginMark.ts";

/** Los plugins de primera parte con sus permisos: los mismos que abre `scripts/verify-front/plugins-ui.mjs`. */
const catalog = JSON.parse(
  readFileSync(new URL("../../../../scripts/verify-front/plugins-ui-catalog.json", import.meta.url), "utf8"),
).map((item: ExtensionCatalogItem) => ({ ...item, removable: item.slug !== "core", publisher: { id: "danil", tier: "first_party" } })) as ExtensionCatalogItem[];
const bySlug = (slug: string) => catalog.find((item) => item.slug === slug)!;
const none = new Set<string>();
const EVENTS = "https://www.googleapis.com/auth/calendar.events";
const FREEBUSY = "https://www.googleapis.com/auth/calendar.freebusy";
const TECHNICAL = /googleapis|[a-z]+[.:_][a-z]+|openid/i;

test("every first-party permission has plain words in both languages", () => {
  for (const item of catalog) {
    for (const connection of extensionOAuthConnections(item)) {
      for (const lang of ["es", "en"] as const) {
        const shown = connectionPermissions(connection, none, lang);
        assert.equal(shown.unexplained, false, `${item.slug} (${lang}) pide un permiso sin texto en su manifiesto`);
        for (const { label } of shown.items) assert.doesNotMatch(label, TECHNICAL, `${item.slug}: «${label}»`);
      }
    }
  }
});

test("a group is missing when any of its scopes is", () => {
  const calendar = extensionOAuthConnections(bySlug("google-calendar"))[0];
  const shown = connectionPermissions(calendar, new Set([FREEBUSY]), "es");
  assert.equal(shown.items.filter((i) => i.missing).length, 1);
  assert.match(shown.items.find((i) => i.missing)!.label, /libre/);
});

test("a scope without words is reported without its technical name", () => {
  const bare = { scopes: ["openid", "email", EVENTS], permissions: [] };
  assert.deepEqual(connectionPermissions(bare, none, "es"), { items: [], identity: true, identityMissing: false, unexplained: true });
  assert.deepEqual(connectionPermissions({ scopes: [], permissions: [] }, new Set(["erp:orders.read"]), "es"), { items: [], identity: false, identityMissing: false, unexplained: true });
  assert.deepEqual(connectionPermissions(null, none, "es"), { items: [], identity: false, identityMissing: false, unexplained: false });
});

test("a missing identity scope is reported as missing even without words", () => {
  const shown = connectionPermissions({ scopes: ["openid", "email"], permissions: [] }, new Set(["email"]), "es");
  assert.deepEqual(shown, { items: [], identity: true, identityMissing: true, unexplained: false });
});

test("a malformed permissions field counts as no words, not as a crash", () => {
  const item = structuredClone(bySlug("google-calendar"));
  for (const auth of item.manifest!.auth!) (auth as { permissions: unknown }).permissions = {};
  assert.deepEqual(extensionOAuthConnections(item)[0].permissions, []);
});

test("every first-party plugin has a mark, and third-party services their own logo", () => {
  const own = new Set(["messaging", "inventory"]);
  for (const item of catalog) {
    const mark = pluginMarkOf(extensionMarkSource(item), () => true);
    assert.notEqual(mark.kind, "fallback", `${item.slug} no tiene marca`);
    if (!own.has(item.slug)) assert.equal(mark.kind, "brand", `${item.slug} no usa el logo de su servicio`);
  }
});

test("a private plugin only takes the mark it declares", () => {
  const isIcon = () => false;
  assert.deepEqual(pluginMarkOf({ slug: "stripe", isPrivate: true, providers: ["google"] }, isIcon), { kind: "fallback" });
  assert.deepEqual(pluginMarkOf({ slug: "erp", isPrivate: true, icon: "notion" }, isIcon), { kind: "brand", id: "notion" });
});

test("the key keeps the name its manifest gives it", () => {
  assert.match(extensionSecretTitle(bySlug("cloudflare"), "es") ?? "", /Cloudflare/);
});

test("the first account is the plugin's own; the rest are optional and found by id or provider", () => {
  const item = structuredClone(bySlug("atlassian"));
  item.manifest!.connections = [
    { id: "atlassian_account", kind: "oauth_account", auth: "a", providers: ["atlassian"] },
    { id: "bitbucket_account", kind: "oauth_account", auth: "b", providers: ["bitbucket"] },
  ];
  assert.equal(accountConnection(item, null)?.id, "atlassian_account");
  assert.deepEqual(optionalAccounts(item).map((c) => c.id), ["bitbucket_account"]);
  assert.equal(optionalAccountFor(item, "Bitbucket"), "bitbucket_account");
  assert.equal(optionalAccountFor(item, "atlassian"), null);
  assert.equal(optionalAccountFor(item, null), null);
  // Con la principal sin ofrecer, que se ofrezca la opcional no la suple.
  item.has_connections_face = true;
  item.manifest!.auth = [...item.manifest!.auth!, { id: "key", kind: "secret" }];
  const offers = (own: "not_offered" | "not_connected") => [{ id: "bitbucket_account", status: "not_connected" as const }, { id: "atlassian_account", status: own }];
  assert.equal(extensionConnectMode(item, offers("not_offered")), "secret");
  assert.equal(extensionConnectMode(item, offers("not_connected")), "oauth");
  // Un proveedor de las dos cuentas es de la principal.
  item.manifest!.connections![0].providers = ["atlassian", "bitbucket"];
  assert.equal(optionalAccountFor(item, "bitbucket"), null);
  // El servidor puede responder en otro orden: la principal no se confunde con la opcional.
  const answered = [{ id: "bitbucket_account" }, { id: "atlassian_account" }];
  assert.equal(connectionById(answered, accountConnection(item, null))?.id, "atlassian_account");
  assert.deepEqual(optionalAccounts(bySlug("google-calendar")), []);
});

test("extensionDirectWrites and manifestDirectWrites list writes allowed without asking (B1 install disclosure)", () => {
  const item = structuredClone(bySlug("cloudflare"));
  item.cli_approval_policy = {
    default_write: "require_approval",
    allow_writes: [
      { channel: "rest", method: "POST", path_pattern: "^/repos/[^/]+/[^/]+/issues$" },
      {
        channel: "rest",
        method: "PATCH",
        path_pattern: "^/repos/[^/]+/[^/]+$",
        allowed_body_keys: ["description", "homepage"],
      },
      { channel: "graphql", mutation_name: "addComment" },
    ],
  };
  const listed = extensionDirectWrites(item);
  assert.deepEqual(listed, [
    "POST ^/repos/[^/]+/[^/]+/issues$",
    "PATCH ^/repos/[^/]+/[^/]+$ (fields: description, homepage)",
    "GraphQL addComment",
  ]);
  const priv = manifestDirectWrites({
    tools: [
      { name: "orders_list", axes: { effect: "read" } },
      { name: "orders_create", axes: { effect: "write" } },
    ],
  });
  assert.deepEqual(priv, ["orders_create"]);
});
