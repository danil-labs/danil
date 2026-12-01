import assert from "node:assert/strict";
import test from "node:test";
import { until } from "../helpers/desktop-account.mjs";
import { engine, fleet } from "../helpers/fake-relay.mjs";
import { boot as mountWeb, sleep } from "../helpers/jsdom-app.mjs";
import { boot, TASK_AFTER_QUEUE, WITH_TASK } from "../helpers/mount-guard.mjs";
import { installSessionsEdge } from "../helpers/web-sessions-edge.mjs";

installSessionsEdge();

const MAC_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)";
const WIN_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";

const RAIL_RESPONSES = {
  ...WITH_TASK,
  list_workspaces: { workspaces: [{ id: "w", name: "Danil Studio", context_root: null }], active: "w" },
  workspaces_startup: { workspaces: [{ id: "w", name: "Danil Studio", context_root: null }], active: "w" },
  list_projects: [
    { id: "p1", name: "Frontend", kind: "git", branch: "dev", working_directory: "/lab/front", sources: [] },
    { id: "p2", name: "Docs", kind: "folder", working_directory: "/lab/docs", sources: [] },
  ],
  list_live_sessions: ({ project }) => (project === "p1" ? WITH_TASK.list_live_sessions : []),
  list_workspace_attention: [
    { workspace: "w", tasks: [{ session: "s1", project: "p1", state: "asked" }] },
  ],
  list_agents: {
    agents: [
      { name: "architect", description: "Checks contracts", own: true, own_scope: { kind: "workspace" } },
      { name: "qa", description: "Verifies flows", own: true, own_scope: { kind: "workspace" } },
    ],
  },
  handler_statuses: [
    { name: "architect", status: "awake", live_tasks: 0, minutes_since_last_turn: 3 },
    { name: "qa", status: "working", live_tasks: 1, minutes_since_last_turn: 0 },
  ],
  list_agent_profiles: {
    architect: { display_name: "Architect", body: "star", avatar: null, hidden: false },
    qa: { display_name: "QA Bot", body: "moon", avatar: null, hidden: false },
  },
  get_project_directory: "/lab",
  list_project_repositories: [],
  list_git_hosts: [{ id: "github", name: "GitHub", connected: null, summary: { clave: "providers.github.summary" }, vocabulary: { change: { clave: "providers.github.change" }, change_short: { clave: "providers.github.change_short" }, change_prefix: "#", checks: { clave: "providers.github.checks" } } }],
};

