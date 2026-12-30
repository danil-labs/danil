import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { JSDOM } from "jsdom";
import { build } from "vite";
import solid from "vite-plugin-solid";
import type { AttachmentsDeps } from "../../../../packages/features/chat/src/queries/attachments.ts";
import type { ChatEventsDeps } from "../../../../packages/features/chat/src/queries/chat-events.ts";
import type { HandoverDeps } from "../../../../packages/features/chat/src/queries/handover.ts";
import type { SendDeps } from "../../../../packages/features/chat/src/queries/send.ts";
import type { SendGatesDeps } from "../../../../packages/features/chat/src/queries/send-gates.ts";
import type { SendNowDeps } from "../../../../packages/features/chat/src/queries/send-now.ts";
import type { ThreadStreamDeps } from "../../../../packages/features/chat/src/queries/thread-stream.ts";
import type { SessionMutationsDeps } from "../../../../packages/features/projects/src/queries/session-mutations.ts";

type Fixture = typeof import("../helpers/chat-notices-cloud-attachments-fixture.ts");

const HERE = dirname(fileURLToPath(import.meta.url));
const DESKTOP = join(HERE, "../..");
const FIXTURE = join(HERE, "../helpers/chat-notices-cloud-attachments-fixture.ts");

const out = await mkdtemp(join(tmpdir(), "danil-chat-notices-cloud-"));
after(() => rm(out, { recursive: true, force: true }));

await build({
  configFile: false,
  logLevel: "silent",
  define: { __DANIL_VERSION__: '"0.0.0-test"' },
  plugins: [solid()],
  resolve: { conditions: ["browser"] },
  build: {
    outDir: out,
    target: "esnext",
    minify: false,
    lib: { entry: FIXTURE, formats: ["es"], fileName: () => "fixture.mjs" },
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
});

const dom = new JSDOM("<!doctype html><html><body></body></html>");
globalThis.window = dom.window as unknown as Window & typeof globalThis;
globalThis.document = dom.window.document;
globalThis.HTMLElement = dom.window.HTMLElement;
globalThis.HTMLHeadElement = dom.window.HTMLHeadElement;
globalThis.Node = dom.window.Node;
globalThis.Element = dom.window.Element;
globalThis.SVGElement = dom.window.SVGElement;
globalThis.Event = dom.window.Event;
globalThis.CustomEvent = dom.window.CustomEvent;
globalThis.MouseEvent = dom.window.MouseEvent;
globalThis.KeyboardEvent = dom.window.KeyboardEvent;
globalThis.MutationObserver = dom.window.MutationObserver;
globalThis.getComputedStyle = dom.window.getComputedStyle;
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0) as unknown as number;
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
dom.window.Element.prototype.scrollIntoView = () => {};

const f: Fixture = await import(pathToFileURL(join(out, "fixture.mjs")).href);

const loadJson = (rel: string) => JSON.parse(readFileSync(join(DESKTOP, rel), "utf8")) as Record<string, unknown>;
f.registrarCatalogo(loadJson("src/locales/es/manifiesto.json") as never, {
  ...loadJson("src/locales/es/common.json"),
  ...loadJson("src/locales/es/chat.json"),
  ...loadJson("src/locales/es/chat.notice.json"),
  ...loadJson("src/locales/es/shell.json"),
  ...loadJson("src/locales/es/history.json"),
} as never);
f.registrarCatalogo(loadJson("src/locales/en/manifiesto.json") as never, {
  ...loadJson("src/locales/en/common.json"),
  ...loadJson("src/locales/en/chat.json"),
  ...loadJson("src/locales/en/chat.notice.json"),
  ...loadJson("src/locales/en/shell.json"),
  ...loadJson("src/locales/en/history.json"),
} as never);
f.elegirLengua("es");

const flush = async () => {
  for (let i = 0; i < 6; i++) await new Promise((resolve) => setTimeout(resolve, 0));
};

test("chooseEffort ignores chat.effort.unsupported silently and still warns on other set_effort errors", async () => {
  const notices: { session: string; error: unknown }[] = [];
  let rejectWith: unknown = { what: { clave: "chat.effort.unsupported" }, detail: "" };

  f.setMachineRoute(async (command) => {
    if (command === "set_effort") throw rejectWith;
    return null;
  });

  try {
    const handover = f.createHandover({
      activeView: {} as HandoverDeps["activeView"],
      agent: () => "codex",
      avisar: (sesion) => (error) => { notices.push({ session: sesion, error }); },
      borrador: () => ({} as never),
      busy: () => true,
      claveAbierta: () => "t1",
      composer: {
        chooseEffort: () => {},
        effortForTurn: () => "high",
        snapshot: () => ({}),
      } as unknown as HandoverDeps["composer"],
      deLaTarea: () => ({ headers: { "x-danil-machine": "cmp_cloud" } }),
      draftMachine: () => null,
      drafts: { configure: () => {}, peek: () => undefined } as unknown as HandoverDeps["drafts"],
      esChatDeAgente: () => false,
      filaDe: () => undefined,
      machines: () => [],
      model: () => "",
      modo: () => "auto",
      notifyProfiles: () => {},
      opcionesDeLaTarea: () => ({ headers: {} }),
      permissions: () => [],
      project: () => "p1",
      reatarVistaPrevia: async () => {},
      responderPermiso: async () => {},
      sessionId: () => "t1",
      setDraftBases: (() => {}) as unknown as HandoverDeps["setDraftBases"],
      setError: (() => {}) as unknown as HandoverDeps["setError"],
      setNaciendo: (() => {}) as unknown as HandoverDeps["setNaciendo"],
      setTraspasoPendiente: (() => {}) as unknown as HandoverDeps["setTraspasoPendiente"],
      threads: {} as HandoverDeps["threads"],
      traspasoPendiente: () => null,
      traspasos: () => ({}),
      vivas: () => ["t1"],
      workspaceActivo: () => "ws1",
    });

    handover.chooseEffort("high");
    await flush();
    assert.equal(notices.length, 0, "chat.effort.unsupported must be ignored silently");

    rejectWith = "chat.effort.unsupported";
    handover.chooseEffort("low");
    await flush();
    assert.equal(notices.length, 0, "bare chat.effort.unsupported key must be ignored silently");

    const realError = { what: { clave: "shell.service.failed" }, detail: "io" };
    rejectWith = realError;
    handover.chooseEffort("medium");
    await flush();
    assert.equal(notices.length, 1, "other set_effort errors must still warn");
    assert.deepEqual(notices[0], { session: "t1", error: realError });
  } finally {
    f.setMachineRoute(null);
  }
});

test("StatusNote omits Copy details button and common.failure.generic drops support copy in es and en", () => {
  assert.equal(f.WORDS.es["common.failure.generic"], "No se pudo completar la acción. Inténtalo de nuevo.");
  assert.equal(f.WORDS.en["common.failure.generic"], "The action could not be completed. Try again.");
  assert.equal("common.failure.detail" in f.WORDS.es, false);
  assert.equal("common.failure.detail" in f.WORDS.en, false);

  const host = document.createElement("div");
  document.body.appendChild(host);
  const status = f.statusOf(new Error("boom with stack trace"));
  const dispose = f.render(() => f.StatusNote({ status, variant: "block" }), host);
  try {
    assert.equal(host.querySelector("[data-status-detail]"), null, "Copy details button must not render");
    assert.equal(host.querySelector('[role="alert"]')?.getAttribute("data-status-class"), "error");
    assert.match(host.textContent ?? "", /No se pudo completar la acción\. Inténtalo de nuevo\./);
    assert.doesNotMatch(host.textContent ?? "", /Copiar detalle|soporte/i);

    f.elegirLengua("en");
    assert.equal(host.querySelector("[data-status-detail]"), null);
    assert.match(host.textContent ?? "", /The action could not be completed\. Try again\./);
    assert.doesNotMatch(host.textContent ?? "", /Copy details|support/i);
  } finally {
    f.elegirLengua("es");
    dispose();
    host.remove();
  }
});

