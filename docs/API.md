# API que consume el front

Qué pide el front de Danil al borde `/v1` y al motor (RPC1), tal como está **hoy** en `dev`
(con F4.2 y F4.4 cerradas). Cada afirmación cita su archivo; lo que no está construido dice
**propuesta**. Ver criterios de modularidad en `danil-workspace` (`docs/engineering/fleet-front-invariants.md`).

El front es uno: `packages/shell` + `packages/features/*`, compilado desde `apps/desktop`.
- Desk (ventana Tauri): `apps/desktop/index.html:81` carga `packages/shell/src/app/desk-entry.tsx`, que llama a `mountApp` de `packages/shell/src/app/main.tsx`.
- Web: `apps/desktop/web.html:467` carga `apps/desktop/src/web/bootstrap.ts` (`pnpm -C apps/desktop web:build`).

No existen `apps/workspace`, `apps/auth` ni `apps/desk`, aunque `pnpm-workspace.yaml` y el script
`front:build` del `package.json` raíz los nombran.

**Cierre de F4.4:** `packages/**` tiene **0 imports** hacia `apps/desktop/src/**`,
`@danil/computers` y `@danil/fleet` (salvo los `import.meta.glob` de archivos JSON de locales
en `packages/ui/src`). Los clientes de borde y utilidades que vivían ahí se consolidaron en
`packages/platform-client`, `packages/session`, `packages/host`, `packages/ui` y
`packages/features/machines`. `packages/computers` y `packages/fleet` quedan solo como shims de
reexportación para `apps/mobile` y pruebas heredadas.

## 1. Borde `/v1` (`packages/platform-client`)

### Transporte

| Qué | Dónde |
|---|---|
| Desk llama al borde con el comando RPC1 `danil_edge_fetch`: el token lo pone Rust, nunca JS. | `src/client.ts:1-6`, `:81-86` |
| `edgeUntil` reintenta **404, 429, 501 y 503** con backoff (×2, tope 60 s, respeta `retry_after_ms`) y repite la misma `Idempotency-Key` en las escrituras. Un 404 con `code` `not_found` o `*_not_found` no se reintenta. | `src/client.ts:31-34`, `:45`, `:92-122`; la llave sale de `newIdempotencyKey` (`:95`) |
| `cancelEdgeWrites()` aborta las escrituras en curso al cambiar de organización o workspace. | `src/client.ts:25-28`; lo llaman `selectOrganization` (`src/identity.ts:28-29`) y `selectWorkspace` (`src/workspaces.ts:68-69`) |
| Web: `platformFetch` añade `X-Danil-Session` (el grupo activo, `setEdgeContext`) a toda ruta `/v1/` con organización. | `src/client.ts:142-164` |
| Rutas sin organización (no llevan `X-Danil-Session`). | `contextFree`, `src/client.ts:131-139` |
| Subidas de archivos de tareas (`/v1/workspaces/{id}/uploads…`): el transporte añade `X-Danil-Workspace` con el id de la ruta, para que el encabezado nunca contradiga la ruta. Web: `uploadWorkspaceOf` (`src/uploads.ts`) en `packages/session/src/web-session-contexts.ts`; Desk: `upload_workspace` en Rust (`apps/desktop/src-tauri/src/extracted/desk_auth/session.rs`). | #1322 (`6761f6ea`) |
| Web (cookie + CSRF): `edgeTransport` usa `credentials: "include"` y pide `X-CSRF-Token` a `identity/csrf` antes de cada escritura; `edgeIdentity` expone `loginUrl`, `me` y `logout`. | `src/edge.ts:35-69`, `:96-115` |
| Lectura compartida: una lectura en curso, o de hace menos de 3 s, sirve a todos; un fallo no se guarda; `invalidate()` tras escribir. | `src/shared-read.ts` (`SHARED_READ_FRESH_MS`, `sharedRead`, `sharedReads`) |
| Idempotencia: `newIdempotencyKey()` genera una llave (`crypto.randomUUID()`) por operación lógica y `withIdempotencyKey(headers, key?)` pone `Idempotency-Key` salvo que ya venga (sin distinguir mayúsculas). | `src/idempotency.ts:7`, `:10-12` |

Los tipos de respuesta de los cinco dominios principales salen de los OpenAPI vendorizados en
`packages/platform-client/contract/` (`openapi.json` y `billing-v2/`, fijados en `contract/PIN`)
mediante `packages/platform-client/scripts/generate.mjs` → `src/generated/{types,billing,contract}.ts`
(plan front-move 4.2, R2 y R7). **No hay** `createPlatformClient` ni `usePlatform()`: las features
importan los módulos de dominio desde `queries/` (R12 = 0).

### Rutas por dominio

#### identity (`src/identity.ts`, `src/edge.ts`, `src/organizations.ts`)

| Método y ruta | Función | Línea |
|---|---|---|
| `GET /v1/identity/me` | `me`, `fetchIdentityMe`, `sendIdentityMe`, `probeIdentityMe` | `src/identity.ts`: 26, 39-43, 46-51, 65-70 |
| `GET /v1/identity/organizations` | `fetchEdgeOrganizations` | `src/identity.ts`: 81-83 |
| `POST /v1/identity/organizations/select` | `selectOrganization`, `selectOrganizationWithContext`, `selectEdgeOrganization` | `src/identity.ts`: 28-36, 54-62, 86-92 |
| `GET /v1/identity/sessions/catalog` | `fetchSessionsCatalog` (por `danil_edge_fetch`) | `src/identity.ts`: 95-102 |
| `GET /v1/identity/csrf`, `GET /v1/identity/login`, `GET /v1/identity/me`, `POST /v1/identity/logout` | `edgeTransport` (`mutation`), `edgeIdentity` (`loginUrl`, `me`, `logout`) | `src/edge.ts`: 62-67, 96-115 |

#### Compra y bienvenida (`src/plan-onboarding.ts`, `src/identity.ts`)

Rutas que consume el flujo de planes (2026-11-30). Las de identity las construye Billing (Neon) y **todavía pueden
no existir**: el cliente tolera 404/501/503 y la red (regla 10) y el front funciona sin ellas.

| Método y ruta | Función | Estado | Tolerancia |
|---|---|---|---|
| `POST /v1/identity/organizations/{org}/name` `{ name }` + `Idempotency-Key` → `200 { organization: { id, name } }` | `planOnboarding().renameOrganization` (`src/plan-onboarding.ts`) | Propuesto (Billing) | `null` si no existe: la organización queda con el nombre provisional «Nueva organización» |
| `GET /v1/identity/me` → `welcome_seen_at: string \| null` (opcional) | `me` (`src/identity.ts`) | Propuesto (Billing) | Sin el campo, la guía se recuerda en `localStorage` por persona |
| `POST /v1/identity/me/welcome` + `Idempotency-Key` → `200 { welcome_seen_at }` | `postWelcomeSeen` (`src/identity.ts`) | Propuesto (Billing) | Se reintenta en la siguiente carga; nunca bloquea |
| `GET /v1/identity/sessions/catalog` → `contexts[].name_state: "provisional" \| "set"` (opcional) | `webRailCatalog` (`packages/session/src/web-rail-catalog.ts`) | Propuesto (Billing) | Sin el campo, el alta no ofrece nombrar la organización desde `/` (solo tras el pago en esta computadora) |
| `GET /v1/identity/me` → `organizations[].name_state` (opcional) | `platformSession().me` (`packages/session/src/platform-session.ts`) | Propuesto (Billing) | Igual: sin el campo, la bienvenida solo pregunta el nombre si el checkout se hizo en esta computadora |
| `GET /v1/workspaces` | `planOnboarding().workspaces` | Construido | `null` con 403 (organización recién comprada sin membresía), 404/501/503 o la red |
| `POST /v1/workspaces` `{ name, placement: { kind: "organization_machine" } }` + `Idempotency-Key` | `planOnboarding().createWorkspace` | Construido para `desk`/`harness_bff`; `web_cookie` pedido a workspaces | 503/409/429 y la red se reintentan en silencio (tres intentos con espera creciente, encima de los 20 s de `edgeUntil`); después, «No pudimos crear el workspace todavía» con «Reintentar», que vuelve a leer `GET /v1/workspaces` antes de escribir |

El checkout de Team (`POST /v1/billing/checkout-sessions`, `intent: "new_organization"`) manda el nombre provisional
`PROVISIONAL_ORGANIZATION_NAME` (`packages/session/src/organization-naming.ts`); el real se pide después de pagar.

