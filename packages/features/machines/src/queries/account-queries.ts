import type { Computer } from "../../../../platform-client/src/api.ts";
import { invokeNative } from "../../../../host/src/native.ts";
import type { MachineInfo } from "../model/fleet/index.ts";
import { normalizeWslChildren, type WslChild } from "../model/wsl.ts";
import { CLOUD_RETRY_INITIAL_MS, CLOUD_RETRY_MS } from "./cloud-machines.ts";
import { guestChannels } from "./guestChannels.ts";
import { guestMachineInfo, isGuestMachine } from "./guestLink.ts";
import type { createSessionCloud } from "./session-cloud.ts";
import { setCloudInventory } from "./store.ts";

export function listNativeMachines(): Promise<{ features?: unknown }[] | null> {
  return invokeNative<{ features?: unknown }[] | null>("machine_list", {});
}

export function readDanilSessionStatusOrNull(): Promise<{ state?: string; sessions?: unknown } | null> {
  return invokeNative<{ state?: string; sessions?: unknown } | null>("danil_session_status").catch(() => null);
}

/**
 * Máquinas locales (Linux en esta PC): los huéspedes con motor son máquinas
 * hijas de esta computadora. No vienen del plano de control; se suman a la
 * flota con un enlace directo (`guestLink.ts`).
 */
export function createGuestInventory(homeName: () => string) {
  let rawGuestChildren: WslChild[] = [];
  const machines = (): MachineInfo[] =>
    rawGuestChildren.map((child) => guestMachineInfo(child, homeName(), rawGuestChildren.length)).filter((m) => isGuestMachine(m.id));
  async function read(): Promise<MachineInfo[]> {
    if (!(await guestChannels()).length) {
      rawGuestChildren = [];
      return [];
    }
    try {
      // Solo ids de huésped: la flota local no sabe llegar a otra cosa (`connect` lanza).
      rawGuestChildren = normalizeWslChildren(await invokeNative<WslChild[]>("guest_children")).filter((c) => isGuestMachine(c.id));
    } catch {
      // Sin canal o sin registro: la flota sigue con las de la cuenta.
    }
    return machines();
  }
  return { machines, read };
}

export function createCloudInventoryReader(
  cloud: ReturnType<typeof createSessionCloud>,
  options: { onRetrySettled: () => void; onInvalidate: () => void },
) {
  const rowsByContext = new Map<string, Computer[]>();
  let ids = new Set<string>();
  /** `machines.session.renew` anunciada por el borde: el relay renueva dentro del canal. */
  let renewInChannel = false;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let lastRows: Computer[] = [];
  let retrying = false;
  let inflight: Promise<Computer[]> | null = null;
  let retryDelay = CLOUD_RETRY_INITIAL_MS;
  let currentEpoch = 0;

  function invalidate() {
    currentEpoch++;
    setCloudInventory("initial");
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = null;
    inflight = null;
    lastRows = [];
    rowsByContext.clear();
    ids = new Set();
    renewInChannel = false;
    retrying = false;
    retryDelay = CLOUD_RETRY_INITIAL_MS;
    options.onInvalidate();
  }

  function pruneContexts(contexts: readonly string[]) {
    const valid = new Set(contexts);
    for (const id of [...rowsByContext.keys()]) if (!valid.has(id)) rowsByContext.delete(id);
  }

  function read(allowUnscoped = false, onContextReady?: (contextId: string, rows: Computer[]) => void): Promise<Computer[]> {
    if (inflight) return inflight;
    const epoch = currentEpoch;
    inflight = (async () => {
      try {
        const answer = await cloud.rows(allowUnscoped, (contextId, rows, renew) => {
          if (epoch !== currentEpoch) return;
          rowsByContext.set(contextId, rows);
          for (const row of rows) ids.add(row.computer_id);
          if (renew) renewInChannel = true;
          onContextReady?.(contextId, rows);
        });
        if (epoch !== currentEpoch) return [];
        retrying = answer.state === "retrying" || ("retrying" in answer && answer.retrying === true);
        if (!retrying) setCloudInventory("settled");
        if (answer.state === "ready") {
          lastRows = answer.computers;
          renewInChannel = answer.renewInChannel;
          ids = new Set(lastRows.map((c) => c.computer_id));
        } else if (!retrying) {
          lastRows = [];
          rowsByContext.clear();
          renewInChannel = false;
          ids = new Set();
        }
        if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
        if (retrying || answer.state === "unavailable") {
          const delay = retrying ? retryDelay * (0.5 + Math.random() * 0.5) : CLOUD_RETRY_MS;
          retryDelay = retrying ? Math.min(retryDelay * 2, CLOUD_RETRY_MS) : CLOUD_RETRY_INITIAL_MS;
          retryTimer = setTimeout(() => {
            retryTimer = null;
            void read(allowUnscoped).then(() => { if (epoch === currentEpoch && !retrying) options.onRetrySettled(); });
          }, delay);
          (retryTimer as unknown as { unref?: () => void }).unref?.();
        } else retryDelay = CLOUD_RETRY_INITIAL_MS;
        return lastRows;
      } finally {
        if (epoch === currentEpoch) inflight = null;
      }
    })();
    return inflight;
  }

  return {
    epoch: () => currentEpoch,
    hasMachine: (id: string) => ids.has(id),
    renewsInChannel: () => renewInChannel,
    partialRows: () => [...rowsByContext.values()].flat(),
    invalidate,
    pruneContexts,
    read,
  };
}