test("send.ts passes moved cloud attachments to taskQueues.enqueue when send_message rejects with history.error.busy", async () => {
  const enqueued: unknown[] = [];
  const movedPath = "/home/vm/.danil/attachments/p1/foto.png";
  const localPath = "/Users/alice/foto.png";

  f.setMachineRoute(async (command) => {
    if (command === "turn_authors") return null;
    if (command === "send_message") throw { what: { clave: "history.error.busy" }, detail: "" };
    return null;
  });

  try {
    const send = f.createSend({
      activeView: {
        workspaceProjectId: () => null,
        sessionId: () => "cmp_cloud~t1",
        clearProvisional: () => {},
        openTask: () => {},
      } as unknown as SendDeps["activeView"],
      adoptarNacida: () => {},
      advanceTurn: () => 0,
      agents: () => [],
      apagadas: () => ({}),
      vivas: () => [],
      attachmentsFor: async (paths) => paths.map(() => movedPath),
      carryModule: () => null,
      catalogos: () => ({}),
      claveAbierta: () => "cmp_cloud~t1",
      conversationScope: (id, projectId) => ({ workspace: "ws1", generation: 1, project: projectId ?? "p1", session: id, route: { headers: {} } }) as never,
      deLaTarea: () => ({ headers: { "x-danil-machine": "cmp_cloud" } }),
      draftBases: () => ({}),
      draftOptions: () => undefined,
      drafts: { peek: () => undefined, handover: () => {}, sentSources: () => {}, acceptSources: () => {} } as unknown as SendDeps["drafts"],
      excludedSourceIds: () => [],
      filaDe: () => ({ id: "cmp_cloud~t1", provider: "claude", machine: "cmp_cloud" } as never),
      finishedTurns: new Map(),
      firmas: {},
      grupos: () => [""],
      hablandoCon: () => null,
      handoff: { observe: () => {} } as unknown as SendDeps["handoff"],
      leerTarea: async () => ({ turns: [] } as never),
      lifecycleRevision: 0,
      loadResult: () => {},
      machines: () => [{ id: "cmp_cloud", local: false, on: true, connection: "online" } as never],
      machineWaits: () => ({}),
      marcarQuieta: () => {},
      marcarViva: () => {},
      modelosEnVivo: {},
      opcionesDeLaTarea: () => ({ headers: { "x-danil-machine": "cmp_cloud" } }),
      pendingStarts: new Map(),
      pintarNaciendo: () => "prov_1",
      project: () => "p1",
      reconcileActiveTurns: async () => {},
      refetchMachines: async () => {},
      refreshSessions: async () => {},
      retirarNaciendo: () => [],
      sessionId: () => "cmp_cloud~t1",
      setArrancando: (() => {}) as unknown as SendDeps["setArrancando"],
      setError: (() => {}) as unknown as SendDeps["setError"],
      settleTurn: async () => {},
      sourceIds: () => [],
      taskQueues: {
        enqueue: (item: unknown) => { enqueued.push(item); },
        adopt: () => {},
      } as unknown as SendDeps["taskQueues"],
      taskSources: () => [],
      threads: {
        activityCloser: () => () => {},
        rows: () => ({}),
        appendOptimistic: () => {},
        acknowledgeOptimistic: () => {},
        rejectOptimistic: () => {},
        reviseOptimistic: () => {},
        beginActivity: () => {},
        finishActivity: () => {},
        markMachineWait: () => {},
        markAwake: () => {},
        outboxHas: () => false,
        outboxEnqueue: () => {},
      } as unknown as SendDeps["threads"],
      traspasos: () => ({}),
      workspaceActivo: () => "ws1",
      workspaceContext: { generation: () => 1 } as unknown as SendDeps["workspaceContext"],
    });

    const ok = await send.enviar({
      text: "revisa esta captura",
      provider: "claude",
      model: null,
      effort: null,
      permission_mode: null,
      attachments: [localPath],
    });

    assert.equal(ok, true, "busy rejection should enqueue and return true");
    assert.equal(enqueued.length, 1);
    assert.deepEqual((enqueued[0] as { attachments: string[] }).attachments, [movedPath]);
  } finally {
    f.setMachineRoute(null);
  }
});

test("handleSendFailure falls back to original attachments when movedAttachments is null", () => {
  const enqueued: unknown[] = [];
  const ok = f.handleSendFailure(
    {
      activeView: { clearProvisional: () => {} } as never,
      agents: () => [],
      conversationScope: () => ({}) as never,
      handoff: { observe: () => {} } as never,
      marcarQuieta: () => {},
      retirarNaciendo: () => [],
      sessionId: () => "t1",
      setArrancando: (() => {}) as never,
      taskQueues: { enqueue: (item: unknown) => { enqueued.push(item); } } as never,
      threads: { rejectOptimistic: () => {}, markMachineWait: () => {}, finishActivity: () => {}, outboxEnqueue: () => {} } as never,
      vivas: () => [],
      workspaceActivo: () => "A",
      workspaceContext: { generation: () => 1 } as never,
    },
    {
      closeActivity: () => {},
      error: { what: { clave: "history.error.busy" }, detail: "" },
      carryStopped: Symbol("carry"),
      abierta: "t1",
      provisional: null,
      dormida: null,
      naceDormida: null,
      enviado: false,
      generation: 1,
      proyecto: "p1",
      clave: "t1",
      turnoPropio: { role: "user", text: "hola" },
      entrando: [],
      m: { text: "hola", provider: "claude", model: null, effort: null, permission_mode: null, attachments: ["/local/a.png"] },
      movedAttachments: null,
      clientMessageId: "cm_1",
      respuestas: false,
      deLaCola: undefined,
      destination: undefined,
    },
  );
  assert.equal(ok, true);
  assert.deepEqual((enqueued[0] as { attachments: string[] }).attachments, ["/local/a.png"]);
});

test("send-gates.ts moves attachments before enqueuing on remote tasks even when engineCanDispatch is false", async () => {
  const movedCalls: { paths: string[]; options: unknown }[] = [];
  const queuedCalls: { text: string; attachments: string[] }[] = [];
  let remoteRoute: { headers: { "x-danil-machine": string } } | undefined = { headers: { "x-danil-machine": "cmp_cloud" } };
  let canDispatch = false;
  let draftText = "revisa esto";
  let draftFiles = ["/Users/alice/foto.png"];

  const gates = f.createSendGates({
    importCarry: async () => ({} as never),
    abrirConComando: async () => true,
    agent: () => "claude",
    archivos: () => draftFiles,
    attachmentsFor: async (paths: string[], options: unknown) => {
      movedCalls.push({ paths, options });
      return paths.map((p: string) => `/home/vm/.danil/attachments/${p.split("/").pop()}`);
    },
    borrador: () => ({ input: draftText, task_mentions: [], recipients: [] } as never),
    busy: () => true,
    claveAbierta: () => "cmp_cloud~t1",
    cola: () => [],
    configDeLaSesion: () => ({ provider: "claude", model: null, effort: null, permissionMode: null }),
    deLaTarea: () => remoteRoute,
    drafts: {} as never,
    effortDelTurno: () => null,
    ejecutarComando: async () => null,
    encolar: () => {},
    encolarYSoltar: (text: string, attachments: string[]) => { queuedCalls.push({ text, attachments }); },
    engineCanDispatch: () => canDispatch,
    enviar: async () => true,
    filaDe: () => undefined,
    gateSeq: 0,
    input: () => draftText,
    leerTarea: async () => ({ turns: [] } as never),
    machineName: (id: string) => id,
    machines: () => [],
    model: () => "",
    modo: () => "auto",
    msgs: () => [],
    nuevaSesion: () => {},
    opcionesDeLaTarea: () => ({ headers: {} }),
    pendientesDe: async () => null,
    preguntarAlMargen: async () => {},
    project: () => "p1",
    projectList: () => [],
    queueBusy: () => true,
    runOn: () => null,
    sessionId: () => "cmp_cloud~t1",
    setArchivos: (files: string[]) => { draftFiles = files; },
    setAviso: (() => {}) as never,
    setError: (() => {}) as never,
    setInput: (value: string) => { draftText = value; },
    setPermissions: (() => {}) as never,
    setRunOn: () => {},
    sideCommand: () => null,
    soltarPreguntas: () => {},
    threads: {} as never,
    vivas: () => [],
    workspaceActivo: () => "ws1",
    workspaceContext: { generation: () => 1 } as never,
  } as unknown as SendGatesDeps);

  // Remota + engineCanDispatch=false + adjuntos -> DEBE mover adjuntos antes de encolar.
  assert.equal(await gates.mandar(["/Users/alice/foto.png"]), true);
  assert.equal(movedCalls.length, 1);
  assert.deepEqual(movedCalls[0].options, { headers: { "x-danil-machine": "cmp_cloud" } });
  assert.deepEqual(queuedCalls[0].attachments, ["/home/vm/.danil/attachments/foto.png"]);

  // Sin adjuntos en remota -> NO llama attachmentsFor.
  draftText = "solo texto";
  assert.equal(await gates.mandar([]), true);
  assert.equal(movedCalls.length, 1);
  assert.deepEqual(queuedCalls[1].attachments, []);

  // Local + engineCanDispatch=false + adjuntos -> no mueve, encola tal cual.
  remoteRoute = undefined;
  canDispatch = false;
  draftText = "local sin dispatch";
  draftFiles = ["/Users/alice/local.png"];
  assert.equal(await gates.mandar(["/Users/alice/local.png"]), true);
  assert.equal(movedCalls.length, 1);
  assert.deepEqual(queuedCalls[2].attachments, ["/Users/alice/local.png"]);

  // Local + engineCanDispatch=true + adjuntos -> mueve antes de encolar.
  canDispatch = true;
  draftText = "local con dispatch";
  draftFiles = ["/Users/alice/local2.png"];
  assert.equal(await gates.mandar(["/Users/alice/local2.png"]), true);
  assert.equal(movedCalls.length, 2);
  assert.deepEqual(queuedCalls[3].attachments, ["/home/vm/.danil/attachments/local2.png"]);
});

