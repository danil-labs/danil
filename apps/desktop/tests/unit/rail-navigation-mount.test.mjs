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

test("expanded left rail removes TitleBar, keeps exact hierarchy, and wires scrollable Nueva tarea, Inbox, collapsible Danil Agents, Proyectos cards, and Tareas '+' menu", async () => {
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
    assert.equal(doc.querySelector('[data-sidebar-header] button[aria-label="Ocultar el historial"]'), null, "collapse toggle is no longer inside sidebar header");
    assert.ok(doc.querySelector('[data-workspace-column] [data-sidebar-toggle][aria-label="Ocultar el historial"]'), "collapse toggle lives fixed at top of WorkspaceColumn");
    assert.ok(doc.querySelector("[data-workspace-column] [data-sidebar-toggle-wrap]"));
    assert.equal(doc.querySelector("[data-github-star]"), null, "no GitHub star invitation anywhere in the rail");
    assert.equal(doc.querySelector('[data-app-tools] button[aria-label^="Puertos"]'), null, "Ports button is removed from the utility strip");

    // «Nueva tarea» lives inside the shared scroll viewport, neutral (no color accent), with its ⌘T shortcut.
    const newTask = doc.querySelector("[data-sidebar-new-task]");
    assert.ok(newTask, "Nueva tarea button sits inside the scrollable rail");
    assert.match(newTask.textContent ?? "", /Nueva tarea/);
    assert.ok(newTask.className.includes("bg-surface-muted"), "Nueva tarea keeps the neutral surface");
    assert.equal(newTask.className.includes("bg-neutral-950") || newTask.className.includes("bg-primary"), false, "Nueva tarea has no color accent");
    assert.ok(newTask.getAttribute("aria-keyshortcuts"), "Nueva tarea announces its shortcut");
    assert.ok(newTask.querySelector("svg"), "Nueva tarea keeps its SquarePen icon");

    // 2. Exact left rail hierarchy inside one shared scroll viewport: Nueva tarea -> Inbox -> Danil Agents -> Proyectos -> Tareas.
    const header = doc.querySelector("[data-sidebar-header]");
    const inbox = doc.querySelector("[data-sidebar-inbox]");
    const bots = doc.querySelector("[data-sidebar-bots]");
    const projects = doc.querySelector("[data-sidebar-projects]");
    const tasks = doc.querySelector("[data-sidebar-tasks-section]");
    assert.ok(header && inbox && bots && projects && tasks, "all left rail sections mount");
    const FOLLOWS = app.w.Node.DOCUMENT_POSITION_FOLLOWING;
    assert.ok(header.compareDocumentPosition(newTask) & FOLLOWS, "Nueva tarea follows top utility row");
    assert.ok(newTask.compareDocumentPosition(inbox) & FOLLOWS, "Inbox follows Nueva tarea");
    assert.ok(inbox.compareDocumentPosition(bots) & FOLLOWS, "Danil Agents follows Inbox");
    assert.ok(bots.compareDocumentPosition(projects) & FOLLOWS, "Proyectos follows Danil Agents");
    assert.ok(projects.compareDocumentPosition(tasks) & FOLLOWS, "Tareas follows Proyectos");

    const scrollContainers = doc.querySelectorAll("[data-arrastre-scroll]");
    assert.equal(scrollContainers.length, 1, "single shared sidebar scroll container");
    assert.ok(
      scrollContainers[0].contains(newTask) &&
        scrollContainers[0].contains(inbox) &&
        scrollContainers[0].contains(bots) &&
        scrollContainers[0].contains(projects) &&
        scrollContainers[0].contains(tasks),
      "Nueva tarea, Inbox, Danil Agents, Proyectos, and Tareas share one scroll viewport",
    );

    // 3. One Inbox: its copy and unread pill; it opens the messaging plugin (there is no separate Mensajería item).
    assert.match(inbox.textContent ?? "", /Inbox/);
    assert.equal(doc.querySelectorAll("[data-sidebar-inbox]").length, 1, "a single Inbox item");
    assert.doesNotMatch(doc.querySelector("aside")?.textContent ?? "", /Mensajería/, "no separate Mensajería item");
    assert.equal(inbox.querySelector("[data-inbox-unread]")?.textContent?.trim(), "1");
    inbox.click();
    await sleep(80);
    assert.ok(doc.querySelector('[data-active-view="plugin"] [data-plugin-frame="messaging"]'), "clicking Inbox opens the messaging view");
    assert.equal(inbox.getAttribute("aria-current"), "page", "Inbox is marked as the current view");

    // 4. Danil Bots defaults collapsed with overlapping pills next to '+', and toggles open into vertical agent cards.
    assert.match(bots.querySelector("[data-dock-header]")?.textContent ?? "", /Danil Bots/);
    assert.equal(bots.getAttribute("data-collapsed"), "true", "Danil Agents starts collapsed like before");
    assert.ok(bots.querySelector("[data-new-danil-bot]"));
    const strip = bots.querySelector("[data-dock-header] [data-agent-collapsed-strip]");
    assert.ok(strip, "collapsed Danil Agents renders compact avatar strip beside '+'");
    assert.equal(strip.querySelectorAll("[data-dock-agent-pill]").length, 2, "collapsed strip renders workspace agent pills");
    bots.querySelector('[data-rail-section-toggle="agents"]')?.click();
    await sleep(80);
    assert.ok(bots.querySelector("[data-dock-list]"), "expanding Danil Agents renders vertical card list");
    assert.equal(bots.querySelectorAll('[data-sidebar-card="agent"]').length, 2);
    assert.equal(bots.querySelectorAll("[data-dock-agent]").length, 2);
    bots.querySelector('[data-rail-section-toggle="agents"]')?.click();
    await sleep(60);
    assert.ok(bots.querySelector("[data-agent-collapsed-strip]"), "re-collapsing Danil Agents restores avatar pills");

    // 5. Proyectos starts collapsed below Danil Agents, expands with empty state until a WorkspaceProject is created, then renders a minimalist single-line row (bare colored icon, no SidebarCard box, no subtitle, no row '+') with a 3-dots menu ('Configuración' & 'Archivar').
    assert.equal(projects.getAttribute("data-collapsed"), "true", "Proyectos starts collapsed");
    projects.querySelector('[data-rail-section-toggle="projects"]')?.click();
    await sleep(80);
    assert.ok(projects.querySelector("[data-sidebar-projects-empty]"), "empty Proyectos shows placeholder when no workspace project exists");
    assert.equal(projects.querySelector('[data-sidebar-project="p1"]'), null, "workspace folders are not rendered as Proyectos rows");

    projects.querySelector("[data-new-workspace-project]")?.click();
    await sleep(80);
    const modal = doc.querySelector("[data-new-workspace-project-dialog]");
    assert.ok(modal, "New Project modal opens");
    assert.ok(modal.querySelector("[data-project-icon-picker]"), "shows Lucide icon picker");
    assert.ok(modal.querySelector("[data-project-color-picker]"), "shows curated color palette");
    assert.ok(modal.querySelector("[data-project-upload-image]"), "shows image upload button");
    assert.equal(modal.textContent?.includes("Danil Agents") || modal.textContent?.includes("Danil Bots"), false, "no Danil Agents picker in New Project dialog");

    // Searchable folder filter narrows list cleanly before selection.
    const folderSearch = modal.querySelector("[data-project-folder-search]");
    assert.ok(folderSearch, "folder search input renders above checklist");
    folderSearch.value = "Front";
    folderSearch.dispatchEvent(new app.w.Event("input", { bubbles: true }));
    await sleep(30);
    assert.equal(modal.querySelectorAll('[role="checkbox"]').length, 1, "folder search filters to Frontend");
    modal.querySelector('[data-project-folder-option="p1"]')?.click();
    assert.equal(modal.querySelector("[data-project-folders-count]"), null, "removes 'N seleccionadas' counter badge from New/Edit Project dialog");
    assert.doesNotMatch(modal.textContent ?? "", /seleccionadas?/i, "no selected folder counter text in New/Edit Project dialog");
    modal.querySelector('[data-project-icon="rocket"]')?.click();
    modal.querySelector('[data-project-color="#10B981"]')?.click();
    const nameInput = modal.querySelector("[data-project-name-input]");
    nameInput.value = "Core Platform";
    nameInput.dispatchEvent(new app.w.Event("input", { bubbles: true }));
    await sleep(30);
    modal.querySelector('button[type="submit"]')?.click();
    await sleep(100);
    assert.match(projects.textContent ?? "", /Core Platform/, "created workspace project renders in Proyectos");
    assert.equal(projects.querySelector('[data-sidebar-card="project"]'), null, "project row no longer wraps in SidebarCard box");
    const projectRow = projects.querySelector("[data-workspace-project]");
    assert.ok(projectRow, "created workspace project renders as a minimalist row");
    const createdProjectId = projectRow.getAttribute("data-workspace-project");
    assert.ok(createdProjectId, "project row exposes workspace project id");
    assert.equal(projectRow.getAttribute("data-active"), "true", "newly created project is active");
    assert.equal(projectRow.querySelector("[data-project-badge]"), null, "project row uses bare icon instead of boxed ProjectIconBadge");
    assert.doesNotMatch(projectRow.textContent ?? "", /seleccionada|carpetas/i, "project row omits folder count subtitle");
    const rowButtons = projectRow.querySelectorAll("button");
    assert.equal(rowButtons.length, 2, "project row has only the select row button and the 3-dots menu trigger (no trailing '+')");
    const rowIcon = projectRow.querySelector("[data-project-row-icon]");
    assert.equal(rowIcon?.getAttribute("data-project-icon-id"), "rocket");
    assert.equal(rowIcon?.getAttribute("data-project-color-hex"), "#10B981");

    // Opening a Project opens the real Task chat: shows machine / project in top TaskLocation bar (no ProjectContextStrip), keeps Subtasks + Search lupa + Machine selector, hides Folder/Branch pickers.
    assert.equal(doc.querySelector("[data-project-context-strip]"), null, "removes secondary Project context strip completely");
    assert.equal(doc.querySelector('[data-project-folder-pill="p1"]'), null, "removes attached folder pills bar");
    const taskLocation = doc.querySelector("[data-task-location]");
    assert.ok(taskLocation, "Project chat renders top TaskLocation breadcrumb");
    assert.match(taskLocation.querySelector("[data-project-chat-title]")?.textContent ?? "", /Core Platform/);
    assert.ok(taskLocation.querySelector("[data-task-location-workspace-project]"), "shows active workspace project in top bar");
    assert.ok(taskLocation.querySelector("[data-project-badge]"), "shows ProjectIconBadge in top bar");
    assert.equal(doc.querySelector("[data-project-picker]"), null, "hides Folder & Base Branch selector inside Project chat");
    assert.ok(doc.querySelector("[data-project-machine-picker]"), "keeps Machine selector slot inside Project chat");
    assert.ok(doc.querySelector("[data-task-toolbar]"), "keeps top-right Subtasks + Search lupa toolbar intact");

    // 3-dots menu on the project row opens with 'Configuración' and 'Archivar'; clicking 'Configuración' opens Edit Project dialog pre-filled.
    const menuTrigger = projectRow.querySelector(`[data-project-menu-trigger="${createdProjectId}"]`);
    assert.ok(menuTrigger, "project row exposes 3-dots menu trigger");
    const menuDots = [...menuTrigger.querySelectorAll("circle")];
    assert.equal(menuDots.length, 3, "3-dots trigger renders 3 Lucide dots");
    assert.ok(menuDots.every((c) => c.getAttribute("cx") === "12"), "3-dots trigger uses vertical MoreVertical icon like Tasks/Folders");
    assert.ok(
      menuTrigger.className.includes("task-card-mark") && menuTrigger.className.includes("rounded-[5px]"),
      "3-dots trigger reuses shared rail RowMenuTrigger styling from Tasks",
    );
    assert.equal(menuTrigger.querySelector("svg")?.getAttribute("width"), "14", "rail RowMenuTrigger uses size=14");
    assert.ok(
      projectRow.className.includes("bg-neutral-200") &&
        projectRow.className.includes("hover:bg-neutral-200") &&
        projectRow.className.includes("border-border"),
      "active project row reuses Tasks selected surface styling",
    );
    assert.ok(
      menuTrigger.className.includes("opacity-0") &&
        menuTrigger.className.includes("group-hover:opacity-100") &&
        menuTrigger.className.includes("group-focus-within:opacity-100") &&
        menuTrigger.className.includes("focus-visible:opacity-100"),
      "3-dots trigger uses hover/focus-revealed visibility pattern like Tasks",
    );
    menuTrigger.click();
    await sleep(80);
    const projectMenu = doc.querySelector(`[data-project-menu="${createdProjectId}"][role="menu"]`);
    assert.ok(projectMenu, "clicking 3-dots trigger opens the project popover menu");
    const settingsMenuItem = projectMenu.querySelector(`[data-project-menu-settings="${createdProjectId}"]`);
    const archiveMenuItem = projectMenu.querySelector(`[data-project-menu-archive="${createdProjectId}"]`);
    assert.match(settingsMenuItem?.textContent ?? "", /Configuración/);
    assert.match(archiveMenuItem?.textContent ?? "", /Archivar/);

    settingsMenuItem.click();
    await sleep(80);
    const editModal = doc.querySelector("[data-new-workspace-project-dialog]");
    assert.ok(editModal, "Configuración opens Edit Project dialog");
    const editName = editModal.querySelector("[data-project-name-input]");
    assert.equal(editName?.value, "Core Platform", "Edit Project dialog pre-fills name");
    assert.equal(editModal.querySelector('[data-project-icon="rocket"]')?.getAttribute("aria-pressed"), "true", "Edit Project dialog pre-fills icon");
    assert.equal(editModal.querySelector('[data-project-color="#10B981"]')?.getAttribute("aria-pressed"), "true", "Edit Project dialog pre-fills color");
    assert.equal(editModal.querySelector('[data-project-folder-option="p1"]')?.getAttribute("aria-checked"), "true", "Edit Project dialog pre-fills attached folder");
    editName.value = "Core Platform v2";
    editName.dispatchEvent(new app.w.Event("input", { bubbles: true }));
    editModal.querySelector('[data-project-icon="sparkles"]')?.click();
    await sleep(30);
    editModal.querySelector('button[type="submit"]')?.click();
    await sleep(100);
    assert.match(projects.textContent ?? "", /Core Platform v2/, "edited name updates in rail");
    assert.match(doc.querySelector("[data-task-location] [data-project-chat-title]")?.textContent ?? "", /Core Platform v2/, "edited name updates in top bar");
    assert.equal(projects.querySelector("[data-project-row-icon]")?.getAttribute("data-project-icon-id"), "sparkles");

    // Clicking 'Archivar' in the 3-dots menu removes the project from the rail and cleanly leaves the active project view.
    projects.querySelector(`[data-project-menu-trigger="${createdProjectId}"]`)?.click();
    await sleep(80);
    doc.querySelector(`[data-project-menu-archive="${createdProjectId}"]`)?.click();
    await sleep(100);
    assert.equal(projects.querySelector(`[data-workspace-project="${createdProjectId}"]`), null, "archived project is removed from Proyectos");
    assert.ok(projects.querySelector("[data-sidebar-projects-empty]"), "empty placeholder returns once last project is archived");
    assert.equal(doc.querySelector("[data-task-location-workspace-project]"), null, "archiving the open project leaves its view cleanly");
    assert.ok(doc.querySelector('[data-active-view="draft"]'), "returns cleanly to default draft view");

    // 6. Tareas section toggles collapse/expand and keeps filter + '+' Add Popover menu.
    const tasksToggle = tasks.querySelector('[data-rail-section-toggle="tasks"]');
    assert.ok(tasksToggle, "Tareas section has collapsible toggle");
    tasksToggle.click();
    await sleep(60);
    assert.equal(tasks.getAttribute("data-collapsed"), "true", "Tareas collapses");
    tasksToggle.click();
    await sleep(60);
    assert.equal(tasks.getAttribute("data-collapsed"), null, "Tareas expands back");
    const tasksFilter = tasks.querySelector("[data-sidebar-tasks-header] [data-sidebar-filter]");
    assert.ok(tasksFilter);
    tasksFilter.click();
    await sleep(60);
    const nonDefaultGroup = [...doc.querySelectorAll('[role="menuitemradio"]')].find((el) => el.getAttribute("aria-checked") === "false");
    assert.ok(nonDefaultGroup, "Tareas grouping popover exposes non-default option");
    nonDefaultGroup.click();
    await sleep(40);
    tasksFilter.click();
    await sleep(40);
    assert.equal(tasksFilter.getAttribute("data-filter-active"), null, "Tareas filter trigger has no active badge attribute after selecting non-default grouping");
    assert.equal(tasksFilter.querySelector("span"), null, "Tareas filter trigger has no corner dot badge after selecting non-default grouping");
    assert.equal(tasksFilter.className.split(/\s+/).includes("bg-neutral-200"), false, "Tareas filter trigger has no permanent active highlight at rest");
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

    // 9. «Personalizar barra lateral» lists Inbox, Danil Bots, Proyectos, Tareas; renders drag handles + subtle arrows, supports pointer drag-to-reorder, toggles visibility, reorders, and resets cleanly.
    personalizeBtn.click();
    await sleep(80);
    const organizer = doc.querySelector("[data-rail-organizer]");
    assert.ok(organizer, "Personalizar barra lateral popover opens");
    assert.match(organizer.textContent ?? "", /Personalizar barra lateral/);
    assert.doesNotMatch(organizer.textContent ?? "", /Mensajería/, "no duplicate Mensajería in organizer");
    assert.deepEqual(
      [...organizer.querySelectorAll("[data-rail-organizer-item]")].map((el) => el.getAttribute("data-rail-organizer-item")),
      ["inbox", "inventory", "campaigns", "agents", "projects", "tasks"],
    );
    assert.equal(organizer.querySelectorAll("[data-rail-organizer-handle]").length, 6, "every organizer row renders a 6-dot drag handle");
    // Simulate pointer drag of 'tasks' handle above 'inbox' row.
    const organizerRows = [...organizer.querySelectorAll("[data-rail-organizer-item]")];
    organizerRows.forEach((row, idx) => {
      row.getBoundingClientRect = () => ({ top: idx * 32, bottom: (idx + 1) * 32, left: 0, right: 260, width: 260, height: 32 });
    });
    const tasksHandle = organizer.querySelector('[data-rail-organizer-handle="tasks"]');
    const pointer = (type, y, buttons = 1) => new app.w.PointerEvent(type, {
      bubbles: true,
      button: 0,
      buttons,
      pointerId: 1,
      isPrimary: true,
      clientX: 16,
      clientY: y,
    });
    tasksHandle.dispatchEvent(pointer("pointerdown", 5 * 32 + 16, 1));
    app.w.dispatchEvent(pointer("pointermove", 6, 1));
    await sleep(30);
    assert.equal(organizer.querySelector('[data-rail-organizer-item="tasks"]')?.getAttribute("data-dragging"), "true", "dragged row marks data-dragging");
    assert.equal(organizer.querySelector('[data-rail-organizer-item="inbox"]')?.getAttribute("data-drop-indicator"), "before", "target row shows before drop indicator");
    assert.ok(organizer.querySelector('[data-rail-organizer-item="inbox"] [data-rail-drop-line="before"]'), "renders 2px drop line on target row");
    app.w.dispatchEvent(pointer("pointerup", 6, 0));
    await sleep(60);
    assert.deepEqual(
      [...doc.querySelectorAll("[data-rail-section]")].map((el) => el.getAttribute("data-rail-section")),
      ["tasks", "inbox", "inventory", "campaigns", "agents", "projects"],
      "dropping tasks before inbox reorders the rail immediately",
    );
    organizer.querySelector("[data-rail-organizer-reset]")?.click();
    await sleep(60);
    organizer.querySelector('[data-rail-organizer-toggle="projects"]')?.click();
    await sleep(60);
    assert.equal(doc.querySelector("[data-sidebar-projects]"), null, "hiding Proyectos removes it from the rail");
    organizer.querySelector('[data-rail-organizer-up="agents"]')?.click();
    await sleep(60);
    const sectionOrder = [...doc.querySelectorAll("[data-rail-section]")].map((el) => el.getAttribute("data-rail-section"));
    assert.deepEqual(sectionOrder, ["inbox", "inventory", "agents", "campaigns", "tasks"], "reordering updates the rail order");
    organizer.querySelector("[data-rail-organizer-reset]")?.click();
    await sleep(60);
    assert.deepEqual(
      [...doc.querySelectorAll("[data-rail-section]")].map((el) => el.getAttribute("data-rail-section")),
      ["inbox", "inventory", "campaigns", "agents", "projects", "tasks"],
      "Reset restores default rail order and visibility",
    );
    personalizeBtn.click();
    await sleep(50);

    assert.deepEqual(app.failures, []);
  } finally {
    app.w.close();
  }
});

