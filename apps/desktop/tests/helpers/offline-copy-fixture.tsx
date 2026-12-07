import "../../src/locales/catalogs";
import { createSignal, For } from "solid-js";
import { render } from "solid-js/web";
import { aplicarLengua } from "../../src/lib/i18n";
import { OfflineCopyBanner, OutboxList } from "../../../../packages/features/chat/src/components/OfflineCopy";
import { createOfflineCopies, memoryBackend } from "../../../../packages/features/chat/src/queries/offline-copies";
import { createOutbox } from "../../../../packages/features/chat/src/queries/outbox";
import { createThreadsStore } from "../../../../packages/features/chat/src/queries/threads-store";

type Turn = { id: string; role: string; text: string };
const machineOff = { what: { clave: "shell.service.machine_off" }, detail: "machine_off" };

/**
 * La conversación de una tarea de la Mac con el almacén real de hilos, su copia
 * en memoria y su salida: el aviso y las filas pendientes como los monta la celda.
 */
export function createOfflineCopyHarness() {
  aplicarLengua();
  let down = false;
  let turns: Turn[] = [{ id: "u1", role: "user", text: "hola" }, { id: "a1", role: "agent", text: "respuesta guardada" }];
  const sent: Record<string, unknown>[] = [];
  const [on, setOn] = createSignal<boolean | undefined>(true);
  const invoke = async <T,>(command: string, args?: Record<string, unknown>): Promise<T> => {
    if (down) throw machineOff;
    if (command === "send_message") { sent.push(args ?? {}); turns = [...turns, { id: `u${turns.length + 1}`, role: "user", text: String(args?.prompt) }]; return "t1" as T; }
    return { id: "t1", provider: "claude", model: null, effort: null, turns } as T;
  };
  let store!: ReturnType<typeof createThreadsStore>;
  const copies = createOfflineCopies({ backend: memoryBackend() });
  let saved: unknown = [];
  const outbox = createOutbox({ invoke, storage: { read: () => saved, write: (entries) => { saved = entries; } } });
  return {
    sent,
    mount: (root: HTMLElement) => render(() => {
      store = createThreadsStore({
        scope: { workspace: () => "w1", generation: () => 1, paged: () => false }, activeSession: () => "t1", project: () => "p",
        invoke, route: () => ({ headers: { "x-terminus-machine": "mac" } }), liveThreads: () => new Set(),
        machineOn: () => on(), copies, outbox, person: () => "ana", tick: null,
      });
      return (
        <div>
          <OfflineCopyBanner view={store.offlineCopies().t1} name="MacBook de Ana" />
          <For each={store.messages()}>{(message) => <p data-msg>{message.text}</p>}</For>
          <OutboxList entries={store.outboxOf("t1")} onCancel={store.outboxCancel} onRetry={store.outboxRetry} />
        </div>
      );
    }, root),
    open: async () => {
      const session = await store.read("p", "t1");
      store.acceptSession("t1", session, false, 1);
      await copies.settled();
    },
    forget: () => store.drop("t1"),
    goOffline: () => { down = true; setOn(false); },
    comeBack: (newer: string) => { down = false; turns = [...turns, { id: "a9", role: "agent", text: newer }]; setOn(true); },
    write: (id: string, text: string) => store.outboxEnqueue({ id, machine: "mac", project: "p", task: "t1", text, afterTurn: null,
      args: { provider: "claude", project: "p", session: "t1", prompt: text, permissionMode: "plan", clientMessageId: id } }),
  };
}
