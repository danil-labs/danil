import assert from "node:assert/strict";
import { test } from "node:test";
import { groupAccounts, immediateWindow, resetLabel, usageTone, windowLabel, windowLeft } from "../src/lib/account-usage.ts";

test("la misma suscripción une máquinas, elige una encendida y conserva el id de cada chip", () => {
  const groups = groupAccounts("claude", [
    { machine: "vm", on: false, accounts: [{ id: "personal", identity: "Ana@Example.com", plan: " Pro " }, { id: "team", identity: "ana@example.com", plan: "Team" }] },
    { machine: "mac", on: true, accounts: [{ id: "copy", identity: "ana@example.com", plan: "pro" }] },
  ]);
  assert.equal(groups.length, 2);
  assert.deepEqual(groups[0].members, [{ machine: "vm", id: "personal", on: false }, { machine: "mac", id: "copy", on: true }]);
  assert.equal(groups[0].row.id, "copy");
  assert.deepEqual(groups[0].usageFrom, { machine: "mac", id: "copy", on: true });
  assert.deepEqual(groups[1].members, [{ machine: "vm", id: "team", on: false }]);
});

test("la barra mide la ventana que corre ahora, no la que queda más apretada", () => {
  const now = 1_000_000_000_000;
  const windows = [
    { label: "últimas 5 horas", used_pct: 10, resets_at: now + 5 * 3_600_000 },
    { label: "esta semana", used_pct: 91, resets_at: now + 4 * 86_400_000 },
  ];
  assert.equal(immediateWindow(windows, now)?.label, "últimas 5 horas");
  assert.equal(windowLeft(immediateWindow(windows, now)!, now), 90);
  // La semana ya reseteada no tapa a la de cinco horas, que sigue corriendo.
  assert.equal(immediateWindow([windows[1], { ...windows[1], resets_at: now - 1 }, windows[0]], now)?.label, "últimas 5 horas");
  // Sin fechas manda el orden del proveedor.
  assert.equal(immediateWindow([{ label: "primera", resets_at: null }, { label: "segunda", resets_at: null }], now)?.label, "primera");
  assert.equal(immediateWindow([], now), null);
});

test("lo que queda, su tono y cuándo vuelve, con las palabras del escritorio", () => {
  assert.equal(windowLeft({ used_pct: 37.6 }), 62);
  assert.equal(windowLeft({ used_pct: 120 }), 0);
  assert.equal(usageTone(4), "error");
  assert.equal(usageTone(20), "warning");
  assert.equal(usageTone(60), "neutral");
  const now = 1_000_000_000_000;
  assert.equal(resetLabel("es", null, 0, now), "sin empezar");
  assert.equal(resetLabel("es", null, 3, now), "sin fecha de reset");
  assert.equal(resetLabel("es", now - 1, 3, now), "ya reseteó");
  assert.equal(resetLabel("es", now + 25 * 60_000, 3, now), "reset en 25 min");
  assert.equal(resetLabel("es", now + 3 * 3_600_000, 3, now), "reset en 3 h");
  assert.equal(resetLabel("es", now + 5 * 86_400_000, 3, now), "reset en 5 días");
  assert.equal(windowLabel("es", { used_pct: 38, resets_at: now + 3 * 3_600_000 }, now), "resta 62% · reset en 3 h");

});

test("una ventana cuyo reset ya pasó se ve entera, no con el uso viejo", () => {
  const now = 1_000_000_000_000;
  assert.equal(windowLeft({ used_pct: 100, resets_at: now - 1 }, now), 100);
  assert.equal(windowLeft({ used_pct: 100, resets_at: now }, now), 100);
  assert.equal(windowLeft({ used_pct: 100, resets_at: now + 60_000 }, now), 0);
  assert.equal(windowLeft({ used_pct: 100, resets_at: null }, now), 0);
  assert.equal(windowLabel("es", { used_pct: 97, resets_at: now - 60_000 }, now), "resta 100% · ya reseteó");
});
