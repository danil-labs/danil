# @danil/feature-migration

Compuerta UX de migración local en el arranque de Danil Desk hacia `ai.danil.desktop`.

- `src/model.ts`: unión discriminada `MigrationState` (`nada-que-migrar`, `detectando`, `migrando`, `requiere-reautenticar`, `listo`, `fallido`) y normalización de las respuestas del motor.
- `src/store.ts`: dueño único del estado (`createMigrationStore`, `MigrationProvider`, `useMigration`) con `invoke` inyectado y `createResource`. No toca archivos ni copia datos: solo pinta lo que entrega el motor.
- `src/components/MigrationPanel.tsx`: vista de presentación pura (sistema de diseño de Desk, sin marcos de foco ni bordes de selección).
- `src/screens/MigrationGate.tsx`: envuelve la app en Desk cuando el motor reporta una migración activa o un fallo recuperable.
- `src/index.ts`: interfaz pública nombrada.
