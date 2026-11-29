import assert from "node:assert/strict";
import test from "node:test";
import { HOME, open, openTask, row, until } from "../helpers/desktop-account.mjs";

test("subtask split panel renders side-by-side live thread with two aligned composers and independent drafts", async () => {
  const parent = { ...row("parent", "Tarea principal"), turns: 1, has_delegates: true };
  const child = { ...row("sub-1", "Aclarar repositorio en danil-labs"), turns: 1, parent: "parent", launched_by: "parent" };
  const sent = [];
  const fixture = await open("subtask-split-panel", {
    computers: [HOME],
    extra: {
      project_base_branches: [],
      list_live_sessions: () => [parent, child],
      list_delegated_sessions: () => [child],
      load_session: ({ id }) => id === "sub-1"
        ? { id: "sub-1", provider: "codex", sources: [], model: "gpt-5.6", turns: [
          { role: "user", id: "u-sub", text: "como que no esta en mi cuenta?" },
          { role: "agent", id: "a-sub", text: "El repo vive en danil-labs." },
        ] }
        : { id: "parent", provider: "codex", sources: [], model: "gpt-5.6", turns: [
          { role: "user", id: "u-main", text: "si dale, descargala aqui" },
          { role: "agent", id: "a-main", text: "Ya quede ubicado." },
        ] },
      send_message: (args) => {
        sent.push(args);
        return { id: args.session, turn_id: "t-next" };
      },
    },
  });
  try {
    const { app, doc } = fixture;
    // Crear proyectos sigue disponible en su sección, sin duplicarse junto a Nueva tarea.
    assert.ok(await until(() => doc.querySelector('[data-rail-section="projects"]')));
    assert.equal(doc.querySelector('[data-add-project]'), null);
    assert.ok(doc.querySelector('[data-rail-section="projects"] button[aria-label="Añadir un proyecto"]'));

    // 2. Open parent task and verify fixed Danil top bar (location + floating toolbar buttons)
    assert.ok(await until(() => doc.querySelector('[data-sesion="parent"]')));
    await openTask(app, "parent");
    assert.ok(await until(() => doc.querySelector('[data-task-bar]')));
    const taskBar = doc.querySelector('[data-task-bar]');
    assert.ok(taskBar.className.includes("h-[38px]"), "la barra superior conserva 38 px");
    assert.ok(taskBar.querySelector('[data-task-location]'), "TaskLocation vive dentro de data-task-bar");
    assert.ok(await until(() => doc.querySelector('[data-delegated-trigger="toolbar"]')));
    const delegatedBtn = doc.querySelector('[data-delegated-trigger="toolbar"]');
    assert.ok(delegatedBtn, "los botones superiores siguen fijos en su barra original");

    // 3. Open Subtasks panel -> own compact auto-height panel pushing the main chat with smooth animation (NO full-height files shell, NO overlay)
    delegatedBtn.click();
    assert.ok(await until(() => doc.querySelector('[data-task-dock="subtasks"]')));
    const subtasksPanel = doc.querySelector('[data-task-dock="subtasks"]');
    assert.equal(subtasksPanel.getAttribute("data-task-layout"), "panel-split", "el botón de rama abre un panel acoplado junto al chat");
    assert.equal(subtasksPanel.hasAttribute("data-task-files"), false, "subtareas usa su propio componente compacto, no el de archivos");
    assert.ok(subtasksPanel.className.includes("self-start") && subtasksPanel.className.includes("rounded-lg") && !subtasksPanel.className.includes("h-full"),
      "subtareas conserva su tarjeta compacta sin ocupar toda la altura");
    assert.equal(doc.querySelector('[data-task-popover]'), null, "ya no hay popovers flotando sobre el contenido");
    assert.ok(doc.querySelector('[data-task-side-drawer]')?.className.includes("transition-[width,opacity,transform]"), "el drawer anima su apertura de forma fluida");
    assert.ok(doc.querySelector('[data-panel-spacer]')?.className.includes("transition-[width]"), "el espaciador anima el desplazamiento del chat");

    // 4. Switch to "Todas" and click the subtask -> switches dock smoothly to subtask live thread beside main chat
    assert.ok(await until(() => [...subtasksPanel.querySelectorAll("button")].find((b) => b.textContent === "Todas")));
    [...subtasksPanel.querySelectorAll("button")].find((b) => b.textContent === "Todas").click();
    assert.ok(await until(() => subtasksPanel.querySelector('[data-delegated-list] [data-sesion="sub-1"]')));
    subtasksPanel.querySelector('[data-delegated-list] [data-sesion="sub-1"]').click();

    assert.ok(await until(() => doc.querySelector('[data-subtask-thread="sub-1"]')));
    const splitThread = doc.querySelector('[data-subtask-thread="sub-1"]');
    const subtaskFrame = doc.querySelector('[data-task-dock="subtask"]');
    assert.equal(subtaskFrame?.getAttribute("data-task-layout"), "subtask-split", "al picar una subtarea se divide en dos columnas");
    assert.equal(subtaskFrame?.hasAttribute("data-task-files"), false, "el chat de subtarea usa su propio marco vertical, no el de archivos");
    assert.ok(subtaskFrame?.className.includes("border-l") && subtaskFrame?.className.includes("h-full"), "línea vertical de altura completa separa ambas conversaciones");
    assert.ok(doc.querySelector('[role="separator"][aria-label="Ancho del panel de archivos"]'), "hay separador deslizable entre chat principal y subhilo");
    assert.equal(splitThread.querySelector('[data-subtask-title]')?.textContent, "Aclarar repositorio en danil-labs", "el subhilo muestra el título de la subtarea");
    assert.equal(splitThread.querySelector('[data-subtask-overview]'), null, "no tiene botón de regresar a subtareas");
    assert.equal(splitThread.querySelector('[data-subtask-expand]'), null, "el subhilo no tiene botón de pantalla completa");
    assert.ok(await until(() => splitThread.textContent.includes("El repo vive en danil-labs.")), "el hilo de la subtarea carga su conversación");
    assert.ok(doc.body.textContent.includes("Ya quede ubicado."), "el hilo principal sigue visible al lado");

    // 5. Two independent live composers mounted at the same time
    const composers = [...doc.querySelectorAll("textarea")].filter((el) => !el.closest(".hidden"));
    assert.equal(composers.length, 2, "hay exactamente dos composers vivos lado a lado");
    const subTextarea = splitThread.querySelector("textarea");
    const mainTextarea = composers.find((el) => el !== subTextarea);
    assert.ok(mainTextarea && subTextarea, "chat principal y subtarea tienen composers propios");
    assert.equal(subTextarea.style.height, "", "el composer de la subtarea vacía no congela una altura extra al animar la apertura");
    assert.equal(mainTextarea.style.height, "", "el composer principal vacío conserva su altura base");

    // Typing in each composer does not affect the other
    mainTextarea.value = "mensaje principal";
    mainTextarea.dispatchEvent(new app.w.Event("input", { bubbles: true }));
    subTextarea.value = "mensaje para subtarea";
    subTextarea.dispatchEvent(new app.w.Event("input", { bubbles: true }));
    assert.equal(mainTextarea.value, "mensaje principal");
    assert.equal(subTextarea.value, "mensaje para subtarea");

    // Sending from subtask composer targets session "sub-1", leaving main composer untouched
    subTextarea.closest("form").dispatchEvent(new app.w.Event("submit", { bubbles: true, cancelable: true }));
    assert.ok(await until(() => sent.some((call) => call.session === "sub-1" && (call.prompt === "mensaje para subtarea" || call.text === "mensaje para subtarea"))),
      `enviar desde el composer derecho manda directamente a la subtarea (enviados=${JSON.stringify(sent)})`);
    assert.equal(mainTextarea.value, "mensaje principal", "el borrador principal no se toca al enviar en la subtarea");

    // 6. Opening Files replaces the subtask thread (mutually exclusive) side-by-side with floating card style & resize handle
    const filesBtn = doc.querySelector('button[aria-label="Archivos de la tarea"]');
    filesBtn.click();
    assert.ok(await until(() => {
      const files = doc.querySelector('[data-task-files]');
      return files && !files.classList.contains("hidden") && files.getAttribute("data-task-layout") === "files-split";
    }), "archivos aparece en su propio componente junto al chat principal separado por el tirador");
    const filesCard = doc.querySelector('[data-task-files]');
    const filesHandle = doc.querySelector('[role="separator"][aria-label="Ancho del panel de archivos"]');
    assert.ok(filesCard?.className.includes("rounded-lg"), "archivos conserva estilo de tarjeta flotante");
    assert.ok(filesHandle, "archivos tiene separador deslizable junto al chat");
    assert.equal(filesHandle.children.length, 0, "el separador no pinta una barra externa sobresaliendo de la caja");
    assert.ok(filesHandle.className.includes("mt-[10px]") && filesHandle.className.includes("mb-3"),
      "el área deslizable se alinea con la altura de la caja flotante");
    assert.equal(filesCard?.getAttribute("data-resize-cue"), null, "en reposo el borde no se ilumina");
    filesHandle.dispatchEvent(new app.w.Event("pointerenter", { bubbles: false }));
    assert.equal(filesCard?.getAttribute("data-resize-cue"), "hover", "al pasar el cursor se ilumina el propio borde de la caja");
    assert.ok(filesCard?.className.includes("border-l-neutral-950/30"), "hover aplica iluminación sutil en el borde izquierdo");
    filesHandle.dispatchEvent(new app.w.Event("pointerdown", { bubbles: true, cancelable: true }));
    assert.equal(filesCard?.getAttribute("data-resize-cue"), "dragging", "al arrastrar el borde sube ligeramente de tono");
    assert.ok(filesCard?.className.includes("border-l-neutral-950/45"), "arrastre aplica borde izquierdo activo");
    filesHandle.dispatchEvent(new app.w.Event("pointercancel", { bubbles: true }));
    assert.equal(filesCard?.getAttribute("data-resize-cue"), null, "al soltar o cancelar el borde vuelve al reposo");
    assert.equal(doc.querySelector('[data-subtask-thread="sub-1"]'), null, "archivos y subhilo nunca aparecen al mismo tiempo");

    // 7. Search docks side-by-side in its own compact auto-height card pushing the main chat (NO full-height files shell, NO overlay)
    const searchBtn = doc.querySelector('button[aria-label="Buscar en esta tarea"]');
    searchBtn.click();
    assert.ok(await until(() => doc.querySelector('[data-task-dock="search"]')), "el buscador abre acoplado empujando el chat");
    const searchPanel = doc.querySelector('[data-task-dock="search"]');
    assert.equal(searchPanel?.getAttribute("data-task-layout"), "panel-split", "el buscador recorre el chat principal");
    assert.equal(searchPanel?.hasAttribute("data-task-files"), false, "el buscador usa su propio componente compacto, no el de archivos");
    assert.ok(searchPanel?.className.includes("self-start") && searchPanel?.className.includes("rounded-lg") && !searchPanel?.className.includes("h-full"),
      "el buscador conserva su tarjeta compacta sin ocupar toda la altura");
    assert.equal(doc.querySelector('[data-task-popover]'), null, "el buscador ya no flota sobre el chat");

    // 8. Clicking the branch button again opens the subtasks panel; picking sub-1 reopens it and close button animates it closed
    delegatedBtn.click();
    assert.ok(await until(() => doc.querySelector('[data-task-dock="subtasks"]')));
    const panel2 = doc.querySelector('[data-task-dock="subtasks"]');
    assert.ok(await until(() => [...panel2.querySelectorAll("button")].find((b) => b.textContent === "Todas")));
    [...panel2.querySelectorAll("button")].find((b) => b.textContent === "Todas").click();
    assert.ok(await until(() => panel2.querySelector('[data-delegated-list] [data-sesion="sub-1"]')));
    panel2.querySelector('[data-delegated-list] [data-sesion="sub-1"]').click();
    assert.ok(await until(() => doc.querySelector('[data-subtask-thread="sub-1"]')));
    doc.querySelector('[data-subtask-close]').click();
    assert.ok(await until(() => doc.querySelector('[data-task-side-drawer]')?.getAttribute("data-open") === "false"), "cerrar el subhilo inicia la animación de cierre de inmediato");
    assert.ok(await until(() => !doc.querySelector('[data-subtask-thread="sub-1"]')), "tras la transición se desmonta el subhilo");

    assert.deepEqual(app.failures, []);
  } finally {
    fixture.app.w.close();
  }
});