test("savePastedAttachment routes to targetSession when provided (split inline view) and defaults to sessionId()", async () => {
  const calls: { command: string; machine?: string }[] = [];
  const pastedMachineByPath = new Map<string, string>();
  const routes: Record<string, { headers: { "x-danil-machine": string } } | undefined> = {
    local_main: undefined,
    "cmp_cloud~sub1": { headers: { "x-danil-machine": "cmp_cloud" } },
  };

  f.setMachineRoute(async (command, _args, options) => {
    const machine = (options as { headers?: Record<string, string> } | undefined)?.headers?.["x-danil-machine"];
    calls.push({ command, machine });
    return machine ? `/home/vm/.danil/paste-${calls.length}.png` : `/Users/alice/paste-${calls.length}.png`;
  });

  try {
    const att = f.createAttachments({
      abrirSesion: async () => {},
      activeView: {} as never,
      attachmentMachineByPath: pastedMachineByPath,
      asleep: () => false,
      composer: {} as never,
      confirmContext: () => {},
      deLaTarea: (id: string | null | undefined) => (id ? routes[id] : undefined),
      supportsDocumentAttachments: () => true,
      draftOptions: () => undefined,
      drafts: {} as never,
      enCache: () => false,
      enMaquina: () => undefined,
      finishedTurns: new Map(),
      grupos: () => [],
      guardarCache: { save: () => {}, flush: () => {}, cancel: () => {} },
      handoff: {} as never,
      lifecycleRevision: 0,
      machineName: (id: string) => id,
      machines: () => [],
      pastedMachineByPath,
      projectCatalog: {} as never,
      reconcileActiveTurns: async () => {},
      refetchMachines: async () => {},
      refreshSessions: async () => {},
      sesiones: () => ({}),
      sessionId: () => "local_main",
      sessionLists: {} as never,
      setAlta: (() => {}) as never,
      setAviso: (() => {}) as never,
      setBloqueo: (() => {}) as never,
      setCuentasTocadas: (() => {}) as never,
      setDesdeDeTurno: (() => {}) as never,
      setDraftBases: (() => {}) as never,
      setEnCache: (() => {}) as never,
      setError: (() => {}) as never,
      setFolder: (() => {}) as never,
      setMaterialError: (() => {}) as never,
      setProjectReadError: (() => {}) as never,
      setSesiones: (() => {}) as never,
      setSettlingTurns: (() => {}) as never,
      setSources: (() => {}) as never,
      setStartupReadError: (() => {}) as never,
      setTaskSourcesError: (() => {}) as never,
      setVentana: (() => {}) as never,
      setVivas: (() => {}) as never,
      shellCache: null,
      soltarCola: () => {},
      taskQueues: {} as never,
      threads: {} as never,
      workspaceActivo: () => "ws1",
      workspaceContext: { generation: () => 1 } as never,
    } as unknown as AttachmentsDeps);

    const cloudPath = await att.savePastedAttachment("image/png", "AAAA", "cap.png", "cmp_cloud~sub1");
    assert.equal(cloudPath, "/home/vm/.danil/paste-1.png");
    assert.deepEqual(calls[0], { command: "guardar_adjunto", machine: "cmp_cloud" });
    assert.equal(pastedMachineByPath.get(cloudPath), "cmp_cloud");

    const localPath = await att.savePastedAttachment("image/png", "BBBB", "local.png");
    assert.equal(localPath, "/Users/alice/paste-2.png");
    assert.deepEqual(calls[1], { command: "guardar_adjunto", machine: undefined });
    assert.equal(pastedMachineByPath.has(localPath), false);
  } finally {
    f.setMachineRoute(null);
  }
});

