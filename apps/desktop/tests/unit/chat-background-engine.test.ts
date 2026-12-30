import assert from "node:assert/strict";
import { test } from "node:test";
import { createRoot } from "solid-js";
import { fondoDe as backgroundOf } from "../../src/lib/chat-background.ts";
import { callEngine, setMachineRoute } from "../../../../packages/engine-client/src/client.ts";
import { saveTaskMode, type TaskModeState } from "../../../../packages/features/chat/src/queries/task-mode.ts";
import { createInlineComposer } from "../../../../packages/shell/src/app/inline-composer.ts";

{
/**
 * El fondo del chat contra un motor simulado por el `invoke` real
 * (`__TAURI_INTERNALS__`): un motor sin `set_chat_background` no pierde la
 * imagen al cambiar el velo ni recibe una ruta sin importar, y un workspace sin
 * fondo propio no hereda el del workspace anterior.
 */

type Call = { command: string; args: Record<string, unknown> | undefined };

const stored = new Map<string, string>();
const g = globalThis as Record<string, unknown>;
g.localStorage = {
  getItem: (k: string) => stored.get(k) ?? null,
  setItem: (k: string, v: string) => void stored.set(k, v),
  removeItem: (k: string) => void stored.delete(k),
};
g.document = { documentElement: { style: { setProperty() {} } } };

let replies: Record<string, (args: Record<string, unknown> | undefined) => unknown> = {};
const calls: Call[] = [];
g.window = {
  __TAURI_INTERNALS__: {
    invoke: async (command: string, args?: Record<string, unknown>) => {
      calls.push({ command, args });
      const reply = replies[command];
      if (!reply) throw { what: { clave: "shell.service.command" }, detail: "command" };
      return reply(args);
    },
  },
};

const engine = () => import("../../src/lib/chat-background-engine.ts");
const store = () => import("../../src/lib/chat-background-store.ts");

test("un motor anterior no borra la imagen ni recibe una ruta cuando solo cambian el patrón o el velo", async () => {
  replies = { choose_chat_background: () => null };
  calls.length = 0;
  const s = await store();
  s.ponerFondoPropio("/datos/fondo.png");
  const { guardarFondo } = await engine();
  await guardarFondo();
  s.elegirVeloDeFondo(0.5);
  await guardarFondo();
  s.elegirFondoDeChat("neutro");
  await guardarFondo();
  const borrados = calls.filter((c) => c.command === "choose_chat_background" && !c.args?.path);
  assert.deepEqual(borrados, [], "ningún respaldo quita la imagen");
  assert.ok(
    !calls.some((c) => c.command === "choose_chat_background" && c.args?.path),
    "una ruta solo viaja justo después de importarla",
  );
});

test("un workspace sin fondo propio vuelve al patrón de la app, no al del workspace anterior", async () => {
  const s = await store();
  s.ponerFondoPropio(null);
  s.elegirFondoDeChat("neutro");
  s.elegirVeloDeFondo(0.7);
  s.elegirVeloDePaneles(0.25);
  const { cargarFondoDelWorkspace } = await engine();

  replies = { chat_background: () => ({ preset: null, data_url: "data:image/png;base64,AAAA", veil: { chat: 0.3, tabs: null, panels: 0.9 } }) };
  await cargarFondoDelWorkspace("w1");
  assert.equal(s.fondoDeChat(), "propia");
  assert.equal(s.veloDeFondo(), 0.3);
  assert.equal(s.veloDePaneles(), 0.9);

  replies = { chat_background: () => null };
  await cargarFondoDelWorkspace("w1");
  assert.equal(s.imagenDelWorkspace(), null);
  assert.equal(s.fondoDeChat(), "neutro", "vuelve el patrón de la app");

  replies = { chat_background: () => ({ preset: null, data_url: "data:image/png;base64,AAAA", veil: { chat: 0.3, tabs: null, panels: 0.9 } }) };
  await cargarFondoDelWorkspace("w1");
  replies = { chat_background: () => ({ preset: null, data_url: null, veil: null }) };
  await cargarFondoDelWorkspace("w2");
  assert.equal(s.imagenDelWorkspace(), null, "todo nulo es no tener fondo propio");
  assert.equal(s.fondoDeChat(), "neutro");
});

/* Un lienzo mínimo: `shrink-image.ts` decodifica y codifica con las APIs del navegador. */
g.createImageBitmap = async () => ({ width: 4000, height: 3000, close() {} });
g.OffscreenCanvas = class {
  width: number;
  height: number;
  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
  }
  getContext() {
    return { drawImage() {} };
  }
  async convertToBlob({ type }: { type: string }) {
    return new Blob([new Uint8Array(64)], { type });
  }
};

