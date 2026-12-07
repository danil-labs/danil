import assert from "node:assert/strict";
import test from "node:test";
import { activeTaskCounts, activityByProject, byRecent, hiddenIn, pickerSections, picksIn, recentProjects, rememberPick, setHidden, storedPicks, taskCountOf } from "../../../../packages/features/projects/src/model/recent.ts";
import { lastActivity } from "../../../../packages/ui/src/lib/tasks/view.ts";
import { mergeRepositories, } from "../../src/lib/projectRepositories.ts";
import { ubicacionDeProyecto } from "../../src/lib/projectLocation.ts";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 10, 17);
const project = (id: string, name: string, created_at: number, updated_at = created_at) => ({ id, name, created_at, updated_at });
const ids = (rows: { id: string }[]) => rows.map((p) => p.id);

test("ties are stable and deterministic: by name, then by id", () => {
  const rows = [project("z", "beta", NOW), project("y", "Alpha", NOW), project("x", "alpha", NOW), project("w", "Gamma", NOW)];
  assert.deepEqual(ids(byRecent(rows, {}, {})), ["x", "y", "z", "w"]);
  assert.deepEqual(ids(byRecent([...rows].reverse(), {}, {})), ["x", "y", "z", "w"]);
});

test("creation in seconds and activity in ms compare on the same scale", () => {
  const rows = [project("secs", "Secs", Math.floor((NOW - DAY) / 1000)), project("ms", "Ms", NOW - 2 * DAY)];
  assert.deepEqual(ids(byRecent(rows, {}, {})), ["secs", "ms"]);
});

test("pref ids that no longer exist are ignored, and saving drops them", () => {
  const rows = [project("a", "A", NOW - 2 * DAY), project("b", "B", NOW - DAY)];
  assert.deepEqual(ids(recentProjects(rows, {}, { gone: NOW, a: NOW }, "gone").visible), ["a", "b"]);
  assert.deepEqual(rememberPick({ gone: NOW, a: NOW - DAY, b: Number.NaN }, "b", NOW, ["a", "b"]), { a: NOW - DAY, b: NOW });
  assert.deepEqual(rememberPick({ a: 1 }, "", NOW, ["a"]), { a: 1 });
});

test("activity per project is that of its latest live task", () => {
  const task = (last_turn_at: number | null, updated_at: number) => ({ id: String(updated_at), esperando: false, last_turn_at, updated_at, created_at: 0 });
  const activity = activityByProject({ "": [task(NOW, NOW)], a: [task(null, NOW - DAY), task(NOW - 2 * DAY, NOW)], b: [] }, lastActivity);
  assert.deepEqual(activity, { a: NOW - DAY });
});

test("the current project is seen even if hidden, and it is not listed twice", () => {
  const rows = Array.from({ length: 12 }, (_, i) => project(`p${i}`, `P${i}`, NOW - i * DAY));
  const { visible, rest, hidden } = pickerSections(rows, {}, {}, new Set(["p11", "p0"]), "p11");
  assert.ok(ids(visible).includes("p11"));
  assert.ok(!ids(visible).includes("p0"));
  assert.deepEqual(ids(hidden), ["p0"]);
  assert.equal(visible.length + rest.length + hidden.length, 12);
});

test("hiding in one workspace does not touch another with the same project id", () => {
  const saved = { other: ["p1"] };
  const next = setHidden(saved, "w", "p1", true, ["p1"]);
  assert.deepEqual(next, { other: ["p1"], w: ["p1"] });
  assert.deepEqual([...hiddenIn(next, "other")], ["p1"]);
  const shown = setHidden(next, "w", "p1", false, ["p1"]);
  assert.deepEqual(shown, { other: ["p1"] }, "showing removes the empty workspace entry and keeps the other");
  assert.deepEqual([...hiddenIn(shown, "w")], []);
  assert.deepEqual(saved, { other: ["p1"] }, "the saved value is not mutated");
});

test("a malformed or missing pref hides nothing", () => {
  assert.equal(hiddenIn(null, "w").size, 0);
  assert.equal(hiddenIn({ w: "p1" } as never, "w").size, 0);
  assert.deepEqual([...hiddenIn({ w: ["p1", 3, ""] } as never, "w")], ["p1"]);
  assert.equal(hiddenIn({ w: ["p1"] }, null).size, 0);
});

