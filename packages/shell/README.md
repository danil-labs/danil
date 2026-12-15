# @danil/shell

## Qué hace
Orquestador y marco estructural de la aplicación Danil.
Gestiona el arranque lineal con sesión (`Launcher`, `SessionGate`), composición de layout mediante slots, enrutamiento básico y riel vertical de navegación.

## Qué expone
Exporta desde `src/shell/index.ts`:
- Estado de retorno y sesión: `accountReturn`, `sealFirstFreeWorkspace`, `noteFirstLoginSignedIn`.
- Componentes de arranque y diálogo: `Lanzador` (`Launcher`), `MoveWorkspaceDialog`, `SessionGate`, `WindowControls`, `WorkspaceMarks`.
- Arranque: `src/app/main.tsx` exporta `mountApp` y evaluarlo no monta ni llama al motor; Desk lo monta desde `src/app/desk-entry.tsx` y la web lo pide en paralelo con la comprobación de sesión (`window-session.tsx`) y lo monta en `window.tsx` con host e IPC ya puestos.
- Arranque de la ventana web en `src/web/`: `window-session.tsx` (`startWindow`, lo carga `apps/desktop/src/web/main.tsx`), `window.tsx` (`mountWindow`: relay, flota, router de máquinas y la app) y `workspace-runtime.ts` (`webMachineCall`). Vivían en `packages/session` y se mudaron aquí porque componen features (B-FR-3).
- Trozos que no llegan en la web (`src/web/chunk-reload.ts`): justo después de un despliegue, el `index.html` nuevo puede pedir un trozo que el borde aún no sirve (2026-11-30: `phrases-*.js` durante cerca de un minuto). La entrada (`apps/desktop/src/web/bootstrap.ts`) instala `watchChunkErrors` antes de pedir su primer trozo, con su propio `import.meta.url` como nombre del despliegue, y escucha `vite:preloadError`, que Vite emite en todo `import()` del bundle.
  - **Mientras arranca**, un trozo que no llegó recarga la página **una vez**. La marca `danil.web.reloaded-at` de `sessionStorage` guarda la hora y el despliegue (`<ms> <url de la entrada>`).
  - **Cuándo no recarga:** si ese despliegue ya recargó, o si otro despliegue recargó hace menos de 60 s. Entonces muestra el error de la página: «No pudimos cargar la página» con «Reintentar» (`src/web/page-unavailable.ts`, sin otro trozo).
  - **Una carga que declinó no vuelve a recargar sola**, ni con reintentos dentro de la página. Si el trozo perdido es el de la app (`window.tsx`), va a «Reintentar» y no al reintento de la puerta, que lo pediría otra vez. Así ninguna carga recarga más de una vez sin que la persona actúe (revisión de #1390).
  - **Cuando el arranque termina** (la app montada en `window.tsx` o la página de cobro en `main.tsx`), `chunkBootSucceeded` borra la marca, para que el siguiente despliegue se cure igual.
  - **Después del arranque esa página ya no se recarga sola.** Con la app en pantalla, un trozo perdido trae el aviso «Nueva versión de esta página» (`noticeStaleChunk` de `packages/session/src/update-state.ts`). Ese módulo cuenta los `UpdateNotice` montados (el de la puerta y el de la capa de avisos), así que la puerta al salir no apaga el de la ventana, y un aviso que monta después igual lo dice.
  - **Lo que no es un trozo no recarga:** un módulo que llegó y lanzó al evaluarse, o un `sessionStorage` que no se puede escribir. Desk no lo carga: sirve sus trozos desde el disco.

- Lecturas periódicas de la ventana web, sin martillear rechazos (fix de la tormenta de `403`, 2026-12-02):
  - `window-session.tsx` lee `GET /v1/capabilities` al cargar y en una vuelta solo si aún no tiene ninguna o si pasaron 5 min (`CAPS_REFRESH_MS`), para que una `degraded` al arrancar se recupere. Con la pestaña oculta no programa vueltas: la pendiente sale al volver a verla (`visibilitychange`), no antes de 5 s desde la anterior.
  - `window.tsx` (`update`) devuelve `true` ante un rechazo definitivo de `GET /v1/machines` (licencia, `403`, `401`): el estado queda asentado y la sesión no entra en el backoff de 1 s. Solo un fallo transitorio (red, `408`, `429`, `5xx`, ruta ausente) devuelve `false`. `windowContext.inventory` (`packages/session`) no vuelve a pedir un contexto con licencia o `403` de workspace hasta «Reintentar» (`refresh(true)`), que el contexto salga del conjunto o que cambien sus workspaces o el abierto (`suppressionKey`). `set_active_workspace` lo olvida y relee al instante si ese contexto no tenía máquinas. Un `403 organization_selection_required` u otro `403` sin código sigue el backoff normal.
  - `src/shell/inbox-agents-feed.ts` pide `GET /v1/agents/definitions` una vez por (organización, workspace) y con `danil:inbox-agents-changed`; sin workspace no pide. La relectura de 10 s del dock es solo del motor.
  - `src/shell/workspace-added-sync.ts` reintenta con backoff (30 s → 5 min) y no sondea una organización sin workspaces que responde `404` o `403` de workspace.
- Riel de Desk sin perder agregados (2026-12-09):
  - `src/shell/rail-known-groups.ts` guarda en `lib/prefs` (`rail.organizations.known`) el último estado conocido por (persona, organización): los cuadros agregados que el catálogo confirmó. Una falla pasajera (contexto ausente del conjunto de sesiones, catálogo que no contesta o aún no contesta) no quita cuadros: la organización sin contexto se pinta «sin conexión» (`offline`) y, al abrirla o quitar uno de sus cuadros, `POST /v1/identity/organizations/select` por un contexto vivo de la misma persona recupera su sesión. Solo sale lo definitivo: un catálogo `200` sin el workspace, la lista de la cuenta sin él, `organization_access_denied` del motor o cerrar la sesión. Una familia que `identity` dio por muerta (`expired` en `danil_session_status`) se queda con sus organizaciones «sin conexión» y sus últimos cuadros (`keptFields`, con la persona `sub` que da el motor); abrir uno de sus cuadros o «Reconectar» en el menú de agregar abre el login y la familia nueva de la misma persona la reemplaza.
  - `src/shell/workspace-add-route.ts`: un agregado viaja con el contexto de la organización cuyo catálogo lista el workspace. `workspace-added-sync.ts` rechaza en local un id que lista otra organización (`other_organization`), guarda los `422` en `refused` en vez de tirarlos (el «+» lo dice con `shell.workspaces.add_refused`) y nunca aplica un rechazo a `seen`.
  - Tickets de máquina (`POST /v1/machines/{id}/tickets`, `getAdmission` de `window.tsx` y de `features/machines/src/queries/context-relay.ts`): `license_required` y `409 machine_unreachable` detienen la `RelaySession` en el primer intento, en vez de reintentar cada 10 s. `machine_unreachable` deja la máquina `offline`; la flota la reabre cuando `/v1/machines` la vuelve a ver `online` (`Fleet.observe`) o con «Reintentar» (`Fleet.retry`). Solo `license_required` cuenta como falta de licencia.
- Inventario de la ventana sin cerrar sockets por una lectura perdida (`session/src/window-context.ts`): las máquinas de un contexto solo se van si contestó sin ellas, si su `GET /v1/machines` falló por algo que no pasa solo (licencia, `401`, `403`, `404`, `501`) o si salió del conjunto (`pruneContexts`). Un fallo que pasa solo (`transientMachinesFailure`: red, `408`, `429`, `5xx`) conserva su última respuesta, y uno de `danil_session_status` conserva la flota entera: cada reconstrucción costaba ticket, socket y relectura.
- Sockets de máquina al volver a la página (`src/web/relay-return.ts`, `watchRelayReturn`): `visibilitychange` a visible, `online` y `focus` comparten un enfriamiento de 5 s y llaman `Fleet.kick()`; cada sesión reconecta ya (sin el backoff de pestaña oculta, 30–60 s) o prueba su socket con un ping de 5 s. El `focus` sigue haciendo lo de la ventana (releer una flota vacía, encender la activa). Al bfcache (`pagehide` con `persisted`) la página no se cierra: `Fleet.pause()` suelta los sockets sin olvidar las máquinas y `pageshow` con `persisted` los reabre (`Fleet.kick()`) y relee el inventario; descargar la página (`pagehide` sin `persisted`) cierra la ventana como siempre (`window-session.tsx`).
- Selector de Configuración: `SettingsScreen` lee el contexto del workspace abierto (`activeWorkspaceContext() ?? displayWorkspaceContext()`), y `resolveSettingsWorkspaces` muestra un workspace recién creado que el catálogo de su organización aún no lista en su contexto (Team), nunca como el primero de otro (Personal · Free).

- Disco de la máquina: `src/shell/storage-state.ts` deja el nivel en `features/machines/src/queries/storage-alerts.ts` con cada resumen; `src/shell/storage-notices.ts` decide dónde se dice. `warn`: el `Toast` de la pila (`src/shell/StorageNotice.tsx`), que se cierra. `critical` y `full`: el punto de «Máquinas» del riel (`src/shell/Storage.tsx`) y, por props al chat, la nota del compositor o la fase `no_space` de la tarea ([docs/API.md](../../docs/API.md) § «Disco de la máquina»).

- Canales y etiquetas de organización por plan:
  - Las entradas del riel (Inbox, Inventario, Campañas) y el menú de Conexiones (Canales y Conectores) se muestran en todos los planes, en web y en Desk.
  - `src/shell/business-channels.ts` (`createChannelsPlanState`) y `src/shell/business-channels-rule.ts` (`requiresChannelsUpgrade`) leen el plan del contexto del workspace activo (`readPlanAccess(context, org)`) vía `GET /v1/billing/organization` en web y en Desk (`desk_auth/session.rs` `allowed` admite `GET /v1/billing/organization`).
  - En organizaciones donde `allowsChannels(access)` es falso (Free o suscripción no vigente), conectar un canal nuevo muestra `ChannelsUpgradeDialog` / `ChannelsUpgradeNotice` («Los canales necesitan una organización Pro o superior») con «Cambiar de organización» (evento interno DOM `OPEN_ORGANIZATION_SELECTOR_EVENT` del shell) y «Mejorar plan» (`/billing?org=<orgId>` vía `billingHref`). Los canales ya conectados siguen visibles y administrables; conectar algo nuevo se gobierna siempre por plan.
  - `src/shell/organization-label.ts` (`organizationDisplayLabel`, `resolveActiveOrganizationInfo`, `resolveActiveBridgeOrgContext`) formatea la organización activa en la cabecera del riel (`Sidebar.tsx`) y en los selectores/menús de organización como «Tu cuenta personal (Free)» o «Organización X (Plan)» en web y en Desk.
  - Puente de `PluginFrame.tsx` (web y Desk): envía en `danil:context` y `hostContext` los campos aditivos opcionales `orgName`, `orgKind` (`personal` | `organization`), `planKey`, `planLabel` y `capabilities: ["org-switcher"]` solo cuando el selector de organizaciones está montado (`hasOrganizationSelector`), y atiende únicamente `{ jsonrpc: "2.0", method: "danil/org-switcher:open" }` (sin `params`) abriendo el selector de organizaciones (`openOrganizationSelector`). «Mejorar plan» dentro del `<iframe>` se resuelve con `ui/open-link` hacia `/billing?org=…`.

## Qué consume
- Compone los componentes y pantallas de las features (`@danil/features/*`).
- `@danil/platform-client`, `@danil/engine-client`, `@danil/ui`, `@danil/session`, `@danil/host`.
- Paquetes legados en proceso de retiro (`@danil/{attention,carry,chat,computers,design,fleet,protocol,tasks}`).

## Qué contratos toca
- Rutas `/v1` del borde: rutas de identidad y workspaces vía `platform-client`.
- Comandos RPC1 del motor: `sleep_session`, `set_active_workspace`, `list_live_turns`, `tray_update`, `window_to_background`, `quit_completely`, `adoption_candidates`, `adoption_proof`, etc.

## Qué falta según la fase 2 del plan
- Fase 2.4: mover componentes de riel a `features/workspaces` (`OrganizationStack`, `AddWorkspaceMenu`, etc.) y componentes de cuenta a `features/account`.
- Fase 2.5: refactorizar `src/app/App.tsx` para que exclusivamente componga mediante slots y reduzca sus líneas de 7.775 a menos de 300.
- Fuente y detalle: [INVENTORY.md](./INVENTORY.md).

`src/shell/dock-refresh.ts` (clave de relectura de `list_agents` por carpeta: el reloj de 10 s solo toca
la activa) y `src/shell/plugin-frame-sent.ts` (`PluginFrame` no reenvía `context` / `navigation`
idénticos al mismo documento del iframe) apoyan a `sidebar-dock.ts` y `PluginFrame.tsx`.
