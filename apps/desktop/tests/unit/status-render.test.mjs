import assert from "node:assert/strict";
import test from "node:test";
import { checkSource } from "../../scripts/guards/status-render.mjs";

test("G3 rechaza chat.failure.prefix y claves de detalle fuera de StatusNote", () => {
  const prefixHit = checkSource(
    "packages/features/chat/src/screens/Example.tsx",
    'const msg = t("chat.failure.prefix");',
  );
  assert.equal(prefixHit.hardViolations.length, 1);

  const detailHit = checkSource(
    "packages/features/settings/src/components/Example.tsx",
    'const label = t("common.failure.detail");',
  );
  assert.equal(detailHit.hardViolations.length, 1);

  const mobileDetailHit = checkSource(
    "apps/mobile/src/app/Example.tsx",
    'const label = w("chat.failure.prefix");',
  );
  assert.equal(mobileDetailHit.hardViolations.length, 1);

  // `StatusNote` (Desk/Web y Móvil) sí puede usar `chat.failure.prefix`, pero no claves de detalle retiradas.
  const allowedDesktop = checkSource(
    "packages/ui/src/StatusNote.tsx",
    'const a = t("chat.failure.prefix");',
  );
  assert.equal(allowedDesktop.hardViolations.length, 0);

  const allowedMobile = checkSource(
    "apps/mobile/src/ui/StatusNote.tsx",
    'const a = w("chat.failure.prefix");',
  );
  assert.equal(allowedMobile.hardViolations.length, 0);

  const retiredDetailInStatusNote = checkSource(
    "packages/ui/src/StatusNote.tsx",
    'const b = t("common.failure.detail");',
  );
  assert.equal(retiredDetailInStatusNote.hardViolations.length, 1);
});

test("G3 detecta role='alert' + text-error-strong, sets literales machine_* y lazy() de Solid", () => {
  const redAlert = checkSource(
    "packages/features/chat/src/screens/BadAlert.tsx",
    '<div class="text-error-strong" role="alert">falló</div>',
  );
  assert.equal(redAlert.redAlertCount, 1);

  const machineSet = checkSource(
    "packages/features/chat/src/model/bad-list.ts",
    'const OFF = new Set(["machine_off", "machine_starting"]);',
  );
  assert.equal(machineSet.machineSetCount, 1);

  const allowedInCatalog = checkSource(
    "packages/ui/src/lib/status/resolve.ts",
    'const OFF = new Set(["machine_off", "machine_starting"]);',
  );
  assert.equal(allowedInCatalog.machineSetCount, 0);

  const rawLazy = checkSource(
    "packages/features/chat/src/screens/Slow.tsx",
    'import { lazy } from "solid-js"; const X = lazy(() => import("./X"));',
  );
  assert.equal(rawLazy.rawLazyCount, 1);

  const retryable = checkSource(
    "packages/features/chat/src/screens/Good.tsx",
    'import { retryableLazy } from "../../../ui/src/LazyPart"; const X = retryableLazy(() => import("./X"));',
  );
  assert.equal(retryable.rawLazyCount, 0);
});
