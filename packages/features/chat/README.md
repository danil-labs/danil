# @danil/feature-chat

## Qué hace
Pantalla principal de conversación con el agente y compositor de tareas («¿Qué resolvemos?»).
Gestiona streaming reactivo con cursor, máquina causal de turnos, visualización de razonamiento, deltas y aprobaciones de seguridad.

## Qué expone
Exporta desde `src/index.ts`:
- Modos y estado: `modoInicial`, `modoRecordado`, `recordarModo`, `guardable`.
- Tipos de traspaso y cola: `HandoverPending`, `Encolado`, `Msg`.
- Pantalla y componentes: `Chat`, `PendingHandoff`, `TaskLocation`, etc.

- Adjuntos sin tope (#1322, #1326): `model/attachmentRoute.ts` (`resolveAttachmentRoute`: `bytes` hasta 11 MiB y tipo admitido, `parts` en lo demás, `updating` solo si consta que la máquina no anuncia `attachment_url_v1`; `ATTACHMENT_URL_FEATURE`, `supportsLargeUpload`) y `queries/largeAttachments.ts` (`createLargeAttachments`: sube por partes a S3 y la máquina lo trae; en Desk el `PUT` de cada parte lo hace el motor de la ventana con `attachment_upload_part`). `model/multipartUpload.ts` solo reexporta `packages/platform-client/src/multipartUpload.ts` (#1337). De Desk a otra máquina, todo lo que no es imagen va siempre por partes y sin leerlo con `preview_file`; `chat.attachments.remote_unsupported` solo sale si el motor de allá consta que no trae archivos por URL, nunca por un fallo de lectura ni porque aún no se sepa qué anuncia. Llenar el disco dice «cuota de disco» (`chat.attachments.disk_full`), nunca «archivo demasiado grande».
- Vista previa de un adjunto de Office (`screens/Attachments.tsx`, `model/officeView.ts`): `loadOfficeView` pide el PDF a la máquina de la tarea con `office_preview` (y, en Desk, después a la de la ventana). Sin PDF, un `.xlsx` se lee aquí (`parseXlsxTable`) y `screens/SheetPreview.tsx` enseña su primera hoja como tabla y dice qué falta. Lo que no se puede dibujar dice `chat.attachments.no_preview` y ofrece «Descargar»; `chat.attachments.missing` queda solo para el archivo que la máquina ya no tiene. Las extensiones son `isOfficeExtension` (`packages/ui/src/lib/preview.ts`), las mismas que acepta el motor.
- Disco de la máquina (plan «disco lleno» E4): el chat no lee estado de máquinas. El shell le pasa `machineWait` con la fase `no_space` (`full` con turno vivo: `components/TurnStatus.tsx` dice «Tu máquina no tiene espacio. Estamos liberando espacio.» en lugar del indicador) y `diskNote` (`critical`, o `full` sin turno vivo: un `StatusNote` en el compositor, `screens/chat-composer.tsx`). Ver [docs/API.md](../../../docs/API.md) § «Disco de la máquina».

- Aviso de vencimiento junto al composer (onboarding web de Mauricio, F6): `screens/PlanNotice.tsx`, montado encima del formulario en `screens/chat-composer.tsx` (que solo gana `data-composer` y el montaje; el envío no cambia). `model/plan-notice.ts` decide por plan y rol con el `PlanAccess` del contexto activo (`activeWorkspaceContext`, relee al cambiar `props.workspaceId` y suelta la lectura anterior); el nombre Business sale de `hasBusinessChannels` (`platform-client/src/plan-rules.ts`). `GET /v1/billing/organization` está permitido en `danil_edge_fetch` (solo lectura del plan de la organización activa):
  - Team, Business o Enterprise en `state: "suspended"`: si `payer.is_you`, solo «Reactivar plan» (`/billing?org=…`; Desk lo abre en el navegador con `return=desk`). Si no paga o no se sabe, «comunícate con el administrador» y «Ir a mi cuenta personal» (con el selector de organizaciones de la ventana; sin selector u organización personal, sin botón). Ninguna acción de cobro para el miembro.
  - Pro en `state: "suspended"`: «Reactivar Pro» (`/billing?org=…&plan=pro`) y, donde se ofrece descargar la app (`appDownloads`, la web), «Descargar Danil Desktop». Con `GET /v1/credits/balance` distingue lo comprado de lo incluido; si falta el comprado, no se enseña la línea.
  - Nunca «Descargar copia» ni días de conservación: los respaldos los define Infra.
  - **Pendiente:** «Pro vencido que ya volvió a Free» (`plan_key: "free"`, `state: "none"`) no se distingue de un Free normal en `GET /v1/billing/organization`; hace falta que treasury publique el plan anterior para avisarlo.
- Aviso de Danil Credits sin saldo o no admitido: `screens/CreditsGate.tsx`, en el sitio de `PlanNotice` cuando no hay aviso de plan (nunca salen los dos) y solo con un modelo de Danil Credits elegido. La causa la da treasury (`danil_credits.state`, `queries/danil-credits-balance.ts`); sin ella no sale. Con el aviso a la vista se relee al volver a la ventana y cada 30 s, y se quita solo al comprar; una relectura que falla no lo quita. En Desk la lectura no lleva clave de organización: al quedarse sin nadie que escuche el cambio, se olvida. «Agregar créditos» se oculta a quien se sabe que no puede comprar (`recharge()` de la misma lectura). Reglas en [docs/API.md](../../../docs/API.md) § «Borde `/v1`».
- Conexión de canales (`screens/MessagingConnectCard.tsx`, `model/messagingMcpApp.ts`, `queries/messaging-connect.ts`): «Conectar» siempre abre el flujo normal sin consultar el plan ni bloquear en el cliente; si el servidor rechaza la creación de la sesión (`POST /connect-sessions`, vía `messaging_connect_channel_start`) con `403 plan_upgrade_required` (autoridad: scope `messaging:channels:connect`), `deriveInitialConnectPhase` traduce ese error de creación a `plan_upgrade_required` y muestra `ChannelsUpgradeNotice` con «Cambiar de organización» y «Mejorar plan» (`/billing?org=<orgId>`).

- Copia reciente y salida (como Orca): el motor de la máquina sigue siendo la fuente de verdad; nada se guarda en la nube.
  - `model/offline-copy.ts` y `queries/offline-copies.ts`: lo último que se leyó en vivo de cada tarea, en IndexedDB (memoria si no hay), con clave persona + contexto + workspace + máquina + tarea; 12 tareas por workspace y contexto, 80 turnos y 1 MB por tarea, 5 MB en total, y sale la menos usada. Solo la conversación y con qué corre: sin material ni rutas.
  - `queries/threads-offline.ts` envuelve el núcleo de hilos (`threads-store.ts`): pinta la copia mientras llega la lectura, y si la máquina no contesta (`machine_off`, `machine_timeout`, `machine_lost`, `app_unavailable`…) la enseña de solo lectura con «Tu {máquina} está desconectada. Esto es lo último que se vio.» (`components/OfflineCopy.tsx`, montado por la celda del chat). Al volver la máquina (`machineOn`, el evento `online` o cada 15 s) la lectura en vivo la reemplaza.
  - `model/outbox.ts` y `queries/outbox.ts`: un envío a una tarea cuya máquina no contesta no falla; queda «Pendiente de enviar» con «Cancelar» (`send-outbox.ts`, `send-failure.ts`), guardado por persona (`chat.outbox`). Sale en orden y una vez: la clave es el `clientMessageId` de `send_message` con los mismos argumentos (modo y modelo del momento de escribir), cada paso se guarda antes de la llamada (`queued` → `sending` → fuera), y lo incierto (`unconfirmed`, o `sending` tras cerrar la ventana) relee la tarea antes de repetirse. Solo texto: con adjuntos el envío falla como antes.
  - `queries/subtask-send.ts` (la usan la ventana, la salida y `/m/`): un mensaje a una subtarea lo entrega el motor a la tarea que la abrió, y hay motores que lo guardan en la subtarea antes de que esa entrega se rechace. Como ninguno declara qué hace, un rechazo se comprueba en la conversación (`load_session`, el mismo texto después del último turno conocido, `model/delivered.ts`): si no quedó, sigue el reintento de siempre; si quedó, `chat.subtask.saved` y el texto no vuelve a la caja ni a la cola; si no se pudo saber, `chat.subtask.unknown` y el texto se conserva. Un mensaje sin texto (la respuesta a una pregunta, solo adjuntos) no se distingue de otro: con un turno nuevo es `unknown`. Los dos avisos no se repiten solos y no ofrecen «Reintentar» (`noRetry` en la salida; en la cola del teléfono, el mensaje queda a la vista y la persona decide). Lo incierto de la salida sigue la misma regla, y con una copia de la máquina apagada espera. Con la máquina apagada y un modelo del Router IA gratis, primero se enciende esa máquina y se espera el pase; si no enciende, el envío sigue y dice qué pasó. Lo que el motor repite desde su propia cola no pasa por aquí.

## Qué consume
- `@danil/engine-client`, `@danil/platform-client`, `@danil/ui`.
- `packages/ui/src/lib/chat`, `packages/engine-client` (history), `packages/ui` (`src/lib/tasks/index.ts`), `@danil/protocol`.
- `apps/desktop`.

## Qué contratos toca
- Rutas `/v1` del borde: ninguna escrita aquí; `/v1/workspaces/{id}/uploads…` a través de `platform-client` (`uploads.ts`), y `GET /v1/billing/organization` y `GET /v1/credits/balance` (`organization-access.ts`) para el aviso de vencimiento.
- Comandos RPC1 del motor: `load_session`, `send_message`, `stop_turn`, `respond_permission`, `answer_question`, `call_mcp_app_tool`, `close_mcp_app`, `chat_visual_part`, `account_limits`, `guardar_adjunto`, `office_preview`, etc.; con `attachment_url_v1`: `attachment_fetch_start`, `attachment_fetch_status`, `attachment_fetch_cancel` y `attachment_upload_part`.

## Qué falta según la fase 2 del plan
- Fase 2.1: `ProgressRing` sube a `packages/ui`.
- Fase 2.4: `DelegatedReference` y `DelegatedSkeleton` se mueven a `features/projects`; eliminar 131 imports cruzados hacia otras features (R3).
- Fase 2.6: partir `src/screens/Chat.tsx` (3.843 líneas) en archivos menores a 400 líneas (R6).
- Fuente y detalle: [INVENTORY.md](./INVENTORY.md).

Los módulos `model/activityNarration.ts` y `activityPresentation.ts` adaptan los
tipos de esta feature al núcleo puro compartido de `packages/ui/src/lib/chat`.

`src/queries/resync-policy.ts` reúne las reglas del respaldo de `resync.ts`: cuándo los turnos vivos
se reconcilian por eventos (`light_state_v1` en todas las máquinas conectadas), el sondeo solo con la
pestaña visible y el cooldown de 30 s de `focus` / `visibilitychange`.

Hilos en memoria (Ola 1B): `src/model/threadLru.ts` es el LRU puro (`touch`, `sync`, `forget`,
`planEviction`, `MAX_CACHED_HIDDEN = 8`) y `src/queries/thread-cache.ts` lo aplica a `threads-store-core.ts`.
Además del cupo hay un tope de peso para los ocultos juntos (`MAX_CACHED_HIDDEN_WEIGHT`, 8 Mi caracteres
estimados por `src/model/threadWeight.ts`); el oculto más reciente se queda aunque lo pase él solo.
Solo se sueltan los hilos ocultos sin protección más allá del tope: su fila en `rows()`, su `HistoryPager`
(cerrado), su proyecto de historia, `assistantHistory` y las marcas de antiguos, recientes y cola suelta vacía.
Nunca se tocan las filas del riel, las pestañas ni los borradores. Están protegidos (y no gastan cupo) la tarea
abierta, el borrador `""`, `protectedSessions` (vivas, toda subtarea que un panel lateral conserva
—`archivosDeTarea.subtaskSessions()`— y permisos pendientes, que inyecta `App.tsx` por `desk-strip.ts`), los
turnos vivos, los envíos optimistas sin asentar, las preguntas en vivo, la carga en vuelo, la lectura lejos del
final y una cola suelta no vacía. `handovers()` (`traspasos`) no protege: es metadato del motor (si se puede
traspasar, con qué proveedor y modelo), no un proceso pendiente; un traspaso en curso detiene un turno vivo, que
ya está protegido por `liveThreads`.
La recencia sube al aceptar una lectura y al abrir una tarea (`threads.touch` en `abrirSesion`, también en un
acierto de caché). La poda corre en transiciones explícitas (`acceptSession`, `finishActivity`,
`saveWorkspace`), nunca en un `createEffect`. Al cambiar de workspace, el saliente y los guardados conservan solo
sus hilos vivos o con envíos sin asentar; sus pagers se cierran (solo cancela lecturas en vuelo, siguen
sirviendo) y los demás se sueltan. Un hilo soltado no vuelve a pintarse por escrituras de fondo (eventos,
`appendLive`, `question`, `replay`, `finishSteps`), ni en el workspace abierto ni en otro, aunque arranque un
turno nuevo: hasta que una lectura completa lo acepta, solo lo pinta la pestaña abierta, y `abrirSesion` lo lee
entero (historial previo más el turno nuevo).