test("collapsed left rail collapses completely to 0px without shifting workspaces and keeps fixed toggle in WorkspaceColumn", async () => {
  const app = await boot("listo", "rail-collapsed-zero", RAIL_RESPONSES);
  try {
    await sleep(250);
    const doc = app.w.document;

    const toggleWrap = doc.querySelector("[data-workspace-column] [data-sidebar-toggle-wrap]");
    assert.ok(toggleWrap, "fixed toggle wrapper stays mounted when expanded");
    const hideBtn = doc.querySelector('[data-workspace-column] [data-sidebar-toggle]');
    assert.ok(hideBtn && hideBtn.getAttribute("aria-label") === "Ocultar el historial");
    hideBtn.click();
    await sleep(100);

    const sideColumn = doc.querySelector('[data-side-column="left"]');
    assert.equal(sideColumn?.style.width, "0px", "collapsed left rail collapses completely to 0px");
    assert.equal(doc.querySelector("[data-collapsed-rail]"), null, "no second thin collapsed rail mounts");
    assert.equal(doc.querySelector("[data-sidebar-header]"), null, "sidebar content unmounts when collapsed");
    assert.ok(doc.querySelector("[data-workspace-column] [data-sidebar-toggle-wrap]"), "toggle wrapper remains mounted without shifting workspaces");

    const expandBtn = doc.querySelector('[data-workspace-column] [data-sidebar-expand]');
    assert.ok(expandBtn, "WorkspaceColumn keeps the same toggle button as expand when collapsed");
    assert.equal(expandBtn.getAttribute("aria-label"), "Mostrar el historial");

    expandBtn.click();
    await sleep(100);
    assert.notEqual(sideColumn?.style.width, "0px", "clicking expand restores sidebar width");
    assert.equal(doc.querySelector('[data-workspace-column] [data-sidebar-toggle]')?.getAttribute("aria-label"), "Ocultar el historial");
    assert.equal(doc.querySelector('[data-workspace-column] [data-sidebar-expand]'), null);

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
    assert.equal(doc.querySelector("[data-collapsed-rail]"), null);
    assert.ok(doc.querySelector("[data-workspace-column] [data-traffic-light-pad]"));
    assert.ok(doc.querySelector("[data-workspace-column] [data-sidebar-expand]"));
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

test("Web resolves readable workspace name when engine only sends ID and omits 'Add local folder or repository'", async (t) => {
  const f = fleet({
    m1: {
      state: "online",
      table: {
        ...engine,
        list_workspaces: { workspaces: [{ id: "fqgx1w8m", name: "fqgx1w8m", context_root: null }], active: "fqgx1w8m" },
        workspaces_startup: { workspaces: [{ id: "fqgx1w8m", name: "fqgx1w8m", context_root: null }], active: "fqgx1w8m" },
      },
    },
  });
  const fetcher = async (input) => {
    const url = new URL(String(input));
    if (url.origin === "http://localhost" && url.pathname.includes("/assets/")) return new Response("");
    if (url.pathname === "/v1/capabilities") return Response.json({ contract: "mvp-v1", items: ["machines", "machines.start", "machines.session", "workspaces"].map((name) => ({ name, version: 1, status: "available" })) });
    if (url.pathname === "/v1/identity/me") return Response.json({ id: "user_A", name: "Operator", workspace: "fqgx1w8m", organizations: [{ id: "org_A", name: "Danil" }] });
    if (url.pathname === "/v1/workspaces") return Response.json({ items: [{ id: "11", engine_workspace_id: "fqgx1w8m", org: "org_A", name: "Web Space", role: "owner" }], next_cursor: null });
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
  assert.ok(
    await until(() => doc.querySelector("[data-sidebar-header] [data-workspace-name]")?.textContent?.trim() === "Web Space"),
    "sidebar header resolves readable catalog workspace name instead of raw engine id fqgx1w8m",
  );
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

  // Web New Project dialog also shows the Machine selector when >= 1 remote/cloud machine exists,
  // and opening the Project draft keeps MachinePicker visible in the composer.
  doc.querySelector('[data-sidebar-projects] [data-rail-section-toggle="projects"]')?.click();
  await sleep(60);
  doc.querySelector("[data-new-workspace-project]")?.click();
  await sleep(100);
  const webModal = doc.querySelector("[data-new-workspace-project-dialog]");
  assert.ok(webModal, "Web opens New Project dialog");
  const webMachineTrigger = webModal.querySelector("[data-project-machine-field] [data-project-machine-trigger]");
  assert.ok(webMachineTrigger, "Web New Project dialog shows Machine selector");
  assert.match(webMachineTrigger.textContent ?? "", /m1/, "Web Machine selector pre-selects cloud machine m1");
  const webName = webModal.querySelector("[data-project-name-input]");
  webName.value = "Web Cloud Project";
  webName.dispatchEvent(new app.w.Event("input", { bubbles: true }));
  await sleep(30);
  webModal.querySelector('button[type="submit"]')?.click();
  await sleep(120);
  assert.ok(
    await until(() => Boolean(doc.querySelector("[data-project-machine-picker] button"))),
    "Web Project draft keeps MachinePicker visible in the composer",
  );
  assert.deepEqual(app.failures, []);
});

test("NewWorkspaceProjectDialog lets users choose a target machine in Desktop, disables offline local-only folders, and materializes on that chosen machine", async () => {
  const createdOnMachines = [];
  const app = await boot("listo", "project-dialog-machine-picker", {
    ...RAIL_RESPONSES,
    machine_list: [
      { id: "local", label: "Esta máquina", local: true, active: true, on: true, hosts: true, features: ["workspace_projects_v1"] },
      { id: "vm_cloud_1", label: "Cloud VM", local: false, active: false, on: true, hosts: true, materializes: true, features: ["workspace_projects_v1"] },
      { id: "mac_off", label: "Mac Offline", local: false, active: false, on: false, hosts: true, features: ["workspace_projects_v1"] },
    ],
    list_projects: [
      { id: "p1", name: "Frontend", kind: "git", branch: "dev", remote_url: "https://github.com/org/front.git", working_directory: "/lab/front", machines: ["local", "vm_cloud_1"], sources: [] },
      { id: "p_off", name: "Offline Local Only", kind: "folder", working_directory: "/mac/only", machines: ["mac_off"], sources: [] },
    ],
    create_workspace_project: (args, opts) => {
      createdOnMachines.push({ id: args?.id, name: args?.name, machine: opts?.headers?.["x-terminus-machine"] ?? null });
      return { id: args?.id };
    },
  });
  try {
    await sleep(250);
    const doc = app.w.document;
    const projects = doc.querySelector("[data-sidebar-projects]");
    assert.ok(projects, "Proyectos section mounts");
    projects.querySelector('[data-rail-section-toggle="projects"]')?.click();
    await sleep(60);
    projects.querySelector("[data-new-workspace-project]")?.click();
    await sleep(100);

    const modal = doc.querySelector("[data-new-workspace-project-dialog]");
    assert.ok(modal, "New Project dialog opens");
    const machineField = modal.querySelector("[data-project-machine-field]");
    assert.ok(machineField, "Machine selector renders inside New Project dialog");
    const trigger = machineField.querySelector("[data-project-machine-trigger]");
    assert.ok(trigger, "Machine selector trigger mounts");
    assert.match(trigger.textContent ?? "", /Esta máquina|local/i, "defaults to active local machine");

    // Open machine popover and select Cloud VM.
    trigger.click();
    await sleep(80);
    const cloudOpt = doc.querySelector('[data-project-machine-option="vm_cloud_1"]');
    assert.ok(cloudOpt, "Cloud VM appears as selectable machine option");
    cloudOpt.click();
    await sleep(60);
    assert.match(trigger.textContent ?? "", /vm_cloud_1/, "trigger updates to selected Cloud VM");

    // Folder local-only on offline other machine with no remote is disabled; git repo stays enabled.
    const offlineFolder = modal.querySelector('[data-project-folder-option="p_off"]');
    const frontFolder = modal.querySelector('[data-project-folder-option="p1"]');
    assert.equal(offlineFolder?.disabled, true, "offline local-only folder checkbox is disabled for Cloud VM");
    assert.equal(frontFolder?.disabled, false, "git folder remains selectable for Cloud VM");
    frontFolder?.click();

    const nameInput = modal.querySelector("[data-project-name-input]");
    nameInput.value = "Cloud Project";
    nameInput.dispatchEvent(new app.w.Event("input", { bubbles: true }));
    await sleep(30);
    modal.querySelector('button[type="submit"]')?.click();
    await sleep(120);

    assert.equal(createdOnMachines.length, 1, "materializes workspace project immediately on save");
    assert.equal(createdOnMachines[0].name, "Cloud Project");
    assert.equal(createdOnMachines[0].machine, "vm_cloud_1", "materializes on the chosen Cloud VM");

    // Re-opening Edit Project preserves the chosen Cloud VM selection.
    const row = projects.querySelector("[data-workspace-project]");
    const createdId = row?.getAttribute("data-workspace-project");
    assert.ok(createdId);
    projects.querySelector(`[data-project-menu-trigger="${createdId}"]`)?.click();
    await sleep(80);
    doc.querySelector(`[data-project-menu-settings="${createdId}"]`)?.click();
    await sleep(80);
    const editTrigger = doc.querySelector("[data-new-workspace-project-dialog] [data-project-machine-trigger]");
    assert.match(editTrigger?.textContent ?? "", /vm_cloud_1/, "Edit Project pre-selects saved machineId");
    assert.deepEqual(app.failures, []);
  } finally {
    app.w.close();
  }
});
