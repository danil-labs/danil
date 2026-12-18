import assert from "node:assert/strict";
import test from "node:test";
import { deflateRawSync } from "node:zlib";
import {
  extractResolvedChatItems,
  extractResolvedMenuItems,
  extractResolvedRailItems,
  extractResolvedViewers,
  matchPluginChatItemForTool,
  matchPluginViewersForFile,
  readCachedResolvedExtensions,
  type ResolvedExtensionsDocument,
} from "../../../../packages/platform-client/src/extensions-cache.ts";
import { resolvePluginChatCard } from "../../../../packages/features/chat/src/model/pluginChatCards.ts";
import { isAllowedCrossOriginIframeTarget } from "../../../../packages/ui/src/lib/plugin-bridge.ts";
import { paddedHeader } from "../../../../packages/ui/src/lib/csv.ts";
import { parseXlsxTable } from "../../../../packages/ui/src/lib/xlsx.ts";

function buildStoredZip(files: Record<string, string>): Uint8Array {
  const enc = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const [name, content] of Object.entries(files)) {
    const nameBytes = enc.encode(name);
    const dataBytes = enc.encode(content);

    const local = new Uint8Array(30 + nameBytes.length + dataBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(8, 0, true); // stored
    lv.setUint32(18, dataBytes.length, true);
    lv.setUint32(22, dataBytes.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    local.set(dataBytes, 30 + nameBytes.length);
    localParts.push(local);

    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(10, 0, true);
    cv.setUint32(20, dataBytes.length, true);
    cv.setUint32(24, dataBytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);
    centralParts.push(central);

    offset += local.length;
  }

  const centralSize = centralParts.reduce((s, p) => s + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, centralParts.length, true);
  ev.setUint16(10, centralParts.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);

  const total = offset + centralSize + eocd.length;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const p of [...localParts, ...centralParts, eocd]) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
}

const SAMPLE_DOC: ResolvedExtensionsDocument = {
  organization_id: "org_01TEST",
  issued_at: 1_797_000_000,
  expires_at: 1_797_086_400,
  extensions: [
    {
      extension: "ai.danil.inventory",
      slug: "inventory",
      publisher_tier: "first_party",
      status: "active",
      ui: {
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
        viewers: [
          {
            id: "catalog-sheet",
            title: { es: "Hoja de catálogo", en: "Catalog sheet" },
            icon: "table",
            extensions: [".csv", ".xlsx"],
            mime_types: ["text/csv"],
            render: "declared",
            read_only: true,
            view: { component: "table", empty_message: { es: "Sin filas." } },
          },
        ],
        chat_entries: [
          {
            id: "product-card",
            render: "declared",
            for_tools: ["inventory_items_search", "inventory_agent_items"],
            view: {
              component: "card",
              data_path: "items",
              title_field: "name",
              subtitle_field: "sku",
              image_field: "image_read_urls.0",
              badge_field: "price",
              fields: [{ key: "stock", label: { es: "Existencia" }, kind: "badge" }],
            },
          },
        ],
        menus: [
          {
            id: "search-catalog",
            tool: "inventory_items_search",
            label: { es: "Buscar en inventario", en: "Search inventory" },
            icon: "package",
            place: "command_palette",
          },
        ],
      },
    },
    {
      extension: "mx.orgtest.erp",
      slug: "org-erp",
      publisher_tier: "organization",
      status: "active",
      ui: {
        rail: [
          {
            id: "orders",
            label: { es: "Pedidos ERP" },
            icon: "table",
            screen: "orders",
            render: "declared",
            view: { component: "table", tool: "erp_orders" },
          },
          {
            id: "illegal-iframe",
            label: { es: "Prohibido" },
            icon: "globe",
            screen: "bad",
            entry: "https://erp.orgtest.example/app",
            auth_mode: "bridge",
          },
        ],
        viewers: [
          {
            id: "illegal-viewer",
            title: { es: "Iframe prohibido" },
            icon: "file",
            extensions: [".csv"],
            render: "iframe",
            entry: "https://erp.orgtest.example/viewer",
            auth_mode: "bridge",
          },
        ],
        chat_entries: [
          {
            id: "illegal-chat",
            render: "iframe",
            for_tools: ["erp_orders"],
            entry: "https://erp.orgtest.example/card",
            auth_mode: "bridge",
          },
        ],
      },
    },
  ],
};

