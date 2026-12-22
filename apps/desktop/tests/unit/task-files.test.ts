import assert from "node:assert/strict";
import test from "node:test";

{
const { activeToolOf, createTaskFiles, isPreviewTab, isTaskToolActive, taskFileTabId, taskPreviewTabId, taskSideLayout, taskSidePanelKind, taskSideUsesSplitWidth } = await import("../../src/lib/taskFiles.ts");

const ids = (files: ReturnType<typeof createTaskFiles>, task: string) => files.panel(task).tabs.map((tab) => tab.path);

test("una pestaña fija se queda al abrir otra", () => {
  const files = createTaskFiles();
  files.open("t", { tree: "a", path: "README.md", changes: false, pinned: true });
  files.open("t", { tree: "a", path: "App.tsx", changes: false });
  files.open("t", { tree: "a", path: "main.typ", changes: false });
  assert.deepEqual(ids(files, "t"), ["README.md", "main.typ"]);
});

test("editar fija la pestaña y cerrarla con cambios sin guardar no la cierra", () => {
  const files = createTaskFiles();
  files.open("t", { tree: "a", path: "App.tsx", changes: false });
  const id = taskFileTabId("a", "App.tsx", false);
  files.setDirty("t", id, true);
  assert.equal(files.panel("t").tabs[0].pinned, true);
  assert.deepEqual(files.close("t", [id]), [id]);
  assert.deepEqual(ids(files, "t"), ["App.tsx"]);
  files.setDirty("t", id, false);
  assert.deepEqual(files.close("t", [id]), []);
  assert.deepEqual(ids(files, "t"), []);
});

test("el archivo y su vista de cambios son pestañas distintas", () => {
  const files = createTaskFiles();
  files.open("t", { tree: "a", path: "App.tsx", changes: false, pinned: true });
  files.open("t", { tree: "a", path: "App.tsx", changes: true, pinned: true });
  assert.equal(files.panel("t").tabs.length, 2);
  assert.equal(files.panel("t").tabs[1].changed, true);
});

test("cerrar la última pestaña quita el modo expandido y vuelve el árbol", () => {
  const files = createTaskFiles();
  files.open("t", { tree: "a", path: "App.tsx", changes: false });
  files.setExpanded("t", true);
  files.setTree("t", false);
  files.close("t", [taskFileTabId("a", "App.tsx", false)]);
  assert.equal(files.panel("t").expanded, false);
  assert.equal(files.panel("t").tree, true);
  assert.equal(files.panel("t").open, true);
});

test("todos los paneles de tarea se acoplan junto al chat (sin popovers sobre el contenido)", () => {
  const files = createTaskFiles();
  assert.equal(files.panel("t").dock, "none");
  assert.equal(files.panel("t").popover, "none");

  files.present("t", "search");
  assert.equal(files.panel("t").dock, "search");
  assert.equal(files.panel("t").popover, "none");
  assert.equal(taskSideLayout(files.panel("t"), false), "panel-split");
  assert.equal(isTaskToolActive(files.panel("t"), "search"), true);

  files.present("t", "usage");
  assert.equal(files.panel("t").dock, "usage");
  assert.equal(isTaskToolActive(files.panel("t"), "usage"), true);
  files.present("t", "usage");
  assert.equal(files.panel("t").dock, "none");
  assert.equal(files.panel("t").open, false);

  files.present("t", "delegated");
  assert.equal(files.panel("t").dock, "files");
  assert.equal(activeToolOf(files.panel("t")), "subtasks");
  assert.equal(taskSideLayout(files.panel("t"), false), "files-split");
  assert.equal(isTaskToolActive(files.panel("t"), "delegated"), true);

  // Abrir un archivo acopla Archivos a la derecha sustituyendo el panel anterior.
  files.open("t", { tree: "a", path: "App.tsx", changes: false, pinned: true });
  assert.equal(files.panel("t").dock, "files");
  assert.equal(files.panel("t").popover, "none");
  assert.deepEqual(ids(files, "t"), ["App.tsx"]);

  // Abrir el buscador sustituye Archivos en el dock (mutuamente excluyentes) y closePopover lo cierra.
  files.present("t", "search");
  assert.equal(files.panel("t").dock, "search");
  assert.equal(taskSideLayout(files.panel("t"), false), "panel-split");
  files.closePopover("t");
  assert.equal(files.panel("t").dock, "none");
  assert.equal(files.panel("t").open, false);

  files.toggle("t");
  assert.equal(files.panel("t").dock, "files");
  files.toggle("t");
  assert.equal(files.panel("t").dock, "none");
  assert.equal(files.panel("t").open, false);
  assert.deepEqual(ids(files, "t"), ["App.tsx"]);
});

test("el panel con pestañas: Subtareas, su conversación y Archivos viven en el mismo dock", () => {
  const files = createTaskFiles();
  assert.equal(taskSidePanelKind("files"), "files-search");
  assert.equal(taskSidePanelKind("search"), "files-search");
  assert.equal(taskSidePanelKind("delegated"), "subtasks");
  assert.equal(taskSidePanelKind("usage"), "usage");

  // Archivos abre junto al chat (files-split), y solo pasa a files-expanded al expandir.
  files.open("t", { tree: "a", path: "App.tsx", changes: false, pinned: true });
  assert.equal(activeToolOf(files.panel("t")), "files");
  assert.equal(taskSideLayout(files.panel("t"), false), "files-split");
  assert.equal(taskSideUsesSplitWidth(files.panel("t")), true);
  files.setExpanded("t", true);
  assert.equal(taskSideLayout(files.panel("t"), false), "files-expanded");

  // El botón de Subtareas abre su pestaña junto a la de Archivos, sin cerrarla.
  files.present("t", "delegated");
  assert.deepEqual(files.panel("t").tools.map((tab) => tab.tool), ["files", "subtasks"]);
  assert.equal(files.panel("t").expanded, false);
  files.openSubtask("t", { project: "p1", session: "sub-1" });
  assert.equal(files.panel("t").dock, "files");
  assert.equal(activeToolOf(files.panel("t")), "subtasks");
  assert.deepEqual(files.panel("t").subtask, { project: "p1", session: "sub-1" });
  assert.deepEqual(files.activeSubtasks(), ["sub-1"]);

  // «‹ Subtareas» vuelve a la lista en la misma pestaña.
  files.clearSubtask("t");
  assert.equal(activeToolOf(files.panel("t")), "subtasks");
  assert.deepEqual(files.activeSubtasks(), []);

  // El botón del panel lo cierra y lo vuelve a abrir con sus pestañas intactas.
  files.present("t", "files");
  assert.equal(files.panel("t").dock, "none");
  assert.equal(taskSideLayout(files.panel("t"), false), "closed");
  files.toggle("t");
  assert.deepEqual(files.panel("t").tools.map((tab) => tab.tool), ["files", "subtasks"]);
  assert.deepEqual(ids(files, "t"), ["App.tsx"]);
});

test("pestaña nueva: el lanzador se convierte en la herramienta elegida y cerrar la última deja un lanzador", () => {
  const files = createTaskFiles();
  files.setOpen("t", true);
  assert.deepEqual(files.panel("t").tools.map((tab) => tab.tool), ["launcher"]);
  files.showTool("t", "terminal");
  assert.deepEqual(files.panel("t").tools.map((tab) => tab.tool), ["terminal"]);
  files.addTab("t");
  files.showTool("t", "changes");
  assert.deepEqual(files.panel("t").tools.map((tab) => tab.tool), ["terminal", "changes"]);
  assert.equal(files.panel("t").side, "changes");

  // Elegir en el lanzador una herramienta ya abierta va a su pestaña y quita el lanzador.
  files.addTab("t");
  files.showTool("t", "terminal");
  assert.deepEqual(files.panel("t").tools.map((tab) => tab.tool), ["terminal", "changes"]);
  assert.equal(activeToolOf(files.panel("t")), "terminal");

  for (const tab of [...files.panel("t").tools]) files.closeTool("t", tab.id);
  assert.deepEqual(files.panel("t").tools.map((tab) => tab.tool), ["launcher"]);
  assert.equal(files.panel("t").dock, "files");
});

test("abrir un diff desde Cambios se queda en Cambios y los archivos abiertos van a Recientes", () => {
  const files = createTaskFiles();
  files.showTool("t", "changes");
  files.open("t", { tree: "a", path: "src/app.ts", changes: true });
  assert.equal(activeToolOf(files.panel("t")), "changes");
  files.open("t", { tree: "a", path: "README.md", changes: false });
  files.open("t", { tree: "a", path: "src/app.ts", changes: false });
  files.open("t", { tree: "a", path: "README.md", changes: false });
  assert.deepEqual(files.panel("t").recent.map((item) => item.kind === "file" && item.path), ["README.md", "src/app.ts"]);
});

test("abrir y cerrar un artefacto en el panel lateral mantiene la tarea y limpia al cerrar", () => {
  const files = createTaskFiles();
  files.openArtifact("t", { project: "p", session: "t", rel: "informe.md", path: "/tmp/informe.md", kind: "output" });
  assert.equal(files.panel("t").open, true);
  assert.equal(files.panel("t").mode, "artifact");
  assert.equal(files.panel("t").artifact?.rel, "informe.md");
  files.setExpanded("t", true);
  assert.equal(files.panel("t").expanded, true);
  files.closeArtifact("t");
  assert.equal(files.panel("t").open, false);
  assert.equal(files.panel("t").expanded, false);
  assert.equal(files.panel("t").mode, "files");
  assert.equal(files.panel("t").artifact, null);
});

test("cerrar el panel lateral con un artefacto abierto lo limpia", () => {
  const files = createTaskFiles();
  files.openArtifact("t", { project: "p", session: "t", rel: "doc.html", path: "/tmp/doc.html", kind: "external", codigo: true });
  files.setOpen("t", false);
  assert.equal(files.panel("t").open, false);
  assert.equal(files.panel("t").artifact, null);
});

test("las pestañas abiertas en el borrador se reatan a la nueva tarea con su árbol", () => {
  const files = createTaskFiles();
  files.open("borrador:p", { tree: "base", path: "README.md", changes: false, pinned: true });
  files.open("borrador:p", { tree: "base", path: "src/index.ts", changes: false });
  files.setExpanded("borrador:p", true);
  files.attachPreview("borrador:p", "s1", "work");
  assert.equal(files.panel("borrador:p").tabs.length, 0);
  assert.equal(files.panel("borrador:p").open, false);
  assert.equal(files.panel("s1").open, true);
  assert.equal(files.panel("s1").expanded, true);
  assert.deepEqual(ids(files, "s1"), ["README.md", "src/index.ts"]);
  assert.equal(files.panel("s1").tabs[0].tree, "work");
  assert.equal(files.panel("s1").active, taskFileTabId("work", "src/index.ts", false));
});

test("las pestañas de vista previa viven dentro del panel de archivos y no se pierden al renombrar o borrar archivos", () => {
  const files = createTaskFiles();
  files.open("s1", { tree: "work", path: "README.md", changes: false, pinned: true });
  files.openPreview("s1", {
    title: "Vista previa :3000",
    port: 3000,
    previewPath: "/app",
    url: null,
    externalUrl: null,
    machine: "mch_1",
    tunnelId: null,
    loading: true,
  });
  const previewId = taskPreviewTabId(3000, "/app");
  assert.equal(files.panel("s1").active, previewId);
  files.updatePreview("s1", previewId, {
    url: "https://tun-abc.preview.danil.ai/__danil_auth?ticket=x",
    externalUrl: "https://tun-abc.preview.danil.ai/app",
    tunnelId: "tun_abc",
    loading: false,
  });
  files.renamed("s1", "work", "README.md", "README2.md");
  files.removed("s1", "work", "README2.md");
  assert.equal(files.panel("s1").tabs.length, 1);
  const tab = files.panel("s1").tabs[0];
  assert.equal(isPreviewTab(tab), true);
  if (isPreviewTab(tab)) {
    assert.equal(tab.tunnelId, "tun_abc");
    assert.equal(tab.loading, false);
  }
});
}

