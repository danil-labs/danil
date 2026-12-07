import assert from "node:assert/strict";
import test from "node:test";
import { HistoryPager, hasRecentGap, olderCursor, prependHistory, refreshHistory, type HistoryPage, type HistoryRead } from "../src/history.ts";
import { TreeFileError, mediaKindOf, readTreeFile, type TreePart } from "../src/treeParts.ts";
import { APP_COMMANDS, APP_FEATURES, COMMAND_NOT_HERE, COMMAND_UNSUPPORTED, CommandSupport, isScopeRefusal, isUnknownCommand } from "../src/index.ts";
import { ATTACHMENT_DOCUMENTS_FEATURE, attachmentAccept, acceptsDocuments, isImageMime, mimeOfAttachment } from "../src/index.ts";
import { APP_ACTIONS, MODEL_REQUIRED_KEY, SESSION_MODEL_FEATURE, SESSION_MODEL_REFUSALS, isAppAction, savesSessionModel, sessionModelArgs } from "../src/index.ts";

{
{
type Turn = { id: string; text?: string };

/** A saved transcript as the engine serves it: 50 turns a page, `revision` hashing the whole file. */
class Engine {
  turns: Turn[] = [];
  writes = 0;
  size: number;
  limit: number;
  constructor(count: number, size = 0, limit = 50) {
    this.size = size;
    this.limit = limit;
    this.append(count);
  }
  append(count = 1) {
    for (let i = 0; i < count; i++) this.turns.push({ id: `t${this.turns.length}`, text: "x".repeat(this.size) });
    this.writes++;
  }
  page(before: number | null): HistoryRead<Turn> {
    const end = Math.min(before ?? this.turns.length, this.turns.length);
    const start = Math.max(0, end - this.limit);
    const history: HistoryPage = { version: 1, revision: `r${this.writes}`, total: this.turns.length, start, end, limit: this.limit, has_more: start > 0 };
    return { turns: this.turns.slice(start, end), history };
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

const ids = (turns: Turn[]) => turns.map(turn => Number(turn.id.slice(1)));
const consecutive = (turns: Turn[]) => ids(turns).every((id, n, all) => n === 0 || id === all[n - 1] + 1);

test("one request at a time", async () => {
  const engine = new Engine(200);
  let reads = 0;
  const pager = new HistoryPager<Turn>({ retryMs: 0, read: async before => { reads++; return engine.page(before); } });
  const opened = engine.page(null);
  pager.accept(opened.turns, opened.history);
  await Promise.all([pager.fetchOlder(), pager.fetchOlder(), pager.fetchOlder()]);
  assert.equal(reads, 1);
});

test("past the budget the window can reach the first turn, and the tail comes back on request", async () => {
  const engine = new Engine(120, 100_000);
  const pager = new HistoryPager<Turn>({ retryMs: 0, read: async before => engine.page(before) });
  const opened = engine.page(null);
  pager.accept(opened.turns, opened.history);
  assert.ok(pager.loaded!.start > 0);
  for (let n = 0; n < 200 && pager.loaded!.start > 0; n++) {
    engine.append();
    const tail = engine.page(null);
    pager.accept(tail.turns, tail.history, { reading: true });
    (await pager.fetchOlder())?.();
  }
  assert.equal(pager.loaded!.turns[0].id, "t0");
  assert.ok(hasRecentGap(pager.loaded!));
  assert.ok(JSON.stringify(pager.loaded!.turns).length <= 2 * 1024 * 1024);
  await pager.latest();
  assert.equal(pager.loaded!.turns.at(-1)?.id, engine.turns.at(-1)?.id);
  assert.equal(hasRecentGap(pager.loaded!), false);
});

test("a read that collides with a save is retried before anyone sees a failure", async () => {
  const engine = new Engine(200);
  let collisions = 2;
  const pager = new HistoryPager<Turn>({ retryMs: 0, read: async before => {
    if (before !== null && collisions-- > 0) throw { what: "revision_changed" };
    return engine.page(before);
  } });
  const opened = engine.page(null);
  pager.accept(opened.turns, opened.history);
  (await pager.fetchOlder())?.();
  assert.equal(pager.older, "idle");
  assert.equal(pager.loaded!.start, 101);
});

test("long text keeps its quotes out and survives a file that keeps changing", async () => {
  const { readDetailText } = await import("../src/historyDetail.ts");
  const ref = { version: 1 as const, turn: 2, pointer: "/text", revision: "old", bytes: 9 };
  let writes = 0;
  const read = {
    part: async (current: typeof ref) => {
      if (current.revision !== "r2") throw { what: "revision_changed" };
      return { version: 1 as const, revision: "r2", offset: 0, next: 9, total: 9, done: true, text: '"a\\nb \\"c"' };
    },
    turns: async () => ({ turns: [{ id: "x", history_refs: [{ ...ref, revision: `r${++writes}` }] }], history: { start: 2, end: 3, total: 3, limit: 50, has_more: true } }),
  };
  assert.equal(await readDetailText(read, ref, "x"), 'a\nb "c');
  await assert.rejects(readDetailText({ ...read, part: async () => { throw new Error("gone"); } }, ref, "other"));
});
}

// Merged from treeParts.test.ts
{
const b64 = (bytes: number[]) => btoa(String.fromCharCode(...bytes));

function engine(file: number[], size: number, revisions: string[] = ["r1"]) {
  let calls = 0;
  return {
    calls: () => calls,
    part: async (offset: number, _size: number, revision?: string): Promise<TreePart> => {
      const current = revisions[Math.min(calls++, revisions.length - 1)];
      if (revision && revision !== current) throw new TreeFileError("file_changed");
      const end = Math.min(offset + size, file.length);
      return { data: b64(file.slice(offset, end)), eof: end >= file.length, total: file.length, revision: current, mime: "video/mp4" };
    },
  };
}

test("mediaKindOf reads the extension", () => {
  assert.equal(mediaKindOf("demo/app.MP4"), "video");
  assert.equal(mediaKindOf("nota.m4a"), "audio");
  assert.equal(mediaKindOf("informe.pdf"), null);
  assert.equal(mediaKindOf(".mp4"), null);
});

test("readTreeFile starts over once when the file changes", async () => {
  const e = engine([1, 2, 3], 1, ["r1", "r2", "r2", "r2", "r2"]);
  const { bytes } = await readTreeFile(e.part);
  assert.deepEqual([...bytes], [1, 2, 3]);
});
}

// Merged from support.test.ts
{
test("cada comando de una función está en la lista cerrada", () => {
  for (const commands of Object.values(APP_FEATURES)) for (const c of commands) assert.ok(APP_COMMANDS.includes(c), c);
});

test("comando desconocido: el código del relay o del bridge, el del motor dentro de detail, o su frase", () => {
  for (const code of ["command", "unsupported", "command_not_allowed", COMMAND_UNSUPPORTED]) assert.equal(isUnknownCommand({ code }), true, code);
  assert.equal(isUnknownCommand({ code: "command_failed", detail: { what: { clave: "shell.service.command" }, detail: "keep_awake_status" } }), true);
  assert.equal(isUnknownCommand({ code: "command_failed", detail: { code: "command" } }), true);
  assert.equal(isUnknownCommand({ code: "io", message_key: "shell.service.command" }), true);
  assert.equal(isUnknownCommand(Object.assign(new Error("command"), { what: { clave: "shell.service.command" } })), true);
});

test("apagada, sin respuesta o un error del comando no es «no lo conoce»", () => {
  for (const error of [{ code: "machine_off" }, { code: "machine_timeout" }, { code: "command_failed", detail: "no such space" }, { code: "machine_asleep", detail: "command" }, null, "command"]) {
    assert.equal(isUnknownCommand(error), false, JSON.stringify(error));
  }
});

test("una función se enseña cuando contesta su lectura y se oculta si rechaza cualquiera de sus comandos", () => {
  const changed: string[] = [];
  const support = new CommandSupport((m) => changed.push(m));
  assert.equal(support.feature("vm", "archived"), "unknown");
  assert.equal(support.note("vm", "archived_tasks"), false);
  assert.equal(support.feature("vm", "archived"), "yes");
  assert.equal(support.note("vm", "keep_awake_status", { code: "machine_off" }), false);
  assert.equal(support.feature("vm", "keep_awake"), "unknown", "apagada no dice nada");
  support.note("vm", "keep_awake_status");
  assert.equal(support.note("vm", "set_keep_awake", { code: "command" }), true);
  assert.equal(support.feature("vm", "keep_awake"), "no");
  assert.equal(support.feature("mac", "keep_awake"), "unknown", "por máquina");
  assert.deepEqual(changed, ["vm", "vm", "vm"]);
  support.note("vm", "archived_tasks");
  assert.equal(changed.length, 3, "sin cambio no avisa");
  support.forget("vm");
  assert.equal(support.feature("vm", "keep_awake"), "unknown", "otro motor: se vuelve a saber al llamar");
});

test("el rechazo de alcance del relay (scope: machine) no es «no lo conoce»; el 403 de un bridge anterior sí", () => {
  const scope = { code: "command_not_allowed", detail: { command: "set_keep_awake", scope: "machine" } };
  assert.equal(isScopeRefusal(scope), true);
  assert.equal(isUnknownCommand(scope), false);
  assert.equal(isScopeRefusal({ code: COMMAND_NOT_HERE }), true);
  assert.equal(isUnknownCommand({ code: "command_not_allowed", detail: "set_keep_awake" }), true, "bridge anterior: detail es el comando");
  const support = new CommandSupport();
  support.note("vm", "keep_awake_status");
  assert.equal(support.note("vm", "set_keep_awake", scope), false);
  assert.equal(support.feature("vm", "keep_awake"), "yes", "no oculta la función");
});
}
}

// Merged from attachments.test.ts
{

test("una imagen y un documento se distinguen, y el selector cambia con la máquina", () => {
  assert.equal(isImageMime("image/png"), true);
  assert.equal(isImageMime("application/pdf"), false);
  assert.equal(acceptsDocuments([ATTACHMENT_DOCUMENTS_FEATURE]), true);
  assert.equal(acceptsDocuments([]), false);
  assert.equal(acceptsDocuments(undefined), false);
  assert.match(attachmentAccept(true), /\.pdf/);
  assert.match(attachmentAccept(true), /application\/pdf/);
  assert.doesNotMatch(attachmentAccept(false), /\.pdf/);
  assert.match(attachmentAccept(false), /image\/png/);
});
}

// Merged from sessionModel.test.ts
{

test("solo un motor que anuncia session_model_v1 guarda la elección", () => {
  assert.equal(SESSION_MODEL_FEATURE, "session_model_v1");
  assert.equal(savesSessionModel(["provider_handoff_v1", "session_model_v1"]), true);
  assert.equal(savesSessionModel(["provider_handoff_v1"]), false);
  assert.equal(savesSessionModel(undefined), false);
  assert.equal(savesSessionModel(null), false);
});

test("modelo y esfuerzo viajan juntos; un esfuerzo sin modelo no", () => {
  assert.deepEqual(sessionModelArgs("p", "t", "gpt-5", "high"), { project: "p", id: "t", model: "gpt-5", effort: "high" });
  assert.deepEqual(sessionModelArgs("p", "t", "gpt-5", null), { project: "p", id: "t", model: "gpt-5", effort: null });
  assert.deepEqual(sessionModelArgs("p", "t", "gpt-5", ""), { project: "p", id: "t", model: "gpt-5", effort: null });
  assert.deepEqual(sessionModelArgs("p", "t", "", "high"), { project: "p", id: "t", model: null, effort: null });
  assert.deepEqual(sessionModelArgs("p", "t", null, "high"), { project: "p", id: "t", model: null, effort: null });
});

test("las claves de rechazo son las del motor", () => {
  assert.deepEqual([...SESSION_MODEL_REFUSALS], [
    "chat.session_model.not_offered",
    "chat.session_model.effort_not_offered",
    "chat.session_model.catalog_unavailable",
    "chat.session_model.agent_changed",
  ]);
  assert.equal(MODEL_REQUIRED_KEY, "cli.error.model_required");
});
}