test("the task count is of active tasks only; a project without a read list has no number", () => {
  const row = (archived?: boolean | null) => ({ archived });
  const counts = activeTaskCounts({ "": [row()], a: [row(), row(false), row(null), row(true)], b: [row(true)], c: [] });
  assert.deepEqual(counts, { a: 3, b: 0, c: 0 });
  assert.equal("d" in counts, false, "unknown, not zero");
});

test("the picker row and Settings → Projects read the same active count: archived out, unknown is no number", () => {
  const counts = activeTaskCounts({ app: [{ archived: false }, { archived: true }, {}], archived: [{ archived: true }] });
  const engine = (id: string) => ({ id, sessions: 363 });
  assert.equal(taskCountOf(engine("app"), counts), 2, "the engine's 363 includes archived tasks");
  assert.equal(taskCountOf(engine("archived"), counts), 0);
  assert.equal(taskCountOf(engine("off-machine"), counts), null, "no list read: no number, not 0 nor 363");
  assert.equal(taskCountOf(engine("app"), undefined), 363, "without counts, the engine's number as before");
});

test("a stored pref of another shape counts as no picks and does not break the picker", () => {
  for (const stored of [null, 0, "x", [], [{ a: 1 }], { w: null }, { w: "x" }, { w: [1] }]) {
    assert.deepEqual(picksIn(stored, "w"), {});
  }
  assert.deepEqual(picksIn({ w: { a: 1 }, v: { a: 2 } }, "w"), { a: 1 });
  assert.deepEqual(picksIn({ w: { a: 1 } }, "v"), {});
  assert.deepEqual(storedPicks("abc"), {});
  assert.deepEqual(storedPicks({ w: { a: 1 } }), { w: { a: 1 } });
});

// Merged from project-repositories.test.ts
{

test("el clon local del historial sobrevive a la fila accesible del proveedor", () => {
  const history = [{ name: "acme/app", url: "git@github.com:acme/app.git", git_host: null, last_used: 42, project: "p1", local_path: "/code/app" }];
  const accessible = [{ name: "acme/app", url: "https://github.com/acme/app.git", git_host: "github", last_used: 0 }];
  const [repo] = mergeRepositories(history, accessible);
  assert.equal(repo.git_host, "github");
  assert.equal(repo.project, "p1");
  assert.equal(repo.local_path, "/code/app");
});
}

// Merged from project-settings.test.ts
{
const _PALETTE = ["#a78bfa", "#38bdf8", "#f59e0b", "#f472b6", "#34d399", "#fb7185", "#60a5fa", "#facc15"];

test("una carpeta de disco se enseña con el home abreviado", () => {
  assert.equal(ubicacionDeProyecto("/Users/ana/code/terminus"), "~/code/terminus");
  assert.equal(ubicacionDeProyecto("/home/ana/brand", null), "~/brand");
  assert.equal(ubicacionDeProyecto(null), null);
  assert.equal(ubicacionDeProyecto("  "), null);
});

test("una carpeta en la nube se nombra por su servicio, sin la ruta interna", () => {
  assert.equal(
    ubicacionDeProyecto("/Users/ana/Library/CloudStorage/GoogleDrive-ana@danil.ai/My Drive/Danil/Contratos", "google_drive"),
    "Google Drive › Danil › Contratos",
  );
  assert.equal(
    ubicacionDeProyecto("/Users/ana/Library/Mobile Documents/com~apple~CloudDocs/Notas", "icloud"),
    "iCloud Drive › Notas",
  );
  assert.equal(
    ubicacionDeProyecto("C:\\Users\\ana\\OneDrive - Danil\\Ventas", "one_drive"),
    "OneDrive › Ventas",
  );
  assert.equal(ubicacionDeProyecto("G:\\My Drive\\Equipo", "google_drive"), "Google Drive › Equipo");
  assert.equal(ubicacionDeProyecto("/Users/ana/Library/CloudStorage/Dropbox/Fotos", "dropbox"), "Dropbox › Fotos");
});

test("una nube sin raíz reconocible conserva la ruta abreviada", () => {
  assert.equal(ubicacionDeProyecto("/Users/ana/Sync/Equipo", "other"), "~/Sync/Equipo");
  assert.equal(ubicacionDeProyecto("/Volumes/x/Equipo", "google_drive"), "/Volumes/x/Equipo");
});
}