test("extracts all 5 UI places and enforces organization tier cannot resolve iframe", () => {
  const rail = extractResolvedRailItems(SAMPLE_DOC);
  assert.equal(rail.length, 2);
  assert.equal(rail[0]?.extensionId, "ai.danil.inventory");
  assert.equal(rail[0]?.entry, "https://messaging.danil.ai/?module=inventory&hide_agent_list=1");
  assert.equal(rail[1]?.extensionId, "mx.orgtest.erp");
  assert.equal(rail[1]?.render, "declared");
  assert.equal(rail[1]?.view?.component, "table");

  const viewers = extractResolvedViewers(SAMPLE_DOC);
  assert.equal(viewers.length, 1);
  assert.equal(viewers[0]?.id, "catalog-sheet");
  assert.equal(matchPluginViewersForFile(viewers, "productos/catalogo.csv").length, 1);
  assert.equal(matchPluginViewersForFile(viewers, "productos/lista.xlsx").length, 1);
  assert.equal(matchPluginViewersForFile(viewers, "README.md").length, 0);

  const chat = extractResolvedChatItems(SAMPLE_DOC);
  assert.equal(chat.length, 1);
  assert.equal(chat[0]?.id, "product-card");
  assert.ok(matchPluginChatItemForTool(chat, "danil__inventory_items_search"));

  const menus = extractResolvedMenuItems(SAMPLE_DOC);
  assert.equal(menus.length, 1);
  assert.equal(menus[0]?.tool, "inventory_items_search");
});

test("resolvePluginChatCard parses MCP CallToolResult into Inventory Product Card data", () => {
  const chat = extractResolvedChatItems(SAMPLE_DOC);
  const resolved = resolvePluginChatCard(
    {
      tool: "danil__inventory_items_search",
      result: {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              items: [{ sku: "SKU-001", name: "Filtro de aire", price: 249, stock: 12 }],
            }),
          },
        ],
      },
    },
    chat,
  );
  assert.ok(resolved);
  assert.equal(resolved.item.id, "product-card");
  assert.deepEqual(resolved.data, {
    items: [{ sku: "SKU-001", name: "Filtro de aire", price: 249, stock: 12 }],
  });
});

test("parseXlsxTable parses OOXML .xlsx sharedStrings and worksheet rows", async () => {
  const xlsx = buildStoredZip({
    "xl/workbook.xml": '<workbook><sheets><sheet name="Catálogo" sheetId="1"/></sheets></workbook>',
    "xl/sharedStrings.xml":
      "<sst><si><t>SKU</t></si><si><t>Producto</t></si><si><t>Precio</t></si><si><t>SKU-10</t></si><si><t>Tornillo M8</t></si></sst>",
    "xl/worksheets/sheet1.xml":
      '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row><row r="2"><c r="A2" t="s"><v>3</v></c><c r="B2" t="s"><v>4</v></c><c r="C2"><v>45</v></c></row></sheetData></worksheet>',
  });
  const parsed = await parseXlsxTable(xlsx);
  assert.equal(parsed.sheetName, "Catálogo");
  assert.equal(parsed.truncated, false);
  assert.deepEqual(parsed.rows, [
    ["SKU", "Producto", "Precio"],
    ["SKU-10", "Tornillo M8", "45"],
  ]);
});

function buildDeflatedZip(entries: Record<string, { payload: Uint8Array; spoofedUncompressedSize?: number }>): Uint8Array {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const [name, spec] of Object.entries(entries)) {
    const nameBytes = encoder.encode(name);
    const compressed = new Uint8Array(deflateRawSync(spec.payload));
    const advertisedUncompressed = spec.spoofedUncompressedSize ?? spec.payload.length;
    const local = new Uint8Array(30 + nameBytes.length + compressed.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(8, 8, true); // deflate
    lv.setUint32(18, compressed.length, true);
    lv.setUint32(22, advertisedUncompressed, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    local.set(compressed, 30 + nameBytes.length);
    localParts.push(local);

    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(10, 8, true); // deflate
    cv.setUint32(20, compressed.length, true);
    cv.setUint32(24, advertisedUncompressed, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);
    centralParts.push(central);
    offset += local.length;
  }

  const centralSize = centralParts.reduce((sum, p) => sum + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, Object.keys(entries).length, true);
  ev.setUint16(10, Object.keys(entries).length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);

  const total = offset + centralSize + eocd.length;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const part of [...localParts, ...centralParts, eocd]) {
    out.set(part, pos);
    pos += part.length;
  }
  return out;
}

