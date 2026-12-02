import assert from "node:assert/strict";
import test from "node:test";
import {
  groupChannelsByType,
  summarizeChipLabels,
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

test("summarizeChipLabels y summarizeMenuChip calculan chips visibles y conteos de desborde", () => {
  assert.deepEqual(summarizeChipLabels([], 4), { visible: [], overflow: 0 });
  assert.deepEqual(summarizeChipLabels([{ name: "A" }], 4), { visible: [{ name: "A" }], overflow: 0 });

  const six = [1, 2, 3, 4, 5, 6].map((n) => ({ name: `Ch ${n}` }));
  const summary4 = summarizeChipLabels(six, 4);
  assert.equal(summary4.visible.length, 4);
  assert.equal(summary4.overflow, 2);

  assert.deepEqual(summarizeMenuChip([]), { label: null, extraCount: 0 });
  assert.deepEqual(summarizeMenuChip([{ name: "Principal" }]), { label: "Principal", extraCount: 0 });
  assert.deepEqual(summarizeMenuChip([{ name: "Principal" }, { name: "Secundario" }, { name: "Extra" }]), {
    label: "Principal",
    extraCount: 2,
  });
});