test("elegirModo silencia chat.mode.unsupported/not_running y solo avisa en banner cuando restringe permisos en unconfirmed", async () => {
  const notices: { session: string; error: unknown }[] = [];
  const modeBanners: string[] = [];
  const applied: unknown[] = [];
  const approved: unknown[] = [];
  let currentMode = "manual";
  let rejectWith: unknown = { what: { clave: "chat.mode.unsupported" }, detail: "" };

  assert.equal(f.restringePermisos("auto", "ediciones"), true);
  assert.equal(f.restringePermisos("auto", "manual"), true);
  assert.equal(f.restringePermisos("ediciones", "manual"), true);
  assert.equal(f.restringePermisos("manual", "auto"), false);
  assert.equal(f.restringePermisos("manual", "ediciones"), false);
  assert.equal(f.restringePermisos("ediciones", "auto"), false);
  assert.equal(f.restringePermisos("auto", "auto"), false);

  f.setMachineRoute(async (command) => {
    if (command === "set_permission_mode") throw rejectWith;
    if (command === "load_session") return { permission_mode: currentMode };
    return null;
  });

  try {
    const handover = f.createHandover({
      activeView: {} as HandoverDeps["activeView"],
      agent: () => "codex",
      avisar: (sesion) => (error) => { notices.push({ session: sesion, error }); },
      borrador: () => ({} as never),
      busy: () => true,
      claveAbierta: () => "t1",
      composer: {
        chooseMode: (id: string) => { currentMode = id; },
        taskMode: (state: unknown) => { applied.push(state); },
        effortForTurn: () => null,
        snapshot: () => ({}),
      } as unknown as HandoverDeps["composer"],
      deLaTarea: () => ({ headers: { "x-danil-machine": "cmp_cloud" } }),
      draftMachine: () => null,
      drafts: { configure: () => {}, peek: () => undefined } as unknown as HandoverDeps["drafts"],
      esChatDeAgente: () => false,
      filaDe: () => undefined,
      machines: () => [],
      model: () => "",
      modo: () => currentMode,
      notifyProfiles: () => {},
      onModeUnconfirmed: (sesion) => { modeBanners.push(sesion); },
      opcionesDeLaTarea: () => ({ headers: {} }),
      permissions: () => [{ session: "t1", requestId: "p1", tool: "Bash", target: "ls", llegada: 1, origin: { etiqueta: "local", kind: "folder", location: "/tmp", foreign: false } }],
      project: () => "p1",
      reatarVistaPrevia: async () => {},
      responderPermiso: async (p) => { approved.push(p); },
      sessionId: () => "t1",
      setDraftBases: (() => {}) as unknown as HandoverDeps["setDraftBases"],
      setError: (() => {}) as unknown as HandoverDeps["setError"],
      setNaciendo: (() => {}) as unknown as HandoverDeps["setNaciendo"],
      setTraspasoPendiente: (() => {}) as unknown as HandoverDeps["setTraspasoPendiente"],
      threads: {} as HandoverDeps["threads"],
      traspasoPendiente: () => null,
      traspasos: () => ({}),
      vivas: () => ["t1"],
      workspaceActivo: () => "ws1",
    });

    handover.elegirModo("auto");
    await flush();
    assert.equal(notices.length, 0, "chat.mode.unsupported debe ignorarse en silencio");
    assert.equal(approved.length, 0, "sin cambio en caliente no debe autoaprobar permisos pendientes");
    assert.equal(applied.length, 1, "el modo guardado se sigue releyendo");

    rejectWith = "chat.mode.not_running";
    handover.elegirModo("ediciones");
    await flush();
    assert.equal(notices.length, 0, "chat.mode.not_running debe ignorarse en silencio");

    // Subir/relajar permisos (manual -> auto) con unconfirmed: no ensucia la UI.
    currentMode = "manual";
    const unconfirmed = { what: { clave: "chat.mode.unconfirmed" }, detail: "" };
    rejectWith = unconfirmed;
    handover.elegirModo("auto");
    await flush();
    assert.equal(notices.length, 0, "chat.mode.unconfirmed nunca debe insertarse en el hilo");
    assert.equal(modeBanners.length, 0, "subir permisos con unconfirmed no muestra banner");

    // Restringir permisos (auto -> manual) con unconfirmed: dispara banner descartable.
    currentMode = "auto";
    handover.elegirModo("manual");
    await flush();
    assert.equal(notices.length, 0, "chat.mode.unconfirmed va al banner, no al hilo");
    assert.deepEqual(modeBanners, ["t1"], "restringir permisos con unconfirmed muestra el banner");

    // Restringir permisos (ediciones -> manual) también dispara banner.
    currentMode = "ediciones";
    handover.elegirModo("manual");
    await flush();
    assert.deepEqual(modeBanners, ["t1", "t1"]);

    const restartRequired = { what: "no", detail: "handler_policy_requires_restart" };
    rejectWith = restartRequired;
    handover.elegirModo("manual");
    await flush();
    assert.equal(notices.length, 1, "handler_policy_requires_restart debe avisarse");
    assert.deepEqual(notices[0], { session: "t1", error: restartRequired });
  } finally {
    f.setMachineRoute(null);
  }
});

test("SelectorDeModelo muestra pista discreta en el popover cuando appliesNextTurn está activo", async () => {
  assert.equal(f.supportsLiveTurnSettings("claude"), true);
  assert.equal(f.supportsLiveTurnSettings("codex"), false);
  assert.equal(f.supportsLiveTurnSettings("grok"), false);
  assert.equal(f.supportsLiveTurnSettings("antigravity"), false);
  assert.equal(f.supportsLiveTurnSettings("zcode"), false);
  assert.equal(f.supportsLiveTurnSettings("opencode"), false);
  assert.equal(f.supportsLiveTurnSettings("free-router-opencode"), false);

  const [appliesNextTurn, setAppliesNextTurn] = f.createSignal(true);
  const host = document.createElement("div");
  document.body.appendChild(host);
  const dispose = f.render(() => f.SelectorDeModelo({
    createFreeRouterConsent: () => ({ dialogo: () => null, cargar: async () => {}, guardando: () => false, preguntar: async () => {} }) as never,
    models: [{
      key: "codex/gpt-5",
      agent: "codex",
      surface: "codex",
      proveedor: { id: "codex", label: "Codex", logo: "codex" },
      model: { id: "gpt-5", label: "GPT-5", note: null, efforts: ["low", "high"], default_effort: "high", gratis: null },
      usable: true,
    } as never],
    superficie: "codex",
    model: "gpt-5",
    onChange: () => {},
    efforts: ["low", "high"],
    effort: "high",
    onEffort: () => {},
    modo: "auto",
    modos: [{ id: "auto", label: { clave: "chat.mode.listbox" }, falta: null, por_omision: true }],
    onModo: () => {},
    get appliesNextTurn() { return appliesNextTurn(); },
  }), host);

  try {
    const trigger = host.querySelector("button") as HTMLButtonElement | null;
    assert.ok(trigger, "trigger del selector");
    trigger.click();
    await flush();

    const hintEs = document.querySelector("[data-next-turn-hint]");
    assert.equal(hintEs?.textContent?.trim(), "Aplica en el siguiente turno");

    f.elegirLengua("en");
    await flush();
    assert.equal(document.querySelector("[data-next-turn-hint]")?.textContent?.trim(), "Applies on the next turn");

    setAppliesNextTurn(false);
    await flush();
    assert.equal(document.querySelector("[data-next-turn-hint]"), null, "sin appliesNextTurn no muestra la pista");
  } finally {
    f.elegirLengua("es");
    dispose();
    host.remove();
  }
});

test("createSendNow.mandarAhora omite inject_message en agentes Steer::Cola y conserva sinSteer para Steer::Extension", async () => {
  const injectCalls: unknown[] = [];
  const appended: unknown[] = [];
  let currentProvider = "antigravity";
  let surfaces: { provider: string; capabilities?: { steer?: "native" | "queue" } }[] = [];
  let rejectInject: unknown = null;
  const [sinSteer, setSinSteer] = f.createSignal<string[]>([]);
  const [injecting, setInjecting] = f.createSignal<{ session: string; id: string }[]>([]);

  f.setMachineRoute(async (command, args) => {
    if (command === "inject_message") {
      injectCalls.push({ provider: currentProvider, args });
      if (rejectInject) throw rejectInject;
      return null;
    }
    return null;
  });

  try {
    const sendNow = f.createSendNow({
      agent: () => currentProvider,
      attachmentsFor: async (paths) => paths,
      cola: () => [{ id: "q1", text: "ajusta esto", provider: currentProvider, model: null, effort: null, permission_mode: null, attachments: [] }],
      conversationScope: (id) => ({ workspace: "ws1", generation: 1, project: "p1", session: id, route: undefined }) as never,
      deLaTarea: () => undefined,
      drafts: {} as never,
      effortDelTurno: () => null,
      enFondo: () => [],
      engineCanDispatch: () => true,
      enviar: async () => true,
      filaDe: () => ({ id: "t1", provider: currentProvider } as never),
      handoff: {} as never,
      handoffAt: () => null,
      hilos: () => ({}),
      injecting,
      mandar: async () => true,
      model: () => "",
      modo: () => "auto",
      msgs: () => [],
      project: () => "p1",
      queueBusy: () => true,
      resumeQueue: async () => {},
      sessionId: () => "t1",
      setDesdeDeTurno: (() => {}) as never,
      setError: (() => {}) as never,
      setInjecting,
      setSinSteer,
      sinSteer,
      superficies: () => surfaces,
      taskQueues: { remove: () => {}, enqueue: () => {}, edit: () => {}, prioritize: () => {}, owner: () => "t1", persist: async () => {} } as never,
      threads: {
        appendLive: (_s: string, items: unknown[]) => { appended.push(...items); },
        continueActivity: () => {},
        outboxRepeat: () => false,
      } as never,
      workspaceActivo: () => "ws1",
    } as SendNowDeps);

    // Steer::Cola conocidos (`antigravity` y `zcode`): jamás llaman inject_message ni avisan.
    currentProvider = "antigravity";
    await sendNow.mandarAhora("q1");
    currentProvider = "zcode";
    await sendNow.mandarAhora("q1");
    assert.equal(injectCalls.length, 0, "antigravity y zcode no deben llamar inject_message");
    assert.equal(appended.length, 0, "no debe aparecer steer_refused para Steer::Cola");

    // Superficie con capabilities.steer === "queue" también bloquea de raíz.
    currentProvider = "custom-acp";
    surfaces = [{ provider: "custom-acp", capabilities: { steer: "queue" } }];
    await sendNow.mandarAhora("q1");
    assert.equal(injectCalls.length, 0);

    // Codex y Grok sí soportan steer según agents/table.rs.
    surfaces = [];
    currentProvider = "codex";
    await sendNow.mandarAhora("q1");
    currentProvider = "grok";
    await sendNow.mandarAhora("q1");
    assert.equal(injectCalls.length, 2);

    // Steer::Extension (`opencode`): intenta inyectar; si el servidor rechaza con
    // chat.steer.unsupported, el respaldo dinámico `sinSteer` bloquea reintentos.
    currentProvider = "opencode";
    rejectInject = { what: { clave: "chat.steer.unsupported" }, detail: "" };
    await sendNow.mandarAhora("q1");
    assert.equal(injectCalls.length, 3);
    assert.deepEqual(sinSteer(), ["opencode"]);
    assert.equal(appended.some((m) => (m as { meta?: string }).meta === "steer_refused"), true);

    await sendNow.mandarAhora("q1");
    assert.equal(injectCalls.length, 3, "tras registrarse en sinSteer no vuelve a llamar inject_message");
  } finally {
    f.setMachineRoute(null);
  }
});

