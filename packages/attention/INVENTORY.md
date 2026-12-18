# packages/attention

**Se mantiene únicamente mientras viva `apps/mobile`:** ni Danil Web ni Danil Desk lo importan; su retiro se coordina junto con el teléfono. Lo importan `apps/mobile/src/lib/inbox.tsx`, `apps/mobile/src/app/inbox.tsx`, `apps/mobile/src/app/inbox-thread.tsx`, `apps/mobile/src/app/search.tsx`, `apps/mobile/src/ui/InboxParts.tsx` (`inbox.ts`), `apps/mobile/src/app/channels.tsx` (`channels.ts`) y `apps/mobile/src/lib/customization.tsx`. Ningún archivo de `packages/features` ni de `packages/shell` importa `@danil/attention` (el `attention.ts` del shell es otro módulo). El paquete habla con el BFF alfa heredado del teléfono (conversaciones, canales y personalización); R8 prohíbe reactivarlo en Desk o Web.

| Archivo | Exports | Clase | Destino | Motivo |
|---|---|---|---|---|
| src/channels.ts | ConnectionState, Channel, connectionOf, createChannels | legado móvil | se retira con móvil | `createChannels` consulta el BFF alfa heredado. Lo importa `apps/mobile/src/app/channels.tsx`. |
| src/customization.ts | FEATURES, FeatureId, EnabledFeature, Selection, Context, isEnabledFeature, emptySelection, decodeSelection, toggleFeature, encodeSelection, contextKey | legado móvil | se retira con móvil | Catálogo alfa `inbox`, `broadcasts`, `agents`, `channels` leído por `apps/mobile/src/lib/customization.tsx`. |
| src/inbox.ts | AccountPermissions, Account, Conversation, ConversationCounts, Message, Page, InboxSession, createInbox, InboxFilter, INBOX_FILTERS, ConversationLabel, normalizeProvider, formatPhoneNumber, contactIdentifier, contactDisplayName, contactSubIdentifier, humanHasReplied, needsHuman, conversationLabels, matchesFilter | legado móvil | se retira con móvil | `createInbox` consulta el BFF alfa heredado (R8). Lo importan `apps/mobile/src/ui/InboxParts.tsx`, `apps/mobile/src/app/inbox.tsx`, `apps/mobile/src/app/inbox-thread.tsx`, `apps/mobile/src/app/search.tsx` y `apps/mobile/src/lib/inbox.tsx`. |
| src/request.ts | sessionFetch | legado móvil | se retira con móvil | `sessionFetch` agrega `Authorization` y `X-Danil-Workspace` con reintento ante 401 y 409; usado por `src/inbox.ts` y `src/channels.ts`. |
| src/workspace-account.ts | WorkspaceEntry, AccountSources, resolveWorkspaceAccount, enterWorkspace | legado móvil | se retira con móvil | Helpers sin consumidores activos fuera del paquete. |

## Imports cruzados

### Sale de este paquete

Ninguno. Este paquete no importa otros paquetes ni features.

### Entra desde otra superficie

- `apps/mobile/src/app/channels.tsx` → `packages/attention/src/channels.ts` (BFF alfa heredado del teléfono, R8).
- `apps/mobile/src/app/inbox-thread.tsx` → `packages/attention/src/inbox.ts` (BFF alfa heredado del teléfono, R8).
- `apps/mobile/src/app/inbox.tsx` → `packages/attention/src/inbox.ts` (BFF alfa heredado del teléfono, R8).
- `apps/mobile/src/app/search.tsx` → `packages/attention/src/inbox.ts` (BFF alfa heredado del teléfono, R8).
- `apps/mobile/src/lib/customization.tsx` → `packages/attention/src/customization.ts` (BFF alfa heredado del teléfono, R8).
- `apps/mobile/src/lib/inbox.tsx` → `packages/attention/src/inbox.ts` (BFF alfa heredado del teléfono, R8).
- `apps/mobile/src/ui/InboxParts.tsx` → `packages/attention/src/inbox.ts` (BFF alfa heredado del teléfono, R8).

