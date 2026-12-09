import assert from "node:assert/strict";
import test from "node:test";

import { activeTrigger, splitMentions } from "../../src/lib/mentions.ts";
import {
  type CliCommand,
  type Skill,
  slashPick,
  slashRows,
  slashSuggestions,
} from "../../src/lib/skills.ts";

// Escribir un comando y mandarlo tiene que mandar ese comando. Los nombres y
// las descripciones son los reales que produjeron la sustitución silenciosa.

const skills: Skill[] = [
  {
    name: "mcp-builder",
    description:
      "Guide for creating high-quality MCP (Model Context Protocol) servers.",
  },
  { name: "statusline-setup", description: "Configure the status line setting." },
  { name: "code-review", description: "Review the current diff." },
];

const names = (rows: { name: string }[]) => rows.map((r) => r.name);

// `/status` casa con `statusline-setup` por el nombre: el filtro solo no
// alcanza, y quien impide escribir la skill en lugar del comando es el orden.

// Claude lista sus skills proyectadas dentro de sus propios comandos: sin
// quitarlas, media lista sale dos veces y la segunda sin descripción.

test("la barra da el grupo del agente y después el de skills, cada uno por exacto, prefijo y contiene", () => {
  const withArt: Skill[] = [{ name: "algorithmic-art", description: "" }, { name: "gobierno-x", description: "" }];
  const fromCli: CliCommand[] = [
    { name: "logout", description: null },
    { name: "goal", description: "fija una meta" },
    { name: "gobierno-x", description: null },
  ];
  const grupos = slashSuggestions(withArt, fromCli, "go");
  assert.deepEqual(grupos.map((g) => g.kind), ["agent", "skills"]);
  assert.deepEqual(names(grupos[0].rows), ["goal", "logout"]);
  assert.deepEqual(names(grupos[1].rows), ["gobierno-x", "algorithmic-art"]);
  assert.equal(grupos[0].rows[0].description, "fija una meta");
});

// El grupo del agente va primero aunque la skill sea la que se escribió entera:
// sin mover el resaltado, Tab cambiaría `/code-review` por el comando de arriba.
test("el resaltado empieza en el nombre exacto aunque esté en el segundo grupo", () => {
  const grupos = slashSuggestions(skills, [{ name: "code-review-all", description: null }], "code-review");
  const filas = slashRows(grupos);
  assert.deepEqual(names(filas), ["code-review-all", "code-review"]);
  assert.equal(filas[slashPick(grupos, "code-review")].name, "code-review");
});

// Task references must survive text edits without resolving their labels again.
import { editMentions, highlightSpans, insertReference, mentionLabel, placeLabel, referenceId, searchPlaces, searchTasks, taskLabel, trimMentions, type PlaceCandidate, type TaskCandidate } from "../../src/lib/taskMentions.ts";

const task: TaskCandidate = {
  target: { kind: "task", projectId: "project", sessionId: "task" },
  title: "Login", projectName: "App", alias: "vega-260914", branch: "fix/login",
  available: true, archived: false, updatedAt: 10,
};

test("selecting a task preserves its ID and Unicode cursor offsets", () => {
  const before = "🦊 revisa @veg";
  const d = activeTrigger(before, before.length)!;
  const result = insertReference({ text: before }, d, task.target, taskLabel(task));
  assert.equal(result.text, "🦊 revisa @Login ");
  assert.deepEqual(result.task_mentions?.[0].target, task.target);
  const ref = result.task_mentions![0];
  assert.equal(result.text.slice(ref.start, ref.end), ref.text);
  const trimmed = trimMentions({ text: `  ${result.text}`, task_mentions: [{ ...ref, start: ref.start + 2, end: ref.end + 2 }] });
  assert.equal(trimmed.task_mentions?.[0].start, ref.start);
});

test("a task without worktree is written by its title without quotes or spaces, and typing after it keeps the mention", () => {
  const bare = { ...task, alias: "", branch: "", title: "Cómo lo resuelven" };
  const draft = insertReference({ text: "@" }, activeTrigger("@", 1)!, bare.target, taskLabel(bare));
  assert.equal(draft.text, "@Cómo-lo-resuelven ");
  const next = `${draft.text}checa la sesión`;
  assert.equal(activeTrigger(next, next.length), null);
  assert.equal(editMentions(draft, next).length, 1);
});

test("editing boundaries moves references but editing the label invalidates them", () => {
  const draft = insertReference({ text: "@L" }, activeTrigger("@L", 2)!, task.target, taskLabel(task));
  assert.equal(editMentions(draft, `Antes ${draft.text}`)[0].start, 6);
  assert.equal(editMentions(draft, "@Login y más")[0].end, 6);
  assert.deepEqual(editMentions(draft, "@Logout "), []);
  assert.deepEqual(editMentions(draft, `x${draft.text}`), []);
});

