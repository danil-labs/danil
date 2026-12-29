# @danil/feature-settings

## Qué hace
Marco general de Configuración y preferencias de la aplicación.
Agrupa preferencias generales (idioma, comportamiento de cierre, notificaciones), atajos y contenedores de configuración de servicios.

## Qué expone
Exporta desde `src/index.ts`:
- Identidad de cuenta: `AccountAvatar`, `createAccountIdentity`, `engineAccountProfile`, `profileFromStatus`, `AccountProfile`, `AccountProfileSource`, `PROFILE_CHANGED`.
- Sesión Danil: `createDanilAccounts`, `DanilAccounts`, `createDanilSession`, `said`.
- Paquetes de agentes (Configuración › Agentes, #1330): la pestaña `components/AgentPackages.tsx`, el modelo `model/agent-packages.ts`, las consultas `queries/agent-packages.ts`, el controlador `queries/agent-packages-controller.ts` y la última lectura buena por (contexto, workspace) en `queries/agent-packages-cache.ts` (con `queries/agent-packages-store.ts` en la ventana). `src/agent-packages.ts` es la entrada sin framework que usa `/m` (`apps/mobile/src/app/agent-packages/[workspace].tsx`). Comportamiento en [docs/API.md](../../../docs/API.md) (workspaces).
- Plugins (Configuración › Plugins; `extensions` en código y contratos): `components/Extensions.tsx` y sus diálogos, `model/extensions.ts`, `model/extension-permissions.ts` y `queries/extensions.ts`. Muestra las propuestas pendientes de tareas, los plugins instalados, el catálogo y el alta de plugins privados (`remote_mcp` / `http_template`). La marca sale de `PluginMark` y lo que se autoriza al conectar, del texto que declara el manifiesto (`auth[].permissions`): un permiso sin texto se avisa sin decir su nombre técnico. Lo vigila `scripts/verify-front/plugins-ui.mjs`.

## Qué consume
- `@danil/engine-client`, `@danil/platform-client`, `@danil/ui`.
- `@danil/computers`, `@danil/ui` (`src/lib/tasks/index.ts`), `@danil/protocol`, `apps/desktop`.

## Qué contratos toca
- Rutas `/v1` del borde: `/v1/credentials/*`, `/v1/identity/*`, `/v1/extensions/*` (`platform-client/src/extensions.ts`) y los paquetes de agentes `/v1/workspaces/{id}/agents/{files,file,seed}` (`platform-client/src/workspace-agents.ts`), vía `platform-client`.
- Comandos RPC1 del motor: `list_workspaces`, `set_workspace_language`, `list_language_packs`, `get_profile`, `set_profile`, `list_integrations`, `set_integration_enabled`, `list_skill_sources`, `add_skill_source`, etc.

## Qué falta según la fase 2 del plan
- Fase 2.1: `SettingsLayout` y avisos de gobernanza (`Governed`) suben a `packages/ui`.
- Fase 2.4: redistribuir secciones hacia sus features dueñas (`account`, `ai-credentials`, `machines`, `projects`, `workspace`); eliminar 327 imports cruzados hacia 12 módulos (R3).
- Fuente y detalle: [INVENTORY.md](./INVENTORY.md).
