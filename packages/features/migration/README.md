# @danil/feature-migration

Compuerta UX de migración local en el arranque de Danil Desk hacia `ai.danil.desktop`.

- `src/model.ts`: unión discriminada `MigrationState` (`nada-que-migrar`, `detectando`, `migrando`, `requiere-reautenticar`, `listo`, `fallido`) y normalización de `workspaces_startup.identity_migration` (`IdentityMigrationStatus`).
  - `migrationFingerprint`: huella de una mudanza terminada (`listo` o `requiere-reautenticar`) para recordarla en `migration.acknowledged` y mostrarla una sola vez. Es `source_id>target_id@target_root`; si falta alguno de esos campos, una huella de respaldo con `source_id`, `target_id` y `source_root` (sin `machine_id`, que cambia al iniciar sesión). Lo terminado siempre tiene huella; lo que no terminó, nunca.
- `src/reconnect.ts`: agrupación y saneamiento puro (`groupReconnectItems`) de las entradas crudas de `reauth_required` en categorías legibles y deduplicadas sin exponer IDs internos ni nombres de archivo.
- `src/store.ts`: dueño único del estado (`createMigrationStore`, `MigrationProvider`, `useMigration`) que consulta `workspaces_startup` mediante `invoke` inyectado y `createResource`. No toca archivos ni copia datos: solo pinta lo que entrega el motor.
  - Marca `migration.clear` (en `prefs`, la escribe `MigrationGate`): esta máquina ya arrancó sin nada que migrar. Con ella, el arranque entra sin esperar al motor y consulta en segundo plano; la compuerta solo se cierra si el motor reporta trabajo real (`migrando`, `fallido`, `listo` o `requiere-reautenticar` sin confirmar). Un fallo al leer al motor no bloquea con la marca. Se borra cuando el motor reporta trabajo.
  - Sin marca, `detectando` no se pinta durante `revealMs` (400 ms): queda la pantalla de carga (`showsPanel` falso). El trabajo real se pinta en cuanto llega.
- `src/components/MigrationPanel.tsx`: vista de presentación pura (sistema de diseño de Desk, sin marcos de foco ni bordes de selección).
- `src/screens/MigrationGate.tsx`: envuelve la app en Desk cuando el motor reporta una migración activa o un fallo recuperable. Se retira junto con el migrador de identificador del motor (hacia `ai.danil.desktop`) (plan danil-workspace 2026-12-07, C-1: corte aparte, no antes de `T0 + 90 días`).
- `src/index.ts`: interfaz pública nombrada.
