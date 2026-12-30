import assert from "node:assert/strict";
import test from "node:test";
import { extensionLimitations, localizedExtensionText } from "../../../../packages/features/settings/src/model/extensions.ts";
import type { ExtensionCatalogItem } from "../../../../packages/platform-client/src/extensions.ts";

function makeItem(limitations?: unknown): ExtensionCatalogItem {
  return {
    id: "ai.danil.gmail",
    slug: "gmail",
    version: "1.0.0",
    publisher: { id: "danil", tier: "first_party" },
    removable: true,
    default_installed: false,
    plan_minimum: "pro",
    display: {
      name: { es: "Gmail", en: "Gmail" },
      summary: { es: "Envía correos.", en: "Send emails." },
    },
    installed: true,
    status: "active",
    installation_id: "inst_01",
    tools_count: 1,
    has_channel_face: false,
    has_ui_face: false,
    has_connections_face: true,
    manifest: limitations === undefined ? {} : { limitations },
  };
}

test("extensionLimitations devuelve vacío cuando falta o viene mal formado", () => {
  assert.deepEqual(extensionLimitations(makeItem()), []);
  assert.deepEqual(extensionLimitations(makeItem(null)), []);
  assert.deepEqual(extensionLimitations(makeItem("no-es-lista")), []);
  assert.deepEqual(extensionLimitations(makeItem([null, {}, { id: "x", reason: "other" }])), []);
});

test("extensionLimitations extrae entradas válidas, localiza es/en y descarta doc_url inseguras sin perder el aviso", () => {
  const item = makeItem([
    {
      id: "no_inbox_read",
      reason: "decision",
      summary: {
        es: "No lee correos de tu bandeja",
        en: "Cannot read emails in your inbox",
      },
      why: {
        es: "Solo pide permiso de envío para proteger tus mensajes",
        en: "Only asks for send permission to protect your mailbox",
      },
      doc_url: "https://developers.google.com/workspace/gmail/api/auth/scopes",
    },
    {
      id: "provider_cap",
      reason: "provider",
      summary: { es: "Máximo 60 consultas por minuto" },
      why: { es: "El proveedor fija este límite en su API" },
      doc_url: "javascript:alert(1)",
    },
    {
      id: "http_not_allowed",
      reason: "provider",
      summary: { es: "Sin borrado definitivo" },
      why: { es: "El servidor oficial no expone esa acción" },
      doc_url: "http://ejemplo.com/docs",
    },
    {
      id: "query_not_allowed",
      reason: "decision",
      summary: { es: "Sin adjuntos grandes" },
      why: { es: "Tope de tamaño acordado" },
      doc_url: "https://ejemplo.com/docs?q=1",
    },
    {
      id: "no_inbox_read",
      reason: "provider",
      summary: { es: "Duplicado ignorado" },
      why: { es: "No debe pisar el primero" },
    },
  ]);

  const list = extensionLimitations(item);
  assert.equal(list.length, 4);
  assert.equal(list[0].id, "no_inbox_read");
  assert.equal(list[0].reason, "decision");
  assert.equal(list[0].doc_url, "https://developers.google.com/workspace/gmail/api/auth/scopes");
  assert.equal(localizedExtensionText(list[0].summary, "es"), "No lee correos de tu bandeja");
  assert.equal(localizedExtensionText(list[0].summary, "en"), "Cannot read emails in your inbox");
  assert.equal(list[1].doc_url, null);
  assert.equal(list[2].doc_url, null);
  assert.equal(list[3].doc_url, null);
});

test("extensionLimitations respeta el tope de 16 entradas del contrato", () => {
  const many = Array.from({ length: 20 }, (_, i) => ({
    id: `limit_${i}`,
    reason: i % 2 === 0 ? "provider" : "decision",
    summary: { es: `Límite ${i}` },
    why: { es: `Motivo ${i}` },
  }));
  assert.equal(extensionLimitations(makeItem(many)).length, 16);
});