test("expanded left rail removes TitleBar, keeps exact hierarchy, and wires Nueva tarea, Inbox, Danil Bots, Proyectos, and Tareas '+' menu", async () => {
  const app = await boot("listo", "rail-hierarchy-desktop", RAIL_RESPONSES);
  try {
    await sleep(250);
    const doc = app.w.document;

    // 1. No top TitleBar strip; workspace title + Personalizar barra lateral + Search + Collapse live inside sidebar header.
    assert.equal(doc.querySelector("[data-title-bar]"), null, "no top TitleBar strip");
    assert.equal(doc.querySelector("[data-add-project]"), null, "old header Add Project button is gone");
    assert.equal(doc.querySelector("[data-sidebar-header] [data-workspace-name]")?.textContent?.trim(), "Danil Studio");
    const personalizeBtn = doc.querySelector("[data-sidebar-header] [data-personalize]");
    assert.ok(personalizeBtn, "Personalizar barra lateral button sits in the sidebar utility row");
    assert.equal(personalizeBtn.getAttribute("aria-label"), "Personalizar barra lateral");
    assert.ok(doc.querySelector("[data-sidebar-header] [data-global-search-open]"));
    assert.ok(doc.querySelector('[data-sidebar-header] button[aria-label="Ocultar el historial"]'));
    assert.equal(doc.querySelector("[data-github-star]"), null, "no GitHub star invitation anywhere in the rail");
    assert.equal(doc.querySelector('[data-app-tools] button[aria-label^="Puertos"]'), null, "Ports button is removed from the utility strip");

    // «Nueva tarea» stays at the top of the rail, neutral (no color accent), with its ⌘T shortcut.
    const newTask = doc.querySelector("[data-sidebar-new-task]");
    assert.ok(newTask, "Nueva tarea button sits at the top of the rail");
    assert.match(newTask.textContent ?? "", /Nueva tarea/);
    assert.ok(newTask.className.includes("bg-surface-muted"), "Nueva tarea keeps the neutral surface");
    assert.equal(newTask.className.includes("bg-neutral-950") || newTask.className.includes("bg-primary"), false, "Nueva tarea has no color accent");
    assert.ok(newTask.getAttribute("aria-keyshortcuts"), "Nueva tarea announces its shortcut");
    assert.ok(newTask.querySelector("svg"), "Nueva tarea keeps its SquarePen icon");

    // 2. Exact left rail hierarchy: header -> Nueva tarea -> Inbox -> Danil Bots -> Proyectos -> Tareas.
    const header = doc.querySelector("[data-sidebar-header]");
    const inbox = doc.querySelector("[data-sidebar-inbox]");
    const bots = doc.querySelector("[data-sidebar-bots]");
    const projects = doc.querySelector("[data-sidebar-projects]");
    const tasks = doc.querySelector("[data-sidebar-tasks-section]");
    assert.ok(header && inbox && bots && projects && tasks, "all left rail sections mount");
    const FOLLOWS = app.w.Node.DOCUMENT_POSITION_FOLLOWING;
    assert.ok(header.compareDocumentPosition(newTask) & FOLLOWS, "Nueva tarea follows top utility row");
    assert.ok(newTask.compareDocumentPosition(inbox) & FOLLOWS, "Inbox follows Nueva tarea");
    assert.ok(inbox.compareDocumentPosition(bots) & FOLLOWS, "Danil Bots follows Inbox");
    assert.ok(bots.compareDocumentPosition(projects) & FOLLOWS, "Proyectos follows Danil Bots");
    assert.ok(projects.compareDocumentPosition(tasks) & FOLLOWS, "Tareas follows Proyectos");

    // 3. One Inbox: its copy and unread pill; it opens the messaging plugin (there is no separate Mensajería item).
    assert.match(inbox.textContent ?? "", /Inbox/);
    assert.equal(doc.querySelectorAll("[data-sidebar-inbox]").length, 1, "a single Inbox item");
    assert.doesNotMatch(doc.querySelector("aside")?.textContent ?? "", /Mensajería/, "no separate Mensajería item");
    assert.equal(inbox.querySelector("[data-inbox-unread]")?.textContent?.trim(), "1");
    inbox.click();
    await sleep(80);
    assert.ok(doc.querySelector('[data-active-view="plugin"] [data-plugin-frame="messaging"]'), "clicking Inbox opens the messaging view");
    assert.equal(inbox.getAttribute("aria-current"), "page", "Inbox is marked as the current view");

    // 4. Danil Bots section with up to 5 avatars + inline '+' + inline expansion.
    assert.match(bots.querySelector("[data-dock-header]")?.textContent ?? "", /Danil Bots/);
    assert.equal(bots.querySelectorAll("[data-dock-agent]").length, 2);
    assert.ok(bots.querySelector("[data-new-danil-bot]"));
    bots.querySelector('button[aria-expanded="false"]')?.click();
    await sleep(80);
    assert.ok(bots.querySelector("[data-dock-panel]"), "Danil Bots expands inline");
    assert.match(bots.querySelector("[data-dock-panel]")?.textContent ?? "", /QA Bot/);
    assert.match(bots.querySelector("[data-dock-panel]")?.textContent ?? "", /Nuevo Danil Bot/);
    bots.querySelector('button[aria-expanded="true"]')?.click();
    await sleep(50);

    // 5. Proyectos section + New/Edit Project modal (icon/color/upload, searchable folders, NO bots) + Project chat.
    assert.ok(projects.querySelector("[data-sidebar-projects-empty]"));
    projects.querySelector("[data-new-workspace-project]")?.click();
    await sleep(80);
    const modal = doc.querySelector("[data-new-workspace-project-dialog]");
    assert.ok(modal, "New Project modal opens");
    assert.ok(modal.querySelector("[data-project-icon-picker]"), "shows Lucide icon picker");
    assert.ok(modal.querySelector("[data-project-color-picker]"), "shows curated color palette");
    assert.ok(modal.querySelector("[data-project-upload-image]"), "shows image upload button");
    assert.equal(modal.textContent?.includes("Danil Bots"), false, "no Danil Bots picker in New Project dialog");

    // Searchable folder filter narrows list cleanly before selection.
    const folderSearch = modal.querySelector("[data-project-folder-search]");
    assert.ok(folderSearch, "folder search input renders above checklist");
    folderSearch.value = "Front";
    folderSearch.dispatchEvent(new app.w.Event("input", { bubbles: true }));
    await sleep(30);
    assert.equal(modal.querySelectorAll('[role="checkbox"]').length, 1, "folder search filters to Frontend");
    modal.querySelector('[data-project-folder-option="p1"]')?.click();
    modal.querySelector('[data-project-icon="rocket"]')?.click();
    modal.querySelector('[data-project-color="#10B981"]')?.click();
    const nameInput = modal.querySelector("[data-project-name-input]");
    nameInput.value = "Core Platform";
    nameInput.dispatchEvent(new app.w.Event("input", { bubbles: true }));
    await sleep(30);
    modal.querySelector('button[type="submit"]')?.click();
    await sleep(100);
    assert.match(projects.textContent ?? "", /Core Platform/, "created workspace project renders in Proyectos");
    const railBadge = projects.querySelector("[data-project-badge]");
    assert.equal(railBadge?.getAttribute("data-project-icon-id"), "rocket");
    assert.equal(railBadge?.getAttribute("data-project-color-hex"), "#10B981");

    // Opening a Project opens the real Task chat: keeps Subtasks + Search lupa + Machine selector, hides Folder/Branch pickers.
    const projectStrip = doc.querySelector("[data-project-context-strip]");
    assert.ok(projectStrip, "Project chat renders Project context strip");
    assert.match(projectStrip.querySelector("[data-project-chat-title]")?.textContent ?? "", /Core Platform/);
    assert.ok(projectStrip.querySelector('[data-project-folder-pill="p1"]'), "shows attached folder pill");
    assert.equal(doc.querySelector("[data-project-picker]"), null, "hides Folder & Base Branch selector inside Project chat");
    assert.ok(doc.querySelector("[data-project-machine-picker]"), "keeps Machine selector slot inside Project chat");
    assert.ok(doc.querySelector("[data-task-toolbar]"), "keeps top-right Subtasks + Search lupa toolbar intact");

    // Quick Edit project updates name/icon live.
    projectStrip.querySelector("[data-edit-workspace-project]")?.click();
    await sleep(80);
    const editModal = doc.querySelector("[data-new-workspace-project-dialog]");
    assert.ok(editModal, "Edit Project modal opens from Project chat header");
    const editName = editModal.querySelector("[data-project-name-input]");
    editName.value = "Core Platform v2";
    editName.dispatchEvent(new app.w.Event("input", { bubbles: true }));
    editModal.querySelector('[data-project-icon="sparkles"]')?.click();
    await sleep(30);
    editModal.querySelector('button[type="submit"]')?.click();
    await sleep(100);
    assert.match(projects.textContent ?? "", /Core Platform v2/, "edited name updates in rail");
    assert.equal(projects.querySelector("[data-project-badge]")?.getAttribute("data-project-icon-id"), "sparkles");

    // 6. Tareas header + '+' Add Popover menu (Desktop includes local folder option).
    assert.ok(tasks.querySelector("[data-sidebar-tasks-header] [data-sidebar-filter]"));
    const addBtn = tasks.querySelector("[data-sidebar-tasks-header] [data-tasks-add]");
    assert.ok(addBtn);
    addBtn.click();
    await sleep(80);
    const menu = doc.querySelector('[data-tasks-add-menu][role="menu"]');
    assert.ok(menu, "Tareas '+' menu opens in a Kobalte Popover");
    assert.match(menu.querySelector("[data-add-menu-chat]")?.textContent ?? "", /Chat/);
    assert.match(menu.querySelector("[data-add-menu-chat]")?.textContent ?? "", /Sin carpeta/);
    assert.ok(menu.querySelector('[data-add-menu-folder-id="p1"]'), "Start session in lists added repos");
    assert.match(menu.querySelector('[data-add-menu-folder-id="p1"]')?.textContent ?? "", /dev/);
    assert.ok(menu.querySelector("[data-add-menu-github]"));
    assert.ok(menu.querySelector("[data-add-menu-url]"));
    assert.ok(menu.querySelector("[data-add-menu-folder]"), "Desktop shows local folder option");
    assert.ok(menu.querySelector("[data-add-menu-empty]"));

    // Wire AddWorkdir initialMode: 'empty' opens AddWorkdir directly in empty folder form.
    menu.querySelector("[data-add-menu-empty]")?.click();
    await sleep(120);
    assert.match(doc.querySelector('[role="dialog"]')?.textContent ?? "", /Nombre del proyecto/);
    doc.activeElement?.dispatchEvent(new app.w.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await sleep(80);

    // 7. ⌘T / Ctrl+T keyboard shortcut still works.
    let newTaskEvents = 0;
    app.w.addEventListener("harness:tarea-nueva", () => { newTaskEvents++; });
    app.w.dispatchEvent(new app.w.KeyboardEvent("keydown", { key: "t", code: "KeyT", metaKey: true, bubbles: true }));
    await sleep(80);
    assert.equal(newTaskEvents, 1, "⌘T newTask shortcut stays active");

    // 8. The Nueva tarea button opens the blank draft.
    inbox.click();
    await sleep(60);
    newTask.click();
    await sleep(80);
    assert.equal(doc.querySelector('[data-active-view="plugin"]'), null, "Nueva tarea leaves the Inbox view");
    assert.ok(doc.querySelector('[data-active-view="draft"]'), "Nueva tarea shows the blank draft");

    // 9. «Personalizar barra lateral» lists Inbox, Danil Bots, Proyectos, Tareas; toggles visibility, reorders, and resets cleanly.
    personalizeBtn.click();
    await sleep(80);
    const organizer = doc.querySelector("[data-rail-organizer]");
    assert.ok(organizer, "Personalizar barra lateral popover opens");
    assert.match(organizer.textContent ?? "", /Personalizar barra lateral/);
    assert.doesNotMatch(organizer.textContent ?? "", /Mensajería/, "no duplicate Mensajería in organizer");
    assert.deepEqual(
      [...organizer.querySelectorAll("[data-rail-organizer-item]")].map((el) => el.getAttribute("data-rail-organizer-item")),
      ["inbox", "agents", "projects", "tasks"],
    );
    organizer.querySelector('[data-rail-organizer-toggle="projects"]')?.click();
    await sleep(60);
    assert.equal(doc.querySelector("[data-sidebar-projects]"), null, "hiding Proyectos removes it from the rail");
    organizer.querySelector('[data-rail-organizer-up="agents"]')?.click();
    await sleep(60);
    const sectionOrder = [...doc.querySelectorAll("[data-rail-section]")].map((el) => el.getAttribute("data-rail-section"));
    assert.deepEqual(sectionOrder, ["agents", "inbox", "tasks"], "reordering updates the rail order");
    organizer.querySelector("[data-rail-organizer-reset]")?.click();
    await sleep(60);
    assert.deepEqual(
      [...doc.querySelectorAll("[data-rail-section]")].map((el) => el.getAttribute("data-rail-section")),
      ["inbox", "agents", "projects", "tasks"],
      "Reset restores default rail order and visibility",
    );
    personalizeBtn.click();
    await sleep(50);

    assert.deepEqual(app.failures, []);
  } finally {
    app.w.close();
  }
});

test("collapsed rail stays persistent at 48px and opens Kobalte Portal flyouts for Danil Bots, Proyectos, and Tareas", async () => {
  const app = await boot("listo", "rail-collapsed-flyouts", RAIL_RESPONSES);
  try {
    await sleep(250);
    const doc = app.w.document;

    doc.querySelector('[data-sidebar-header] button[aria-label="Ocultar el historial"]')?.click();
    await sleep(100);

    const sideColumn = doc.querySelector('[data-side-column="left"]');
    assert.equal(sideColumn?.style.width, "48px", "collapsed left rail stays persistent at 48px");
    assert.ok(doc.querySelector("[data-collapsed-rail]"));
    assert.ok(doc.querySelector("[data-collapsed-rail] [data-sidebar-inbox] [data-inbox-dot]"), "collapsed Inbox shows 6px primary unread dot");

    // Nueva tarea: a 34x34 SquarePen trigger (with its Tooltip), above Inbox.
    const collapsedNew = doc.querySelector("[data-collapsed-rail] [data-sidebar-new-task]");
    assert.ok(collapsedNew, "collapsed rail keeps a Nueva tarea trigger");
    assert.ok(collapsedNew.className.includes("size-[34px]"), "Nueva tarea trigger is 34x34");
    assert.equal(collapsedNew.getAttribute("aria-label"), "Nueva tarea");
    assert.ok(collapsedNew.getAttribute("aria-keyshortcuts"));
    assert.ok(collapsedNew.querySelector("svg"));
    assert.equal(doc.querySelectorAll("[data-collapsed-rail] [data-sidebar-inbox]").length, 1, "collapsed rail has one Inbox trigger");
    assert.equal(doc.querySelectorAll("[data-collapsed-rail] button").length, [...doc.querySelectorAll("[data-collapsed-rail] button")].filter((b) => !/Mensajería/.test(b.getAttribute("aria-label") ?? "")).length, "no Mensajería trigger");
    const collapsedInbox = doc.querySelector("[data-collapsed-rail] [data-sidebar-inbox]");
    assert.ok(collapsedNew.compareDocumentPosition(collapsedInbox) & app.w.Node.DOCUMENT_POSITION_FOLLOWING, "Nueva tarea sits above Inbox");

    // Danil Bots flyout (w-[248px]).
    doc.querySelector("[data-sidebar-bots-trigger]")?.click();
    await sleep(100);
    const botsFlyout = doc.querySelector("[data-bots-flyout]");
    assert.ok(botsFlyout, "Danil Bots flyout opens in Portal");
    assert.ok(botsFlyout.className.includes("w-[248px]"));
    assert.match(botsFlyout.textContent ?? "", /QA Bot/);
    assert.ok(botsFlyout.querySelector("[data-flyout-new-bot]"));
    doc.querySelector("[data-sidebar-bots-trigger]")?.click();
    await sleep(60);

    // Proyectos flyout (w-[256px]).
    doc.querySelector("[data-sidebar-projects-trigger]")?.click();
    await sleep(100);
    const projectsFlyout = doc.querySelector("[data-projects-flyout]");
    assert.ok(projectsFlyout, "Proyectos flyout opens in Portal");
    assert.ok(projectsFlyout.className.includes("w-[256px]"));
    assert.ok(projectsFlyout.querySelector("[data-flyout-new-project]"));
    doc.querySelector("[data-sidebar-projects-trigger]")?.click();
    await sleep(60);

    // Tareas flyout (w-[288px]) with sticky header ('Tareas' + Filter + '+' Add) and task list.
    doc.querySelector("[data-sidebar-tasks-trigger]")?.click();
    await sleep(100);
    const tasksFlyout = doc.querySelector("[data-tasks-flyout]");
    assert.ok(tasksFlyout, "Tareas flyout opens in Portal");
    assert.ok(tasksFlyout.className.includes("w-[288px]"));
    assert.ok(tasksFlyout.querySelector("[data-tasks-flyout-header] [data-sidebar-filter]"));
    assert.ok(tasksFlyout.querySelector("[data-tasks-flyout-header] [data-tasks-add]"));
    assert.ok(tasksFlyout.querySelector('[data-sesion="s1"]'), "Tareas flyout lists tasks");

    assert.deepEqual(app.failures, []);
  } finally {
    app.w.close();
  }
});

test("macOS preserves traffic-light padding and Windows places WindowControls at far right of main view header", async () => {
  const macApp = await boot("listo", "rail-macos-frame", RAIL_RESPONSES, MAC_UA);
  try {
    await sleep(200);
    const doc = macApp.w.document;
    assert.ok(doc.querySelector("[data-workspace-column] [data-traffic-light-pad]"));
    assert.ok(doc.querySelector("[data-sidebar-header]")?.classList.contains("pl-[38px]"));
    doc.querySelector('button[aria-label="Ocultar el historial"]')?.click();
    await sleep(80);
    assert.ok(doc.querySelector("[data-collapsed-rail] [data-traffic-light-pad]"));
    assert.deepEqual(macApp.failures, []);
  } finally {
    macApp.w.close();
  }

  const winApp = await boot("listo", "rail-win-controls", TASK_AFTER_QUEUE, WIN_UA);
  try {
    await sleep(200);
    const doc = winApp.w.document;
    assert.equal(doc.querySelector("[data-traffic-light-pad]"), null);
    const controls = doc.querySelectorAll('[data-main-header-controls] button[aria-label="Minimizar"]');
    assert.equal(controls.length, 1, "Windows WindowControls render once in main view header");
    assert.deepEqual(winApp.failures, []);
  } finally {
    winApp.w.close();
  }
});

test("Web omits 'Add local folder or repository' from the Tareas '+' menu", async (t) => {
  const f = fleet({
    m1: {
      state: "online",
      table: {
        ...engine,
        list_workspaces: { workspaces: [{ id: "11", name: "Web Space", context_root: null }], active: "11" },
        workspaces_startup: { workspaces: [{ id: "11", name: "Web Space", context_root: null }], active: "11" },
      },
    },
  });
  const fetcher = async (input) => {
    const url = new URL(String(input));
    if (url.origin === "http://localhost" && url.pathname.includes("/assets/")) return new Response("");
    if (url.pathname === "/v1/capabilities") return Response.json({ contract: "mvp-v1", items: ["machines", "machines.start", "machines.session", "workspaces"].map((name) => ({ name, version: 1, status: "available" })) });
    if (url.pathname === "/v1/identity/me") return Response.json({ id: "user_A", name: "Operator", workspace: "11", organizations: [] });
    if (url.pathname === "/v1/workspaces") return Response.json({ items: [{ id: "11", org: "org_A", name: "Web Space", role: "owner" }], next_cursor: null });
    if (url.pathname === "/v1/identity/csrf") return Response.json({ csrf_token: "bound" });
    if (url.pathname === "/v1/machines") return Response.json({ items: [{ machine_id: "m1", name: "m1", state: "running", connection: "connected" }] });
    if (/^\/v1\/machines\/([^/]+)\/tickets$/.test(url.pathname)) {
      return Response.json({ ticket: "one-use", url: "wss://connect.danil.ai/v1/machines/m1/session", expires_at: "2099-01-01T00:00:00Z" });
    }
    return new Response(null, { status: 404 });
  };
  fetcher.__jsdomApp = true;
  globalThis.fetch = fetcher;
  const app = await mountWeb("listo", "rail-web-add-menu", {}, undefined, {}, {
    web: true,
    beforeImport(w) {
      w.WebSocket = globalThis.WebSocket = class {
        constructor(url, protocols) {
          return new f.Socket(url.replace("/v1/machines/", "/v1/computers/"), protocols);
        }
      };
    },
  });
  t.after(() => {
    app.w.dispatchEvent(new app.w.Event("pagehide"));
    app.w.close();
  });
  const doc = app.w.document;
  assert.ok(await until(() => doc.querySelector("[data-tasks-add]")), "Web mounts Tareas '+' button");
  doc.querySelector("[data-tasks-add]")?.click();
  await sleep(100);
  const menu = doc.querySelector('[data-tasks-add-menu][role="menu"]');
  assert.ok(menu, "Web opens Tareas '+' menu");
  assert.ok(menu.querySelector("[data-add-menu-chat]"));
  assert.ok(menu.querySelector("[data-add-menu-github]"));
  assert.ok(menu.querySelector("[data-add-menu-url]"));
  assert.ok(menu.querySelector("[data-add-menu-empty]"));
  assert.equal(menu.querySelector("[data-add-menu-folder]"), null, "Web omits local folder option when !capabilities().nativeWindow");
  assert.deepEqual(app.failures, []);
});