// Merged from task-authors.test.ts
{
const { authorKeys } = await import(
  "../../../../packages/features/projects/src/model/taskAuthors.ts"
);

// El orden de los grupos salía de la primera aparición de cada autor en una
// lista que va de la tarea más nueva a la más vieja: crear una tarea con un
// agente subía su grupo al tope y bajaba «Mis tareas».
const user = { launched_by: null };
const ana = { launched_by: "chat-a", launcher_name: "Ana" };
const beto = { launched_by: "chat-b", launcher_name: "Beto" };
const huerfana = { launched_by: "chat-x", launcher_name: null };
const sinDato = {};

test("el orden de los grupos de agente no sigue al de las tareas", () => {
  assert.deepEqual(
    authorKeys([beto, ana, user]),
    authorKeys([user, ana, beto]),
  );
});

test("los grupos sin autor resoluble van al final", () => {
  assert.deepEqual(authorKeys([sinDato, huerfana, ana, user]), [
    "user",
    "agent:Ana",
    "agent",
    "unknown",
  ]);
});

// Con el agrupado por encargado —el del riel y la vista del proyecto— el grupo
// no sale de quién lanzó sino del encargado, y el que no tiene ninguno es
// «Mis tareas». Sin esta rama, esa tarea caería en `unknown` y su grupo se iría
// al final.

test("con el agrupado por encargado, Mis tareas va arriba", () => {
  assert.deepEqual(
    authorKeys(
      [{ agent: "Beto" }, { agent: null }, { agent: "Ana" }],
      true,
    ),
    ["unassigned", "agent:Ana", "agent:Beto"],
  );
});

// El riel enseña solo lo que abrió la persona: una subtarea es de su madre, esté
// o no en la lista (archivada, en otra carpeta o sin cargar).
}