test("task search distinguishes duplicate names, alias, project and current session", () => {
  const other = { ...task, target: { ...task.target, projectId: "elsewhere", sessionId: "other" } };
  assert.deepEqual(searchTasks([other, task], "login", "project").map(t => t.target.sessionId), ["task", "other"]);
  assert.equal(searchTasks([task], "vega", "project")[0].target.sessionId, "task");
  assert.equal(searchTasks([task], "", "project", "task").length, 0);
  assert.notEqual(referenceId(task.target), referenceId(other.target));
});

test("deleting the first of two equal labels preserves the second target", () => {
  const first = { target: task.target, start: 0, end: 6, text: "@Login" };
  const second = { ...first, target: { ...task.target, sessionId: "second" }, start: 7, end: 13 };
  const before = { text: "@Login @Login ", task_mentions: [first, second] };
  const refs = editMentions(before, "@Login ", { start: 0, end: 7 });
  assert.equal(refs.length, 1);
  assert.deepEqual(refs[0].target, second.target);
  assert.equal(refs[0].start, 0);
  assert.equal(editMentions(before, "@Login ").length, 0);
});

test("project mentions are written as one token and keep their identity", () => {
  const folder: PlaceCandidate = { target: { kind: "folder", projectId: "scoring" }, name: "Revamp de scoring", detail: "", updatedAt: 2 };
  assert.equal(placeLabel(folder), "@Revamp-de-scoring");
  const draft = insertReference({ text: "revisa @rev" }, activeTrigger("revisa @rev", 11)!, folder.target, placeLabel(folder));
  assert.equal(draft.text, "revisa @Revamp-de-scoring ");
  assert.deepEqual(draft.task_mentions?.[0].target, folder.target);
  assert.notEqual(referenceId(folder.target), referenceId({ kind: "task", projectId: "", sessionId: "scoring" }));
  assert.deepEqual(searchPlaces([folder], "revamp-de").map(p => p.name), ["Revamp de scoring"]);
  assert.deepEqual(searchPlaces([folder], "").map(p => p.name), ["Revamp de scoring"]);
});

// La barra abre también en medio del texto, solo con skills, y nunca dentro de
// una mención, una URL o una ruta.

test("a slash inside a mention, a URL or a word is not a trigger", () => {
  assert.equal(activeTrigger("mira @src/a/b", 13)?.kind, "@");
  assert.equal(activeTrigger("abre https://x/y", 16), null);
  assert.equal(activeTrigger("a/b", 3), null);
});

test("the composer paints a known skill in the middle of the text, but not a CLI command", () => {
  const commands = new Set(["goal", "code-review"]);
  const skills = new Set(["code-review"]);
  assert.deepEqual(highlightSpans("mira /code-review y /goal", [], commands, [], skills).map(s => [s.text, s.kind]),
    [["mira ", null], ["/code-review", "command"], [" y /goal", null]]);
  assert.deepEqual(highlightSpans("abre https://x/code-review", [], commands, [], skills).map(s => s.kind), [null]);
});

test("taskLabel prefers task title over alias and branch, falling back cleanly when empty", () => {
  assert.equal(
    taskLabel({ ...task, title: "Investigar reinicios de servidor/ACP", alias: "egeria-261208", branch: "" }),
    "@Investigar-reinicios-de-servidor/ACP",
  );
  assert.equal(
    taskLabel({ ...task, title: "Corregir login", alias: "vega", branch: "fix/login" }),
    "@Corregir-login",
  );
  assert.equal(taskLabel({ ...task, title: "   ", branch: "fix/login", alias: "vega" }), "@fix/login");
  assert.equal(taskLabel({ ...task, title: "", branch: "   ", alias: "vega-260914" }), "@vega-260914");
  assert.equal(taskLabel({ ...task, title: "", branch: "", alias: "" }), "@task");
});

test("mentionLabel strips backticks, quotes, and closing punctuation while preserving span highlight", () => {
  const label = mentionLabel('Fix `idle_stop` & "timers"?', "fallback");
  assert.equal(label, "@Fix-idle_stop-&-timers");
  assert.deepEqual(splitMentions(label), [{ text: label, reference: label.slice(1) }]);
  assert.equal(mentionLabel("??? --- @`", "fallback"), "@fallback");

  const draft = insertReference({ text: "revisa @inv" }, activeTrigger("revisa @inv", 11)!, task.target, "@Title-with-hyphens");
  assert.equal(draft.text, "revisa @Title-with-hyphens ");
  assert.deepEqual(highlightSpans(`antes ${draft.text}`, editMentions(draft, `antes ${draft.text}`), new Set()), [
    { text: "antes revisa ", kind: null },
    { text: "@Title-with-hyphens", kind: "mention" },
    { text: " ", kind: null },
  ]);
});