test("parseXlsxTable streams deflate-raw cleanly and rejects spoofed zip-bomb without deadlock", async () => {
  const enc = new TextEncoder();
  const deflatedValid = buildDeflatedZip({
    "xl/worksheets/sheet1.xml": {
      payload: enc.encode('<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>OK</t></is></c></row></sheetData></worksheet>'),
    },
  });
  const ok = await parseXlsxTable(deflatedValid);
  assert.deepEqual(ok.rows, [["OK"]]);

  // Zip-bomb: 9 MiB de ceros comprimido con uncompressedSize falsificado = 0 en el Central Directory.
  const bombPayload = new Uint8Array(9 * 1024 * 1024);
  const bombZip = buildDeflatedZip({
    "xl/worksheets/sheet1.xml": { payload: bombPayload, spoofedUncompressedSize: 0 },
  });
  await assert.rejects(() => parseXlsxTable(bombZip), /xlsx_entry_too_large/);
});

test("readCachedResolvedExtensions sanitizes poisoned localStorage viewers/chat/menus and blocks organization iframes", () => {
  const nowMs = Date.now();
  const map = new Map<string, string>();
  const storage = {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, v); },
    removeItem: (k: string) => { map.delete(k); },
    clear: () => map.clear(),
    key: () => null,
    length: 0,
  } as Storage;

  storage.setItem(
    "danil.extensions.resolved.v1.org_01TEST",
    JSON.stringify({
      organization_id: "org_01TEST",
      cached_at: nowMs,
      expires_at: nowMs + 60_000,
      installed_ids: ["mx.orgtest.erp", "ai.danil.inventory"],
      viewers: [
        {
          key: "mx.orgtest.erp:bad",
          extensionId: "mx.orgtest.erp",
          extensionSlug: "erp",
          publisherTier: "organization",
          id: "bad",
          title: { es: "Malo" },
          icon: "table",
          extensions: [".csv"],
          mimeTypes: [],
          render: "iframe",
          entry: "https://evil.example/viewer",
          authMode: "bridge",
          readOnly: true,
        },
        {
          key: "ai.danil.inventory:js",
          extensionId: "ai.danil.inventory",
          extensionSlug: "inventory",
          publisherTier: "first_party",
          id: "js",
          title: { es: "JS" },
          icon: "table",
          extensions: [".csv"],
          mimeTypes: [],
          render: "iframe",
          entry: "javascript:alert(1)",
          authMode: "bridge",
          readOnly: true,
        },
      ],
      chat_items: [
        {
          key: "mx.orgtest.erp:bad-chat",
          extensionId: "mx.orgtest.erp",
          extensionSlug: "erp",
          publisherTier: "organization",
          id: "bad-chat",
          forTools: ["erp_orders"],
          render: "iframe",
          entry: "https://evil.example/card",
          authMode: "bridge",
        },
      ],
      menu_items: [
        {
          key: "ai.danil.inventory:bad-place",
          extensionId: "ai.danil.inventory",
          extensionSlug: "inventory",
          id: "bad-place",
          tool: "inventory_items_search",
          label: { es: "Mal" },
          place: "not_a_real_place",
        },
      ],
    }),
  );

  const cached = readCachedResolvedExtensions("org_01TEST", { storage, now: () => nowMs });
  assert.ok(cached);
  assert.equal(cached.viewers?.length, 0);
  assert.equal(cached.chat_items?.length, 0);
  assert.equal(cached.menu_items?.length, 0);
});

test("isAllowedCrossOriginIframeTarget requires https and rejects http, javascript and opaque origins", () => {
  assert.equal(isAllowedCrossOriginIframeTarget("https://messaging.danil.ai/?module=inventory"), "https://messaging.danil.ai");
  assert.equal(isAllowedCrossOriginIframeTarget("http://messaging.danil.ai/"), null);
  assert.equal(isAllowedCrossOriginIframeTarget("javascript:alert(1)"), null);
  assert.equal(isAllowedCrossOriginIframeTarget("about:blank"), null);
});

test("CSV irregular: el encabezado se rellena hasta la fila más ancha y no se esconden celdas", () => {
  assert.deepEqual(paddedHeader([["a", "b"], ["1", "2", "3", "4"], ["5"]]), ["a", "b", "", ""]);
  assert.deepEqual(paddedHeader([["a", "b", "c"], ["1"]]), ["a", "b", "c"]);
  assert.deepEqual(paddedHeader([]), []);
});
