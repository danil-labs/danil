import assert from "node:assert/strict";
import test from "node:test";
import {
  groupChannelsByType,
  summarizeMenuChip,
} from "../../../../packages/features/settings/src/model/messaging-connectors.ts";

test("groupChannelsByType agrupa whatsapp/instagram/web en orden alfabético e ignora otros tipos en el catálogo", () => {
  const grouped = groupChannelsByType([
    { id: "ch_2", channelType: "whatsapp", name: "Ventas Norte", identity: "+52 1 81 9999", status: "active" },
    { id: "ch_1", channelType: "whatsapp", name: "Danil Onboarding", identity: "+52 1 81 3138", status: "active" },
    { id: "ch_3", channelType: "instagram", name: "@danil.oficial", identity: "ig_1", status: "active" },
    { id: "ch_4", channelType: "web", name: "soporte.danil.ai", identity: "web_2", status: "active" },
    { id: "ch_5", channelType: "web", name: "danil.ai", identity: "web_1", status: "active" },
    { id: "ch_6", channelType: "messenger", name: "FB Page", identity: "fb_1", status: "active" },
  ]);

  assert.deepEqual(
    grouped.whatsapp.map((c) => c.name),
    ["Danil Onboarding", "Ventas Norte"],
  );
  assert.deepEqual(
    grouped.instagram.map((c) => c.name),
    ["@danil.oficial"],
  );
  assert.deepEqual(
    grouped.web.map((c) => c.name),
    ["danil.ai", "soporte.danil.ai"],
  );
});

test("summarizeMenuChip resume la fila del menú y cuenta el desborde", () => {
  assert.deepEqual(summarizeMenuChip([]), { label: null, extraCount: 0 });
  assert.deepEqual(summarizeMenuChip([{ name: "Principal" }]), { label: "Principal", extraCount: 0 });
  assert.deepEqual(summarizeMenuChip([{ name: "Principal" }, { name: "Secundario" }, { name: "Extra" }]), {
    label: "Principal",
    extraCount: 2,
  });
});
