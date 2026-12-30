/**
 * With the Danil session signed in, this window adds the tasks of the person's
 * organization/personal machines (`/v1/machines` via `danil_edge_fetch`) and
 * local guests (WSL) to its own (`router.ts`, `@danil/fleet`): its own engine
 * keeps the native IPC and paints first, and each remote machine is a relay
 * session that only adds its slice. The workspaces of other machines also come
 * from this engine (`state_machines`) when it has them. With no session and no
 * local guests, nothing is installed. Lazy from `app/main.tsx`.
 */
import "../../../../ui/src/phrases";
import type { Computer } from "../../../../platform-client/src/api.ts";
import type { MachineState } from "../../../../platform-client/src/machine.ts";
import { settledContextIds } from "../../../../session/src/settled-contexts.ts";
import { cancelEdgeWrites, setMachineRoute, wokeOf } from "../queries";
import { Fleet, unwrap } from "../model/fleet/index.ts";
import { applyDeskCloudContextReady, createDeskAutoWakeController } from "../model/desk-cloud-sync.ts";
import { createSignal } from "solid-js";
import { listenDanilConnectionChange } from "../../../../host/src/danilConnectionEvents.ts";
import { whenConnected } from "../../../../session/src/engineConnection.ts";
import { t } from "../../../../ui/src/lib/i18n";
import { startVisibleInterval } from "../../../../ui/src/lib/sharedClock";
import { MACHINE_ACTION } from "../../../../host/src/machine-action.ts";
import { type Capabilities, capabilities, setCapabilities } from "../../../../host/src/platform";
import { deliver, listen } from "../../../../host/src/serviceEvents.ts";
import type { MachineStatus } from "../model/SyncNote";
import AccountMachines from "./AccountMachines";
import { createConnectedStatus } from "../queries/connected-status";
import { createCloudRelayFactory } from "../queries/context-relay";
import { machinesListed, readDanilContext, setDanilFleet } from "../queries/danil-source";
import { createEngineWorkspaces } from "../queries/engine-workspaces";
import { createGuestLink, invalidateGuestChildren, isGuestMachine, wakeGuestMachine } from "../queries/guestLink";
import { MachinePicker } from "./MachinePicker";
import { infoOf } from "../model/machine-info";
import { createRouter, type Invoke } from "../queries/router";
import { setMachineRemover } from "../queries/machine-remove";
import { createSessionCloud } from "../queries/session-cloud";
import { machineNamesChanged, refetchMachines, setCloudInventory } from "../queries/store";
import { RELIST, LOCAL, LOCAL_KEY, windowSystem, type Installed } from "./account-helpers";
import { refresh, relistRestoredContext, slicesChanged, pickedFor } from "../queries/account-events";
import {
  createCloudInventoryReader,
  createGuestInventory,
  listNativeMachines,
  readDanilSessionStatusOrNull,
} from "../queries/account-queries.ts";
import { nativeInternals, type NativeInternals } from "../../../../host/src/native";

let started = false;
const homeName = () => t("shell.machines.this_computer");
const guestsInventory = createGuestInventory(homeName);
let installed: Installed | null = null;
let syncing: Promise<void> | null = null;

