import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "vite";
import solid from "vite-plugin-solid";

/**
 * Attaching from Desk to a task in the cloud: this computer's files are read here, reach the VM before
 * they are queued, and what the person typed is never sent twice nor lost while they travel.
 */

type Fixture = typeof import("../helpers/queue-attachments-fixture.ts");
type Args = Record<string, unknown>;
const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), "../helpers/queue-attachments-fixture.ts");
const out = await mkdtemp(join(tmpdir(), "danil-queue-attachments-"));
after(() => rm(out, { recursive: true, force: true }));
await build({
  configFile: false,
  logLevel: "silent",
  define: { __DANIL_VERSION__: '"0.0.0-queue-attachments"' },
  plugins: [solid()],
  resolve: { conditions: ["browser"] },
  build: { outDir: out, target: "esnext", minify: false, lib: { entry: FIXTURE, formats: ["es"], fileName: () => "fixture.mjs" }, rollupOptions: { output: { inlineDynamicImports: true } } },
});
globalThis.window = Object.assign(new EventTarget(), { CustomEvent }) as unknown as Window & typeof globalThis;
const element = { lang: "", dataset: {}, style: { setProperty() {}, removeProperty() {} }, classList: { add() {}, remove() {}, toggle() {} }, setAttribute() {}, removeAttribute() {} };
globalThis.document = { documentElement: element, getElementsByTagName: () => [] } as unknown as Document;
const f: Fixture = await import(pathToFileURL(join(out, "fixture.mjs")).href);

const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((done) => setTimeout(done, 0)); };
const noop = () => {};
/** Lo que el bloque recibe y esta prueba no usa. */
const rest = <T,>(given: Args): T => new Proxy(given, { get: (target, key) => (key in target ? target[key as string] : noop) }) as T;
const at = (machine: string) => ({ headers: { "x-danil-machine": machine } });

/** Dos motores con sus discos. Lo que no nombra máquina va a la VM, como en un workspace que solo vive en la nube. */
function desk(options: { dispatches?: boolean; vmFiles?: string[] } = {}) {
  const calls: { command: string; machine: string; args: Args }[] = [];
  const disk: Record<string, Set<string>> = { local: new Set(["/Users/ana/a.png", "/tmp/shot.png"]), vm: new Set(options.vmFiles ?? []) };
  let gate: Promise<void> | null = null, localWorkspace = true;
  f.setCapabilities({ ...f.capabilities(), windowMachine: () => ({ id: "local", name: "Mac", local: true }) });
  f.setMachineRoute((async (command: string, args: Args = {}, opts?: { headers?: Record<string, string> }) => {
    const machine = opts?.headers?.["x-danil-machine"] ?? "vm";
    calls.push({ command, machine, args });
    const has = (path: unknown) => { if (!disk[machine].has(path as string)) throw { what: "No such file", detail: "io" }; };
    if (command === "preview_file") { has(args.path); await gate; return { data_url: "data:image/png;base64,AAAA" }; }
    if (command === "file_size") { has(args.path); return 3; }
    if (command === "guardar_adjunto") { const path = `/vm/tmp/${args.nombre}`; disk[machine].add(path); return path; }
    if (command === "prepare_attachments") {
      if (machine === "local" && !localWorkspace) throw { what: "Todavía no hay ningún workspace.", detail: "io" };
      for (const path of args.paths as string[]) has(path);
      return (args.paths as string[]).map((path) => { const kept = `/${machine}/attachments/${path.split("/").pop()}`; disk[machine].add(kept); return kept; });
    }
    return null;
  }) as never);
  return f.createRoot((dispose) => {
    const [sessionId, setSessionId] = f.createSignal<string | null>("vm~t1");
    const adjuntosEn = new Map<string, string>(), pegadasEn = new Map<string, string>(), errors: unknown[] = [];
    const queued: { session: string | null; text: string; attachments: string[] }[] = [];
    const machines = () => [{ id: "local", local: true, on: true, features: ["attachment_documents_v1"] }, { id: "vm", local: false, active: true, on: true, features: ["attachment_documents_v1"] }];
    const deLaTarea = (id: string | null | undefined) => (id?.startsWith("vm~") ? at("vm") : undefined);
    const workspaceContext = { generation: () => 1 };
    let drafts!: ReturnType<Fixture["createDraftsStore"]>;
    const stub = () => new Proxy({}, { get: () => noop });
    f.createDeskStrip(rest({
      activeView: { recentTaskIds: () => [], recentTasks: () => [] }, adjuntosEn, pegadasEn, composerMachine: () => "vm", deLaTarea, grupos: () => [], hablandoCon: () => null, machines, naciendo: () => [],
      createComposerStore: stub, createThreadsStore: stub, project: () => "", projectList: () => [], sesiones: () => ({}), sessionId, taskSources: () => [], vivas: () => [], workspaceActivo: () => "w", workspaceContext,
      createDraftsStore: (deps: Parameters<Fixture["createDraftsStore"]>[0]) => (drafts = f.createDraftsStore({ ...deps, keep: null })),
    }));
    const { attachmentsFor } = f.createAttachments(rest({
      activeView: {}, adjuntosEn, pegadasEn, deLaTarea, draftOptions: () => at("vm"), enMaquina: (id?: string) => (id ? at(id) : undefined), machines, machineName: (id: string) => id,
      documentosEn: () => true, sessionId, workspaceActivo: () => "w", workspaceContext, grupos: () => [], sesiones: () => ({}),
    }));
    const { mandar } = f.createSendGates(rest({
      attachmentsFor, archivos: drafts.files, borrador: drafts.current, claveAbierta: () => sessionId() ?? "", cola: () => [], deLaTarea, drafts, engineCanDispatch: () => options.dispatches ?? true,
      input: drafts.input, project: () => "", queueBusy: () => true, sessionId, setArchivos: drafts.replaceFiles, setError: (e: unknown) => void errors.push(e), setInput: drafts.changeText, sideCommand: () => null,
      workspaceActivo: () => "w", workspaceContext, encolarYSoltar: (text: string, attachments: string[]) => void queued.push({ session: sessionId(), text, attachments }),
    }));
    return { mandar, drafts, attachmentsFor, adjuntosEn, pegadasEn, setSessionId, queued, errors, calls, disk, dispose, hold: (until: Promise<void> | null) => { gate = until; }, withoutWorkspace: () => { localWorkspace = false; } };
  });
}
const type = (d: ReturnType<typeof desk>, text: string) => d.drafts.changeText(text);

