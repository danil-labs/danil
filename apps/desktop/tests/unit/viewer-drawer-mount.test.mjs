import assert from "node:assert/strict";
import test from "node:test";
import { sleep } from "../helpers/jsdom-app.mjs";
import { boot, RESPONSES, TASK_AFTER_QUEUE, WITH_TASK } from "../helpers/mount-guard.mjs";

test("artifacts and local file links open in TaskSideShell without creating tabs", async () => {
  const app = await boot("listo", "viewer-artifact-flow", WITH_TASK);
  try {
    const doc = app.w.document;
    doc.querySelector('[data-sesion="s1"]')?.click();
    await sleep(150);

    const rowEl = doc.querySelector('button[title="informe.md"]');
    assert.ok(rowEl, "artifact row is rendered in the thread");
    rowEl.click();
    await sleep(150);

    const drawer = doc.querySelector('[data-task-side="artifact"]');
    assert.ok(drawer, "artifact opens inside TaskSideShell");
    assert.equal(drawer.querySelector("[data-artifact-title]")?.textContent?.trim(), "informe.md");
    assert.ok(doc.querySelector(".preview-path"), "ArtifactViewer renders preview content");
    assert.equal(
      [...doc.querySelectorAll(':is([role="tab"], [data-preview-header] [role="button"])')].some(
        (el) => el.textContent?.trim() === "informe.md",
      ),
      false,
      "artifact does not create a tab in the tab strip",
    );
    assert.ok(doc.querySelector("textarea"), "conversation composer stays mounted beside the artifact");

    doc.querySelector('button[aria-label="Cerrar «informe.md»"]')?.click();
    // The dock slides closed (PANEL_SLIDE_MS = 240) before it unmounts.
    await sleep(300);
    assert.equal(doc.querySelector('[data-task-side="artifact"]'), null);
    assert.equal(doc.querySelector(".preview-path"), null);
    assert.ok(doc.querySelector("textarea"));
    assert.deepEqual(app.failures, []);
  } finally {
    app.w.close();
  }
});

test("code task external links open in ArtifactDrawer loose code view and repo links switch to TaskFilesCard", async () => {
  const localPath = "/Users/prueba/Library/Application Support/Terminus/exchange/finalizar-tarea.html";
  const app = await boot("listo", "viewer-code-links", {
    ...TASK_AFTER_QUEUE,
    list_task_trees: [{ key: "work", name: "lab", path: "/lab", kind: "git", branch: "dev", missing: false, dirty_before: null }],
    load_session: {
      ...TASK_AFTER_QUEUE.load_session,
      turns: [{ role: "assistant", text: `[Afuera](<${localPath}>) · [Adentro](</lab/public/landing.html>)` }],
    },
    preview_file: (args) => ({ ...RESPONSES.preview_file, kind: "html", text: "<h1>Hola</h1>", rel: args.rel }),
    tree_show: { kind: "text", text: "<h1>Hola</h1>\n", data_url: null, bytes: 15, truncated: false },
    tree_patch: "",
    artifact_history: () => Promise.reject("artifacts.history.not_in_workspace"),
  });
  try {
    const doc = app.w.document;
    doc.querySelector('[data-sesion="s1"]')?.click();
    await sleep(150);
    const buttonEl = (label) => [...doc.querySelectorAll("button")].find((el) => el.textContent.trim() === label);

    buttonEl("Afuera")?.click();
    await sleep(200);
    assert.ok(doc.querySelector('[data-task-side="artifact"]'));
    assert.ok(doc.querySelector('[role="group"][aria-label="Cómo se ve el archivo"]'));
    assert.equal(doc.querySelector(".preview-path"), null);

    buttonEl("Adentro")?.click();
    await sleep(200);
    assert.ok(doc.querySelector('[data-task-side="files"]'));
    assert.ok(app.commands.includes("tree_show"));
    assert.deepEqual(app.failures, []);
  } finally {
    app.w.close();
  }
});

test("sites open in ViewerDrawer beside the conversation without tabs or split panels", async () => {
  const openedSites = [];
  const closedSites = [];
  const app = await boot("listo", "viewer-site-flow", {
    ...WITH_TASK,
    site_open: (args) => {
      openedSites.push(args.url);
      return { label: `site-${openedSites.length}`, url: args.url };
    },
    site_place: () => null,
    site_hide: () => null,
    site_close: (args) => {
      closedSites.push(args.label);
      return null;
    },
  });
  try {
    const doc = app.w.document;
    doc.querySelector('[data-sesion="s1"]')?.click();
    await sleep(200);

    // Open a site via chat link event
    app.w.dispatchEvent(new app.w.CustomEvent("harness:abrir-sitio", { detail: "http://localhost:3000" }));
    await sleep(150);

    const siteDrawer = doc.querySelector('[data-viewer-drawer][data-viewer-kind="site"]');
    assert.ok(siteDrawer, "site opens inside ViewerDrawer");
    assert.equal(siteDrawer.querySelector("[data-viewer-title]")?.textContent?.trim(), "localhost:3000");
    assert.deepEqual(openedSites, ["http://localhost:3000"]);
    assert.equal(
      [...doc.querySelectorAll('[data-tira] [role="tab"]')].some((el) => el.textContent?.includes("localhost:3000")),
      false,
      "site does not create a tab in the tab strip",
    );
    assert.equal(doc.querySelectorAll("[data-tira]").length, 1, "opening a site does not split panels");
    assert.ok(doc.querySelector("textarea"), "conversation composer stays visible beside ViewerDrawer");

    // Open a second site to exercise multi-viewer switching inside ViewerDrawer
    app.w.dispatchEvent(new app.w.CustomEvent("harness:abrir-sitio", { detail: "http://localhost:5173" }));
    await sleep(150);
    assert.deepEqual(openedSites, ["http://localhost:3000", "http://localhost:5173"]);
    assert.equal(doc.querySelectorAll("[data-viewer-item]").length, 2, "ViewerDrawer lists both open sites");

    // Close the second site, then the first
    doc.querySelector('[data-viewer-header] button[aria-label="Cerrar «localhost:5173»"]')?.click();
    await sleep(100);
    assert.equal(doc.querySelector("[data-viewer-title]")?.textContent?.trim(), "localhost:3000");

    doc.querySelector('[data-viewer-header] button[aria-label="Cerrar «localhost:3000»"]')?.click();
    await sleep(100);
    assert.equal(doc.querySelector("[data-viewer-drawer]"), null, "closing last viewer unmounts ViewerDrawer");
    assert.deepEqual(closedSites, ["site-2", "site-1"], "unmounting Sites closes their native webviews");
    assert.deepEqual(app.failures, []);
  } finally {
    app.w.close();
  }
});