`SESSION_ROUTES` (`src/identity.ts:105-110`) y `SHARED_SESSION_READS` (`src/identity.ts:113`: `me` y
`sessions/catalog`) marcan qué rutas no son de una organización y cuáles se comparten en una carga.
El selector tolerante de organización vive en `src/organizations.ts` (`createOrganizationSelection`,
`announcesOrganizations`, `isOrganizationSelectionRequired`).

#### workspaces (`src/workspaces.ts`, `src/workspace-spaces.ts`, `src/space-order.ts`, `src/workspace-assets.ts`)

| Método y ruta | Función o constante | Línea |
|---|---|---|
| `GET /v1/workspaces[?cursor=]` | `workspaces`, `getWorkspaces`, `workspacesPagePath`, `workspaceCatalog`, `sessionWorkspaceCatalog` | `src/workspaces.ts`: 23, 29-39, 67, 74-75 |
| `POST /v1/workspaces/select` | `selectWorkspace` (`{ workspace }`) | `src/workspaces.ts`: 17, 68-71 |
| `/v1/workspaces` (alta), `/v1/workspaces/adopt`, `/v1/workspaces/adopt/challenge`, `/v1/workspaces/promo/redeem` | constantes `WORKSPACES_*_PATH`; el método lo pone quien llama | `src/workspaces.ts`: 16-20 |
| `/v1/workspaces/{account}/transfers`, `/v1/workspaces/transfers/{id}/accept` | `workspaceTransfersPath`, `workspaceTransferAcceptPath` | `src/workspaces.ts`: 57, 59 |
| `/v1/workspaces/{account}/free-router` | `workspaceFreeRouterPath` | `src/workspaces.ts`: 61 |
| `/v1/workspaces/{workspace}/{kind}` (logo, fondo) | `workspaceAssetPath` (contrato `WorkspaceAssetsSource` en `src/workspace-assets.ts`) | `src/workspaces.ts`: 63 |
| `GET` · `POST /v1/workspaces/{workspace}/spaces` | `workspaceSpacesClient`, `workspaceSpacesForEngine`, `readContextSpaces` | `src/workspace-spaces.ts`: 38-54, 57-88 |
| `PATCH /v1/workspaces/{id}` (`settings.space_order`) | `createSpaceOrderSource` (`spaceOrder`, `arrangeSpaces`) | `src/space-order.ts`: 9-29, 32-63 |
| `GET /v1/workspaces/{agents_workspace}/agents/files` | `workspaceAgentsFiles` (`{ commit, files: [{ path, oid, mode }] }`) | `src/workspace-agents.ts` |
| `GET /v1/workspaces/{agents_workspace}/agents/file?path=` | `readWorkspaceAgentsFile` (base64 → UTF-8; `404 not_found` = `missing`) | `src/workspace-agents.ts` |
| `POST /v1/workspaces/{agents_workspace}/agents/seed` (owner/admin) | `seedWorkspaceAgents(send, context, workspace, key, template)` (`{ template: "business" }` → `{ status: seeded \| already_populated \| template_empty, commit, files_seeded, template_repo }`; `key` es la `Idempotency-Key` del intento). Aditiva (`danil-contracts` `platform/workspace-agents-v1`): agrega lo que falta sin pisar agentes propios | `src/workspace-agents.ts` |

`src/workspace-agents.ts` (`platform/workspace-agents-v1`, `workspaces` `src/workspace-agents-routes.ts`) no reintenta:
contesta `not_yet` ante 404 `route_not_found`, 429, 501, 502, 503, 504 o sin red. Quien llama reintenta con
`agentPackagesController` (`packages/features/settings/src/queries/agent-packages-controller.ts`). Hay **un solo
estado por (contexto, workspace)** (`acquireAgentPackages`, con contador de referencias) y lo comparten sus
consumidores: en la ventana, el riel «Tus agentes» (`packages/shell/src/shell/sidebar-dock.ts`) y Configuración ›
Agentes (`queries/agent-packages-store.ts`); en `/m`, el proveedor de workspaces y la pantalla de paquetes
(`apps/mobile/src/lib/accountAgents.ts` y `apps/mobile/src/app/agent-packages/[workspace].tsx`, por la entrada sin
framework `packages/features/settings/src/agent-packages.ts`):

- las lecturas, con espera creciente y sin tope (regla 10); un `.agents/paquetes.json` listado que no se pudo leer es
  `not_yet`, no «sin manifiesto»;
- la siembra, hasta `SEED_ATTEMPTS` (4) veces con **la misma** `Idempotency-Key`; después muestra el error y un
  reintento manual, que es un intento nuevo con otra clave;
- `already_populated` (el paquete ya consta en `.agents/paquetes.json`, o el manifiesto está dañado) relee el árbol:
  si el paquete se detecta (incluida una respuesta perdida de nuestra siembra) queda instalado, y solo si no,
  `manifest_broken` («faltan sus archivos, pide a soporte que lo repare»);
- las descripciones de `agent.md` se leen al abrir «Ver detalle», no al abrir la pestaña.
- el manifiesto y el `agent.json` de cada agente (su ícono) se leen en paralelo tras `agents/files`
  (`loadAgentCatalog`); un `agent.json` que falla de paso se reintenta sin retener la lista;
- la última lectura buena se guarda por (contexto, workspace) en `localStorage`
  (`queries/agent-packages-cache.ts`, clave `danil.agents.catalog.v1:<contexto>:<workspace>`): al volver, la vista
  sale de ella sin esperar al borde y la relectura va en reposo (`requestIdleCallback`); con el mismo `commit` es
  una sola petición (`agents/files`) y con otro solo se piden los archivos cuyo `oid` cambió.

**Niveles de agentes y alcance por contexto** (decisión `2026-11-30-agent-levels-precedence.md`): `repo`, `project` y `workspace` son el mismo tipo de agente.
Funcionan como las skills: no hay agentes globales y el alcance lo da el **contexto de la tarea**. Sin proyecto
(tarea de workspace) solo se ven los del workspace; con proyecto, los de ese proyecto (su repo `.agents/` y su
instalación de proyecto) más los del workspace, y la precedencia repo > proyecto > workspace aplica solo dentro de
ese contexto: un agente del repo de la carpeta A nunca tapa ni afecta a la carpeta B. El paquete Business es del
workspace y nunca de un proyecto (una copia en el repo de una carpeta es de esa carpeta, sin la marca del paquete).
Una sola resolución, `resolveAgentsInContext(listed, account, { project? })` (`model/agent-packages.ts`), recibe lo
que lista la máquina (una entrada por nivel, carpeta y nombre) y los agentes del repo `.agents/` de la cuenta
(`files`, nivel `workspace`) que aún no sincronizó («Llega a la máquina en su próxima sincronización»), y devuelve
los visibles en ese contexto con su nivel y, en `alsoIn`, los que tapan («También definido en Workspace (Danil
Business), tapado por Repo»). La usan «Tus agentes» de la ventana y la web (contexto: la carpeta activa), «Agentes
del workspace» de Configuración (contexto sin proyecto: solo nivel workspace, paquete incluido) y `/m` (la lista y
el detalle sin carpeta; el compositor con la carpeta elegida). `shadowed_by` del motor manda solo si el nivel que
tapa está en el mismo contexto. El nivel sale de `level` del motor (contrato propuesto; `origin` ya es la ruta de la
declaración y no se reinterpreta); sin él, de `own_scope` (`null` explícito o el catálogo `repository` = repo; uno de
proyecto es del proyecto de `own_scope.id`); un alcance desconocido no lleva etiqueta y no gana. La precedencia
en el front (`resolveLevels`, `rank`, `best`) es un puente mientras el motor no resuelva `list_agents {project}`
así (y sin proyecto devuelva solo el nivel workspace): cuando lo haga (Ola 2), se borran y el front solo pinta lo
que manda el motor. Hasta entonces el riel lee `list_agents` de todas las carpetas porque el estado de un agente
del workspace suma las carpetas donde gana; con el estado por agente del motor, leerá solo la carpeta activa y el
workspace.

El paquete lo instala cualquier owner o admin del workspace en cualquier plan; la edición Business solo lo trae
instalado de entrada. El rol sale de la fila del catálogo del riel (`sessionWorkspaceCatalog`, ya tipado con `role`);
en la web, cuyo catálogo de sesiones no trae `role`, se lee `GET /v1/workspaces` una vez por contexto y se guarda
(respaldo transitorio hasta que `GET /v1/identity/sessions/catalog` traiga `role`). Si esa lectura falla, el rol es
desconocido (`role_unknown`, botón deshabilitado), nunca el de la organización. `/m` entra en la feature solo por
`src/agent-packages.ts`, y su grafo no carga framework (`tests/unit/agent-packages-entry.test.mjs`). `agents_workspace` es el id del workspace en el motor (o su `accounts.id`).

