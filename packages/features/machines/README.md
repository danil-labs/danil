# @danil/feature-machines

## Qué hace
Gestión y visualización de máquinas y flotas.
Controla el listado compartido de VMs, encendido/apagado remoto, conexión por relay o local, y selector de ejecución («Ejecutar en»).

## Qué expone
Exporta desde `src/index.ts`:
- Atención y relay: `contextAttentionStale`, `createContextRelayPool`, `createTicketClaims`.
- Disponibilidad y listado: `danilAvailable`, `danilAvailableContext`, `danilMachines`, `isDanilWorkspace`, `machinesListed`, `readDanil`, `readDanilContext`.
- Tipos y fusión de filas: `MachineOrganization`, `MergedMachineRow`, `SessionMachineRow`, `mergeByMachineId`.

- Disco de la máquina: `queries/storage-alerts.ts` (`noteStorage`, `storageAlerts`, `storageAlertOn`), el último `storage_status` de cada máquina, que escribe y lee el shell ([docs/API.md](../../../docs/API.md) § «Disco de la máquina»).
- Vida del socket del relay (`queries/relay-liveness.ts`): un ping cada 10 s; sin ningún frame en dos vueltas (20–30 s) el socket se cierra y se reconecta. Lo que ya salió por un socket caído falla con `machine_lost` (`link_down`) y quien llama decide si reintenta (la flota: una vez, con el mismo id si es una acción); lo que no salió espera al próximo socket. Con el socket caído (`reconnecting()`), una lectura de la flota con rebanada guardada contesta de ella sin esperar su plazo, y al reabrir se relee. Un handshake que no abre en 10 s se cierra y sigue el backoff: uno colgado retiene los demás al mismo host (RFC 6455 § 4.1). `kick()` (al volver a la ventana): en la espera del backoff reconecta ya con el backoff a cero; con el socket abierto, lo prueba con un ping que debe contestarse en 5 s. `pause()` (la página entra al bfcache) suelta el socket sin cerrar la sesión ni reconectar; el siguiente `kick()` la reabre con un ticket nuevo.
- Reclamaciones de ticket (`queries/ticket-claims.ts`, `createTicketClaims`, `knownTicketRefusal`): una sola `POST /v1/machines/{id}/tickets` en vuelo por máquina física, entre contextos y entre la admisión y `wake`. Una máquina con `connection: "disconnected"` en `/v1/machines` no recibe un ticket sin `wake` que el relay contestaría con `409`: la apagada la enciende `wake`, la desconectada se reabre con `Fleet.observe(id, "online")`. En la web solo la organización activa abre enlaces, pide tickets o enciende (ADR 2026-12-06 «una organización activa, un contexto»): `createContextRelayPool(…, allowed)` y `createTicketClaims(allowed)` dejan fuera a las inactivas, y `pool.sync()` (desde `createAutoWaker({ onActive })`) cierra los enlaces de la organización anterior y abre los de la nueva al cambiar.
- Sesión detenida (`Blocked` en `model/relay-frames.ts`): `license_required`, `machine_stopped` y `machine_unreachable` (`409` del ticket: la máquina está desconectada y queda `offline`). Ninguno pide otro ticket en bucle. `Fleet.retry()` («Reintentar») reabre `license_required` y `machine_unreachable`. `Fleet.observe(id, "online")` reabre `machine_unreachable` solo al pasar a `online`. `machine_stopped` lo enciende `wake`.

## Qué consume
- `@danil/platform-client`, `@danil/engine-client`, `@danil/ui`.
- `@terminus/computers`, `@terminus/fleet`, `@terminus/carry`, `@danil/ui` (`src/lib/tasks/index.ts`).
- `apps/desktop`.

## Qué contratos toca
- Rutas `/v1` del borde: `/v1/machines`, `/v1/machines/start`, `/v1/machines/stop`, `/v1/machines/ticket`, `/v1/machines/wake`.
- Comandos RPC1 del motor: `danil_connect_status`, `danil_connected_status`, `danil_sessions`, `danil_edge_fetch`, `danil_workspace_account`, `account_relay_token`, `guest_call`, `guest_channels`, `guest_children`, `keep_awake_status`, `set_keep_awake`, `wsl_detect`.

## Qué falta según la fase 2 del plan
- Fase 2.1: `MachineIcon` sube a `packages/ui`.
- Fase 2.2: `known-names.ts` pasa a `packages/session`.
- Fase 2.4: eliminar 52 imports cruzados hacia `settings` y otras features; desacoplar componentes hacia slots de `shell`.
- Fase 3.2: eliminar cliente duplicado `@terminus/computers` en favor de `platform-client/src/machines.ts`.
- Fuente y detalle: [INVENTORY.md](./INVENTORY.md).