// Merged from task-hover-card.test.ts
{
const { folderColor } = await import("../../src/lib/folderColor.ts");
const { hoverCardPull } = await import("../../../../packages/features/projects/src/model/hoverCardPull.ts");
const { UNKNOWN_GIT } = await import("../../../../packages/features/projects/src/queries/taskGit.ts");

const PALETA = ["#a78bfa", "#38bdf8", "#f59e0b", "#f472b6", "#34d399", "#fb7185", "#60a5fa", "#facc15"];

// FNV-1a de 32 bits: «a» → 0xe40c292c y la cadena vacía → 0x811c9dc5, vectores publicados.

test("el mismo id da siempre el mismo color, y siempre de la paleta", () => {
  for (const id of ["fqgx1w8m", "zkjet805", "carpeta con espacios", "ñandú 🚀"]) {
    assert.equal(folderColor(id), folderColor(id));
    assert.ok(PALETA.includes(folderColor(id)));
  }
});

const conPr = (pull: object, head = "abc") => ({
  ...UNKNOWN_GIT,
  kind: "branch" as const,
  branch: "feat/x",
  head,
  pull_known: true,
  pull: { number: 7, state: "open" as const, head_sha: "abc", ...pull },
});

test("la tarjeta no afirma un PR que nadie confirmó", () => {
  assert.equal(hoverCardPull(undefined), null);
  assert.equal(hoverCardPull(UNKNOWN_GIT), null);
  assert.equal(hoverCardPull({ ...conPr({}), pull_known: false }), null);
});

test("el CI se muestra solo si es del HEAD actual y dice algo", () => {
  assert.deepEqual(hoverCardPull(conPr({ checks: "failure" })), { number: 7, state: "open", checks: "failure" });
  assert.equal(hoverCardPull(conPr({ checks: "failure" }, "otro"))?.checks, null);
  assert.equal(hoverCardPull(conPr({ checks: "none" }))?.checks, null);
});

test("un PR fusionado desde otro HEAD no se pinta como fusionado", () => {
  assert.equal(hoverCardPull(conPr({ state: "merged" }))?.state, "merged");
  assert.equal(hoverCardPull(conPr({ state: "merged" }, "otro"))?.state, "merged_other_head");
});
}
