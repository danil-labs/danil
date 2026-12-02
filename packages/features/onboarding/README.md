# @danil/feature-onboarding

## Qué hace
El alta de Danil.
- **Desk** (`localSetup`): conexión de la cuenta Danil, elección y consentimiento de proveedores de IA, personalización
  (integraciones y plugins) y vinculación con la máquina local o remota. Este camino no cambió con el onboarding web.
- **Web** (onboarding acordado con Mauricio el 2026-12-01, F1, F2, F3, F7 y F8):
  - `FreePlansDialog`: Free sin suscripción ve la app real con los planes encima, dentro de la superficie (el riel de
    organizaciones queda libre, #1421). Se cierra para explorar; enviar desde el composer lo reabre y conserva el
    borrador (el shell registra `interceptSend` de `host/src/send-guard.ts`; el servidor también rechaza el turno).
    Elegir Pro o Team lleva a `/billing?create=1&plan=…`; «Descargar Danil Desktop» es la acción secundaria.
  - `PlanWelcome`: la bienvenida después de pagar en dos pasos como mucho. Team o Business (una edición de Team)
    nombra su organización si sigue provisional; Pro conserva la personal. Después, el primer workspace si falta, y
    directo a la app. No pide GitHub ni cuentas de IA. Cargas neutras, sin hablar de máquinas ni de preparar el entorno.
  - `PlanWelcomeResume`: al volver a `/`, si el servidor dice que a una organización de pago (owner o admin) le falta el
    nombre (`name_state: "provisional"`) o su primer workspace (catálogo vacío), ofrece retomarla en
    `/billing?org=…&welcome=name|workspace`, sin depender del retorno de Stripe de la pestaña.
  - Sin alta de herramientas en la web (F2): no hay pasos de GitHub, Atlassian, Zotero, Drive, Figma ni Plugins. Esas
    tarjetas (`model/tool-cards.ts`, `screens/ToolPlugins.tsx`, `queries/integrations-connect.ts`) solo se alcanzan
    desde Desk (`Personalize`) y desde Configuración.

## Qué expone
Exporta desde `src/index.ts`:
- Pantallas y componentes: `Setup`, `ConnectAI`, `ConnectAccount`, `CabeceraDelAlta`.
- El shell carga en lazy `FreePlansDialog`, `PlanWelcomeResume` y `WelcomeTour`; `apps/desktop/src/web/BillingPage.tsx`
  monta `PlanWelcome`.

## Qué consume
- `@danil/engine-client`, `@danil/ui`, `@danil/host`, `@danil/session` (`BillingPageView`), `features/settings`,
  `apps/desktop`.

## Qué contratos toca
- Rutas `/v1` del borde (por `platform-client/src/plan-onboarding.ts`): `POST /v1/identity/organizations/{org}/name`,
  `GET /v1/workspaces` y `POST /v1/workspaces` (`placement: organization_machine`), con `Idempotency-Key` estable.
- Campo opcional `name_state` en `GET /v1/identity/sessions/catalog` y `GET /v1/identity/me` (regla 10): sin él no se
  ofrece nombrar desde `/`. Detalle en `docs/API.md` § «Compra y bienvenida».
- Fallos (`model/plan-welcome.ts`): 503/409/429/5xx de pasarela y la red son propagación y se reintentan en silencio,
  acotado (`queries/plan-welcome.ts`); 404/501 o 403 de selección es «todavía no» y se entra a la app;
  `workspace_limit` y `admin_required` son definitivos; el resto ofrece «Reintentar», que lee antes de escribir.
- Comandos RPC1 del motor (Desk): `check_environment`, `install_tool`, `list_dependencies`, `open_external`,
  `restart_app`, etc.

## Pendiente
- Que identity publique `name_state` (catálogo y `me`). Mientras no, el nombre provisional solo se pregunta tras el pago
  en la computadora que hizo el checkout (`session/src/organization-naming.ts`, `localStorage`).
- El 503 `organization_profile_unavailable` al crear el primer workspace de Team es del backend (workspaces #144): el
  front lo trata como propagación acotada y después ofrece «Reintentar».

## Qué falta según la fase 2 del plan
- Fase 2.4: eliminar 52 imports cruzados hacia `features/settings` (`Prepare`, `Repair`, `ConnectAI`); los diálogos se proveen mediante slots desde `shell` (R3).
- Fuente y detalle: [INVENTORY.md](./INVENTORY.md).