test("en la web la imagen de la cuenta manda, y con la máquina apagada se ve con los velos de la cuenta", async () => {
  const { setCapabilities, capabilities } = await import("../../../../packages/host/src/platform.ts");
  const antes = capabilities();
  const subidas: string[] = [];
  const CUENTA = "data:image/webp;base64,Q1VFTlRB";
  setCapabilities({
    ...antes,
    accountAssets: {
      read: async (w) => (w === "w1" ? CUENTA : undefined),
      setting: async () => ({ preset: null, veil: { chat: 0.25 } }),
      put: async (w, kind) => (subidas.push(`${w}/${kind}`), true),
      remove: async () => true,
      forget() {},
    },
  });
  try {
    const s = await store();
    const { cargarFondoDelWorkspace, elegirFondoPropio } = await engine();
    replies = { chat_background: () => ({ preset: null, data_url: null, image_url: "https://computers.test/v1/workspaces/w1/background?v=x", veil: { chat: 0.6 } }) };
    await cargarFondoDelWorkspace("w1");
    assert.equal(s.imagenDelWorkspace(), CUENTA);
    assert.equal(s.fondoDeChat(), "propia");
    assert.equal(s.veloDeFondo(), 0.6, "los velos del motor encendido");

    replies = {};
    await cargarFondoDelWorkspace("w1");
    assert.equal(s.imagenDelWorkspace(), CUENTA, "la máquina apagada no quita el fondo de la cuenta");
    assert.equal(s.veloDeFondo(), 0.25);

    calls.length = 0;
    replies = { set_chat_background: () => null };
    await elegirFondoPropio(new Blob([new Uint8Array(10)], { type: "image/png" }));
    assert.deepEqual(subidas, ["w1/background"], "la imagen va a la cuenta");
    await new Promise((r) => setTimeout(r, 0));
    assert.ok(calls.every((c) => !c.args?.dataUrl), "al motor solo el patrón y los velos");
  } finally {
    setCapabilities(antes);
  }
});

test("cambiar de workspace reinicia velos nulos de pestañas y paneles y cancela el guardado diferido pendiente", async () => {
  const s = await store();
  const { cargarFondoDelWorkspace, guardarVelos } = await engine();
  const { VELO_DE_PESTANAS, VELO_DE_PANELES } = await import("../../src/lib/chat-background.ts");

  replies = {
    chat_background: () => ({ preset: "neutro", data_url: null, veil: { chat: 0.4, tabs: 0.55, panels: 0.85 } }),
    set_chat_background: () => null,
  };
  await cargarFondoDelWorkspace("w1");
  assert.equal(s.veloDePestanas(), 0.55);
  assert.equal(s.veloDePaneles(), 0.85);

  // Dispara un guardado diferido de velos en w1 y cambia enseguida a w2 (antes de los 400 ms).
  calls.length = 0;
  s.elegirVeloDeFondo(0.2);
  guardarVelos();

  replies = {
    chat_background: () => ({ preset: "neutro", data_url: null, veil: { chat: 0.5, tabs: null, panels: null } }),
    set_chat_background: () => null,
  };
  await cargarFondoDelWorkspace("w2");
  assert.equal(s.veloDeFondo(), 0.5);
  assert.equal(s.veloDePestanas(), VELO_DE_PESTANAS, "un workspace sin velo de pestañas no hereda el del anterior");
  assert.equal(s.veloDePaneles(), VELO_DE_PANELES, "un workspace sin velo de paneles no hereda el del anterior");

  await new Promise((r) => setTimeout(r, 460));
  assert.equal(
    calls.filter((c) => c.command === "set_chat_background").length,
    0,
    "el guardado diferido del workspace anterior no se escribe sobre el workspace nuevo",
  );

  // Sin workspace activo no se consulta `chat_background` y se limpia la imagen en memoria.
  calls.length = 0;
  s.setImagenDelWorkspace("data:image/png;base64,AAAA");
  await cargarFondoDelWorkspace(null);
  assert.equal(s.imagenDelWorkspace(), null);
  assert.equal(calls.filter((c) => c.command === "chat_background").length, 0);
});

test("la misma imagen que vuelve no pasa por null ni se vuelve a pintar; otra imagen o ninguna, una sola vez", async () => {
  const { createEffect, createRoot, on } = await import("solid-js");
  const s = await store();
  const { cargarFondoDelWorkspace } = await engine();
  const grande = `data:image/webp;base64,${"QUJD".repeat(175_000)}`;
  const vistas: (string | null)[] = [];
  replies = { chat_background: () => ({ preset: null, data_url: grande, veil: null }) };
  await cargarFondoDelWorkspace("w1");
  const dispose = createRoot((dispose) => {
    createEffect(on(s.imagenDelWorkspace, (v) => void vistas.push(v), { defer: true }));
    return dispose;
  });
  try {
    // La misma imagen, ahora como otra cadena (otra respuesta del motor) y desde otro workspace.
    replies = { chat_background: () => ({ preset: null, data_url: `${grande} `.trimEnd(), veil: null }) };
    await cargarFondoDelWorkspace("w1");
    await cargarFondoDelWorkspace("w2");
    assert.deepEqual(vistas, [], "la señal no cambia: `--window-image` no se vuelve a escribir");

    const otra = "data:image/png;base64,AAAA";
    replies = { chat_background: () => ({ preset: null, data_url: otra, veil: null }) };
    await cargarFondoDelWorkspace("w3");
    replies = { chat_background: () => ({ preset: null, data_url: null, veil: null }) };
    await cargarFondoDelWorkspace("w4");
    assert.deepEqual(vistas, [otra, null], "cada cambio real se escribe una vez, sin un null intermedio");
  } finally {
    dispose();
  }
});
}

