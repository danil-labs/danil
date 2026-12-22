import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  PENDING_REPAIR_REL,
  comparePendingRepairAgainstBase,
  evaluateRunOutcomes,
  loadPendingRepair,
  parsePendingRepair,
  readBasePendingRepair,
} from "../../scripts/pending-repair.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");

const sampleJson = (deuda = [], enRevision = []) =>
  JSON.stringify({ deuda_conocida: deuda, en_revision: enRevision });

test("el archivo real verify-pending-repair.json cumple el esquema", () => {
  const parsed = loadPendingRepair(root);
  assert.deepEqual(parsed.errors, []);
  assert.ok(parsed.map.size > 0);
});

test("parsePendingRepair rechaza fechas inválidas, causas multilínea, duplicados y pasos desconocidos", () => {
  const raw = sampleJson(
    [
      { step: "A", cause: "linea 1\nlinea 2", date: "2026-12-21" },
      { step: "B", cause: "causa", date: "21-12-2026" },
    ],
    [
      { step: "A", cause: "duplicado", date: "2026-12-21" },
      { step: "Fantasma", cause: "no existe", date: "2026-12-21" },
    ],
  );
  const parsed = parsePendingRepair(raw, new Set(["A", "B"]));
  assert.ok(parsed.errors.some((e) => e.includes("cause")));
  assert.ok(parsed.errors.some((e) => e.includes("date")));
  assert.ok(parsed.errors.some((e) => e.includes("Duplicate")));
  assert.ok(parsed.errors.some((e) => e.includes("Unknown step")));
});

test("evaluateRunOutcomes tolera fallas listadas, falla si una listada pasa y falla en cualquier no listada", () => {
  const { map } = parsePendingRepair(
    sampleJson(
      [{ step: "Deuda", cause: "techo", date: "2026-12-21" }],
      [{ step: "Revision", cause: "en revisión", date: "2026-12-21" }],
    ),
  );

  const green = evaluateRunOutcomes(
    [
      { name: "Bueno", status: "ok" },
      { name: "Deuda", status: "failed" },
      { name: "Revision", status: "failed" },
    ],
    map,
  );
  assert.equal(green.ok, true);
  assert.equal(green.knownFailures.length, 2);
  assert.equal(green.unexpectedFailures.length, 0);
  assert.equal(green.stalePending.length, 0);

  const stale = evaluateRunOutcomes(
    [
      { name: "Deuda", status: "ok" },
      { name: "Revision", status: "failed" },
    ],
    map,
  );
  assert.equal(stale.ok, false);
  assert.deepEqual(stale.stalePending.map((s) => s.name), ["Deuda"]);

  const regression = evaluateRunOutcomes(
    [
      { name: "NuevoRoto", status: "failed" },
      { name: "Deuda", status: "failed" },
    ],
    map,
  );
  assert.equal(regression.ok, false);
  assert.deepEqual(regression.unexpectedFailures.map((s) => s.name), ["NuevoRoto"]);
});

test("comparePendingRepairAgainstBase permite bajar y rechaza crecer o intercambiar pasos", () => {
  const base = parsePendingRepair(
    sampleJson([
      { step: "A", cause: "a", date: "2026-12-21" },
      { step: "B", cause: "b", date: "2026-12-21" },
    ]),
  ).map;

  const shrunk = parsePendingRepair(sampleJson([{ step: "A", cause: "a", date: "2026-12-21" }])).map;
  assert.equal(comparePendingRepairAgainstBase(shrunk, base).ok, true);

  const swapped = parsePendingRepair(
    sampleJson([
      { step: "A", cause: "a", date: "2026-12-21" },
      { step: "C", cause: "c", date: "2026-12-21" },
    ]),
  ).map;
  const swappedResult = comparePendingRepairAgainstBase(swapped, base);
  assert.equal(swappedResult.ok, false);
  assert.deepEqual(swappedResult.added, ["C"]);
});

test("readBasePendingRepair lee la lista de la rama base y distingue archivo ausente", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "pending-repair-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd: dir, stdio: "ignore" });
  git("init", "-q", "-b", "dev");
  git("config", "user.email", "t@example.com");
  git("config", "user.name", "t");
  const desktopRoot = join(dir, "apps/desktop");
  mkdirSync(join(desktopRoot, "scripts"), { recursive: true });
  writeFileSync(join(dir, "README.md"), "base\n");
  git("add", ".");
  git("commit", "-qm", "base sin archivo");

  assert.equal(readBasePendingRepair(desktopRoot, "dev").status, "absent_in_base");

  writeFileSync(join(dir, PENDING_REPAIR_REL), sampleJson([{ step: "A", cause: "a", date: "2026-12-21" }]));
  git("add", ".");
  git("commit", "-qm", "con lista");

  const found = readBasePendingRepair(desktopRoot, "dev");
  assert.equal(found.status, "ok");
  assert.equal(parsePendingRepair(found.raw).map.size, 1);
  assert.equal(readBasePendingRepair(desktopRoot, "no-such-ref").status, "missing_ref");
});
