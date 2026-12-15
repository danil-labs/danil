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

- Recorrido de bienvenida (onboarding web de Mauricio, F4): `screens/WelcomeTour.tsx` sale una vez por persona (`welcome_seen_at` de identity, con respaldo local) y señala piezas reales de la UI vigente (#1395) con `components/TourSpotlight.tsx`: un foco **gris** (cuatro paneles oscuros y borde gris iluminado, cero morado; los botones del recorrido también enfocan en gris). Los pasos, sus anclas y sus textos viven en `model/welcome-tour.ts`:
  - `STEP_TARGETS`: Proyectos (`[data-sidebar-projects]`), Inbox (`[data-sidebar-inbox]`), agentes (`[data-sidebar-bots]`), canales (`[data-mcp-trigger]`, el menú de Conexiones), créditos (`[data-sidebar-usage-bar]`, la barra de consumo real) y composer (`[data-composer]`). Un paso cuya pieza no está en pantalla (riel plegado, sección oculta) no sale.
  - `tourAudience`/`tourSteps`/`stepCopy`/`stepExamples`: por plan (`personal`, `team`, `business` = Team con edición Business o Enterprise) y rol (miembro = en un equipo no es quien paga). El paso `channels` solo sale en Business y Enterprise.
  - Ejemplos que se prueban: desplegar Proyectos o agentes (el recorrido sigue), abrir Inbox, Canales o el saldo, y escribir un pedido de ejemplo en el composer (estos cierran el recorrido para usarlo).
  - `placeCard`: la tarjeta va a la derecha del riel, encima o debajo de la pieza y nunca fuera de la ventana; por debajo de 640 px va abajo, a lo ancho. «Saltar», «Atrás», «Siguiente» y «Listo» con teclado; Esc cierra desde cualquier parte (escucha en `document`), Tab y Mayús+Tab no salen de la tarjeta, y al cerrar el foco vuelve a donde estaba.
  - El plan sale de `readPlanAccess(activeWorkspaceContext())` (`platform-client/src/organization-access.ts`), disponible tanto en web como en Desk vía `GET /v1/billing/organization`; sin respuesta de treasury, recorrido `personal` sin canales.
  - En `screens/ToolPlugins.tsx` (`queries/tool-cards.ts`), instalar un plugin de Danil (Mensajería, Campañas, Inventario o Conectores) comprueba `allowsChannels` del plan activo y captura `plan_upgrade_required` del motor para mostrar `ChannelsUpgradeNotice` («Los canales necesitan una organización Pro o superior») con «Cambiar de organización» y «Mejorar plan». Desinstalar y actualizar no cambian.

## Qué consume
- `@danil/engine-client`, `@danil/ui`, `@danil/host`, `@danil/session` (`BillingPageView`), `features/settings`,
  `apps/desktop`.

## Qué contratos toca
- Rutas `/v1` del borde (por `platform-client/src/plan-onboarding.ts` y `organization-access.ts`):
  `POST /v1/identity/organizations/{org}/name`, `GET /v1/workspaces`, `POST /v1/workspaces`
  (`placement: organization_machine`), `GET /v1/identity/me`, `POST /v1/identity/me/welcome` y
  `GET /v1/billing/organization` (plan, edición y quién paga, para el recorrido), con `Idempotency-Key` estable.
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

- Al salir de la bienvenida en la web, la app abre la organización recién pagada: `/?workspace=&org=&account=` con el workspace de `org` exacto, y `lastLoginOrg`/`lastWorkspace` recordados (`welcomeAppHref`, `rememberWelcomeDestination`); sin `engine_workspace_id` solo `lastLoginOrg`.

## Qué falta según la fase 2 del plan
- Fase 2.4: eliminar 52 imports cruzados hacia `features/settings` (`Prepare`, `Repair`, `ConnectAI`); los diálogos se proveen mediante slots desde `shell` (R3).
- Fuente y detalle: [INVENTORY.md](./INVENTORY.md).