test("catálogo actualizado en es/en para engine_updated, quota.switched, turn.unsaved, permission_no_reply y avisos de encargado", () => {
  try {
    f.elegirLengua("es");
    assert.equal(f.t("chat.engine_updated"), "Danil se actualizó y retomó la tarea");
    assert.equal(f.t("chat.quota.switched", { from: "A", to: "B" }), "Límite alcanzado en A · continuó con B");
    assert.equal(f.t("chat.turn.unsaved"), "No se pudo guardar esta respuesta. Cópiala antes de cerrar la tarea.");
    assert.equal(f.t("shell.turn.permission_no_reply"), "No se pudo mostrar el permiso y se canceló la acción. Inténtalo de nuevo.");
    assert.equal(f.t("chat.notice.handler_definition_modified"), "Las instrucciones del encargado cambiaron mientras trabajaba.");
    assert.equal(f.t("chat.notice.handler_requires_tool_missing"), "Falta instalar la herramienta requerida para este encargado.");
    assert.equal(f.t("chat.notice.handler_memory_unavailable"), "Este encargado está trabajando sin memoria guardada.");
    assert.equal(f.t("chat.notice.handler_memory_in_doubt"), "Este encargado está trabajando sin memoria guardada.");
    assert.equal(f.t("shell.turn.stop_failed"), "No se pudo detener el turno.");
    assert.equal(f.t("shell.queue.save_failed"), "No se pudo guardar la cola.");
    assert.equal(f.t("shell.queue.load_failed"), "No se pudo leer la cola.");
    assert.equal(f.t("chat.scope.source.remove_failed"), "No se pudo quitar la fuente.");

    f.elegirLengua("en");
    assert.equal(f.t("chat.engine_updated"), "Danil updated and resumed the task");
    assert.equal(f.t("chat.quota.switched", { from: "A", to: "B" }), "Limit reached on A · continued with B");
    assert.equal(f.t("chat.turn.unsaved"), "This response could not be saved. Copy it before closing the task.");
    assert.equal(f.t("shell.turn.permission_no_reply"), "Could not show the permission prompt and the action was cancelled. Try again.");
    assert.equal(f.t("chat.notice.handler_definition_modified").replace(/\u02BC/g, "'"), "The handler's instructions changed while it was working.");
    assert.equal(f.t("chat.notice.handler_requires_tool_missing"), "A required tool needs to be installed for this handler.");
    assert.equal(f.t("chat.notice.handler_memory_unavailable"), "This handler is working without saved memory.");
    assert.equal(f.t("chat.notice.handler_memory_in_doubt"), "This handler is working without saved memory.");
    assert.equal(f.t("shell.turn.stop_failed"), "Could not stop the turn.");
    assert.equal(f.t("shell.queue.save_failed"), "Could not save the queue.");
    assert.equal(f.t("shell.queue.load_failed"), "Could not load the queue.");
    assert.equal(f.t("chat.scope.source.remove_failed"), "Could not remove the source.");
  } finally {
    f.elegirLengua("es");
  }
});

test("cupo sin cambio de cuenta no pinta fila en chatBlocksCache ni en SiguioTrasElCupo", () => {
  const blocks = f.createChatBlocksCache().build({
    msgs: [
      { role: "user", text: "sigue" },
      { role: "system", text: "cupo", meta: "fallo", fallo: { clase: "sin_cupo", detail: "" } },
      { role: "system", text: "", meta: "cupo", quota: {} },
      { role: "system", text: "", meta: "cupo", quota: { from: "Cuenta A", to: "Cuenta B" } },
    ],
    activities: [],
    activityOwners: new Map(),
    busy: false,
    hasHandoff: false,
    mcpNoticeLabels: {},
    helpers: { isInterruption: () => false, systemStep: () => null },
  } as never, undefined);

  const cupoBlocks = blocks.filter((b): b is Extract<typeof b, { msg: unknown }> => "msg" in b && b.msg.meta === "cupo");
  assert.equal(cupoBlocks.length, 1, "solo debe conservarse el cupo con cambio de cuenta");
  assert.deepEqual(cupoBlocks[0]?.msg.quota, { from: "Cuenta A", to: "Cuenta B" });
  assert.equal(blocks.some((b) => "msg" in b && b.msg.meta === "fallo"), false, "el fallo sin_cupo resuelto sigue desapareciendo");

  const host = document.createElement("div");
  document.body.appendChild(host);
  const dispose = f.render(() => f.SiguioTrasElCupo({ cambio: {} }), host);
  try {
    assert.equal(host.textContent?.trim(), "", "SiguioTrasElCupo no pinta nada sin from ni to");
  } finally {
    dispose();
    host.remove();
  }
});