export function startAccountMachines() {
  if (started) return;
  const found = nativeInternals();
  if (!found) return;
  const internals: NativeInternals = found;
  started = true;
  setCloudInventory("initial");
  const native: Invoke = internals.invoke.bind(internals);
  let again = false;
  let identityRead = 0;

  // Las máquinas de la organización por el borde (`/v1/machines`); el motor local sigue por su RPC.
  const cloud = createSessionCloud(native, (e) => {
    // `403 organization_selection_required`: se abre el selector de organización (si esta ventana lo tiene).
    const organizations = (capabilities() as { organizations?: () => Promise<{ report: (e: unknown) => unknown }> }).organizations;
    void organizations?.().then((selector) => selector.report(e));
  }, undefined, (contexts) => {
    cloudInventory.pruneContexts(contexts);
    installed?.pruneContexts(contexts); installed?.router.pruneContexts(contexts); installed?.fleet.pruneContexts(contexts);
  }, createConnectedStatus(native));
  const cloudInventory = createCloudInventoryReader(cloud, {
    onRetrySettled: () => void sync(),
    onInvalidate: () => { syncing = null; again = false; },
  });

  const homeOs = windowSystem();
  // Los workspaces de otras máquinas que el motor de aquí conoce: el riel es de la persona, no del workspace abierto.
  const engineWorkspaces = createEngineWorkspaces({
    invoke: native,
    listen,
    features: async () => {
      const rows = await listNativeMachines();
      const features = Array.isArray(rows) ? rows[0]?.features : null;
      return Array.isArray(features) ? features.filter((f): f is string => typeof f === "string") : [];
    },
    onChange: () => {
      if (!installed) return void window.dispatchEvent(new CustomEvent("harness:workspace-name"));
      observeEngine(installed.fleet);
      void refetchMachines();
      slicesChanged(["workspaces"]);
    },
  });
  /** Lo que la vista del motor sabe de cada máquina vale hasta que su sesión del relay diga algo. */
  const observeEngine = (fleet: Fleet) => {
    for (const [id, state] of engineWorkspaces.machineStates()) if (fleet.has(id)) fleet.observe(id, state as MachineState);
  };

  const uninstall = () => {
    if (!installed) return;
    const gone = installed;
    installed = null;
    setDanilFleet(null);
    gone.restore();
    refresh();
  };

  function readCloudWorkspaces(context: string) {
    const info = cloud.contextInfo(context);
    if (info && info.plan !== "free") void readDanilContext(info.org, context);
  }

  function install(others: Computer[]) {
    const [changed, bump] = createSignal(0);
    const cloudRelay = createCloudRelayFactory(
      cloud,
      cloudInventory.renewsInChannel,
      () => void sync(),
      { suspended: (info) => router.attentionSuspended(info.id, info.context), resumed: (info, value) => router.attentionResumed(info.id, info.context, value) },
    );
    const fleet = new Fleet({
      self: LOCAL,
      selfName: homeName,
      connect: (info) => {
        if (isGuestMachine(info.id)) return createGuestLink(info.id, native);
        if (cloudInventory.hasMachine(info.id)) return cloudRelay(info);
        throw { code: "unknown_machine", detail: info.id };
      },
      // Sin `contracts` ni `compatible`, como el teléfono: un motor con otro contrato
      // sigue en servicio y solo falla la orden que no conoce (nunca la máquina entera).
      wake: async (id, context, options) => {
        if (isGuestMachine(id)) return wakeGuestMachine(id);
        if (cloudInventory.hasMachine(id)) {
          const answer = await cloud.client.wake(id, context, options);
          return answer.kind === "ok" ? { ok: true, admission: answer.value } : wokeOf(answer);
        }
        throw { code: "unknown_machine", detail: id };
      },
      storage: localStorage,
      onChange: (id, context) => {
        autoWake.onPowerChange(id, context, fleet.power(id, context));
        bump((n) => n + 1);
        window.dispatchEvent(new CustomEvent("harness:machines"));
        void refetchMachines();
      },
      // La cola de aplazadas cambió (aquí, en la web o en el teléfono): la lista se relee.
      onDeferred: (machine, _frame, context) => router.deferredChanged(machine, context),
      onSlice: () => bump((n) => n + 1),
      onEvents: (machine, events, gap, metadata, context) => {
        if (events.length) router.events(machine, events, metadata, context);
        if (gap) {
          if (context) readCloudWorkspaces(context);
          window.dispatchEvent(new CustomEvent("harness:service-resync"));
          window.dispatchEvent(new CustomEvent("harness:service-gap"));
        }
      },
    });
    const router = createRouter({
      self: LOCAL,
      contextInfo: cloud.contextInfo,
      fleet,
      native,
      onSlices: slicesChanged,
      deliver,
      pickedFor,
      engineWorkspaces: engineWorkspaces.workspaces,
      engineFeatures: engineWorkspaces.features,
      home: () => ({ wakes: false, os: homeOs, features: [], version: null }),
    });
    const autoWake = createDeskAutoWakeController({
      fleet: () => fleet,
      router,
      hasContextInfo: (ctx) => Boolean(cloud.contextInfo(ctx)),
      isCloudMachine: cloudInventory.hasMachine,
      onAwake: () => {
        slicesChanged(["workspaces", "projects", "sessions", "attention", "mentions"]);
        refresh();
      },
      onSettled: () => bump((n) => n + 1),
    });
    fleet.setMachines([...others.map(infoOf), ...guestsInventory.machines()]);
    const validatedContexts = cloud.validatedContexts();
    if (validatedContexts !== null) { router.pruneContexts(validatedContexts); fleet.pruneContexts(validatedContexts); }
    observeEngine(fleet);
    machinesListed(fleet);
    fleet.subscribeEvents();
    const stopListing = fleet.onListing((_machine, context) => { if (context) refresh(); });
    for (const context of validatedContexts ?? []) readCloudWorkspaces(context);
    autoWake.wakeActive();

    const activeCtx = () => router.activeContext() ?? undefined;
    const status = (id: string, context?: string): MachineStatus => {
      const power = fleet.power(id, context);
      return power === "on" ? "online" : power === "off" ? "offline" : power;
    };
    const previous: Capabilities = capabilities();
    setCapabilities({
      ...previous,
      machineName: (id) => (id === LOCAL ? homeName() : fleet.name(id, activeCtx())),
      taskMachine: (id) => unwrap(id, fleet.remotes(activeCtx()))?.machine ?? null,
      windowMachine: () => ({ id: LOCAL, name: homeName(), local: true }),
      remoteCreate: (workspace) => {
        const target = router.createsOn(workspace);
        return target && target.machine !== LOCAL ? target : null;
      },
      machineOnCreate: (workspace) => (
        <div class="flex items-center gap-1 pt-2 text-xs text-neutral-500" data-create-on="">
          <span>{t("web.machines.create_on")}</span>
          <MachinePicker workspace={workspace} />
        </div>
      ),
      // Bajo cada cuenta de IA, sus máquinas: el mismo componente que la web, con esta computadora primero; con una sola, nada.
      accountMachines: (props) => {
        changed();
        if (!fleet.machines().length) return null;
        return (
          <AccountMachines
            {...props}
            machines={() => {
              changed();
              return [
                { id: LOCAL, name: homeName(), status: "online" as const, at: null },
                ...fleet.machines().map((info) => ({ id: info.id, name: info.name, status: status(info.id, info.context), at: null })),
              ];
            }}
          />
        );
      },
      machinesLicense: () => {
        changed();
        return fleet.license();
      },
      retryMachines: () => {
        fleet.retry();
        refresh();
      },
    });
    setMachineRoute(autoWake.route);
    const onPageHide = () => fleet.flush();
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener(MACHINE_ACTION, autoWake.wakeActive);
    installed = {
      key: LOCAL_KEY,
      fleet,
      router,
      wakeActive: () => {
        autoWake.wakeActive();
        relistRestoredContext(router.activeContext());
      },
      pruneContexts: autoWake.pruneContexts,
      restore: () => {
        autoWake.close();
        stopListing();
        setMachineRoute(null);
        window.removeEventListener("pagehide", onPageHide);
        window.removeEventListener(MACHINE_ACTION, autoWake.wakeActive);
        setCapabilities(previous);
        router.close();
      },
    };
    // The groups of workspaces and the open one come from this read; the lists read after it.
    void router
      .handle("list_workspaces", {})
      .catch(() => null)
      .then(() => {
        if (installed?.router === router) {
          autoWake.wakeActive();
          refresh();
          relistRestoredContext(router.activeContext());
        }
      });
  }

  /** Reconcilia los huéspedes locales y el inventario de la sesión (`/v1/machines`); sin ninguno, desmonta la flota. */
  async function reconcile(epoch: number, allowUnscoped: boolean) {
    const guests = await guestsInventory.read();
    if (epoch !== cloudInventory.epoch()) return;
    // Cada contexto entra al instante sin esperar organizaciones inactivas lentas.
    const cloudRows = (await cloudInventory.read(allowUnscoped, (contextId) => {
      if (epoch !== cloudInventory.epoch()) return;
      const partial = cloudInventory.partialRows().filter((row) => allowUnscoped || "context" in row);
      applyDeskCloudContextReady({
        contextId,
        expectedKey: LOCAL_KEY,
        rows: partial,
        hasGuests: guests.length > 0,
        installed: installed
          ? {
              key: installed.key,
              applyMachines: (rows) => {
                installed!.fleet.setMachines([...rows.map(infoOf), ...guests]);
                observeEngine(installed!.fleet);
                machinesListed(installed!.fleet);
              },
              activeContext: () => installed!.router.activeContext(),
              wakeActive: () => installed!.wakeActive(),
            }
          : null,
        install: (rows) => {
          uninstall();
          install(rows);
        },
        onUpdated: (ctx) => {
          readCloudWorkspaces(ctx);
          machineNamesChanged();
          void refetchMachines();
        },
      });
    })).filter((row) => allowUnscoped || "context" in row);
    if (epoch !== cloudInventory.epoch()) return;
    // Un contexto Free corre en este motor: sin VM ni huéspedes, el router sigue para conservar la pareja activa de la ventana.
    if (!guests.length && !cloudRows.length && !cloud.validatedContexts()?.length) return uninstall();
    if (installed?.key === LOCAL_KEY) {
      installed.fleet.setMachines([...cloudRows.map(infoOf), ...guests]);
      observeEngine(installed.fleet);
      machinesListed(installed.fleet);
      installed.wakeActive();
      for (const context of cloud.validatedContexts() ?? []) readCloudWorkspaces(context);
      machineNamesChanged();
      return void refetchMachines();
    }
    uninstall();
    install(cloudRows);
  }

  /** Una comprobación por época; otra petición del mismo alcance se repite al terminar. */
  const sync = async (): Promise<void> => {
    const identity = ++identityRead;
    const epoch = cloudInventory.epoch();
    const status = await readDanilSessionStatusOrNull();
    if (identity !== identityRead || epoch !== cloudInventory.epoch()) return;
    const scoped = status?.state === "connected" && settledContextIds(status.sessions) !== null;
    const allowUnscoped = !scoped && status?.state === "connected";
    if (syncing) {
      again = true;
      return syncing;
    }
    const pending = reconcile(cloudInventory.epoch(), allowUnscoped)
      .catch(() => {})
      .finally(() => {
        if (syncing !== pending) return;
        syncing = null;
        if (again) {
          again = false;
          void sync();
        }
      });
    syncing = pending;
    return pending;
  };

  setMachineRemover(async (id) => {
    if (id === LOCAL || isGuestMachine(id)) return false;
    const info = installed?.fleet.info(id);
    if (!info || installed?.fleet.power(id, info.context) === "on") return false;
    try {
      const answer = await cloud.client.remove(id, info.context ?? undefined);
      if (answer.kind !== "ok") return false;
    } catch {
      return false;
    }
    cloudInventory.invalidate();
    void sync();
    return true;
  });

  void whenConnected().then(() => {
    void listenDanilConnectionChange(() => { cancelEdgeWrites(); cloudInventory.invalidate(); void sync(); void engineWorkspaces.refresh(); });
    window.addEventListener("danil:organization-changed", () => { cloudInventory.invalidate(); void sync(); });
    window.addEventListener("danil:workspace-created", (e) => {
      const ctx = (e as CustomEvent<{ context?: string }>).detail?.context;
      void installed?.fleet.refreshAdmission(ctx);
    });
    window.addEventListener("harness:workspace-name", () => void engineWorkspaces.refresh());
    window.addEventListener("harness:workspace", () => { cancelEdgeWrites(); void engineWorkspaces.refresh(); void sync(); });
    // El índice de aquí y las copias de las otras máquinas: la barra relee solo el recurso que cambió.
    void listen("state.changed", (e) => installed?.router.stateChanged(e.payload));
    void listen("state.copy_changed", (e) => installed?.router.copyChanged(e.payload));
    // Una máquina recién conectada («Conectar otra máquina») suma su rebanada sin desmontar las demás.
    window.addEventListener("harness:account-computers", () => void sync());
    // Una distro conectada, quitada o cambiada de estado en esta PC: la flota se actualiza en vivo.
    const onGuestsChanged = () => {
      invalidateGuestChildren();
      void sync();
    };
    window.addEventListener("danil:guests-changed", onGuestsChanged);
    void listen("guest-state-changed", onGuestsChanged);
    let lastRelist = Date.now();
    const relist = () => {
      lastRelist = Date.now();
      void sync();
    };
    startVisibleInterval(relist, RELIST, {
      onVisible: () => {
        if (Date.now() - lastRelist >= RELIST) relist();
      },
    });
    void engineWorkspaces.refresh();
    return sync();
  });
}
