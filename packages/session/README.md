# @danil/session

## Qué hace
Gestión unificada de identidad y sesión para web y escritorio.
Administra cookies de sesión HttpOnly en web, tokens de sesión del motor en Desk, actualización de credenciales y contexto del usuario.

## Qué expone
Exporta desde sus módulos en `src/`:
- Identidad y sesión: `PlatformProfile`, `bridgePersonSession`, `clearSessionCopies`, `completeSignIn` en `platform-session.ts` y `person-session.ts`.
- Puentes RPC del shell: `callShellEngine` en `shell-queries.ts` y `callShellViewEngine` en `shell-view-queries.ts` (encapsulan `invoke` de `@danil/engine-client` para `packages/shell`).
- Sesión de ventana y organizaciones: `organization-session.ts` y las piezas que el arranque web de `packages/shell/src/web/` compone (`window-context.ts`, `window-billing.tsx`, `window-active-context.ts`, `web-session-contexts.ts`).
  - `windowContext.inventory` (`window-context.ts`) guarda el rechazo definitivo de cada contexto (licencia o `403` de `isDefinitiveWorkspace403`, nunca un `401`) junto con su `suppressionKey` (en la web: sus workspaces y el abierto). Mientras la clave no cambie, no vuelve a pedir `/v1/machines` ni avisa `onContextState`. `force`, `clearSuppressed(context?)` o una clave nueva lo vuelven a pedir; `allSuppressed()` dice si todos los contextos están así.
- Link de pago (`/billing?payment_link=plnk_…`): `PaymentLinkCheckout.tsx`, decidido en `payment-link.ts`.
- Facturación web: `BillingPlan.tsx`, `BillingPlanStatus.tsx` (la línea de estado del plan, decidida en `billing-v2-status.ts`), `BillingPromotionField.tsx` y el correo de ventas Business (`sales-contact.ts`). Un miembro lee solo su plan (sin precio ni quién paga); si el servidor se lo niega, el plan es desconocido: queda el plan base de la sesión, y «team» no se nombra porque puede ser Business.
- Configuración, preferencias, paquetes de lengua y almacenamiento: `prefs.ts`, `preferenceKeys.ts`, `packs.ts`, `session-config.ts`, `session-storage.ts`, `session-wait.ts`, `sessionRefresh.ts`.

## Qué consume
- `@danil/platform-client`, `@danil/engine-client`, `@danil/host`, `@danil/ui`.
- Nada de `packages/features/*` ni de `packages/shell` (B-FR-3): lo que necesita de ellos le llega por puertos, como el cliente de máquinas y la flota en `windowContext`. `node scripts/verify-front.mjs` (R3) lo comprueba.

## Qué contratos toca
- Rutas `/v1` del borde: `/v1/identity/me`.
- Comandos RPC1 del motor: `danil_sign_in_complete`, `danil_sessions`, `danil_account_refresh`.

## Qué falta según la fase 2 del plan
- Fase 2.2: absorber el manejo de sesión de cuenta que reside en `features/settings/src/components/danil-session.tsx` y nombres conocidos en `features/machines/src/model/known-names.ts`.
- Fase 2.4: hecho para `session` (B-FR-3). El arranque web (`window-session.tsx`, `window.tsx` y `workspace-runtime.ts`) compone features y se mudó a `packages/shell/src/web/`.