Desk las admite en su lista cerrada (`apps/desktop/src-tauri/src/extracted/desk_auth/session.rs`, `allowed` y
`agents_file_query`): `file?path=` se decodifica una vez y se rechaza si queda un `%` (doble codificación), un NUL o
una `\`, si el primer segmento no es `.agents` o si hay un segmento vacío, `.` o `..`. `workspaces` valida la misma
ruta por su cuenta (`src/workspace-agents.ts`, `agentsPathFrom`).

#### Subidas de archivos de tareas (`src/uploads.ts`, `src/multipartUpload.ts`, `src/partsDownload.ts`)

Contrato de archivos sin límite (#1322 `6761f6ea`, #1324
`303d48a3`, #1326 `9df3cc2f`, #1328 `a2ffc24f`, #1337 `f313363a`). Los archivos de las tareas **no tienen tope
de tamaño**: solo cuenta la cuota de disco del plan. Por el borde solo pasan JSON pequeños; los bytes van
directo a S3 con URL prefirmadas, que nunca se registran (llevan firma).

| Método y ruta | Función de `uploadsClient(send, workspace)` | Qué entiende |
|---|---|---|
| `POST /v1/workspaces/{id}/uploads` `{ name, size, content_type? }` | `create` → `Upload` (`id`, `part_size`, `part_count`, `expires_at`) | Reintenta 404, 429, 501 y 503 con **cualquier** `code` y la misma `Idempotency-Key` hasta `createBudgetMs` (20 s); si se agota, `UploadsUnavailable` (aviso, no error, regla 10). |
| `POST /v1/workspaces/{id}/uploads/{upload}/parts` `{ part_numbers }` | `parts` → `[{ part_number, url, expires_at }]` | Solo acepta URL `https://`. |
| `GET /v1/workspaces/{id}/uploads/{upload}` | `status` → `{ upload, parts }` | `null` si la subida venció o se abortó (404). |
| `POST /v1/workspaces/{id}/uploads/{upload}/complete` | `complete` → `{ name, size, url, expires_at }` (URL GET) | `409 upload_incomplete` lanza `UploadIncomplete` con `missing`. |
| `DELETE /v1/workspaces/{id}/uploads/{upload}` | `abort` | Sin reintento; un fallo se ignora. |