// Merged from chat-background.test.ts
{
test("los fondos anteriores, también el atardecer bicolor, caen al neutro", () => {
  for (const stored of [null, "", "none", "dots", "foto-propia", "dusk"]) {
    assert.equal(backgroundOf(stored), "neutro");
  }
  assert.equal(backgroundOf("neutro"), "neutro");
  assert.equal(backgroundOf("propia"), "propia");
});
}

// Merged from task-permission-mode-routing.test.ts
{
type Call = { command: string; args: Record<string, unknown> | undefined; machine: string | undefined };

// Elegir el modo de una tarea lo guarda en su motor, en la máquina que la corre,
// y relee de ahí el modo que aplica: nunca el motor local por omisión. Pasa por el
// `callEngine` real hasta el ruteo multi-máquina (`setMachineRoute`).
function _routeRecorder(answer: TaskModeState) {
  const calls: Call[] = [];
  setMachineRoute(async (command, args, routed) => {
    const headers = (routed as { headers?: Record<string, string> } | undefined)?.headers;
    calls.push({ command, args: args as Record<string, unknown> | undefined, machine: headers?.["x-danil-machine"] });
    return command === "load_session" ? answer : null;
  });
  return calls;
}

test("a failed save is reported and the applied mode is still re-read", async () => {
  const calls: Call[] = [];
  setMachineRoute(async (command, args, routed) => {
    calls.push({ command, args: args as Record<string, unknown> | undefined, machine: (routed as { headers?: Record<string, string> } | undefined)?.headers?.["x-danil-machine"] });
    if (command === "set_permission_mode") throw { what: "no", detail: "handler_policy_requires_restart" };
    return { permission_mode: "manual" };
  });
  const failures: unknown[] = [];
  const applied: TaskModeState[] = [];
  await saveTaskMode({
    call: callEngine, project: "p1", session: "t1", mode: "auto",
    destino: { headers: { "x-danil-machine": "m2" } },
    failed: (e) => failures.push(e),
    applied: (state) => applied.push(state),
  });
  assert.equal(failures.length, 1);
  assert.deepEqual(applied, [{ permission_mode: "manual" }], "the selector goes back to what the engine has");
  assert.ok(calls.every((c) => c.machine === "m2"));
  setMachineRoute(null);
});

test("inline subtask composer preserves subtask mode unless explicitly overridden", async () => {
  const sentPayloads: Array<Record<string, unknown>> = [];
  await new Promise<void>((resolve, reject) => {
    createRoot((dispose) => {
      void (async () => {
        try {
          const drafts = {
            draftFor: () => ({ input: "hola", archivos: [], task_mentions: [], recipients: [] }),
            changeTextAt: () => {},
            takeFiles: () => {},
            restoreFailed: () => {},
            replaceFilesAt: () => {},
            addFilesAt: async () => {},
            historyAt: () => false,
            recipientAt: () => {},
            referenceAt: () => {},
          };
          const composer = createInlineComposer(
            {
              agent: () => "claude",
              configDeLaSesion: () => ({ provider: "claude", model: null, effort: null, permissionMode: "auto" }),
              conversationScope: (id, projectId) => ({ workspace: "w1", generation: 1, project: projectId ?? "p1", session: id }),
              drafts: drafts as never,
              effort: () => "",
              enviar: (async (payload: Record<string, unknown>) => {
                sentPayloads.push(payload);
                return true;
              }) as never,
              filaDe: () => undefined,
              handoff: { view: () => ({ stopping: false, pending: false }), requestStop: async () => {} } as never,
              hilos: () => ({ sub1: [] }) as never,
              threads: { outboxRepeat: () => false },
              loadThread: async () => {},
              marcarQuieta: () => {},
              model: () => "",
              reponerGates: async () => {},
              vivas: () => [],
              workspaceContext: { generation: () => 1 },
            },
            { session: () => "sub1", project: () => "p1", msgs: () => [] },
          );
          assert.equal(composer.modo(), "auto", "inline chip reflects subtask's own effective mode, not main pane's");
          await composer.mandar([]);
          await composer.mandarTexto("quick reply");
          assert.equal(sentPayloads[0]?.permission_mode, null, "mandar sends null without explicit override");
          assert.equal(sentPayloads[1]?.permission_mode, null, "mandarTexto sends null without explicit override");

          composer.onModo("ediciones");
          assert.equal(composer.modo(), "ediciones", "inline chip updates to explicit override");
          await composer.mandarTexto("with override");
          assert.equal(sentPayloads[2]?.permission_mode, "ediciones", "explicit inline override is forwarded");
          dispose();
          resolve();
        } catch (err) {
          dispose();
          reject(err);
        }
      })();
    });
  });
});
}
