# @danil/shell

## Qué hace
Orquestador y marco estructural de la aplicación Danil.
Gestiona el arranque lineal con sesión (`Launcher`, `SessionGate`), composición de layout mediante slots, enrutamiento básico y riel vertical de navegación.

## Qué expone
Exporta desde `src/shell/index.ts`:
- Estado de retorno y sesión: `accountReturn`, `sealFirstFreeWorkspace`, `noteFirstLoginSignedIn`.
- Componentes de arranque y diálogo: `Lanzador` (`Launcher`), `MoveWorkspaceDialog`, `SessionGate`, `WindowControls`, `WorkspaceMarks`.
- Arranque de la ventana web en `src/web/`: `window-session.tsx` (`startWindow`, lo carga `apps/desktop/src/web/main.tsx`), `window.tsx` (`mountWindow`: relay, flota, router de máquinas y la app) y `workspace-runtime.ts` (`webMachineCall`). Vivían en `packages/session` y se mudaron aquí porque componen features (B-FR-3).
- Trozos que no llegan en la web (`src/web/chunk-reload.ts`): justo después de un despliegue, el `index.html` nuevo puede pedir un trozo que el borde aún no sirve (2026-11-30: `phrases-*.js` durante cerca de un minuto). La entrada (`apps/desktop/src/web/bootstrap.ts`) instala `watchChunkErrors` antes de pedir su primer trozo, con su propio `import.meta.url` como nombre del despliegue, y escucha `vite:preloadError`, que Vite emite en todo `import()` del bundle.
  - **Mientras arranca**, un trozo que no llegó recarga la página **una vez**. La marca `terminus.web.reloaded-at` de `sessionStorage` guarda la hora y el despliegue (`<ms> <url de la entrada>`).
  - **Cuándo no recarga:** si ese despliegue ya recargó, o si otro despliegue recargó hace menos de 60 s. Entonces muestra el error de la página: «No pudimos cargar la página» con «Reintentar» (`src/web/page-unavailable.ts`, sin otro trozo).
  - **Una carga que declinó no vuelve a recargar sola**, ni con reintentos dentro de la página. Si el trozo perdido es el de la app (`window.tsx`), va a «Reintentar» y no al reintento de la puerta, que lo pediría otra vez. Así ninguna carga recarga más de una vez sin que la persona actúe (revisión de #1390).
  - **Cuando el arranque termina** (la app montada en `window.tsx` o la página de cobro en `main.tsx`), `chunkBootSucceeded` borra la marca, para que el siguiente despliegue se cure igual.
  - **Después del arranque esa página ya no se recarga sola.** Con la app en pantalla, un trozo perdido trae el aviso «Nueva versión de esta página» (`noticeStaleChunk` de `packages/session/src/update-state.ts`). Ese módulo cuenta los `UpdateNotice` montados (el de la puerta y el de la capa de avisos), así que la puerta al salir no apaga el de la ventana, y un aviso que monta después igual lo dice.
  - **Lo que no es un trozo no recarga:** un módulo que llegó y lanzó al evaluarse, o un `sessionStorage` que no se puede escribir. Desk no lo carga: sirve sus trozos desde el disco.

- Disco de la máquina: `src/shell/storage-state.ts` deja el nivel en `features/machines/src/queries/storage-alerts.ts` con cada resumen; `src/shell/storage-notices.ts` decide dónde se dice. `warn`: el `Toast` de la pila (`src/shell/StorageNotice.tsx`), que se cierra. `critical` y `full`: el punto de «Máquinas» del riel (`src/shell/Storage.tsx`) y, por props al chat, la nota del compositor o la fase `no_space` de la tarea ([docs/API.md](../../docs/API.md) § «Disco de la máquina»).

## Qué consume
- Compone los componentes y pantallas de las features (`@danil/features/*`).
- `@danil/platform-client`, `@danil/engine-client`, `@danil/ui`, `@danil/session`, `@danil/host`.
- Paquetes legados en proceso de retiro (`@terminus/*`).

## Qué contratos toca
- Rutas `/v1` del borde: rutas de identidad y workspaces vía `platform-client`.
- Comandos RPC1 del motor: `sleep_session`, `set_active_workspace`, `list_live_turns`, `tray_update`, `window_to_background`, `quit_completely`, `adoption_candidates`, `adoption_proof`, etc.

## Qué falta según la fase 2 del plan
- Fase 2.4: mover componentes de riel a `features/workspaces` (`OrganizationStack`, `AddWorkspaceMenu`, etc.) y componentes de cuenta a `features/account`.
- Fase 2.5: refactorizar `src/app/App.tsx` para que exclusivamente componga mediante slots y reduzca sus líneas de 7.775 a menos de 300.
- Fuente y detalle: [INVENTORY.md](./INVENTORY.md).

## Catálogo de proyectos: módulo disponible, composición pendiente

`src/app/space-catalog.ts` recupera el dueño persistente de `d1e57952`, sobre la
base feature `e0b0e6c6`. `spaces` es el nombre del protocolo; la UI los llama
proyectos. Esta entrega no conecta App, Sidebar ni envío de tareas.

El cliente `packages/platform-client/src/workspace-spaces.ts` conserva el contrato
existente `/v1/workspaces/{workspace}/spaces`: `version`, `spaces`, `order` y
`task_spaces`; las mutaciones llevan `if_version` y el catálogo reconstruye la
intención tras un 409, una sola vez. El ID del motor se resuelve dentro de su
organización antes de construir la ruta. No cambia API ni se acredita despliegue.

Se instancia una vez dentro del owner Solid de la ventana:

```ts
import { createSpaceCatalog } from "./src/app/space-catalog.ts";
import type { Space } from "../ui/src/lib/spaces.ts";

const projects = createSpaceCatalog(workspace, undefined, undefined, showError);
// workspace: Accessor<string | null>; showError: (error: unknown) => void
await projects.refresh();
const created: Space = await projects.createSpace("Proyecto", [folderId]);
const added: boolean = await projects.addFolder(created.id, anotherFolderId);
const assigned: boolean = await projects.assignTask(taskId, created.id);
```

`catalog()` devuelve `WorkspaceSpaceCatalog | undefined`, `isManaged()` indica
que hay lectura confirmada para el scope actual y `error()` expone el último
fallo de lectura/sincronización. Deshabilitar escrituras hasta readiness; nunca
usar `!isManaged()` como permiso para crear otro catálogo local. Una lectura sin
red conserva la última respuesta del mismo scope en memoria. No escribe caché
alterno. `project(rows: Space[]): Space[]` y `projectSessions(raw)` conservan la
proyección existente y herencia de subtareas. Proyectar sesiones antes de filtrar.
`arrange(rows)` conserva el orden del servicio; `saveOrder(ids)` lo persiste.
La interfaz opcional de fallback queda por compatibilidad, sin guardar otro orden.

Capturar el destino antes de enviar o crear carpetas. Para una tarea nueva:

```ts
const creation = projects.taskCreation(selectedProjectId);
// Pasar creation.engineSpace (null) al envío existente, una sola vez.
// Cuando ese envío devuelve el ID:
await creation.record(returnedTaskId); // Promise<void>; mostrar cualquier rechazo
```

`record` captura el scope y proyecto originales. Si falla, conservar el ID de la
tarea ya creada, mostrar el error y reintentar sólo su asignación; nunca reenviar
el mensaje. Si cambia workspace/contexto durante una escritura, rechaza aunque
el servidor pueda haberla confirmado: releer el workspace original antes de
reintentar un alta. `createSpace` devuelve `Promise<Space>` y rechaza sin readiness;
no devuelve éxito con `null`. Las otras acciones conservan boolean/null para un
ID inválido o no disponible; el consumidor debe comprobar ese resultado.

Selección activa pendiente de la composición: estado exclusivo de UI por
(contexto, organización, workspace), con un ID validado contra `catalog().spaces`
cuando esté listo. No guardar allí carpetas, tareas ni copias del catálogo, y no
restaurar pestañas/paneles para seleccionar un proyecto. `setFolders`, `rename`,
`remove`, `sync` y `scheduleBackfill` siguen disponibles. No hay `botNames` en el
contrato. Tipos canónicos `Space`/`SpaceRef`: `packages/ui/src/lib/spaces.ts`.
