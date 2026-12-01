# @danil/feature-chat

## Qué hace
Pantalla principal de conversación con el agente y compositor de tareas («¿Qué resolvemos?»).
Gestiona streaming reactivo con cursor, máquina causal de turnos, visualización de razonamiento, deltas y aprobaciones de seguridad.

## Qué expone
Exporta desde `src/index.ts`:
- Modos y estado: `modoInicial`, `modoRecordado`, `recordarModo`, `guardable`.
- Tipos de traspaso y cola: `HandoverPending`, `Encolado`, `Msg`.
- Pantalla y componentes: `Chat`, `PendingHandoff`, `TaskLocation`, etc.

- Adjuntos sin tope (#1322, #1326): `model/attachmentRoute.ts` (`caminoDeArchivo`: `bytes` hasta 11 MiB y tipo admitido, `partes` si la máquina anuncia `attachment_url_v1`, `actualizando` si no; `ATTACHMENT_URL_FEATURE`, `aceptaGrandes`) y `queries/largeAttachments.ts` (`createLargeAttachments`: sube por partes a S3 y la máquina lo trae; en Desk el `PUT` de cada parte lo hace el motor de la ventana con `attachment_upload_part`). `model/multipartUpload.ts` solo reexporta `packages/platform-client/src/multipartUpload.ts` (#1337). Llenar el disco dice «cuota de disco» (`chat.attachments.disk_full`), nunca «archivo demasiado grande».
- Disco de la máquina (plan «disco lleno» E4): el chat no lee estado de máquinas. El shell le pasa `machineWait` con la fase `no_space` (`full` con turno vivo: `components/TurnStatus.tsx` dice «Tu máquina no tiene espacio. Estamos liberando espacio.» en lugar del indicador) y `diskNote` (`critical`, o `full` sin turno vivo: una `FailureNote` en el compositor, `screens/chat-composer.tsx`). Ver [docs/API.md](../../../docs/API.md) § «Disco de la máquina».

## Qué consume
- `@danil/engine-client`, `@danil/platform-client`, `@danil/ui`.
- `packages/ui/src/lib/chat`, `packages/engine-client` (history), `packages/ui` (`src/lib/tasks/index.ts`), `@terminus/protocol`.
- `apps/desktop`.

## Qué contratos toca
- Rutas `/v1` del borde: ninguna escrita aquí; `/v1/workspaces/{id}/uploads…` a través de `platform-client` (`uploads.ts`).
- Comandos RPC1 del motor: `load_session`, `send_message`, `stop_turn`, `respond_permission`, `answer_question`, `call_mcp_app_tool`, `close_mcp_app`, `chat_visual_part`, `account_limits`, `guardar_adjunto`, etc.; con `attachment_url_v1`: `attachment_fetch_start`, `attachment_fetch_status`, `attachment_fetch_cancel` y `attachment_upload_part`.

## Qué falta según la fase 2 del plan
- Fase 2.1: `ProgressRing` sube a `packages/ui`.
- Fase 2.4: `DelegatedReference` y `DelegatedSkeleton` se mueven a `features/projects`; eliminar 131 imports cruzados hacia otras features (R3).
- Fase 2.6: partir `src/screens/Chat.tsx` (3.843 líneas) en archivos menores a 400 líneas (R6).
- Fuente y detalle: [INVENTORY.md](./INVENTORY.md).

Los módulos `model/activityNarration.ts` y `activityPresentation.ts` adaptan los
tipos de esta feature al núcleo puro compartido de `packages/ui/src/lib/chat`.
