# @danil/host

## Qué hace
Abstracción de capacidades nativas dependientes de la plataforma (Tauri en desktop, navegador en web).
Gestiona apertura de URLs externas, portapapeles, selector de archivos e imágenes y controles de ventana.

## Qué expone
Exporta interfaces y funciones desde sus módulos en `src/`:
- Capacidades de plataforma: `Capabilities`, `getPlatform`, `setHost`, `host`, `LocalHost`, `DeskAuthHost` en `platform.ts`.
- Portapapeles y descargas: `readClipboardText`, `writeClipboardText` en `clipboard.ts`, y `downloadUrl` en `downloads.ts`; `saveFile`, `bytesFromDataUrl` y `bytesFromBase64` en `save-file.ts` (guardar bytes como descarga `blob:` en la web y en la ventana).
- Descargas sin tope (#1337): `large-download.ts` (`downloadThroughMachine`: el motor de la máquina de la tarea sube el archivo a S3 por partes y se guarda de la URL GET; `saveFromUrl`: `<a download>` en web y `/m`, `open_external` en Desk; `engineUploadsParts`, `LargeDownloadError` con `download_machine_updating` o `uploads_unavailable`) y `tree-download.ts` (`descargar`: hasta 200 MiB en memoria por `tree_read_part`; arriba, `tree_upload_part`).
- Ventana y diálogo: `minimizeWindow`, `maximizeWindow`, `closeWindow` en `window.ts`, `pickImage` en `pick-image.ts`.
- Envío del composer (F3 del onboarding web): `interceptSend` y `sendInterceptor` en `send-guard.ts`. El shell registra quién intercepta el envío (Free en la web sin suscripción reabre los planes) y el chat lo consulta antes de mandar; el borrador no se toca.
- Red y máquinas: `openWebSocket` en `socket.ts`; `findLocalMachine`, `isOwnMachine`, `MachineListEntry`, `LocalMachineEntry`, `machineOf` y `setTaskRowMachine` en `machine.ts`.

## Qué consume
- `@tauri-apps/api` (en entorno de escritorio).
- `platform-client` (`uploads.ts`, `partsDownload.ts`, `client.ts`), `engine-client` (`callEngine`, `readTreeFile`) y `session` (`workspace-context.ts`) en las descargas sin tope.

## Qué contratos toca
- Rutas `/v1` del borde: `/v1/workspaces/{id}/uploads…` por `platform-client` (descargas sin tope).
- Comandos RPC1 del motor: `artifact_upload_part` y `tree_upload_part` (`download_url_v1`) por `callEngine` en `large-download.ts`, `tree_read_part` por `readTreeFile`; provee el canal de transporte nativo para `engine-client`.

## Qué falta según la fase 2 del plan
- Fase 2.4: retirar imports residuales hacia `features/settings` y `apps/desktop` para asegurar aislamiento completo según R1 y R15.
