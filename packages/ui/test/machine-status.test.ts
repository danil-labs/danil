import assert from "node:assert/strict";
import test from "node:test";
import {
  classifyMachineFailure,
  extractMachineErrorCode,
  isMachineTransportError,
  machineFailureView,
} from "../src/lib/machine-status.ts";

const RAW_CODES = [
  "unknown_machine",
  "inactive_organization",
  "machine_stopped",
  "machine_starting",
  "machine_suspended",
  "machine_unreachable",
  "machine_off",
  "machine_lost",
  "machine_timeout",
  "insufficient_capacity",
  "entitlement_revoked",
  "suspended",
  "storage_busy",
  "not_remotely_startable",
  "start_failed",
  "start_timeout",
  "version_mismatch",
  "license_required",
  "queue_full",
  "payload_too_large",
  "runs_on_denied",
];

test("machineFailureView traduce todos los códigos de máquina a frases humanas en es/en sin filtrar códigos crudos", () => {
  for (const code of RAW_CODES) {
    for (const lang of ["es", "en"] as const) {
      const view = machineFailureView({ code }, lang, { machineName: "Nube", wakes: true });
      assert.ok(view, `se esperaba vista humana para ${code} (${lang})`);
      assert.ok(view.message.length > 0);
      for (const raw of RAW_CODES) {
        if (!raw.includes("_")) continue;
        assert.ok(!view.message.includes(raw), `código crudo "${raw}" filtrado en "${view.message}"`);
      }
    }
  }
});

test("clasifica estados calmos como neutrales y fallos reales con su acción correspondiente", () => {
  const stopped = classifyMachineFailure({ code: "machine_stopped" }, { machineName: "Nube", wakes: true });
  assert.equal(stopped?.kind, "stopped");
  assert.equal(stopped?.tone, "neutral");
  assert.equal(stopped?.action, undefined);

  const waking = classifyMachineFailure({ code: "machine_starting" }, { machineName: "Nube", wakes: true });
  assert.equal(waking?.kind, "waking");
  assert.equal(waking?.tone, "neutral");
  assert.equal(waking?.messageKey, "web.machines.starting");

  const wakingEn = classifyMachineFailure({ code: "machine_starting" }, { lang: "en" });
  assert.equal(wakingEn?.params?.name, "your machine");

  const cap = classifyMachineFailure({ code: "insufficient_capacity" }, { machineName: "Nube", wakes: true });
  assert.equal(cap?.kind, "no_capacity");
  assert.equal(cap?.tone, "warning");
  assert.equal(cap?.action, "retry");

  const plan = classifyMachineFailure({ code: "entitlement_revoked" }, { machineName: "Nube", wakes: true });
  assert.equal(plan?.kind, "plan_blocked");
  assert.equal(plan?.tone, "warning");
  assert.equal(plan?.action, "billing");

  const timeout = classifyMachineFailure({ code: "start_timeout" }, { machineName: "Nube", wakes: true });
  assert.equal(timeout?.kind, "start_timeout");
  assert.equal(timeout?.tone, "error");
  assert.equal(timeout?.action, "retry");

  const org = classifyMachineFailure(new Error("unknown_machine (mch_01m7czt5s608p430kay61bhm6q)"), { machineName: "Nube" });
  assert.equal(org?.kind, "org_mismatch");
  assert.equal(org?.action, "switch_org");

  const orgSame = classifyMachineFailure({ code: "unknown_machine" }, { machineName: "Nube", otherOrg: false });
  assert.equal(orgSame?.kind, "org_mismatch");
  assert.equal(orgSame?.action, "retry");

  const inactive = classifyMachineFailure({ code: "inactive_organization" }, { machineName: "Nube" });
  assert.equal(inactive?.kind, "org_mismatch");
  assert.equal(inactive?.action, "switch_org");

  const offInactive = classifyMachineFailure({ code: "machine_off", detail: "inactive_organization" }, { machineName: "Nube", wakes: true });
  assert.equal(offInactive?.kind, "org_mismatch");
  assert.equal(offInactive?.action, "switch_org");

  const offPoolInactive = classifyMachineFailure({ code: "machine_off" }, { machineName: "Nube", wakes: true, inactiveOrg: true });
  assert.equal(offPoolInactive?.kind, "org_mismatch");
  assert.equal(offPoolInactive?.action, "switch_org");

  const lost = classifyMachineFailure({ code: "machine_lost" }, { machineName: "Nube", wakes: true });
  assert.equal(lost?.kind, "unreachable");
  assert.equal(lost?.action, "reconnect");

  const unreachable = classifyMachineFailure({ code: "machine_unreachable" }, { machineName: "Nube", wakes: true });
  assert.equal(unreachable?.kind, "unreachable");
  assert.equal(unreachable?.action, "reconnect");
});

test("nunca clasifica una máquina stopped o suspended como machine_lost/unreachable", () => {
  for (const code of ["machine_lost", "machine_timeout", "app_unavailable", "machine_off"] as const) {
    const stoppedWake = classifyMachineFailure({ code }, { machineName: "Nube", wakes: true, state: "stopped" });
    assert.equal(stoppedWake?.kind, "stopped", `${code} en stopped debe ser stopped`);
    assert.equal(stoppedWake?.tone, "neutral");
    assert.equal(stoppedWake?.action, undefined);

    const stoppedNoWake = classifyMachineFailure({ code }, { machineName: "Nube", wakes: false, state: "stopped" });
    assert.equal(stoppedNoWake?.kind, "stopped");
    assert.equal(stoppedNoWake?.tone, "neutral");
    assert.equal(stoppedNoWake?.messageKey, "web.machines.off_action");
    assert.equal(stoppedNoWake?.action, "reconnect");

    const suspended = classifyMachineFailure({ code }, { machineName: "Nube", wakes: true, state: "suspended" });
    assert.equal(suspended?.kind, "plan_blocked", `${code} en suspended debe ser plan_blocked`);
    assert.equal(suspended?.tone, "warning");
    assert.equal(suspended?.action, "billing");

    const starting = classifyMachineFailure({ code }, { machineName: "Nube", wakes: true, state: "starting" });
    assert.equal(starting?.kind, "waking", `${code} en starting debe ser waking`);
    assert.equal(starting?.tone, "neutral");
  }

  // Fallos explícitos de arranque conservan su clasificación aunque la máquina siga reportando stopped.
  const startTimeout = classifyMachineFailure({ code: "start_timeout" }, { machineName: "Nube", wakes: true, state: "stopped" });
  assert.equal(startTimeout?.kind, "start_timeout");
  assert.equal(startTimeout?.tone, "error");

  const startFailed = classifyMachineFailure({ code: "machine_off", detail: "start_failed" }, { machineName: "Nube", wakes: true, state: "stopped" });
  assert.equal(startFailed?.kind, "start_failed");
  assert.equal(startFailed?.tone, "error");

  // Extrae códigos anidados en objetos `detail`.
  const nested = extractMachineErrorCode({ code: "command_failed", detail: { code: "machine_stopped" } });
  assert.equal(nested?.code, "machine_stopped");
});

test("ignora errores que no son de máquina", () => {
  assert.equal(extractMachineErrorCode(new Error("El prompt no puede estar vacío")), null);
  assert.equal(machineFailureView(new Error("El prompt no puede estar vacío"), "es"), null);
  assert.equal(isMachineTransportError(new Error("El prompt no puede estar vacío")), false);
  assert.equal(isMachineTransportError({ code: "machine_lost" }), true);
  assert.equal(isMachineTransportError({ detail: { code: "machine_stopped" } }), true);
});