test("task_loop_detected conserva meta y HitoDelHilo ofrece botón Detener cuando la tarea está activa", () => {
  const msgs = f.transcriptEvent([], { kind: "notice", text: "loop", meta: "task_loop_detected" } as never, { author: null });
  assert.equal(msgs.length, 1);
  assert.equal(msgs[0]?.meta, "task_loop_detected");

  const status = f.statusDelHilo(msgs[0]!);
  assert.equal(status?.code, "task_loop_detected");

  let stopped = 0;
  let openedSettings = 0;
  const host = document.createElement("div");
  document.body.appendChild(host);
  const dispose = f.render(() => f.HitoDelHilo({
    msg: msgs[0]!,
    vigente: true,
    onReintentar: () => {},
    onCuentas: () => {},
    onDetener: () => { stopped++; },
    onAjustes: () => { openedSettings++; },
  }), host);
  try {
    assert.match(host.textContent ?? "", /Estas tareas están respondiéndose en ciclo\./);
    const stopBtn = host.querySelector("[data-loop-stop]") as HTMLButtonElement | null;
    assert.ok(stopBtn, "debe renderizar el botón Detener cuando la tarea está activa");
    assert.equal(stopBtn?.textContent?.trim(), "Detener");
    stopBtn?.click();
    assert.equal(stopped, 1);
  } finally {
    dispose();
    host.remove();
  }

  // Sin onDetener (tarea quieta) no muestra el botón Detener.
  const quietHost = document.createElement("div");
  document.body.appendChild(quietHost);
  const disposeQuiet = f.render(() => f.HitoDelHilo({ msg: msgs[0]!, vigente: true, onReintentar: () => {}, onCuentas: () => {} }), quietHost);
  try {
    assert.equal(quietHost.querySelector("[data-loop-stop]"), null);
  } finally {
    disposeQuiet();
    quietHost.remove();
  }

  // handler_definition_modified mantiene el botón de ajustes conectado a onAjustes.
  const handlerHost = document.createElement("div");
  document.body.appendChild(handlerHost);
  const disposeHandler = f.render(() => f.HitoDelHilo({
    msg: { role: "system", text: "Las instrucciones del encargado cambiaron mientras trabajaba.", meta: "handler_definition_modified" },
    vigente: false,
    onReintentar: () => {},
    onCuentas: () => {},
    onAjustes: () => { openedSettings++; },
  }), handlerHost);
  try {
    const reviewBtn = [...handlerHost.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Abrir configuración");
    assert.ok(reviewBtn, "handler_definition_modified conserva el botón de configuración");
    reviewBtn?.click();
    assert.equal(openedSettings, 1);
  } finally {
    disposeHandler();
    handlerHost.remove();
  }
});

test("chat.steer.unconfirmed adjunta estado al ítem en MessageQueue sin inyectar fila en el hilo", async () => {
  const appended: unknown[] = [];
  const [sinSteer, setSinSteer] = f.createSignal<string[]>([]);
  const [injecting, setInjecting] = f.createSignal<{ session: string; id: string }[]>([]);
  const [steerUnconfirmed, setSteerUnconfirmed] = f.createSignal<{ session: string; id: string }[]>([]);

  f.setMachineRoute(async (command) => {
    if (command === "inject_message") throw { what: { clave: "chat.steer.unconfirmed" }, detail: f.ENTREGA_SIN_CONFIRMAR };
    return null;
  });

  try {
    const sendNow = f.createSendNow({
      agent: () => "claude",
      attachmentsFor: async (paths) => paths,
      cola: () => [{ id: "q1", text: "revisa el diff", provider: "claude", model: null, effort: null, permission_mode: null, attachments: [] }],
      conversationScope: (id) => ({ workspace: "ws1", generation: 1, project: "p1", session: id, route: undefined }) as never,
      deLaTarea: () => undefined,
      drafts: {} as never,
      effortDelTurno: () => null,
      enFondo: () => [],
      engineCanDispatch: () => true,
      enviar: async () => true,
      filaDe: () => ({ id: "t1", provider: "claude" } as never),
      handoff: { observe: () => {} } as never,
      handoffAt: () => null,
      hilos: () => ({}),
      injecting,
      mandar: async () => true,
      model: () => "",
      modo: () => "auto",
      msgs: () => [],
      project: () => "p1",
      queueBusy: () => true,
      resumeQueue: async () => {},
      sessionId: () => "t1",
      setDesdeDeTurno: (() => {}) as never,
      setError: (() => {}) as never,
      setInjecting,
      setSinSteer,
      setSteerUnconfirmed,
      sinSteer,
      taskQueues: { remove: () => {}, enqueue: () => {}, edit: () => {}, prioritize: () => {}, owner: () => "t1", persist: async () => {} } as never,
      threads: {
        appendLive: (_s: string, items: unknown[]) => { appended.push(...items); },
        continueActivity: () => {},
        outboxRepeat: () => false,
      } as never,
      workspaceActivo: () => "ws1",
    } as SendNowDeps);

    await sendNow.mandarAhora("q1");
    assert.equal(appended.length, 0, "no debe inyectar steer_refused en el hilo");
    assert.deepEqual(sinSteer(), ["claude"]);
    assert.deepEqual(steerUnconfirmed(), [{ session: "t1", id: "q1" }]);

    // Renderizar MessageQueue con unconfirmed=["q1"] muestra la nota dentro de la tarjeta.
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = f.render(() => f.ColaDeMensajes({
      items: [{ id: "q1", text: "revisa el diff", provider: "claude", model: null, effort: null, permission_mode: null, attachments: [] }],
      unconfirmed: steerUnconfirmed().map((x) => x.id),
      blocked: true,
      retenida: null,
      agentes: [],
      actual: { agent: "claude", model: "" },
      onEditar: () => {},
      onBorrar: () => {},
      onEditando: () => {},
      onMandar: () => {},
      onDetenerYEnviar: async () => {},
      onReenviar: async () => {},
    }), host);
    try {
      const note = host.querySelector("[data-queue-steer-unconfirmed]");
      assert.equal(note?.textContent?.trim(), "No se confirmó la entrega; sigue en cola.");
      f.elegirLengua("en");
      assert.equal(host.querySelector("[data-queue-steer-unconfirmed]")?.textContent?.trim(), "Delivery was not confirmed; still queued.");
    } finally {
      f.elegirLengua("es");
      dispose();
      host.remove();
    }

    // Quitar o editar el ítem limpia su marca unconfirmed.
    sendNow.editarEncolado("q1", "nuevo texto");
    assert.deepEqual(steerUnconfirmed(), []);
  } finally {
    f.setMachineRoute(null);
  }
});

test("createChatEvents envía avisos MCP y de encargado en vivo al banner del compositor y ComposerNotices ofrece sus acciones", () => {
  const banners: Record<string, ReturnType<typeof f.upsertComposerBanner>> = {};
  const painted: unknown[] = [];

  const events = f.createChatEvents({
    addComposerBanner: (session, banner) => {
      banners[session] = f.upsertComposerBanner(banners[session] ?? [], banner);
    },
    advanceTurn: () => 1,
    agent: () => "claude",
    alComando: () => {},
    avisarDeLosArboles: () => {},
    carpetasDeTarea: () => [],
    cola: () => [],
    composer: { runtimeFact: () => {} } as never,
    conversationScope: (id) => ({ workspace: "ws1", generation: 1, project: "p1", session: id, route: undefined }) as never,
    editando: () => false,
    enFondo: () => [],
    enviarFiltro: () => {},
    esDelWorkspaceAbierto: () => true,
    filaDe: () => undefined,
    finishedTurns: new Map(),
    firmas: {},
    gateSeq: 0,
    handoff: { view: () => ({ stopping: false, pending: false }), observe: () => {} } as never,
    liveThreadKey: (w, s) => `${w}/${s}`,
    liveThreads: new Set(),
    mandarAhora: async () => {},
    marcarViva: () => {},
    modelosEnVivo: {},
    noteMcpSignIn: () => {},
    pendingStarts: new Map(),
    permissionReads: new Map(),
    permissions: () => [],
    refreshSessionsOnEvent: async () => {},
    reintento: () => null,
    releerCola: () => {},
    releerUna: () => {},
    reponerGates: async () => {},
    sessionId: () => "t1",
    setEnFondo: (() => {}) as never,
    setPermissionError: (() => {}) as never,
    setPermissions: (() => {}) as never,
    setReintento: (() => {}) as never,
    setSettlingTurns: (() => {}) as never,
    settleTurn: async () => {},
    threads: {
      flush: () => {},
      event: (payload: unknown) => { painted.push(payload); },
      finishActivity: () => {},
      dropSaved: () => {},
      commitUniqueTurn: () => {},
      appendLive: () => {},
    } as never,
    turnClosed: () => {},
    turnStarted: () => {},
    workspaceActivo: () => "ws1",
  } as ChatEventsDeps);

  const emitNotice = (text: string, meta: string | null = "aviso") =>
    events.alEventoDeChat({ payload: { workspace: "ws1", session: "t1", kind: "notice", text, meta } } as never);

  // Punto 13: Router IA gratis + lista de servidores.
  emitNotice("chat.notice.free_router_mcp_unavailable");
  emitNotice('["github","linear"]');
  // Punto 13: variable reservada + transporte no soportado.
  emitNotice("chat.notice.mcp_reserved_env");
  emitNotice('["acme: DANIL_KEY"]');
  emitNotice("El servidor MCP «mi-mcp» no se le pasó al agente en este turno: el agente no anuncia el transporte que ese servidor usa.");
  // Punto 14: encargado sin herramienta y sin memoria.
  emitNotice("raw PATH error", "handler_requires_tool_missing");
  emitNotice("raw store error", "handler_memory_unavailable");
  emitNotice("raw doubt error", "handler_memory_in_doubt");

  assert.equal(painted.length, 0, "ninguno de estos avisos en vivo debe pintarse en el hilo");
  assert.deepEqual(banners.t1, [
    { id: "mcp_free_router", kind: "mcp_free_router", names: ["github", "linear"] },
    { id: "mcp_config", kind: "mcp_config", names: ["acme: DANIL_KEY", "mi-mcp"] },
    { id: "handler_tool_missing", kind: "handler_tool_missing" },
    { id: "handler_no_memory", kind: "handler_no_memory" },
  ]);

  // Renderizar ComposerNotices con todos los banners (incluido mode_unconfirmed) y probar botones.
  const allBanners = [
    { id: "mode_unconfirmed", kind: "mode_unconfirmed" as const },
    ...banners.t1,
  ];
  const dismissed: string[] = [];
  let stopped = 0;
  let changedModel = 0;
  let openedMcp = 0;

  const host = document.createElement("div");
  document.body.appendChild(host);
  const dispose = f.render(() => f.ComposerNotices({
    banners: allBanners,
    busy: true,
    onDismiss: (id) => { dismissed.push(id); },
    onStopTurn: () => { stopped++; },
    onChangeModel: () => { changedModel++; },
    onOpenMcpSettings: () => { openedMcp++; },
  }), host);
  try {
    assert.match(host.textContent ?? "", /Este turno sigue con los permisos anteriores\./);
    assert.match(host.textContent ?? "", /github, linear no disponibles con Router IA gratis/);
    assert.match(host.textContent ?? "", /acme: DANIL_KEY, mi-mcp requieren revisar su configuración/);
    assert.match(host.textContent ?? "", /Falta instalar la herramienta requerida para este encargado\./);
    assert.match(host.textContent ?? "", /Este encargado está trabajando sin memoria guardada\./);
    assert.doesNotMatch(host.textContent ?? "", /PATH|almacén/i);

    (host.querySelector('[data-banner-action="mode_unconfirmed"]') as HTMLButtonElement)?.click();
    (host.querySelector('[data-banner-action="mcp_free_router"]') as HTMLButtonElement)?.click();
    (host.querySelector('[data-banner-action="mcp_config"]') as HTMLButtonElement)?.click();
    (host.querySelector('[data-banner-dismiss="handler_no_memory"]') as HTMLButtonElement)?.click();
    assert.equal(stopped, 1);
    assert.equal(changedModel, 1);
    assert.equal(openedMcp, 1);
    assert.deepEqual(dismissed, ["mode_unconfirmed", "handler_no_memory"]);
  } finally {
    dispose();
    host.remove();
  }
});

test("fallos de acciones de UI (stop_failed, queue save/load, source remove) van al toast setError y no al hilo", async () => {
  const errors: (string | null)[] = [];
  const appended: unknown[] = [];

  // 1) thread-stream: onSaveFailure + stop_failed
  let capturedOnSaveFailure: ((error: unknown, scope: { session: string }) => void) | undefined;
  let capturedStop: ((scope: { workspace: string | null; generation: number; project: string; session: string; route: unknown }) => Promise<boolean>) | undefined;

  f.createRoot((dispose) => {
    f.createThreadStream({
      activeView: { taskProject: () => null, provisionalId: () => null } as never,
      apagadas: () => ({}),
      claveAbierta: () => "t1",
      createConversationHandoff: ((cfg: { runtime: { stop: typeof capturedStop } }) => {
        capturedStop = cfg.runtime.stop;
        return {
          view: () => ({ stopping: false, pending: false }),
          blocked: () => false,
          observe: () => {},
          reset: () => {},
          dispose: () => {},
        };
      }) as never,
      createEngineQueue: (() => ({
        engineCanDispatch: () => false,
        resumeQueue: async () => {},
        stopTurn: async () => { throw new Error("raw-stop-io-error"); },
        turnClosed: () => {},
        turnStarted: () => {},
      })) as never,
      createTaskQueues: ((cfg: { onSaveFailure: typeof capturedOnSaveFailure }) => {
        capturedOnSaveFailure = cfg.onSaveFailure;
        return {
          items: () => [],
          owner: () => null,
          editing: () => false,
          saved: () => undefined,
          prioritize: () => {},
          openSession: async () => {},
          dispose: () => {},
        };
      }) as never,
      deLaTarea: () => undefined,
      enviarFiltro: () => {},
      filaDe: () => undefined,
      input: () => "",
      leerTarea: async () => ({ turns: [] } as never),
      lifecycleRevision: 0,
      loadResult: () => {},
      machineName: (id: string) => id,
      machineOf: () => undefined,
      machineWaits: () => ({}),
      machineWakes: () => false,
      machines: () => [],
      mandarElegido: async () => {},
      opcionesDeLaTarea: () => ({ headers: {} }),
      project: () => "p1",
      projectList: () => [],
      reconcileActiveTurns: async () => {},
      sesiones: () => ({}),
      sessionId: () => "t1",
      setError: ((value: string | null) => { errors.push(value); }) as never,
      setInput: () => {},
      tareaDelRiel: () => null,
      threads: {
        appendLive: (_s: string, items: unknown[]) => { appended.push(...items); },
        reconcileMachineWaits: () => {},
        beginActivity: () => {},
        finishActivity: () => {},
      } as never,
      watchHandlerStatuses: () => () => [],
      watchProfiles: () => () => [],
      workspaceActivo: () => "ws1",
      workspaceContext: { generation: () => 1 } as never,
    } as unknown as ThreadStreamDeps);

    capturedOnSaveFailure?.(new Error("raw-disk-error"), { session: "t1" });
    dispose();
  });

  await assert.rejects(() => capturedStop!({ workspace: "ws1", generation: 1, project: "p1", session: "t1", route: undefined }));
  assert.deepEqual(errors, ["No se pudo guardar la cola.", "No se pudo detener el turno."] as Array<string | null>);
  assert.equal(appended.length, 0, "stop_failed y queue.save_failed no deben inyectarse en el hilo");

  // 2) context-source: shell.queue.load_failed -> setError
  let adopted: string[] = [];
  let ctx: ReturnType<typeof f.createContextSource> | undefined;
  const disposeCtx = f.createRoot((dispose) => {
    ctx = f.createContextSource({
      activeView: { view: () => ({ kind: "home" }), openTask: () => {} } as never,
      adjuntas: () => [],
      aplicar: async () => {},
      cola: () => [],
      composer: { resumeTask: () => {}, taskMode: () => {} },
      deLaTarea: () => undefined,
      drafts: { replaceAttached: () => {}, restoreSession: () => {} },
      engineCanDispatch: () => false,
      excludedSourceIds: () => [],
      hilos: () => ({}),
      leerTarea: async () => ({ turns: [] }),
      loadResult: () => {},
      nuevaSesion: () => {},
      open: async () => null,
      project: () => "p1",
      projectCatalog: {} as never,
      proyectoAbierto: () => null,
      refreshFolder: async () => {},
      refreshSessions: async () => {},
      releerCola: () => {},
      restoreDraftConfiguration: () => {},
      restoreSessionConfiguration: () => {},
      sessionId: () => "t1",
      setError: (value: string | null) => { errors.push(value); },
      setFolder: () => {},
      setMentionSources: () => {},
      setProjectReadError: () => {},
      setVentana: () => {},
      sourceIds: () => [],
      taskQueues: {
        detach: () => {},
        openSession: async () => { throw new Error("raw-queue-read-err"); },
        adopt: (id: string) => { adopted.push(id); },
      },
      threads: {
        touch: () => {},
        startLoading: () => {},
        finishLoading: () => {},
        appendLive: (_s: string, items: unknown[]) => { appended.push(...items); },
      },
      workspaceActivo: () => "ws1",
      workspaceContext: { generation: () => 1 },
      abrirBorradorDeAgente: () => {},
    });
    return dispose;
  });
  try {
    await ctx!.abrirSesion("p1", "t1");
  } finally {
    disposeCtx();
  }
  assert.deepEqual(adopted, ["t1"]);
  assert.equal(errors[2], "No se pudo leer la cola.");
  assert.equal(appended.length, 0, "queue.load_failed no debe inyectarse en el hilo");

  // 3) session-mutations: chat.scope.source.remove_failed -> setError
  f.setMachineRoute(async (command) => {
    if (command === "detach_session_source") throw new Error("raw-detach-err");
    return null;
  });
  try {
    let mut: ReturnType<typeof f.createSessionMutations> | undefined;
    const disposeMut = f.createRoot((dispose) => {
      mut = f.createSessionMutations({
        abrirBorradorDeAgente: () => {},
        abrirSesion: async () => {},
        activeView: {} as never,
        arbolesDe: async () => [],
        archivosDeTarea: {} as never,
        capabilities: () => ({ nativeWindow: true }) as never,
        claveAbierta: () => "t1",
        contextConfirmed: () => true,
        contiene: () => false,
        deLaTarea: () => undefined,
        draftOptions: () => undefined,
        drafts: { addSource: () => {}, removeSource: () => {} } as never,
        esDeCodigo: () => false,
        filaDe: () => undefined,
        folder: () => null,
        irAlBlanco: () => {},
        llaveDeBorrador: () => "t1",
        machineName: (id) => id,
        machineOf: () => undefined,
        machines: () => [],
        maquinaDeLaVentana: () => "local",
        nuevaSesion: () => {},
        olvidarTarea: () => {},
        opcionesDeLaTarea: () => ({ headers: {} }),
        project: () => "p1",
        projectCatalog: { changed: async () => {} },
        projectList: () => [],
        proyectoAbierto: () => null,
        readRevision: () => 0,
        refreshSessions: async () => {},
        sessionId: () => "t1",
        setError: ((value: string | null) => { errors.push(value); }) as never,
        setRetoques: (() => {}) as never,
        setRunOn: () => {},
        setTaskSources: (() => {}) as never,
        setTaskSourcesError: (() => {}) as never,
        soltarHilo: () => {},
        sources: () => [],
        threads: {
          appendPersisted: (_s: string, items: unknown[]) => { appended.push(...items); },
        } as never,
        ubicar: () => null,
        viewerDrawer: {} as never,
        workspaceActivo: () => "ws1",
        workspaceContext: { generation: () => 1 } as never,
      } as SessionMutationsDeps);
      return dispose;
    });
    try {
      await mut!.quitarFuente("src-1");
    } finally {
      disposeMut();
    }
    assert.equal(errors[3], "No se pudo quitar la fuente.");
    assert.equal(appended.length, 0, "source.remove_failed no debe inyectarse en el hilo");
  } finally {
    f.setMachineRoute(null);
  }
});

test("recargarMaterial marks projectReadError only when projectCatalog.changed fails, regardless of source/project order", async () => {
  const deferred = <T,>() => {
    let resolve!: (value: T) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
  };

  async function runScenario(order: "sources-fail-projects-first" | "sources-fail-sources-first" | "projects-fail-sources-first" | "workspaces-fail") {
    let projectReadError: string | null = null;
    let materialError: string | null = null;
    let tokenSeq = 0;
    const setProjectReadError = Object.assign(
      (value: string | null) => { projectReadError = value; },
      {
        begin: () => ++tokenSeq,
        setFor: (tok: number, value: string | null) => { if (tok === tokenSeq) projectReadError = value; },
      },
    );
    const projectsD = deferred<unknown[]>();
    const sourcesD = deferred<unknown[]>();

    f.setMachineRoute(async (command) => {
      if (command === "list_workspaces") {
        if (order === "workspaces-fail") throw new Error("no machine has this workspace");
        return { workspaces: [{ id: "ws1", context_root: "/tmp/ws1" }], active: "ws1" };
      }
      if (command === "list_sources") return sourcesD.promise;
      return [];
    });

    try {
      const att = f.createAttachments({
        abrirSesion: async () => {},
        activeView: {} as never,
        attachmentMachineByPath: new Map(),
        asleep: () => false,
        composer: {} as never,
        confirmContext: () => {},
        deLaTarea: () => undefined,
        supportsDocumentAttachments: () => true,
        draftOptions: () => undefined,
        drafts: {} as never,
        enCache: () => false,
        enMaquina: () => undefined,
        finishedTurns: new Map(),
        grupos: () => [],
        guardarCache: { save: () => {}, flush: () => {}, cancel: () => {} },
        handoff: {} as never,
        lifecycleRevision: 0,
        machineName: (id) => id,
        machines: () => [{ id: "m1", local: false, active: true, on: true, hosts: true }],
        pastedMachineByPath: new Map(),
        pendingStarts: new Map(),
        projectCatalog: { changed: () => projectsD.promise, setReady: () => {} } as never,
        reconcileActiveTurns: async () => {},
        refetchMachines: async () => {},
        refreshSessions: async () => {},
        sesiones: () => ({}),
        sessionId: () => "t1",
        sessionLists: {} as never,
        setAlta: (() => {}) as never,
        setArrancando: (() => {}) as never,
        setAviso: (() => {}) as never,
        setBloqueo: (() => {}) as never,
        setCuentasTocadas: (() => {}) as never,
        setDesdeDeTurno: (() => {}) as never,
        setDraftBases: (() => {}) as never,
        setEnCache: (() => {}) as never,
        setError: (() => {}) as never,
        setFolder: (() => {}) as never,
        setMaterialError: ((v: string | null) => { materialError = v; }) as never,
        setProjectReadError: setProjectReadError as never,
        setSesiones: (() => {}) as never,
        setSettlingTurns: (() => {}) as never,
        setSources: (() => {}) as never,
        setStartupReadError: (() => {}) as never,
        setTaskSourcesError: (() => {}) as never,
        setVentana: (() => {}) as never,
        setVivas: (() => {}) as never,
        shellCache: null,
        soltarCola: () => {},
        taskQueues: {} as never,
        threads: {} as never,
        workspaceActivo: () => "ws1",
        workspaceContext: { beginMaterial: () => 1, currentMaterial: (r: number) => r === 1, generation: () => 1 } as never,
      } as AttachmentsDeps);

      const pending = att.recargarMaterial();
      await new Promise((r) => setTimeout(r, 0));
      if (order === "sources-fail-projects-first") {
        projectsD.resolve([]);
        await new Promise((r) => setTimeout(r, 0));
        sourcesD.reject(new Error("sources down"));
      } else if (order === "sources-fail-sources-first") {
        sourcesD.reject(new Error("sources down"));
        await new Promise((r) => setTimeout(r, 0));
        projectsD.resolve([]);
      } else if (order === "projects-fail-sources-first") {
        sourcesD.resolve([]);
        await new Promise((r) => setTimeout(r, 0));
        projectsD.reject(new Error("projects down"));
      }
      await pending;
      await new Promise((r) => setTimeout(r, 0));
      return { projectReadError, materialError };
    } finally {
      f.setMachineRoute(null);
    }
  }

  const s1 = await runScenario("sources-fail-projects-first");
  assert.equal(s1.projectReadError, null, "source failure after projects resolve must not set projectReadError");
  assert.match(s1.materialError ?? "", /sources down/);

  const s2 = await runScenario("sources-fail-sources-first");
  assert.equal(s2.projectReadError, null, "source failure before projects resolve must not set projectReadError");
  assert.match(s2.materialError ?? "", /sources down/);

  const s3 = await runScenario("projects-fail-sources-first");
  assert.match(s3.projectReadError ?? "", /projects down/, "project failure after sources resolve must set projectReadError");
  assert.match(s3.materialError ?? "", /projects down/);

  const s4 = await runScenario("workspaces-fail");
  assert.match(s4.projectReadError ?? "", /no machine has this workspace/, "list_workspaces failure before projects must set projectReadError");
  assert.match(s4.materialError ?? "", /no machine has this workspace/);
});
