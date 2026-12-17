import assert from "node:assert/strict";
import test from "node:test";
import {
  extractResolvedChatItems,
  extractResolvedMenuItems,
  extractResolvedRailItems,
  extractResolvedViewers,
  matchPluginChatItemForTool,
  matchPluginViewersForFile,
  type ResolvedExtensionsDocument,
} from "../../../../packages/platform-client/src/extensions-cache.ts";
import { resolvePluginChatCard } from "../../../../packages/features/chat/src/model/pluginChatCards.ts";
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