test("a file dropped on a cloud task is prepared and read on this computer, and queued with its path on the VM", async () => {
  const d = desk(); await d.drafts.addFiles(["/Users/ana/a.png"]); type(d, "mira");
  assert.equal(await d.mandar(d.drafts.files()), true, JSON.stringify(d.errors));
  assert.deepEqual(d.queued, [{ session: "vm~t1", text: "mira", attachments: ["/vm/attachments/a.png"] }]);
  assert.deepEqual(d.calls.filter((c) => c.command === "preview_file").map((c) => c.machine), ["local"]); d.dispose();
});
test("without a workspace on this computer a dropped file still reaches the cloud task", async () => {
  const d = desk(); d.withoutWorkspace(); await d.drafts.addFiles(["/Users/ana/a.png"]); type(d, "mira"); await d.mandar(d.drafts.files());
  assert.deepEqual(d.queued.map((q) => q.attachments), [["/vm/attachments/a.png"]]); d.dispose();
});
test("a batch with an image pasted on the VM and a local file prepares each one where it is, in order", async () => {
  const d = desk({ vmFiles: ["/vm/tmp/pegada.png"] }); d.pegadasEn.set("/vm/tmp/pegada.png", "vm");
  await d.drafts.addFiles(["/vm/tmp/pegada.png", "/tmp/shot.png"]);
  assert.deepEqual(d.drafts.files(), ["/vm/attachments/pegada.png", "/local/attachments/shot.png"]);
  assert.equal(d.adjuntosEn.get("/vm/attachments/pegada.png"), "vm"); assert.notEqual(d.adjuntosEn.get("/local/attachments/shot.png"), "vm"); d.dispose();
});
test("while its files travel a message leaves the box once, and what is typed next waits behind it", async () => {
  const d = desk(); await d.drafts.addFiles(["/Users/ana/a.png"]); type(d, "uno");
  let go = noop; d.hold(new Promise((done) => { go = done; }));
  const first = d.mandar(d.drafts.files()); const again = d.mandar(d.drafts.files()); await settle();
  assert.equal(d.drafts.input(), ""); assert.deepEqual(d.drafts.files(), []);
  type(d, "dos"); const second = d.mandar([]); type(d, "tres"); go(); await Promise.all([first, again, second]);
  assert.deepEqual(d.queued.map((q) => q.text), ["uno", "dos"]); assert.equal(d.drafts.input(), "tres"); d.dispose();
});
test("a message whose files could not travel comes back to its box with them, before what was typed meanwhile", async () => {
  const d = desk(); await d.drafts.addFiles(["/Users/ana/a.png"]); type(d, "uno"); const files = d.drafts.files();
  for (const path of [...files, "/Users/ana/a.png"]) d.disk.local.delete(path);
  const sent = d.mandar(files); type(d, "dos"); assert.equal(await sent, false);
  assert.deepEqual(d.queued, []); assert.equal(d.errors.length > 0, true); assert.equal(d.drafts.input(), "uno\n\ndos"); assert.deepEqual(d.drafts.files(), files); d.dispose();
});
test("leaving the task while its files travel gives the message back to that task, not to the one in view", async () => {
  const d = desk(); await d.drafts.addFiles(["/Users/ana/a.png"]); type(d, "uno"); const files = d.drafts.files();
  let go = noop; d.hold(new Promise((done) => { go = done; })); const sent = d.mandar(files); await settle(); d.setSessionId("vm~t2"); go();
  assert.equal(await sent, false); assert.deepEqual(d.queued, []); assert.equal(d.drafts.input(), "");
  assert.equal(d.drafts.draftFor("vm~t1").input, "uno"); assert.deepEqual(d.drafts.draftFor("vm~t1").archivos, files); d.dispose();
});
test("an engine not known to dispatch still gets the files it can open; the ones that cannot travel wait for the person", async () => {
  const d = desk({ dispatches: false }); await d.drafts.addFiles(["/Users/ana/a.png"]); type(d, "uno"); await d.mandar(d.drafts.files());
  assert.deepEqual(d.queued.map((q) => q.attachments), [["/vm/attachments/a.png"]]);
  type(d, "dos"); assert.equal(await d.mandar(["/Users/ana/gone.png"]), true); assert.deepEqual(d.queued[1], { session: "vm~t1", text: "dos", attachments: ["/Users/ana/gone.png"] }); d.dispose();
});
test("a queue item read back after a restart keeps the files that are already on the VM", async () => {
  const d = desk({ vmFiles: ["/vm/attachments/old.zip"] });
  assert.deepEqual(await d.attachmentsFor(["/vm/attachments/old.zip"], at("vm"), ""), ["/vm/attachments/old.zip"]);
  assert.equal(d.calls.some((c) => c.command === "guardar_adjunto"), false); d.dispose();
});
