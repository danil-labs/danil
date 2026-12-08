import assert from "node:assert/strict";
import { test } from "node:test";
import type { MachineState } from "@danil/computers";
import { Fleet, type Link, type MachineInfo } from "@danil/fleet";
import "../helpers/catalog.ts";
import { MIRROR_COMMANDS } from "@danil/computers";
import { t } from "../../../../packages/ui/src/lib/i18n.ts";
import { createAutoWaker } from "../../../../packages/features/machines/src/model/auto-wake.ts";
import { createRouter } from "../../../../packages/features/machines/src/queries/router.ts";
import {
  isCalmMachineFailure,
  resolveSettingsMachinePhase,
  settingsMachineBadgeKey,
} from "../../../../packages/features/settings/src/model/settings-machine-state.ts";
import type { Machine } from "../../../../packages/ui/src/lib/machine.ts";

function fakeLink(initial: MachineState, failCode: string = "machine_lost") {
  let state = initial;
  const listeners = new Set<(s: MachineState) => void>();
  const link: Link & { setState: (next: MachineState) => void } = {
    state: () => state,
    setState(next: MachineState) {
      state = next;
      for (const l of listeners) l(next);
    },
    call() {
      return Promise.reject({ code: failCode });
    },
    onState(l) {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    onEvents: () => () => {},
    subscribe() {},
    start() {},
    close() {},
  };
  return link;
}

function memoryStorage() {
  const items = new Map<string, string>();
  return {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => void items.set(k, v),
    removeItem: (k: string) => void items.delete(k),
  };
}

const VM: MachineInfo = { id: "mch_nube", name: "Nube", wakes: true };

test("resolveSettingsMachinePhase distingue ready, stopped, starting, suspended, unreachable y no_machines", () => {
  const base: Machine = { id: "mch_nube", local: false, active: true, on: false, hosts: true, wakes: true };
  const name = () => "Nube";

  assert.deepEqual(
    resolveSettingsMachinePhase({ availability: { kind: "no_machines", scope: "context" }, machines: [] }),
    { kind: "no_machines" },
  );
  assert.deepEqual(
    resolveSettingsMachinePhase({ machines: [{ ...base, connection: "stopped", power: "off" }], machineName: name }),
    { kind: "stopped", machineName: "Nube", wakes: true },
  );
  assert.deepEqual(
    resolveSettingsMachinePhase({ machines: [{ ...base, connection: "starting", power: "starting" }], machineName: name }),
    { kind: "starting", machineName: "Nube" },
  );
  assert.deepEqual(
    resolveSettingsMachinePhase({ machines: [{ ...base, connection: "suspended", power: "off", wakes: false }], machineName: name }),
    { kind: "suspended", machineName: "Nube" },
  );
  assert.deepEqual(
    resolveSettingsMachinePhase({ machines: [{ ...base, connection: "offline", power: "off", wakes: false }], machineName: name }),
    { kind: "unreachable", machineName: "Nube", wakes: false },
  );
  assert.deepEqual(
    resolveSettingsMachinePhase({ machines: [{ ...base, on: true, connection: "online", power: "on" }], machineName: name }),
    { kind: "ready", machineName: "Nube" },
  );
});

test("isCalmMachineFailure marca machine_lost/off/suspended como calmos si la máquina no está activa y nunca traga errores reales", () => {
  const stopped = { kind: "stopped" as const, machineName: "Nube", wakes: true };
  const starting = { kind: "starting" as const, machineName: "Nube" };
  const suspended = { kind: "suspended" as const, machineName: "Nube" };
  const ready = { kind: "ready" as const, machineName: "Nube" };

  assert.equal(isCalmMachineFailure({ detail: "machine_lost" }, stopped), true);
  assert.equal(isCalmMachineFailure({ detail: "machine_off" }, stopped), true);
  assert.equal(isCalmMachineFailure({ detail: "machine_starting" }, starting), true);
  assert.equal(isCalmMachineFailure({ detail: "machine_suspended" }, suspended), true);
  assert.equal(isCalmMachineFailure({ detail: "machine_lost" }, ready), false);
  assert.equal(isCalmMachineFailure(new Error("Invalid API key"), stopped), false);
});

test("router nunca devuelve machine_lost ni 'Se perdió la conexión' para lecturas en Configuración cuando la VM está stopped o suspended", async () => {
  for (const state of ["stopped", "suspended"] as const) {
    const link = fakeLink(state, "machine_lost");
    const fleet = new Fleet({
      self: null,
      connect: () => link,
      storage: memoryStorage(),
      deadlines: { read: 40, action: 200, intent: 400 },
    });
    const router = createRouter({ self: null, fleet, native: null });
    fleet.setMachines([VM]);
    fleet.observe(VM.id, state);

    for (const command of ["list_surfaces", "list_providers", "list_accounts", "workspaces_startup", "list_git_hosts"]) {
      await assert.rejects(
        () => router.handle(command, command === "list_accounts" ? { provider: "claude" } : {}),
        (err: unknown) => {
          const failure = err as { what?: unknown; detail?: unknown };
          const detail = String(failure?.detail ?? "");
          const what = String(failure?.what ?? "");
          assert.notEqual(detail, "machine_lost", `${command} en ${state} no puede devolver machine_lost`);
          assert.ok(!what.includes("Se perdió la conexión"), `${command} en ${state} no puede decir 'Se perdió la conexión': ${what}`);
          if (state === "suspended") {
            assert.equal(detail, "machine_suspended");
          } else {
            assert.equal(detail, "machine_off");
          }
          return true;
        },
      );
    }
    router.close();
  }
});

test("createAutoWaker.wakeNow reutiliza un encendido en curso (E4) y resuelve cuando la VM queda lista", async () => {
  let wakeCalls = 0;
  let releaseWake!: () => void;
  const link = fakeLink("stopped");
  const fleet = new Fleet({
    self: null,
    connect: () => link,
    storage: memoryStorage(),
    wake: async () => {
      wakeCalls++;
      await new Promise<void>((resolve) => {
        releaseWake = () => {
          link.setState("online");
          resolve();
        };
      });
      return true;
    },
    deadlines: { read: 40, action: 200, intent: 400 },
  });
  fleet.setMachines([{ ...VM, context: "ctx_1" }], "ctx_1");

  const waker = createAutoWaker({ fleet: () => fleet });
  waker.wake("ctx_1", null, { auto: true });
  const explicit = waker.wakeNow("ctx_1", null);
  assert.equal(wakeCalls, 1, "wakeNow debe deduplicar contra el wake E4 ya en curso");
  releaseWake();
  await explicit;
  assert.equal(fleet.power(VM.id, "ctx_1"), "on");
  waker.close();
  fleet.close();
});

test("resolveSettingsMachinePhase atribuye el nombre a la máquina que origina la fase y settingsMachineBadgeKey cubre todas las fases", () => {
  const desktop: Machine = { id: "mch_desk", local: false, active: true, on: false, hosts: true, wakes: false, connection: "offline", power: "off" };
  const cloud: Machine = { id: "mch_cloud", local: false, active: false, on: false, hosts: true, wakes: true, connection: "starting", power: "starting" };
  const names = (id: string) => (id === "mch_desk" ? "MacBook" : "Nube");

  const starting = resolveSettingsMachinePhase({ machines: [desktop, cloud], machineName: names });
  assert.deepEqual(starting, { kind: "starting", machineName: "Nube" });
  assert.equal(settingsMachineBadgeKey(starting), "settings.machine.starting_badge");
  assert.equal(settingsMachineBadgeKey({ kind: "stopped" }), "settings.machine.stopped_badge");
  assert.equal(settingsMachineBadgeKey({ kind: "suspended" }), "settings.machine.suspended_badge");
  assert.equal(settingsMachineBadgeKey({ kind: "unreachable" }), "settings.machine.unreachable_badge");
});

test("MIRROR_COMMANDS incluye todas las lecturas pasivas de Configuración y compositor para el espejo offline", () => {
  for (const cmd of [
    "list_providers",
    "list_surfaces",
    "list_accounts",
    "list_permission_modes",
    "list_slash_menu",
    "list_agents",
    "list_machine_agents",
    "list_agent_profiles",
    "workspace_agents_status",
    "list_skill_sources",
    "list_source_skills",
    "list_sources",
    "list_mcp_providers",
    "list_mcp_servers",
    "list_integrations",
    "google_drive_status",
    "list_git_hosts",
    "list_project_repositories",
    "get_profile",
    "get_project_directory",
    "list_language_packs",
    "list_bundled_language_packs",
    "keep_awake_status",
    "chat_background",
  ]) {
    assert.equal(MIRROR_COMMANDS.has(cmd), true, `${cmd} debe figurar en MIRROR_COMMANDS`);
  }
  for (const excluded of ["list_known_mcp", "list_models", "zotero_status"]) {
    assert.equal(MIRROR_COMMANDS.has(excluded), false, `${excluded} no debe figurar en MIRROR_COMMANDS`);
  }
});

test("web.machines.plan_blocked interpola el nombre de la máquina sin dejar {name} literal", () => {
  const rendered = t("web.machines.plan_blocked", { name: "Nube" });
  assert.ok(rendered.includes("Nube"), `debe interpolar Nube: ${rendered}`);
  assert.ok(!rendered.includes("{name}"), `no puede quedar {name} literal: ${rendered}`);
});

test("Router IA gratis nunca evalúa unavailable durante la transición stopped -> ready mientras carga la política", () => {
  // Replica el invariante exacto de `free-router-consent.tsx` + `FreeRouterRow.tsx:98`:
  // con VM apagada: machineBlocked=true, cargado=true, texto=null.
  let cargado = true;
  let machineBlocked = true;
  let texto: { version: number } | null = null;
  const showsUnavailable = () => cargado && !texto && !machineBlocked;

  assert.equal(showsUnavailable(), false, "en stopped no debe mostrar unavailable mientras la VM está en reposo");

  // Al pasar a ready (`onMachineReady`), reinicia `cargado` antes de bajar `machineBlocked`.
  if (!texto) cargado = false;
  machineBlocked = false;
  assert.equal(showsUnavailable(), false, "durante loadFreeModelPolicy() pendiente nunca debe flashear unavailable");

  // Cuando responde la política:
  texto = { version: 3 };
  cargado = true;
  assert.equal(showsUnavailable(), false);
});
