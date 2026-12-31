# Danil: repository map

<!-- danil:workspace-route:start -->

## Coordinación del ecosistema

La guía maestra vive en [danil-labs/danil-workspace](https://github.com/danil-labs/danil-workspace):
[AGENTS.md](https://github.com/danil-labs/danil-workspace/blob/main/AGENTS.md),
[mapa del sistema](https://github.com/danil-labs/danil-workspace/blob/main/docs/architecture/SYSTEM.md),
[arquitectura](https://github.com/danil-labs/danil-workspace/blob/main/docs/ARCHITECTURE.md)
y [codemap de danil](https://github.com/danil-labs/danil-workspace/blob/main/docs/codemap/danil.md).

Los cambios de comportamiento parten de un plan aprobado en
[docs/plans](https://github.com/danil-labs/danil-workspace/tree/main/docs/plans)
y los contratos normativos viven en `danil-contracts`. El trabajo de código
corre en proyectos, tareas y subtareas genéricas apoyadas en las skills bajo
demanda de `.agents/skills/`; los despliegues y publicaciones pasan por
`devops` de `danil-workspace`. Las reglas locales de este archivo complementan
las compartidas y no conceden permisos de merge o despliegue; no hay push
directo a `dev` ni a `main`.

<!-- danil:workspace-route:end -->

This repository holds the Danil clients and what they share. The domain
(workspaces, tasks, agent turns, accounts) lives in the engine `danil-engine`,
which is not here.

| Path | What it is | Guide |
|---|---|---|
| `apps/desktop/` | The window: Tauri 2 (Rust) with a SolidJS front. The installers ship it. | [apps/desktop/AGENTS.md](apps/desktop/AGENTS.md) |
| `apps/mobile/` | The phone web app (Expo for web), served at `<base>m/` beside Danil web, and its development bridge. | [apps/mobile/AGENTS.md](apps/mobile/AGENTS.md) |
| `packages/design` | Shim for `apps/mobile` only: re-exports the task states, marks, words, colors and type and radius scale that now live in `packages/ui/src` (3.6a). | — |
| `packages/tasks` | Shim for `apps/mobile` only: re-exports the task list, filter and grouping, two-line card and agents dock that now live in `packages/ui/src/lib/tasks/index.ts` (3.6b). | — |
| `packages/chat` | Shim for `apps/mobile` only: re-exports the message readers (links, visual directive, next steps, tool steps, sandbox) that now live in `packages/ui/src/lib/chat`, and history in `packages/engine-client/src` (3.6d). | — |
| `packages/attention` | The Inbox, channels and customization of the phone, over the same-origin BFF. | — |
| `packages/fleet` | Several machines behind one panel: the call envelope (the machine comes only from it), a slice with its status per machine, bounded waits and the merge. | — |
| `packages/carry` | Shim for `apps/mobile` only: re-exports carry (what travels, the copy in parts, the base of the new task), which now lives in `packages/features/machines/src` (`model/carryTypes.ts`, `model/carryPlan.ts`, `queries/carryRun.ts`) (3.6c). | — |
| `packages/protocol` | Shim for `apps/mobile` only: re-exports the closed list of commands and their answers, which now live in `packages/engine-client/src` (3.6c). | — |

Read the guide of the area before editing it.
- **Datos de clientes prohibidos:** Nunca uses nombres, dominios, correos, teléfonos ni `org_id` de clientes reales en código, ejemplos, placeholders, tests ni docs (subdominios `*.danil.ai` fuera de allowlist y teléfonos MX realistas validados en CI por `scripts/check-no-client-data.mjs`).


## Front (`packages/shell` + `packages/features/*`)

Los criterios compartidos vigentes están en
[danil-workspace: modularidad del front](https://github.com/danil-labs/danil-workspace/blob/main/docs/engineering/fleet-front-invariants.md).
Los requisitos locales de revisión se conservan aquí; describen lo exigido al
cambio, no acreditan que todo el árbol ya los cumpla. La verificación usa los
comandos y contratos actuales del repo.

| Regla | Requisito local |
|---|---|
| R1 | Red, WebSocket e invoke permanecen detrás de platform-client, engine-client, session o host; no se duplican en pantallas. |
| R2 | Tipos de contrato generados; los modelos de vista se derivan, no copian respuestas a mano. |
| R3 | Las features no se importan entre sí; shell o la app las compone. |
| R4 | ui no importa dominio ni red. |
| R5 | La diferencia de transporte local/nube pertenece a engine-client y las capacidades nativas a host. |
| R6 | El criterio local de tamaño es 400 líneas por archivo; comprueba el gate real y justifica excepciones en revisión. |
| R7 | Cambios de contrato RPC1/OpenAPI coordinan regeneración y adopción de clientes. |
| R8 | No reactivar appv2, Supabase histórico ni compute legado; mensajería vigente se consume según los contratos por edge, sin acceso a bases internas. |
| R9 | Evitar componentes y parseos duplicados; compartirlos en el módulo dueño apropiado. |
| R10 | Manejar errores y capacidades ausentes con gracia; reintentos acotados solo donde el contrato e idempotencia lo permiten. |
| R11 | Importar clientes por su interfaz pública; configuración base única, sin URLs ni métodos duplicados en pantallas. |
| R12 | Componentes presentan; queries llama clientes; model deriva tipos. |
| R13 | Reusar tokens y componentes de packages/ui; respetar el diseño aprobado. |
| R14 | Una capacidad ausente se declara pendiente; no se resuelve conectando un servicio retirado. |
| R15 | Una responsabilidad por módulo, sin estado global suelto ni negocio de servidor en el cliente; capacidades nativas detrás de host. |
| R16 | Documentar paquetes/features y actualizar docs/API.md y AGENTS.md con el cambio aplicable. |

Las rutas `/v1` y los comandos RPC1, con archivo y línea, están en [docs/API.md](docs/API.md).
Cada paquete tiene su `README.md`, y los que inventarió la fase 1 tienen además un `INVENTORY.md`
con cada archivo y cada export clasificado.

**Entradas.** Hay un solo front, `packages/shell` + `packages/features/*`, y se compila desde
`apps/desktop`:
- La ventana Tauri carga `packages/shell/src/app/desk-entry.tsx` (`apps/desktop/index.html:81`), que llama a `mountApp` de `packages/shell/src/app/main.tsx`. Evaluar `main.tsx` no monta: la web lo pide en paralelo con la comprobación de sesión y `mountWindow` llama a `mountApp`.
- La web carga `apps/desktop/src/web/bootstrap.ts` (`apps/desktop/web.html:467`), que arranca
  `packages/shell/src/web/window-session.tsx` desde `apps/desktop/src/web/main.tsx`, y se construye con
  `pnpm -C apps/desktop web:build`.

Las carpetas `workspace`, `auth` y `desk` de `apps/` **no existen**, aunque `pnpm-workspace.yaml` y el script
`front:build` todavía los nombran.

**«Consume»** sale de contar imports por paquete (sin tests). `apps/desktop (N)` cuenta los imports
hacia `apps/desktop/src/lib` y `src/web`: el front todavía depende de ellos. Las features que importan
a otra feature rompen R3 (fase 2.4 en curso).

### Paquetes base

| Paquete | Qué hace | Qué consume | Contrato |
|---|---|---|---|
| `packages/platform-client` (`@danil/platform-client`) | Las rutas `/v1` por dominio: `identity.ts`, `workspaces.ts`, `machines.ts` (el único cliente de máquinas: lista, start, wake y ticket), `treasury.ts` (créditos y facturación), `credentials.ts` (adaptador web), `extensions.ts` + `plugin-rail.ts` (catálogo, instalaciones, propuestas, plugins privados, resolución `GET /v1/extensions/resolved` con caché de 24 h y modelo compartido de entradas `ui.rail[]` fijadas hasta 5 + «Más`), `workspace-agents.ts` (paquetes de agentes: `agents/files`, `agents/file`, `agents/seed`) y `uploads.ts` (subidas multiparte a S3 de archivos de tareas, sin tope). `multipartUpload.ts` orquesta las partes (subida de adjuntos) y `partsDownload.ts` las descargas sin tope que sube el motor (`download_url_v1`). `client.ts` tiene `edgeUntil`, que reintenta 404/429/501/503 con idempotencia, y pone `X-Danil-Session` en la web. `shared-read.ts` hace que cada recurso se pida una vez por carga. | `engine-client` (`danil_edge_fetch` en Desk), `zod` | Borde `/v1`. Los tipos de identity, workspaces, machines, treasury y credentials salen del OpenAPI vendorizado en `contract/` (4.2 cerrada, ver su README). |
| `packages/engine-client` (`@danil/engine-client`) | `invoke(command, args)`: el `invoke` de Tauri o la ruta por máquina (`setMachineRoute`), con `untilConnected` y `retrying` (`retries.ts`). | `@tauri-apps/api`, `apps/desktop (6)`, `host (1)` | RPC1 sin tipar. El manifiesto está en `apps/desktop/src-tauri/crates/engine-protocol/commands.json` (550 comandos), pero no se genera nada de él: **propuesta** (4.2). |
| `packages/session` (`@danil/session`) | Sesión e identidad: `platform-session.ts`, `person-session.ts`, `organization-session.ts`, `session-*.ts` y `sessionRefresh.ts`. No importa features ni `shell` (B-FR-3; lo comprueba R3 de `verify-front`). | `apps/desktop (24)`, `platform-client (5)`, `@terminus/computers (3)`, `ui`, `engine-client`, `host` | `/v1/identity/me`, `credits/balance`; RPC1 `danil_sign_in_complete` |
| `packages/host` (`@danil/host`) | Lo que solo sabe hacer la plataforma: `platform.ts` (`setHost`, `host`, `LocalHost`, `DeskAuthHost`), portapapeles, descargas (`large-download.ts` y `tree-download.ts`: lo que no cabe en memoria lo sube a S3 el motor y se guarda de la URL), ventana y `pick-image.ts`. | `apps/desktop (5)`, `packages/features/settings (3)`, `@terminus/computers (2)`, `@terminus/protocol`, `ui`, `packages/features/chat`, `packages/features/machines`, `platform-client` (`uploads.ts`, `partsDownload.ts`) | Ningún `invoke` literal; escribe una ruta `/v1/workspaces/…` (`packages/host/src/platform.ts`); `artifact_upload_part` y `tree_upload_part` (`download_url_v1`) por `callEngine` |
| `packages/ui` (`@danil/ui`) | Primitivas y componentes visuales (SolidJS, Tailwind, Kobalte, Lucide) y `packages/ui/src/styles/global.css`. | `apps/desktop (63)`, `@terminus/design (5)`, `engine-client (3)`, `features/viewers (3)`, `host (2)` | Invoca 5 comandos (`preview_file`, `office_preview`, `file_size`, `open_external`, `open_file_external`). Es deuda de R4: el gate R4 solo mira `@danil/*`. |
| `packages/shell` (`@danil/shell`) | Arranque (`packages/shell/src/app/main.tsx` y, en la web, `packages/shell/src/web/window-session.tsx`), `App.tsx`, los slots (`featureSlots.tsx`, `chatSlots.tsx`, `settingsSlots.tsx`) y el riel y los diálogos de `packages/shell/src/shell/` (núcleo fijo Nueva tarea, Tareas, Proyectos y Danil Bots + sección plegable «Plugins» en `PluginRailSection.tsx` alimentada por `ui.rail[]` de `/v1/extensions/resolved` con hasta 5 fijadas por persona y «Más», sin entradas fijas de plugins). Es el único que compone features. | `apps/desktop (203)`, `ui (155)`, todas las features (las de más imports: projects 40, machines 30, settings 23, chat 15), `host (34)`, `engine-client (28)`, `platform-client (18)`, `session (5)`, `@terminus/*` | 63 comandos RPC1 (launcher, tray, ventana, adopción, almacenamiento…) y `/v1/identity/me` en `account-move.ts` |

### Features (`packages/features/*`)

| Feature | Qué hace | Qué consume | Contrato |
|---|---|---|---|
| `chat` | La pantalla de una tarea: la conversación con el agente y el compositor «¿Qué resolvemos?» (el nombre `chat` se queda, 4.3). | `apps/desktop (235)`, `ui (133)`, `engine-client (20)`, `host (19)`, `@terminus/protocol`, `features/projects (8)` y otras 11 features | 59 comandos RPC1 (`send_message`, `respond_permission`, `answer_question`…); adjuntos sin tope: `/v1/workspaces/{id}/uploads…` (por `platform-client`) y `attachment_fetch_*` / `attachment_upload_part` (`attachment_url_v1`) |
| `projects` | Proyectos, espacios, tareas por máquina, agentes, memoria, fuentes y ciclo de vida de una tarea. | `apps/desktop (135)`, `ui (111)`, `engine-client (22)`, `host`, `features/{chat,machines,settings,code}` | 69 comandos (`list_projects`, `list_live_sessions`, `task_lifecycle_*`…); `/v1/workspaces/{id}/memory` |
| `code` | El árbol de archivos con su estado git, el visor y el editor, Office y el control de código (`kn_*`). | `apps/desktop (43)`, `ui (43)`, `host (21)`, `engine-client (6)`, `@terminus/protocol` | 44 comandos (`tree_*`, `kn_*`…); descargas grandes por `host` (`tree_upload_part`) |
| `machines` | Las máquinas: la lista compartida (`queries/machines-query.ts`), el reparto por máquina (`router.ts`, `context-*.ts`), el relay, la flota, carry, WSL e invitados. | `ui (35)`, `apps/desktop (34)`, `host (14)`, `@terminus/fleet (13)`, `@terminus/computers (12)`, `platform-client (6)`, `engine-client (5)`, `@terminus/carry` | `/v1/machines` (por `platform-client`, más rutas escritas en `queries/`); 42 comandos (`guest_*`, `wsl_*`, `work_*`…) |
| `settings` | Configuración: cuenta, cuentas de IA, integraciones, extensiones, MCP, skills, idioma, harness y free-router. | `ui (255)`, `apps/desktop (176)`, `host (25)`, `engine-client (25)`, `@terminus/computers (9)`, `shell (6)`, `platform-client (6)` | 155 comandos (`radiant_*`, `account_credential*`, `github_account_*`…); `/v1/credentials/*`, `/v1/extensions/*`, `/v1/workspaces` y los paquetes de agentes (`/v1/workspaces/{id}/agents/{files,file,seed}`, Configuración › Agentes) |
| `onboarding` | El alta: `Setup`, `ConnectAI` y `ConnectAccount`. Después de pagar, `PlanWelcome` (nombre de la organización Team/Business → primer workspace → la app, sin GitHub ni cuentas de IA; `?org=…&welcome=` lo retoma desde `/` con `PlanWelcomeResume`); la guía `WelcomeTour` (una vez por persona, `welcome_seen_at` de identity); `FreePlansDialog` (web, Free sin suscripción: la app real con los planes encima; enviar los reabre con el borrador intacto). Flujo en `docs/API.md` § «Compra y bienvenida» (reglas de negocio en `danil-workspace`). | `apps/desktop (38)`, `ui (33)`, `features/settings (9)`, `host (6)`, `shell (3)`, `engine-client (3)` | 60 comandos (instalación, login de proveedores, Google Drive, Zotero…) |
| `workspaces` | `createContextSource` (`queries/context-source.ts`), el contexto de la tarea que antes estaba en `App.tsx` (2.5c). El riel sigue en `packages/shell/src/shell`. | `apps/desktop (7)`, `packages/ui/src/lib/tasks (2)`, `engine-client`, `ui` | `list_mentions`, `list_workspaces`, `load_session`, `session_usage`, `set_workspace_source` |
| `workspace` | `createWorkspaceStore`: el contexto de trabajo del motor. | nada | ninguno |
| `artifacts` | Visor, versiones, descargas y publicaciones de artefactos. | `ui (15)`, `apps/desktop (6)`, `features/{viewers,machines}`, `engine-client` | 10 comandos (`artifact_*`, `read_version`, `restore_version`…); arriba de 256 MiB, `artifact_upload_part` por `host` (`download_url_v1`) |
| `viewers` | Visores de CSV, imagen, multimedia y PDF. | `ui (9)`, `apps/desktop (6)`, `host (2)`, `@terminus/protocol` | ninguno |
| `sites` | Los sitios web dentro del workspace. | `apps/desktop (3)`, `ui (2)`, `engine-client` | `site_*` (8) |
| `composer` | El estado de la caja del compositor: modos, modelos, superficies y slash. | `apps/desktop (4)`, `packages/ui/src/lib/tasks` | `list_models`, `list_permission_modes`, `list_providers`, `list_slash_menu`, `list_surfaces` |
| `task-queues` | Las colas de turnos de una tarea. | `ui`, `apps/desktop` | `get_turn`, `queue_resume`, `stop_turn`, `stop_turn_if` |
| `screen` | La pantalla remota (noVNC). | `@terminus/computers (2)`, `apps/desktop`, `ui` | ninguno |
| `drafts` · `service-stream` · `tabs` · `conversation-handoff` | Borradores por tarea · lotes de eventos de servicio · arrastre de pestañas y cierre sin guardar · traspaso de conversación. | `apps/desktop`; `tabs` y `conversation-handoff` también `ui` | ninguno |

`files`, `ai-credentials`, `terminal` y `account` **no existen** como features. El código de archivos está en `code`, el de cuentas de IA y de cuenta en `settings`, y el de
terminal en `chat` (`run_shell_command`, `write_shell_input`).

**Paquetes legacy** (la tabla de arriba): `attention`, `carry`, `chat`, `design`, `fleet`,
`protocol` y `tasks`. Sus `INVENTORY.md` documentan qué se mueve y qué se retira. `attention` se mantiene mientras lo use `apps/mobile`.

### Reglas y gates

`node scripts/verify-front.mjs` (`pnpm front:verify`) corre R1–R12 y R14 (detalle en
`scripts/verify-front/README.md`). Su alcance nombra `apps/{workspace,auth,desk}`, que no existen.
En `dev` 4c22f04b falla con **894 violaciones en 703 archivos**. Pasan R4 y R7; R7 pasa porque no hay `generated/contract.ts`.
No es todavía un gate de merge.

Los gates del plan front-move son los que deciden si algo se integra:

| Gate | Dónde | Qué exige |
|---|---|---|
| `move-gate` | `~/work/move/move-gate.sh <worktree> <dominio\|all>` (devbox, fuera del repo) | Compila (`tsc` + vite web). No quedan rutas `/v1/<dominio>` fuera del cliente. El diff no cambia JSX ni clases. El CSS es idéntico a la línea base. |
| Paridad de 9 pantallas | Recetas en `scripts/verify-parity/screens/*.mjs`: `inicio`, `entrada`, `nueva-tarea`, `tarea`, `configuracion-{cuenta,maquinas,cuentas-ia,control-codigo,proyectos}`. Se corren con `~/work/f/gates/parity.sh <worktree>`. El corredor `run.f2.mjs` está en el checkout principal, no en git. | Captura la build web de la rama y la de su base con el borde simulado (`scripts/verify-parity/edge-fixtures.mjs`), en es-MX, tema oscuro y 1280×800. Tolera hasta un 2 % de píxeles distintos por pantalla. |
| `requests.mjs` | `node scripts/verify-front/requests.mjs` (Playwright: `npm ci` y `npx playwright install chromium` en `scripts/verify-parity`); corre en `pnpm verify` tras «Bundles the browser entry» (SKIPPED sin Playwright) y en CI de cada PR a `dev` y `main` (`.github/workflows/requests-gate.yml` y `.github/workflows/front-gate.yml`) | Una carga web con sesión, 800 ms por respuesta y una persona con 3 organizaciones (la activa es la `default_context` del conjunto) pide cada ruta del borde **una vez**, sin importar el contexto, y solo las de la organización activa más `/v1/identity/me` sin contexto (ADR danil-workspace 2026-12-06). Sale 1 si alguna ruta pasa de 1 o si una petición lleva el contexto, la organización, un workspace o una máquina de otra organización. |
| `mount-budget.mjs` | `node scripts/verify-front/mount-budget.mjs` (Playwright, como `requests.mjs`); corre en `pnpm verify` con los pasos medidos y en CI de cada PR a `dev` y `main` (`requests-gate.yml` y `front-gate.yml`) | Abrir la web con una tarea abierta (21 tareas en la barra, 122 mensajes) y la CPU 4× más lenta: la tarea larga más larga no pasa de 320 ms (calibrado en el runner de CI, donde da 262–276 ms) ni el DOM de 2.000 nodos (mediana de 3). En la VM de agentes: 261 ms / 2.377 nodos antes de partir el montaje, 166 ms / 1.731 después. |
| `front-gate.yml` y `rust-gate.yml` | GitHub Actions en cada PR a `dev` y `main` (`.github/workflows/front-gate.yml`, `.github/workflows/rust-gate.yml`) | `front-gate.yml` corre `node scripts/check-no-client-data.mjs` y `node apps/desktop/scripts/front-gate.mjs` (`verify.mjs --no-cargo --continue-on-error` con Playwright): sin lista fija de fallos conocidos, vuelve a correr sobre la rama base solo los pasos que fallen en HEAD y falla únicamente por regresiones o pruebas nuevas rotas del propio PR. `rust-gate.yml` corre `cargo fmt --check` (Linux), `cargo clippy --locked --all-targets` y `cargo test --locked` en `ubuntu-22.04` y `windows-latest`. |
| `f2-metrics` / `f2-gate` | `~/work/f/gates/f2-metrics.py <worktree> [--json]`; `~/work/f/gates/f2-gate.sh <worktree> <r12\|r3\|app\|r6\|raw> [unidad]` | Mide `raw` (botones, inputs y spinners crudos fuera de `ui`), `r12`, `r3` (imports entre features), `app` (líneas de `App.tsx`), `r6` (más de 400 líneas), `qjsx` (`.tsx` en `queries/`), `dup` (ventanas de 10 líneas repetidas) y `anyb` (`any` y `_bridge`). El gate pide que compile, que el CSS sea idéntico, que la métrica de la tarea baje y que ningún otro total suba; en `app` y `r6`, además, que ≥85 % de lo añadido sea código movido tal cual. |

Medición de `f2-metrics` sobre `dev` 4c22f04b: R3 entre features 56, R6 55, `App.tsx` 3.105 líneas,
crudos 65, R12 0, qjsx 0, dup 56, anyb 2.

### Red y despliegue

- La red solo vive en `platform-client`, `engine-client`, `session` y `host` (R1). Hoy hay rutas `/v1`
  escritas en features, en `shell` y en `apps/desktop/src/web`: la lista está en
  [docs/API.md](docs/API.md#rutas-v1-escritas-fuera-de-platform-client-deuda-restante-de-r11--34).
- No hay `createPlatformClient` ni `usePlatform()`: las features importan las funciones de dominio
  de `platform-client` desde sus `queries/`. Un cliente único por app es **propuesta** (R2 y R11).
- La web se divide en **dos ambientes independientes en Cloudflare** (cada uno con su Worker y dominio propios; no existe ambiente `beta` ni `staging`):

  | Ambiente | Dominio | Worker | Config | Rama / Origen | Uso y regla |
  |---|---|---|---|---|---|
  | **Producción** | `app.danil.ai` | `danil-web-app` | `apps/desktop/alpha-entry/wrangler.app.toml` | `main` (Workers Builds automático) | Producción final. Solo recibe cambios promovidos desde `dev` con verificación en verde |
  | **Integración (`dev`)** | `alfa.danil.ai` | `danil-web-alfa` | `apps/desktop/alpha-entry/wrangler.alfa.toml` | `dev` (Workers Builds automático) | Seguimiento continuo de `dev` |

  La configuración de Workers Builds vive en Cloudflare; sus versiones salen sin mensaje en `wrangler deployments list`, las manuales llevan uno.
- Para compilar como web/producción desde `apps/desktop` (`export DANIL_WEB_API_ORIGIN=https://edge.danil.ai TERMINUS_WEB_BASE=/ DANIL_WEB_PHONE=1; pnpm web:build && pnpm web:phone`; sin `TERMINUS_WEB_BASE=/` los assets quedan en `/terminus/` y sin `web:phone` sale sin `/m`) y desplegar manualmente un ambiente específico desde `apps/desktop/alpha-entry`, usa `wrangler deploy --config <wrangler.{alfa|app}.toml> --message "…"` únicamente con autorización explícita fuera del flujo automático de su rama (`main` / `dev`). Antes, anota la versión vigente (`wrangler deployments status`) para saber qué reemplazas.

## Product names

Danil is one product: one account, and the same app in the window, the web and
the phone, plus the CLI `danil` / `dn`. "Terminus", "Danil Agents" and "Radiant"
were product names and are retired; there are no aliases. What changes with the
account type is the feature, not the product:

| Name | Who has it | What it is |
|---|---|---|
| **Machine** | every account | Your own VMs, or machines connected through `connect.danil.ai` (relay) and registered in `machine-provisioning`. CLI `danil machines` / `dn machines`. |
| **Harness** | organizations only (Teams, Enterprise); a personal account has none | Policy, usage, members and evaluation. It is what Radiant used to be. |

"Agents" survives only as a common noun (the agents dock, a task's agent, a
handler); it is not a product name. Copy that sends the person to another
surface says «Danil» or names the surface, never a second product.

Visible text follows this. These identifiers keep the old string on purpose,
because they are installed identity, the updater, saved data or the engine
contract: `ai.danil.terminus` and `ai.danil.terminus.mobile`, `terminus://task`, the
`/terminus` routes, `terminus.web.*` and `terminus-auth:*` storage keys,
`::terminus-visual`, the `terminal_theme` id `terminus`, and RPC names such as
`radiant_*`. Renaming any of them needs a reviewed installed-update transition,
not a find and replace.

> Exception (2026-12-07): the migration away from these identifiers runs under the danil-workspace decision [2026-12-07 excepción de migración del identificador desktop](https://github.com/danil-labs/danil-workspace/blob/main/docs/decisions/2026-12-07-excepcion-migracion-identificador-desktop.md): clients read the old name only through `packages/ui/src/lib/legacyCompat.ts` until its retirement window closes (90 days after the Ola B cutover), and `apps/desktop/scripts/guards/no-terminus-literal.mjs` keeps the literal from growing.

The engine binary is `danil-engine` (pinned in `apps/desktop/danil-engine.lock`, signed natively as `danil-engine` on macOS, and developed locally with lab identity `ai.danil.desktop.dev`). These keep `seldon` on purpose, because they are saved
data, the engine updater or the VM layout. Renaming any of them needs a reviewed
transition (engine rename decision, 2026-11-18):
- the data-root files `seldon-runtime.lock` and `seldon-endpoint.json`;
- engine releases `seldon-runtime-v*`, `seldon-runtime.json(.sig)` and `seldon-runtime-<triple>` assets (accepted alongside `danil-engine-v*` during transition);
- identity `ai.danil.seldon.vm`;
- VM names `seldon-host@`, `/opt/seldon`, `/Users/Shared/seldon` and `SELDON_*` variables.

Internal crate names (`seldon-existing-runtime`, `seldon_engine_manifest`) are not product
names and may change freely.

The desktop `productName` became `Danil` in 0.3.0 (artifacts `Danil_*`,
stable downloads `Danil-*` at `danil.ai/download/`, with `Terminus-*` copies
kept in each release). A 0.2.x copy installed as Terminus updates in place:
`Terminus.app` and `Terminus.AppImage` keep their path, and on Windows
`src-tauri/windows/hooks.nsh` adopts `%LOCALAPPDATA%\Terminus` and retires its
entry. That migration stays in every future release.

Everything else that is ours and not persisted is Danil: titles and catalogs,
the PWA manifest, the window and app label, the MCP bridge name, CLI inputs
`DANIL_*` (the installed CLI still emits `TERMINUS_*` until the host migrates;
read `DANIL_*` when present), build inputs `DANIL_WEB_*`, and `harness` for the
former `radiant` module, files and catalog keys.

## Commands

```bash
pnpm install            # desktop and packages (pnpm workspace)
pnpm verify             # the desktop chain: guards, front build and Rust
pnpm verify --no-cargo  # the same chain without Rust
pnpm verify --quick     # guards, linter, tsc and the tests of this diff; not a merge gate
```

`pnpm <script>` at the root runs the desktop's script. `apps/mobile/` is outside
the pnpm workspace: it installs with npm from its own folder.

## Shared code

- Code both apps need goes in `packages/`, not in a copy inside one app.
- The source of the look is `packages/ui/src/styles/global.css` (it moved
  there from apps/desktop/src/styles/ in the front move) and its catalogs. `packages/ui/src/index.ts` (tokens, marks and words) repeats what other clients need, and the
  `shared-design` guard fails when the two drift.
- Packages are TypeScript sources without a build step; imports inside them
  carry the `.ts` extension so Node can load them directly.

## UI: catálogo y guarda

Antes de tocar UI se carga la skill `reuse-ui-catalog` de
[danil-labs/danil-workspace](https://github.com/danil-labs/danil-workspace/blob/dev/.agents/skills/reuse-ui-catalog/SKILL.md).
El catálogo vivo de Desk y Web es `packages/ui/UI-CATALOG.md` y el de Móvil
`apps/mobile/src/ui/UI-CATALOG.md`: tokens y componentes por capa (átomo, molécula,
organismo), con cuándo usarlos, sus variantes y sus usos. Se generan del código; cada
componente exportado de la biblioteca declara su capa en el JSDoc que lo precede
(`/** @layer atom — cuándo usarlo */`).

```bash
pnpm ui:catalog                  # regenera los dos catálogos
pnpm ui:catalog --check          # falla si no coinciden o falta un @layer
pnpm ui:ratchet                  # la guarda: valores y botones a mano no crecen
pnpm ui:ratchet --update         # fija la línea base cuando bajó (rechaza subir)
pnpm ui:ratchet --file <ruta>    # lo que caza en un archivo, con su línea
```

`ui-ratchet` (`apps/desktop/scripts/guards/ui-ratchet.mjs`) cuenta por archivo colores,
radios, sombras, tamaños de letra y espaciados a mano, `<button>` y `Pressable` con aspecto
de botón fuera de la biblioteca, `<Button>` con el aspecto pisado por `class` y componentes de
feature con nombre de catálogo. La línea base
(`apps/desktop/scripts/guards/ui-ratchet-baseline.json`) solo baja: CI falla si un archivo
sube y también si la línea base queda por encima de lo real. Las dos comprobaciones corren en
`pnpm verify`.

## Skills del repositorio

El trabajo de código corre en proyectos, tareas y subtareas genéricas (sin perfiles de organigrama) apoyadas en estas skills bajo demanda en `.agents/skills/`:

| Skill | Cuándo usarla |
|---|---|
| [`build-ui-component`](.agents/skills/build-ui-component/SKILL.md) | Crear o modificar pantallas, paneles, controles, variantes o tokens dentro del sistema visual (`packages/ui/src/`, `packages/ui/src/styles/global.css`, Kobalte, Solid y catálogo de textos). |
| [`review-ui`](.agents/skills/review-ui/SKILL.md) | Revisar un cambio visual en claro y oscuro, medir contraste sobre su superficie real y comprobar foco, teclado y movimiento reducido en la ventana real. |
| [`animate-ui`](.agents/skills/animate-ui/SKILL.md) | Elegir herramienta de animación (CSS, Web Animations, View Transitions, Motion o GSAP), usar tokens de curva/duración, limpiar en Solid y respetar `prefers-reduced-motion`. |
| [`verify-danil-app`](.agents/skills/verify-danil-app/SKILL.md) | Correr `pnpm verify` (cola remota Linux/Windows o local), ejecutar QA funcional con `pnpm window:build` + `pnpm engine:start` y revisar contratos RPC1, datos guardados y restricciones del área. |

Los despliegues web y las publicaciones de escritorio pasan por `devops` de `danil-workspace`.

## Working rules

- Desplegar Danil web es independiente de publicar desktop. Una petición de
  «desplegar» o «merge and deploy» se refiere a web; no autoriza publicar desktop.
- Los despliegues y releases se gestionan mediante `devops` en `danil-workspace`.
- Los ambientes web integrados son **`alfa.danil.ai`** (integración `dev`, Worker `danil-web-alfa`) y **`app.danil.ai`** (producción `main`, Worker `danil-web-app`). `beta.danil.ai` es un entorno de prueba vivo, servido por `danil-web-beta`, que no se publica desde `main` ni desde `dev` y está pendiente de decisión. No existen `deploy/beta` ni `staging`.
- Toda publicación de desktop, tanto pre-release como release, requiere
  confirmación explícita del desarrollador para esa publicación antes de
  disparar builds de distribución o flujos de publicación. Preparar cambios,
  validarlos o hacer merge no concede esa autorización. Desktop consume más
  tiempo y dinero que el despliegue web; si falta la confirmación, solicítala
  indicando la versión y si será pre-release o release.
- `dev` es la única rama de trabajo: cada rama sale de `origin/dev` y se integra
  por PR a `dev`. Commits are signed off (DCO, `git commit -s`) and follow
  Conventional Commits; see [CONTRIBUTING.md](CONTRIBUTING.md).
- File names and identifiers are in English; internal docs and comments are
  mostly in Spanish.
- Este repositorio mantiene `AGENTS.md` como única guía para todos los agentes y
  modelos; no crear ni mantener archivos `CLAUDE.md`.