- `{id}` es el id de cuenta del workspace (decimal, `ACCOUNT_ID`); `accountWorkspaceOf(context, engineWorkspace)`
  lo saca de `sessionWorkspaceCatalog`. `{upload}` es opaco (`[A-Za-z0-9_-]`, hasta 8192, #1324).
  `isUploadRoute(method, path)` describe las cinco rutas y `edgeUploadSend(context)` es el transporte por
  `edgeFetch` (web y Desk, por `danil_edge_fetch`).
- Desk las admite en su lista cerrada (`apps/desktop/src-tauri/src/extracted/desk_auth/session.rs`, `allowed`:
  `numeric_id` y `upload_id`).
- `putUploadPart(url, blob, onProgress, signal)` sube una parte desde el navegador con `XMLHttpRequest` (por el
  progreso) y devuelve el `ETag`; un 403 de S3 es `PartPutFailure.expired` (URL vencida).
- `uploadMultipart(file, workspace, ports, options)` (`src/multipartUpload.ts`, movido de `features/chat` en #1337;
  `packages/features/chat/src/model/multipartUpload.ts` solo lo reexporta): 4 partes a la vez, 5 reintentos por parte
  con espera creciente, URL nueva sin gastar reintento si vence, y reanudación por `resumeKey` (workspace, tamaño,
  `lastModified` y nombre) con lo que diga `status`. Nunca lee el archivo entero (`slice()` por parte). Cancelar
  aborta la subida en el servidor.
- `fetchToMachine(file, project, ports)` pide al motor de la tarea que baje la URL GET a `<workspace>/attachments/`
  (`attachment_fetch_start`, `…_status` cada 700 ms, `…_cancel`; extensión `attachment_url_v1`) y devuelve la ruta.
  `FetchFailure.detail` es el del motor: `disk_quota_exceeded` se muestra como «cuota de disco»
  (`chat.attachments.disk_full`, `packages/features/chat/src/queries/largeAttachments.ts`), nunca como «archivo
  demasiado grande».
- Descargas sin tope (`src/partsDownload.ts`, #1337): `uploadFromEngine(file, workspace, api, upload)` usa el mismo
  `uploadMultipart`, pero el `PUT` de cada parte lo hace el motor de la máquina de la tarea (`enginePut`: orden
  `artifact_upload_part` o `tree_upload_part`, extensión `download_url_v1`, `DOWNLOAD_URL_FEATURE`) y quien mira
  baja de la URL GET de `complete`. `file_changed`, `range_out_of_file` y `url_not_allowed` no se reintentan; si falla,
  la subida se aborta. La orquestación está en `packages/host/src/large-download.ts` (`downloadThroughMachine`,
  `saveFromUrl`: `<a download>` en web y `/m`, `open_external` en Desk) y `packages/host/src/tree-download.ts`.

Cuándo se usa cada camino:

| Qué | Hasta aquí, como antes | Arriba (o de otro tipo) | Dónde |
|---|---|---|---|
| Adjuntar desde el navegador | ≤ 11 MiB (`MAX_UPLOAD_BYTES`) y de un tipo admitido: `guardar_adjunto` | Por partes a S3 y `attachment_fetch_*`, salvo que conste que la máquina no anuncia `attachment_url_v1`: entonces, aviso «se está actualizando» por archivo. Mientras no se sepa qué anuncia, se intenta | `packages/features/chat/src/model/attachmentRoute.ts` (`resolveAttachmentRoute`); en `/m`, `apps/mobile/src/lib/largeAttachments.ts` (#1328) |
| Descargar un artefacto de otra máquina o de la web | ≤ 256 MiB (`IN_MEMORY_DOWNLOAD_BYTES`): `artifact_read_part` en memoria | `artifact_upload_part` por S3 | `packages/features/artifacts/src/model/download.ts`, `screens/PreviewActions.ts` |
| Descargar un archivo del árbol | ≤ 200 MiB (`MAX_TREE_FILE_BYTES`, `packages/engine-client/src/treeParts.ts`): `tree_read_part` | `tree_upload_part` por S3 (tras `tree_file_too_large`) | `packages/host/src/tree-download.ts` (`descargar`), visor de `features/code` y `features/viewers` |

Sin `download_url_v1`, la descarga grande dice que la máquina se está actualizando
(`LargeDownloadError("download_machine_updating")`): `engineUploadsParts` lo sabe mandando la orden con una URL
que ningún motor acepta, sin mover bytes.

#### machines (`src/machines.ts`, `src/capabilities.ts`)

Es el único cliente de máquinas (plan front-move 3.2). `machinesClient(config)` (`src/machines.ts:112`)
usa el `transport` de la web (cookie y CSRF), `getToken` (Bearer) o `fetch` inyectado.

| Método y ruta | Función | Línea | Respuestas que entiende |
|---|---|---|---|
| `GET /v1/machines[?cursor=]` | `list` (sigue `next_cursor`, corta si se repite) | `src/machines.ts`: 176-195 | 200; 404/501 de la colección = `unavailable` |
| `GET /v1/machines/{id}` | `get` | `src/machines.ts`: 197 | 404 = `missing` |
| `POST /v1/machines/{id}/start` | `start`: 202 con `operation` y `Location`, sondea hasta `succeeded`, `failed` o `cancelled` (tope 330 s) | `src/machines.ts`: 204-232 | `409 not_remotely_startable` conserva su código |
| `GET /v1/operations/{id}` | sondeo de `start` (solo ids `[A-Za-z0-9_-]`) | `src/machines.ts`: 167, 219-223 | |
| `POST /v1/machines/{id}/tickets` `{"wake":true}` | `wake(id, { signal? })`: solo por una acción de la persona; reintenta `503 machine_starting` con la misma `Idempotency-Key` y backoff acotado (`1–2 s`), abortable vía `AbortSignal` propagado por `machinesQuery`, `transport.mutation` (web) y `edgeUntil` (Desk) | `src/machines.ts`: 272-310 | sin `wake` ni `allow_offline`, una VM apagada contesta `409 machine_stopped`; `Fleet.wake` resuelve por push real `state: "online"` del enlace espejo y aborta reintentos pendientes |
| `POST /v1/machines/{id}/tickets` `{"allow_offline":true}` | `admission(id, { allowOffline: true })`: ticket de un solo uso que abre sesión espejo/cola durable incluso con la VM `stopped`/`suspended`; la URL tiene que ser `wss://<origen permitido>/v1/machines/{id}/session` | `src/machines.ts`: 253-281, 89-107 | `201` con estado `stopped`/`suspended` para lecturas desde el espejo SQLite y encolado durable de mensajes con auto-despertar |

En la web y móvil `/m/`, la admisión pide `allow_offline: true` para abrir sesión espejo/cola en la organización activa sin despertar la VM al abrir. Cada reclamación de ticket (`admission` y `wake`) en la web pasa por `createTicketClaims()` (`packages/features/machines/src/queries/ticket-claims.ts`): una sola en vuelo por máquina física, entre los contextos de la sesión y entre la admisión y `wake`. Cuando el canal WebSocket espejo está abierto y la VM está apagada, las intenciones duraderas (`send_message`, `inject_message`, etc.) se envían directo por el canal (el relay las persiste en SQLite, dispara el encendido y drena FIFO al conectar el motor); si el canal no está abierto, cae a `fleet.wake`. Solo el contexto de la organización activa reclama tickets, enciende o abre sockets; las inactivas no salen a la red y cambiar de organización cierra los enlaces de la anterior (`pool.sync()`). Todos los errores de máquina pasan por `machineFailureView` (`packages/ui/src/lib/machine-status.ts`) para mostrar estado humano en ES/EN sin códigos crudos.
| `POST /v1/machines/{id}/tunnels` | `openTunnel`: registra túnel de puerto (`port_tunnel_v1`) con `{ tunnel_id, port, workspace?, task? }` y devuelve `{ tunnel_id, preview_url?, expires_at }` | `src/machines.ts`: 271-272 | 200/201; 404/501 = `unavailable` |
| `DELETE /v1/machines/{id}/tunnels/{tid}` | `closeTunnel`: cierra el túnel en relay | `src/machines.ts`: 275-278 | 200/202/204; 404 = cuenta como cerrado |
| `POST /v1/machines/{id}/tunnels/{tid}/ticket` | `tunnelTicket`: ticket de un solo uso (`/__danil_auth?ticket=…`) para navegar la vista previa, con `{ next? }` opcional | `src/machines.ts`: 284-289 | 200/201 (`https:` absoluta); 401/403/404 |
| `GET /v1/capabilities` | `CAPABILITIES_PATH`, `capabilitiesUrl`; lectura tolerante en `src/capabilities.ts` (`capabilityList`, `announces`, `mayCall`) | `src/machines.ts`: 20-23; `src/capabilities.ts`: 18-37 | |

Otros códigos: 401 = `unauthorized`, `403 license_required` = `license` (`src/machines.ts:120-128`).
Los relays permitidos son `DEFAULT_RELAY_ORIGINS` (`src/machines.ts:33`). **No hay ruta de apagado**
(`/stop`) en el cliente.

La lista compartida por contexto vive en `packages/features/machines/src/queries/machines-query.ts`
(`machinesQuery`, `contextMachinesQuery`), con 1 petición por carga (`requests.mjs`: `machines=1`).

Para vistas previas web y enlaces de servidor local:
- Los enlaces `danil://preview?port=…` o URLs `http(s)://localhost:…` en mensajes se resuelven en `packages/ui/src/markdown-tunnel.tsx` y `packages/shell/src/shell/chat-tunnels.ts` mostrando palabra clave (`aquí`/`here`), abriendo una pestaña de vista previa dentro del panel de Archivos (`packages/features/code/src/components/PreviewTab.tsx`).
- La ruta web `/preview-auth` (`apps/desktop/src/web/preview-auth.ts`, `apps/desktop/src/web/PreviewAuthPage.tsx`) autentica con WorkOS (si hace falta) y canjea `tunnelTicket` para recargas directas en `https://*.preview.danil.ai` sin cookie.

#### treasury: créditos y facturación (`src/treasury.ts`, `src/billing-route.ts`)

| Método y ruta | Función | Línea |
|---|---|---|
| `GET /v1/credits/balance` | `readCreditsSplit` (`purchased` e `included` del aviso de Pro vencido, `src/organization-access.ts`), `readCreditsBalance` (Desk), `billingV2().balance`, `scopedCreditsRead` (web, por contexto, 30 s, exige el eco `X-Danil-Session-Applied[-Org]`) | `src/treasury.ts`: 20, 23, 72-76, 112-129 |
| `GET /v1/billing/catalog` | `billingV2().catalog` | `src/treasury.ts`: 66 |
| `GET /v1/billing/organization` | `billingV2().organization`; `readPlanAccess(context, org)` (plan, `edition`, `state` y, si administra el cobro, `payer.is_you`; con el `X-Danil-Session` real del workspace activo en web y Desk, ya que `desk_auth/session.rs` `allowed` admite `GET /v1/billing/organization` para `danil_edge_fetch`; las simultáneas del mismo contexto comparten la petición, una respuesta buena se reutiliza 30 s por contexto, los fallos nunca se guardan, 5xx/429/red se reintentan 3 veces con espera y jitter, y una respuesta de otra organización se descarta; `peekPlanAccess`, `clearPlanAccessCache`): recorrido de bienvenida, aviso de vencimiento junto al composer, etiquetas de organización/plan y `planKey`/`planLabel` del puente (`hasBusinessChannels` queda para el nombre comercial Business). Solo se usa para mostrar: ninguna decisión de permitir o bloquear conexiones de canales sale de aquí (autoridad única: el servidor vía el scope `messaging:channels:connect`; el aviso Pro+ con «Cambiar de organización» y «Mejorar plan» hacia `/billing?org=<orgId>` aparece solo ante `403 plan_upgrade_required` del servidor). | `src/treasury.ts`: 67-71; `src/organization-access.ts`, `src/plan-rules.ts` |
| `GET /v1/credits/transactions[?cursor=]` | `billingV2().transactions` | `src/treasury.ts`: 77 |
| `POST /v1/billing/checkout-sessions` | `checkout` (`intent: "upgrade"`), `createOrganization` (`intent: "new_organization"`, D-P15) | `src/treasury.ts`: 78-84 |
| `GET /v1/billing/checkout-sessions/{id}` | `checkoutStatus` | `src/treasury.ts`: 85-89 |
| `POST /v1/credits/purchases` · `GET /v1/credits/purchases/{id}` | `purchase`, `purchaseStatus` | `src/treasury.ts`: 90-95 |
| `GET /v1/billing/payment-links/{id}` · `POST /v1/billing/payment-links/{id}/checkout` | `paymentLink`, `openPaymentLink` (`/billing?payment_link=plnk_…`, `packages/session/src/PaymentLinkCheckout.tsx`): 404 si no existe o la persona no administra esa organización; el POST va sin cuerpo y devuelve la página de Stripe | `src/treasury.ts` |
| `POST /v1/billing/portal-sessions` | `portal` | `src/treasury.ts`: 96 |

**`danil_credits.state` en `GET /v1/credits/balance`** (contrato en `danil-contracts`; lo calcula treasury y la app nunca lo deduce del saldo ni del plan). Lo lee `danilCreditsState` (`packages/ui/src/lib/tasks/credits-access.ts`):

| Valor | Qué significa | Qué hace la app con un modelo de Danil Credits elegido |
|---|---|---|
| `available` | Hay saldo y admisión. No garantiza cada petición: con muy poco saldo, una puede recibir `402 insufficient_credits`. | Nada. |
| `no_balance` | No queda saldo para Danil Credits. | Aviso encima del composer: usar otra cuenta o conectar una; «Comprar créditos» solo para `owner` y `admin`; al resto, que lo pida a un administrador. |
| `not_admitted` | Hay otra razón, que puede ser temporal o de esa persona. Gana a `no_balance`. | El mismo aviso con otro texto y sin compra. |
| Ausente o desconocido | No lo sabemos (un servidor que aún no lo publica, sin respuesta). | Ningún aviso. No cuenta como sin saldo. |

El aviso no bloquea el envío ni cambia el modelo elegido. Mientras está a la vista, web, Desk y `/m/` vuelven a leer el saldo al regresar a la ventana y cada 30 s: se quita solo al comprar, y una relectura que falla no lo quita. El rechazo de un turno conserva su manejo; en la última fila se dice la causa que da este campo y, sin ella, «Danil Credits no aceptó este mensaje.».

Las respuestas se validan con `zod` comprobado contra `src/generated/billing.ts` mediante `fits<C>()`
(`src/treasury.ts:25-46`). `billingV2` añade `/v1/` e `Idempotency-Key` en cada escritura (`:61-63`).
Lo que la página de planes solo muestra (`seats_included`, `included_credits`, `resource_spec.ram_mib`) se lee
con `catch`: un valor raro lo oculta de la tarjeta y nunca tumba el catálogo (#1331 `06c03e0f`, `:42`).
La línea de estado del plan bajo «Tu plan: …» lee de `organization` `state`, `suspension_reason`,
`current_period_end`, `cancel_at_period_end` y los opcionales `cancel_at` y `payment_method_required`, también con
`catch`; `packages/session/src/billing-v2-status.ts` decide (método de pago pendiente, termina, se renueva o en pausa)
y, sin los dos opcionales, cae a la renovación o al fin de periodo. `cancel_at` y `payment_method_required` están en
la copia de `contract/billing-v2/` como propiedades opcionales, por delante del commit de `PIN`.
El estado de retorno web de `/billing` vive en `src/billing-route.ts`; la página, en
`packages/session/src/BillingPageView.tsx` y `BillingPlan.tsx`. Un fallo del checkout se traduce por el `code` del
borde o de treasury (`CODE_MESSAGES` en `packages/session/src/BillingPlan.tsx`: `invalid_session`,
`billing_unavailable`, `organization_reservation_limit_reached`, `idempotency_key_reused`,
`subscription_already_active`, `catalog_version_stale`, `plan_not_sellable`…) y, si no lo reconoce, por el estado
HTTP (401 sesión, 403 sin permiso, 429, ≥ 500, `TypeError` = sin red); el genérico queda al final (#1334 `4bc2a9b7`).

#### idempotency (`src/idempotency.ts`)

| Qué | Línea |
|---|---|
| `newIdempotencyKey()`: una llave nueva (`crypto.randomUUID()`) por operación lógica. La usan `edgeUntil` (`src/client.ts:95`) y `wake` de `src/machines.ts` (`:241`), que la guarda para todo su bucle. | `src/idempotency.ts`: 7 |
| `withIdempotencyKey(headers, key?)`: añade `Idempotency-Key` (la de `key` o una nueva) salvo que ya venga en las cabeceras, sin distinguir mayúsculas. La usan `src/credentials.ts:31`, `src/machines.ts:134` y `src/treasury.ts:60`. | `src/idempotency.ts`: 10-12 |

Quien reintenta una escritura guarda la llave y la vuelve a pasar; no hay reintento que estrene otra.

#### credentials (`src/credentials.ts`, `src/account-credentials.ts`, `src/seal.ts`)

`webCredentialSource` (`src/credentials.ts:19-40`) adapta el transporte de la web (cookie y CSRF) a
`CredentialSource` (`src/account-credentials.ts`, movido de `packages/computers` en F4.4). El sellado
WebCrypto (`TERMINUS-SECRET/1`) vive en `src/seal.ts`.

| Método y ruta | Cabecera | Dónde |
|---|---|---|
| `GET /v1/credentials/workspaces/{ws}/accounts` | — | `src/account-credentials.ts:201`, `:209-211` |
| `PUT /v1/credentials/workspaces/{ws}/accounts` | `Idempotency-Key` | `src/account-credentials.ts:219-223` (sellar con `PUT` es solo de Desk, `src/credentials.ts:4`) |
| `DELETE /v1/credentials/workspaces/{ws}/accounts/{credential}` | `Idempotency-Key` | `src/account-credentials.ts:226-228` |
| `DELETE /v1/credentials/workspaces/{ws}/accounts/{credential}/machines/{machine}` | `Idempotency-Key` | `src/account-credentials.ts:231-233` |
| `POST /v1/credentials/workspaces/{ws}/accounts/{credential}/machines/{machine}/restore` | `Idempotency-Key` | `src/account-credentials.ts:236-238` |

Las cuatro escrituras (`PUT`, los dos `DELETE` y `POST …/restore`) mandan la cabecera `Idempotency-Key`:
`putCredential`, `deleteCredential`, `removeCredentialMachine` y `restoreCredentialMachine` aceptan `key`
(el llamador que reintenta pasa la misma) y, si no viene, estrenan una por operación
(`src/account-credentials.ts:219-238`); `call` la pasa a `bearerCall` (`:107-108`) y
`webCredentialSource` la respeta con `withIdempotencyKey` (`src/credentials.ts:31`). Prueba:
`packages/platform-client/test/idempotency.test.ts`.

#### Otros dominios incorporados en F4.4 (`github.ts`, `github-accounts.ts`, `memory.ts`, `connections.ts`, `audit-log.ts`)

| Módulo | Rutas o contrato |
|---|---|
| `src/github.ts` | GitHub de la persona (`platform/credentials-v1`): `GET /v1/credentials/github` (estado plano), `POST /v1/credentials/github/authorize` y `DELETE /v1/credentials/github`. |
| `src/github-accounts.ts` | Pool por organización y cuenta por workspace (ola 1, D1–D6): `GET /v1/credentials/github/accounts`, `PUT …/accounts/{id}/default`, `DELETE …/accounts/{id}`, `GET`/`PUT /v1/credentials/workspaces/{ws}/github` (escrituras con `Idempotency-Key`; errores `github_workspace_blocked` y `github_account_required`). En Desk van por `danil_edge_fetch` (`deskGithubSource`; `desk_auth/session.rs` `allowed` admite esas cinco). Los consume `packages/features/settings/src/queries/github-accounts.ts` y `apps/mobile/src/app/github/[workspace].tsx`. |
| `src/credential-providers.ts` | Conectores OAuth personales por WorkOS Pipes (Lote 1 en `Configuración › Conectores`: `cloudflare`, `github`, `linear`, `jira`, `confluence`, `notion`): `GET /v1/credentials/providers`, `POST /v1/credentials/providers/{provider}/connections` y `DELETE /v1/credentials/providers/{provider}/connections/me`. Enlazable desde el chat con `danil://connect?provider=<slug>`. |
| `src/memory.ts` | `GET /v1/workspaces/{ws}/memory/{files,file,history,log}`, `PUT`/`DELETE …/file` (`:85-155`). |
| `src/connections.ts` | `GET /v1/connections`, `GET /v1/connections/capabilities`, `GET`/`PATCH`/`DELETE /v1/connections/{id}`, `GET /v1/connections/{id}/audit` (`:45-86`, cliente MCP N1 `:122-309`). |
| `src/extensions.ts`, `src/extensions-cache.ts` | Registro de extensiones por organización (`Configuración › Plugins` y compuerta I6 de Inventario en el riel): `GET /v1/extensions`, `GET /v1/extensions/resolved?surface=session`, `POST /v1/extensions/{id}/install` (una instalación nueva nace con `workspace_ids` = el workspace activo), `PUT /v1/extensions/{id}/installation/workspaces` («Disponible en», `null` = todos; solo admin) y `GET /v1/workspaces` para elegir los workspaces de la organización, `DELETE /v1/extensions/{id}`, `GET /v1/extensions/proposals`, `POST /v1/extensions/proposals/{proposal_id}:{approve,reject}` y `POST /v1/extensions/private`, con caché local de 24 h por `organization_id` y degradación segura a visible para plugins de primera parte sin caché previa. |
| `src/audit-log.ts` | Contrato de lectura `AuditLogSource` (`AuditEntry`, `AuditActorType`) para `/admin`. |
| `src/api.ts`, `src/machine.ts` | Utilidades `bearerCall`/`apiUrl`/`errorCodeOf`, estados `MachineState` y rutas heredadas `/v1/computers*` aún usadas por Desk mientras se retiran (plan 3.4). |

### Rutas `/v1` escritas fuera de `platform-client` (deuda restante de R11 / 3.4)

Con F4.4 cerrada, `packages/**` ya no importa de `apps/desktop/src/**`, `@danil/computers` ni
`@danil/fleet`. Las rutas `/v1` literales que aún quedan fuera de `packages/platform-client` se
reducen a:

| Rutas | Archivos |
|---|---|
| `/v1/computers/{id}/session` (relay heredado, lista negra R8) | `packages/features/machines/src/model/relay-frames.ts:128` |
| `/v1/identity/me` (vía `danil_edge_fetch`) | `packages/shell/src/web/window-session.tsx:164`, `packages/shell/src/shell/account-move.ts` |
| `/v1/identity/*`, `/v1/workspaces/*` en la capa de sesión web | `packages/session/src/` (`web-session-contexts.ts`, `workspace-picker.ts`, `group-account.ts`, `group-promo.ts`, `organizations.ts`, `platform-session.ts`) |
| `/v1/workspaces/preferences` | `packages/shell/src/shell/workspace-added-transport.ts` |

Pasar las rutas restantes a funciones de dominio de `platform-client` y retirar el relay `/v1/computers`
corresponde al plan front-move 3.4.

## 2. Motor RPC1 (`packages/engine-client`)

### «Tus agentes» en la barra lateral

`packages/shell/src/shell/AgentDock.tsx` presenta el catálogo existente sobre
«Tareas», con cinco agentes por página y filtros workspace, carpeta y archivos
del repositorio. Cada icono señala si alguno de sus agentes está `working`,
incluidos los de otras páginas; su etiqueta accesible enumera los nombres.
Seleccionar un origen vuelve a la primera página y conserva el orden por
presencia de `orderDockAgents`; seleccionarlo otra vez muestra todos.
`dockPagination.ts` acota la página cuando disminuye el catálogo.

La actividad corresponde al catálogo de la **carpeta activa**, que obtiene
`sidebar-dock.ts` con `list_agents` y `watchHandlerStatuses`. No agrega agentes
de carpetas o máquinas que no están en ese catálogo. La paginación y los filtros
no añaden RPC ni sondeos. Los `AgentAvatar` conservan su ícono durante los
refrescos: el `icon` que el motor devuelve para el agente (`extensions.danil.icon` de su
`agent.json`) o el respaldo; nunca por paquete ni por nombre; los indicadores de origen siguen montados al paginar.
No cambian el tema. El clic inicia la conversación existente; el menú contextual
conserva tareas, perfil y acceso a la administración de agentes.

El consumo del nuevo repositorio de agentes por workspace depende del motor y
del backend correspondientes; este componente no sustituye ni simula esa API.

### Transporte

| Qué | Dónde |
|---|---|
| `invoke(command, args, options)` es el único `invoke` de la ventana: el de Tauri (`@tauri-apps/api/core`), o la ruta por máquina si `setMachineRoute` la puso. | `src/client.ts:1`, `:42-60` |
| Con ruta por máquina, toda orden salvo `list_workspaces`, `workspaces_startup`, `list_workspace_attention` y `service_poll` captura el contexto del workspace. | `src/client.ts:40`, `:58` |
| `untilConnected`: un `engine_down` antes de que haya motor espera la conexión y repite una vez. | `src/client.ts:26-38` |
| `retrying`: 5 esperas (150 a 2.400 ms) si la orden no corrió (`app_unavailable`, `invalid_token`, `service_busy`) o si es una lectura (`list_`, `load_`, `read_`, `get_`, `*_status`) que falló con `io`, salvo `list_storage`. | `src/retries.ts:8-53` |

La ruta por máquina (relay WebSocket y ticket) **no está en `engine-client`**: la arman
`packages/features/machines/src/queries/router.ts` (con `context-router.ts`, `context-relay*.ts` y
`relay.ts`) y `packages/shell/src/web/window.tsx` sobre el núcleo de flota y relay en
`packages/features/machines/src/model/fleet/` y `packages/features/machines/src/queries/relay.ts`.

Tras F4.4, `engine-client` ya no importa de `apps/desktop/src/lib/`: consume
`packages/session/src/{engineConnection,workspace-context}.ts` y
`packages/ui/src/lib/{taskMentions,errorCode}.ts` (`src/client.ts:2-8`, `src/retries.ts:1`).

### Contrato

- El manifiesto del motor está en `apps/desktop/src-tauri/crates/engine-protocol/commands.json`
  (`rpc_version` 1, 547 comandos y 36 eventos, `source_commit` b40d3499; SHA-256 `3aa165a2…`). `danil-engine`
  `dev` `6709fdc6` retira `github_account_set_areas` y su huella es `bb3570fc…` (546 comandos): la copia de este
  repo y `apps/desktop/danil-engine.lock` (motor `bc473ea8`, contrato `46798e86…`) no la recogen todavía.
- `engine-client` **no se genera de él**: `invoke` recibe el nombre como `string` y el resultado como
  genérico. No hay `contract/`, `src/generated/` ni `CONTRACT_HASH`, y el R7 de `verify-front` pasa
  porque no encuentra `generated/contract.ts` (`scripts/verify-front/r7-r8.mjs`).
- Cliente tipado y generado del manifiesto: **propuesta** (plan front-move 4.2).

### Extensiones fuera de la huella

Las órdenes aditivas del motor viven en `apps/desktop/src-tauri/crates/engine-protocol/extensions/*.json`
(lista `EXTENSIONS` en `crates/engine-protocol/src/lib.rs`): no entran en el hash del contrato
(`status.contract`), la ventana las despacha igual y, con un motor que no las conoce, la orden falla sola y la
función se apaga. Las de archivos sin tope:

| Extensión (`features`) | Órdenes | Qué hacen |
|---|---|---|
| `attachment_url_v1` (#1322, #1326) | `attachment_fetch_start { url, nombre, size?, project? }`, `attachment_fetch_status { id }`, `attachment_fetch_cancel { id }`, `attachment_upload_part { path, offset, length, url }` | El motor baja en segundo plano una URL GET prefirmada del bucket de subidas (`danil-task-uploads-*`) a `<workspace>/attachments/<id>/`, y sube un tramo de un archivo de su disco a una URL PUT prefirmada (Desk sube así sus adjuntos). Solo https a esos hosts, sin redirecciones; el único límite es el disco (`disk_quota_exceeded`). |
| `download_url_v1` (#1337) | `artifact_upload_part { referencia, offset, length, url }`, `tree_upload_part { project, session, tree, path, offset, length, url, revision }` | El motor sube un tramo de una versión sellada de un artefacto o de un archivo del árbol directo a una URL PUT prefirmada del mismo bucket, en streaming y con 3 reintentos ante 5xx o cortes. Mismo filtro de hosts (`url_not_allowed`). |

- Las seis están en la lista cerrada del teléfono y del relay (`APP_READS`, `packages/engine-client/src/commands.ts`);
  las que usa `/m` están anotadas en `apps/mobile/docs/mobile.md`.
- Los tres `*_upload_part` llevan el plazo largo de la flota, no el de una acción (`SLOW_ACTIONS` y `deadlineOf` en
  `packages/features/machines/src/model/fleet/deadlines.ts`, usado por `fleet.ts`); `artifact_upload_part` y
  `tree_upload_part` además son pasivos (`PASSIVE`: no encienden una VM apagada; fallan con `machine_off`).
- Quien llama sabe si la máquina las tiene por `features` de la fila de máquina (`supportsLargeUpload`,
  `ATTACHMENT_URL_FEATURE`) o probando la orden (`engineUploadsParts`, `packages/host/src/large-download.ts`).

### Comandos por paquete

Los nombres literales de `invoke("…")` en `src/` de cada paquete (sin tests), contados con
`grep -rhoE '\binvoke(<[^>]*>)?\(\s*"[a-z_0-9]+"'`. Quedan fuera las llamadas con nombre en variable.
En total son 409 nombres. 332 están en `commands.json` y 77 no aparecen ahí (por ejemplo `window_*`,
`tray_*`, `launcher_*`, `wsl_*`, `guest_*`, `danil_edge_fetch`, `danil_sign_in*`, `task_lifecycle_*` y
`set_agent_icon`, que el motor aún no publica: lo anuncia `agent_icon_v1`).
Clasificar esos 77 (comandos de la ventana Tauri o del motor sin manifiesto) está **pendiente**.

| Paquete | N | Comandos |
|---|---|---|
| `features/artifacts` | 10 | `artifact_history`, `artifact_read_part`, `download_artifact`, `open_external`, `prepare_print`, `preview_file`, `publications_of`, `read_version`, `record_export`, `restore_version` |
| `features/chat` | 59 | `account_limits`, `add_folder`, `add_repo_url`, `answer_question`, `answer_shell_output`, `ask_side_question`, `attach_repo`, `call_mcp_app_tool`, `cancel_question`, `chat_visual_part`, `close_mcp_app`, `git_host_areas`, `git_host_projects`, `guardar_adjunto`, `guardar_imagen_pegada`, `has_mcp_app`, `inject_message`, `list_accounts`, `list_active_turns`, `list_agents`, `list_live_turns`, `list_sources`, `list_spaces`, `list_task_mentions`, `list_workspaces`, `load_history`, `load_queue`, `load_session`, `mcp_login`, `open_external`, `pending_requests`, `prepare_attachments`, `preview_file`, `read_mcp_app`, `read_mcp_app_resource`, `reintentar_reanudacion_por_entregas`, `repo_branches`, `respond_permission`, `run_shell_command`, `save_queue`, `send_message`, `service_filter`, `service_poll`, `session_folder`, `set_agent_model`, `set_effort`, `set_permission_mode`, `set_session_model`, `set_session_provider`, `site_sweep`, `sleep_session`, `stop_shell_command`, `tree_open_external`, `tree_show`, `turn_authors`, `window_ready`, `window_vitals`, `workspaces_startup`, `write_shell_input` |
| `features/code` | 36 | `kn_cloud_start`, `kn_cloud_state`, `kn_finish`, `kn_pending`, `kn_status`, `kn_update`, `list_task_trees`, `office_preview`, `open_external`, `open_file_external`, `preview_file`, `preview_tree_files`, `preview_tree_folder`, `preview_tree_show`, `site_close`, `site_hide`, `site_open_local`, `site_place`, `site_zoom`, `tree_changes`, `tree_create_file`, `tree_create_folder`, `tree_delete`, `tree_files`, `tree_folder`, `tree_git_status`, `tree_office_preview`, `tree_open_external`, `tree_patch`, `tree_read_part`, `tree_rename`, `tree_show`, `tree_summary`, `tree_write`, `unwatch_task_tree`, `watch_task_tree` |
| `features/composer` | 5 | `list_models`, `list_permission_modes`, `list_providers`, `list_slash_menu`, `list_surfaces` |
| `features/machines` | 42 | `account_relay_token`, `danil_connect_status`, `danil_connected_status`, `danil_edge_fetch`, `danil_session_status`, `danil_sessions`, `danil_workspace_account`, `guest_call`, `guest_channels`, `guest_children`, `guest_copy_folder`, `guest_events`, `guest_remove`, `guest_start`, `guest_sync_spaces`, `list_activity`, `list_projects`, `list_spaces`, `list_workspaces`, `machine_list`, `open_external`, `read_activity`, `read_activity_log`, `remove_account`, `state_machines`, `work_cancel`, `work_export`, `work_import`, `work_key`, `work_read_part`, `work_status`, `work_write_part`, `wsl_catalog`, `wsl_connect`, `wsl_distro_user`, `wsl_enable`, `wsl_install`, `wsl_job_dismiss`, `wsl_job_pause`, `wsl_reboot`, `wsl_resume_forget`, `wsl_state` |
| `features/onboarding` | 59 | `account_status`, `add_account`, `add_workspace`, `adopt_system_session`, `cancel_browser_login`, `cancel_google_drive_login`, `cancel_install`, `cancel_login`, `check_google_drive`, `connect_api_key`, `connect_git_host`, `connect_known_mcp`, `discard_account`, `disconnect_git_host`, `disconnect_google_drive`, `disconnect_known_mcp`, `finish_browser_login`, `finish_google_drive_login`, `google_drive_desktop_status`, `google_drive_status`, `install_gh`, `install_google_drive`, `install_google_drive_desktop`, `install_integration`, `install_provider`, `install_size`, `install_zotero`, `list_accounts`, `list_git_hosts`, `list_integrations`, `list_known_mcp`, `list_mcp_providers`, `list_providers`, `list_surfaces`, `list_system_sessions`, `list_workspaces`, `login_account`, `mcp_login`, `open_external`, `open_google_drive_desktop`, `open_zotero`, `provider_download_size`, `remove_account`, `rename_workspace`, `set_active_account`, `set_active_workspace`, `set_google_drive_desktop_use`, `set_integration_enabled`, `set_provider_consent`, `set_workspace_language`, `start_browser_login`, `start_google_drive_login`, `submit_login_code`, `sync_zotero_bibs`, `uninstall_integration`, `unlink_zotero_bib`, `workspaces_startup`, `zotero_bib_links`, `zotero_status` |
| `features/projects` | 69 | `account_relay_token`, `add_repo_url`, `attach_known_source`, `attachment_preview`, `cancel_project_clone`, `create_agent`, `create_project`, `create_space`, `danil_workspace_account`, `delete_agent`, `delete_memory_entry`, `delete_project`, `detach_session_source`, `detach_source`, `discard_task_changes`, `export_chat`, `finish_task`, `get_project_directory`, `git_host_areas`, `git_host_projects`, `keep_awake_status`, `list_agent_status`, `list_agents`, `list_live_sessions`, `list_memory_entries`, `list_project_repositories`, `list_projects`, `list_source_branches`, `list_sources`, `list_spaces`, `list_task_trees`, `move_session`, `move_task_to_space`, `open_external`, `prepare_attachments`, `preview_file`, `project_base_branches`, `project_clone_status`, `project_setup_command`, `recreate_task_work`, `rename_project`, `rename_session`, `rename_space`, `reuse_project`, `save_agent_declaration`, `save_agent_profile`, `set_agent_background`, `set_agent_hidden`, `set_agent_icon` (pendiente de `agent_icon_v1`), `set_agent_model`, `set_keep_awake`, `set_project_base_branch`, `set_project_setup_command`, `set_project_work_tree`, `set_session_pinned`, `set_session_stage`, `set_source_branch`, `set_space_folders`, `set_task_archived`, `start_project_clone`, `task_blockers`, `task_history`, `task_lifecycle_apply`, `task_lifecycle_preview`, `telegram_disable`, `telegram_set_token`, `telegram_start_pairing`, `telegram_status`, `write_memory_entry` |
| `features/settings` | 153 | `account_credential_delete`, `account_credential_remove_machine`, `account_credential_restore_machine`, `account_credentials_list`, `account_credentials_upload`, `account_limits`, `account_relay_token`, `account_status`, `add_account`, `add_folder`, `add_mcp_servers`, `add_repo_url`, `add_skill_source`, `attach_repo`, `cancel_browser_login`, `cancel_install`, `cancel_login`, `check_environment`, `check_git_host`, `check_integration`, `check_mcp`, `clear_free_router_grant`, `connect_git_host`, `connect_known_mcp`, `danil_account_refresh`, `danil_account_remove_photo`, `danil_account_set_photo`, `danil_connect_start`, `danil_disconnect`, `danil_session_status`, `danil_set_default_account`, `danil_sign_in`, `danil_sign_out`, `danil_workspace_account`, `delete_agent`, `delete_project`, `discard_account`, `disconnect_git_host`, `disconnect_known_mcp`, `env_secret_remove`, `env_secret_set`, `env_secrets_list`, `finish_browser_login`, `free_router_binding`, `get_profile`, `get_project_directory`, `get_radiant_identity`, `git_host_areas`, `git_host_available_areas`, `git_host_projects`, `github_account_authorize`, `github_account_changed`, `github_account_disconnect`, `github_account_status`, `handler_action`, `install_gh`, `install_integration`, `install_language_pack`, `install_provider`, `install_size`, `install_tool`, `list_accounts`, `list_dependencies`, `list_governed_mcp_logins`, `list_integrations`, `list_known_mcp`, `list_language_packs`, `list_local_orchestrators`, `list_machine_agents`, `list_mcp_providers`, `list_mcp_servers`, `list_models`, `list_projects`, `list_providers`, `list_radiant_connections`, `list_radiant_workspaces`, `list_skill_sources`, `list_source_skills`, `list_sources`, `list_surfaces`, `list_workspaces`, `local_orchestrator_connect`, `local_orchestrator_disconnect`, `login_account`, `mcp_login`, `mcp_logout`, `open_external`, `prepare_runtime`, `preview_file`, `prove_free_router_binding`, `radiant_cancel_login`, `radiant_connect_account`, `radiant_govern_disable`, `radiant_govern_enable`, `radiant_govern_refresh`, `radiant_login`, `radiant_logout`, `radiant_select_organization`, `radiant_select_workspace`, `radiant_set_server`, `radiant_status`, `radiant_usage_set_opt_in`, `radiant_usage_status`, `release_free_router_owner`, `remove_account`, `remove_language_pack`, `remove_mcp_server`, `remove_skill_source`, `remove_source`, `remove_workspace`, `rename_project`, `rename_workspace`, `repo_branches`, `restart_app`, `resume_awaiting_quota`, `select_git_host_area`, `service_cancel_update`, `service_poll`, `service_prepare_update`, `set_active_account`, `set_active_workspace`, `set_api_key`, `set_free_router_grant`, `set_free_router_union`, `set_integration_enabled`, `set_memory_provider`, `set_profile`, `set_project_directory`, `set_provider_consent`, `set_root`, `set_skill_source_enabled`, `set_source_skill`, `set_workspace_host_github`, `set_workspace_language`, `set_workspace_logo`, `set_workspace_logo_png`, `set_workspace_output_language`, `set_workspace_permission_mode`, `set_workspace_worktrees_root`, `setup_required`, `skill_source_freshness`, `source_detail`, `source_freshness`, `start_browser_login`, `submit_login_code`, `tasks_awaiting_quota`, `uninstall_integration`, `uninstall_source_skill`, `update_install`, `update_integration`, `update_skill_source`, `update_source`, `workspaces_startup` |
| `features/sites` | 8 | `site_close`, `site_go`, `site_hide`, `site_navigate`, `site_open`, `site_open_external`, `site_place`, `site_reload` |
| `features/task-queues` | 4 | `get_turn`, `queue_resume`, `stop_turn`, `stop_turn_if` |
| `features/workspaces` | 5 | `list_mentions`, `list_workspaces`, `load_session`, `session_usage`, `set_workspace_source` |
| `shell` | 62 | `account_limits`, `account_request_settle`, `account_request_take`, `account_status`, `adopt_account_workspace`, `adoption_candidates`, `adoption_proof`, `archived_tasks`, `cli_task_opened`, `close_port`, `close_process`, `collect_orphans`, `create_account_workspace`, `danil_edge_fetch`, `danil_session_status`, `danil_sign_in`, `danil_sign_out`, `delete_space`, `empty_build_cache`, `engine_adoption_retry`, `engine_adoption_status`, `engine_update`, `engine_update_status`, `keep_awake_status`, `kn_pending`, `kn_update`, `launcher_continue`, `launcher_state`, `list_accounts`, `list_agents`, `list_delegated_sessions`, `list_live_turns`, `list_ports`, `list_sources`, `list_storage`, `list_workspace_attention`, `list_workspaces`, `machine_list`, `mark_task_seen`, `open_external`, `preview_file`, `quit_completely`, `reclaim_storage`, `request_close`, `reseal_account_workspace`, `restart_app`, `set_active_workspace`, `set_free_router_union`, `set_keep_awake`, `site_open_external`, `source_freshness`, `space_delete_preview`, `stop_task_processes`, `task_coordinator`, `tray_notify`, `tray_update`, `update_install`, `update_pending`, `update_source`, `window_background`, `window_painted`, `window_to_background` |
| `session` | 1 | `danil_sign_in_complete` |
| `platform-client` | 1 | `danil_edge_fetch` |
| `ui` | 5 | `file_size`, `office_preview`, `open_external`, `open_file_external`, `preview_file` |

`features/composer` llama desde `queries/store.ts`; `features/task-queues` desde `queries/engine.ts`.
`conversation-handoff`, `drafts`, `screen`, `service-stream`, `tabs`, `viewers` y `workspace` no
invocan ningún comando. `packages/ui` todavía invoca cinco (deuda de R4).

### Disco de la máquina: `storage_status` y `disk_full` (plan «disco lleno» E4, P0 2026-11-30)

El motor anuncia cuánto disco le queda a la persona (E2.4) y falla con `disk_full` cuando no puede escribir
(E2.1). **Todo es opcional:** un motor anterior no manda nada y no se pinta nada; Desk no se recompila para que
funcione cuando el motor lo publique. El motor aún no lo publica: lo que aquí se lee está probado con respuestas
simuladas con la forma del plan.

**Contrato (plan #480):** un solo campo, `storage_status: { level, used_bytes?, quota_bytes?, source? }`, en
`machine_resources` (de `list_workspaces`) y con la misma forma en `status`. Nada más cuenta: ni `storage`, ni un
`level` por disco.

- `machine_resources.storage` **es y sigue siendo la lista de discos** (`danil-engine`
  `workspace/machine_resources.rs:7`) y la ventana instalada la recorre (`.find`, `.map`, `.length`). Los recorridos
  usan `disksOf`, que trata cualquier otra forma como «sin discos» en lugar de romper.
- `level`: `ok`, `warn`, `critical` o `full`. Otro valor, o sin `level`, no avisa. Una cifra ausente, negativa o no
  numérica quita solo las cifras del aviso (`*_plain`); `quota_bytes` 0 es desconocida.
- Se parsea una vez, sin imports, en `packages/ui/src/lib/disk-space.ts` (`parseStorageAlert`, `storageAlertOf`,
  `storageNotice`, `worstStorage`, `isDiskFull`, `disksOf`). Ahí está también lo que comparten la ventana y el
  teléfono: la comparación (`sameStorageAlert`, `withStorageAlert`) y qué avisos cerrados siguen valiendo
  (`keepDismissed`). El teléfono lo recibe por `@danil/design`.

Cómo se lee, sin encender nada:

- **Desk y web:** el panel «Máquinas» del riel (`packages/shell/src/shell/storage-state.ts`, `readSummary`) lee
  `list_workspaces` de cada máquina encendida con `machine_usage_v1` cada minuto, al abrir el panel y con el evento
  `machine-usage`, y deja el nivel en `packages/features/machines/src/queries/storage-alerts.ts` (`noteStorage`). Una
  copia del relay (`cached_at`, apagada) o una máquina que se apaga lo borran; una lectura que falla conserva el último.
- **`/m`:** `apps/mobile/src/lib/storage.ts` (`readStorageLevels`) hace lo mismo cada minuto con la app activa
  (`ui/StorageNotice.tsx`), solo con las máquinas `on`.

Qué se pinta (componentes y tokens existentes, sin diseño nuevo). Nada que no se cierre queda sobre un control ni
sobre la conversación:

| Nivel | Desk y web | `/m` |
|---|---|---|
| `warn` | `Toast` de la pila (`packages/shell/src/shell/StorageNotice.tsx`, en `src/app/principal.tsx`) con uso, tope y la máquina; se cierra y vuelve si la máquina cambia de nivel y regresa a `warn` | tarjeta de la pila de avisos (`ui/NoticeStack.tsx`, junto a `ActivityNotice` y `UpdateNotice`, sin encimarse), con «×» y la misma regla |
| `critical` | nota del compositor de la conversación de esa máquina (`FailureNote` en `features/chat/src/screens/chat-composer.tsx`, prop `diskNote`), donde van los otros avisos de la máquina, y el punto rojo del botón «Máquinas» del riel (`shell/Storage.tsx`, con el aviso en su título) | nota en el flujo: en el inicio, en las notas de arriba del cuadro; en la tarea, junto a las notas de la máquina (`storageNote`) |
| `full` sin turno vivo | lo mismo que `critical`, con la frase «Tu máquina no tiene espacio. Estamos liberando espacio.» | lo mismo, en color de error |
| `full` con turno vivo | la tarea lo dice en lugar del indicador (`MachineWaitStatus.phase = "no_space"` en `components/TurnStatus.tsx`, por `machineWait`), sin repetirlo en el compositor; y el punto del riel | `ui/chat/TurnStatus.tsx` (`noSpace`) en lugar de los puntos, también con texto en curso o una fila de trabajo viva, que dejan de animarse |

La máquina de la conversación es la de la tarea; sin tarea, la del borrador; si no se sabe, la de esta ventana
(`packages/shell/src/shell/storage-notices.ts`, `createDiskForChat`). El chat no lee estado de máquinas: lo recibe del
shell por props (R3). La pila y el riel avisan del peor nivel entre las máquinas encendidas.

`disk_full` (código del cable, clave del motor `cli.error.disk_full`, `detail { path, os_error }`):

- `isDiskFull` lo reconoce como código o clave, `{ code }`, `{ message_key }`, `what.clave` o envuelto en `detail`
  (`operation_failed`, `command_failed`, hasta cuatro niveles). Los adjuntos conservan `disk_quota_exceeded`.
- Desk y web: `whatOf` de `packages/ui/src/lib/failure.ts` (lo usan `prosaDe`, `asFailure` y `claveDe`) y `named`
  del router de la flota (`packages/features/machines/src/queries/router.ts`) lo traducen a la frase de `full`.
  El diagnóstico (`detail`) conserva lo que mandó el motor.
- `/m`: `failureKey` (`apps/mobile/src/lib/failureNotice.ts`) devuelve esa clave y las cinco pantallas que la usan
  dicen la frase en lugar de «task.error».

Claves (iguales en es y en, en Desk, web y `/m`; `WORDS` de `packages/ui/src/words*.ts` para el teléfono):
`shell.machines.storage.warn` (`{used}`, `{quota}`), `shell.machines.storage.warn_plain`,
`shell.machines.storage.critical` (`{used}`, `{quota}`), `shell.machines.storage.critical_plain`,
`shell.machines.storage.full` (lo que se pinta, en `shell.json`, que está desde el primer pintado) y
`cli.error.disk_full` (la del motor, en `cli.json`, que se carga aparte; misma frase).

**Pendiente:** que E2.4 publique `storage_status` en `machine_resources` y en `status`.

### Eventos

El manifiesto trae 36 eventos (`events` en `commands.json`). Qué eventos escucha cada feature no está
inventariado aquí: **pendiente**.
