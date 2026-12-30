# verify-front

Gates R1–R10 del front nuevo (`docs/plans/2026-11-20-front-rebuild/03-structure.md`).
Node puro, sin dependencias: `node scripts/verify-front.mjs` (o `pnpm front:verify`).
`pnpm front:build` lo ejecuta primero. Cada violación se imprime como
`archivo:línea: motivo`; cualquier violación sale con código 1.

Alcance: `apps/{workspace,auth,desk}` y `packages/{ui,platform-client,engine-client,session,host,shell,features/*}`.
No mira `apps/desktop`, `apps/mobile` ni los paquetes viejos. Los comentarios se
ignoran en R1–R5, R8 y R10 (no en R6 ni R9).

| Regla | Qué falla | Módulo |
|---|---|---|
| R1 | `fetch(`, `new WebSocket`, `EventSource`, `@tauri-apps/api`, `invoke` fuera de platform-client, engine-client, session y host | `r1.mjs` |
| R2 | `type/interface Machine\|Workspace\|Organization\|Profile\|Ticket\|Operation` en features fuera de `model.ts` | `r2-r5.mjs` |
| R3 | una feature importa `@danil/feature-*` o `../` hacia otra feature; `packages/session` importa una feature o `packages/shell` (capas invertidas; la lista `BASE_WITHOUT_UPPER_LAYERS`). Lee los imports estáticos, `export … from`, `require(...)` e `import(...)`, también con template literal (``import(`…`)``) | `r2-r5.mjs` |
| R4 | `packages/ui` importa `@danil/*` | `r2-r5.mjs` |
| R5 | `isLocal`, `is_local`, `kind === "personal"`, `local ?` fuera de engine-client (permitido en `components/` si la línea dice `icon`) | `r2-r5.mjs` |
| R6 | archivo `.ts/.tsx` > 400 líneas (también en `generated/`) | `r6.mjs` |
| R7 | `CONTRACT_HASH` ≠ sha256 de `commands.json` (engine-client) o del `openapi.json` de su comentario `source:` (platform-client); solo si existe `generated/contract.ts` | `r7-r8.mjs` |
| R8 | lista negra: supabase, appv2, messaging, mensajeria, `/v1/compute`, `/v1/computers` | `r7-r8.mjs` |
| R9 | 12+ líneas consecutivas idénticas (normalizadas) en dos archivos; ignora `generated/` y bloques de puro ruido | `r9.mjs` |
| R10 | `404` o `501` en features | `r2-r5.mjs` |
- **R2 (cliente único):** `createPlatformClient(` solo en `packages/shell`, `packages/platform-client` y `apps/*`; las features usan `usePlatform()`.
- **R11:** ninguna feature acepta `client?:`/`session?:` como opción: cliente de `usePlatform()`, sesión de `useSession()`.
- **R12:** `components/` no importa `queries` ni `@danil/{platform-client,engine-client,host,session}` (solo `import type`): datos y callbacks por props.
- **R14:** sin `__TAURI__` ni `navigator.userAgent` fuera de `packages/host` y `apps/*`: la plataforma la dice `host.kind`.
- **R2** cubre también `packages/shell` y `packages/session`.

## La segunda cuenta del navegador (`second-account.mjs`)

Con dos cuentas en la misma cookie, Configuración › Cuenta enseña a la persona del workspace abierto y pasar a una
organización de la segunda cuenta la elige con su contexto. `SECOND_SHOTS=<carpeta>` guarda la pantalla.

## `/billing` con dos cuentas (`billing-accounts.mjs`)

Dos cuentas en la misma cookie, con el borde y Stripe simulados: comprar un plan, comprar créditos, abrir el portal,
volver del pago y pagar un link llevan siempre la organización pedida (`?org=`, `?account=`). Si ninguna cuenta la
tiene, la página pide entrar y no lee ni cobra nada. También el código de Enterprise (`?agreement=1`, con el código escrito en la página y nunca en la dirección): gratis
y con precio, vencido, anulado, de otro correo, sin sesión, con dos cuentas y a medias; aceptar abre una sola empresa. `ONLY=credits,portal` corre solo esos casos y
`BILLING_SHOTS=<carpeta>` guarda las pantallas.

## Configuración › Plugins (`plugins-ui.mjs`)

Abre cada estado de Plugins (tarjetas, conectar, reconectar, clave, plugin privado, workspaces, vacío, carga y error)
en claro y oscuro, español e inglés, y a 390 y 320 px. Falla si aparece el nombre técnico de un permiso, si un plugin sale sin
marca o un servicio de terceros sin su logo, si un texto se corta, si un diálogo no lleva el pie de acciones estándar o
no cabe, si hay jerga, si un texto no llega a 4.5:1 de contraste, o si con Tab no se alcanza cada acción o Escape no
cierra. `plugins-ui-catalog.json` son los manifiestos de primera parte; al cambiar uno en el Hub se
actualiza aquí. Cada estado dice además qué tiene que verse (los permisos, el error, «Falta»). `PLUGINS_ONLY=connect` corre solo esos estados y `PLUGINS_SHOTS=<carpeta>` guarda las pantallas.

## Peticiones por carga (`requests.mjs`)

Una carga de la web pide cada ruta del borde **una vez por carga de página, sin importar el contexto**
(danil-workspace `docs/plans/2026-12-05-front-estado-y-arranque.md`). Sirve el `apps/desktop/dist-web` que haya
(con la base con que se compiló: `/` por omisión en producción; sin build, compila con base `/`) con el borde simulado de
`scripts/verify-parity/edge-fixtures.mjs`: una persona con **tres organizaciones** (personal, Danil y Acme, tres
contextos `X-Danil-Session`), la activa es Danil (la última activa, `default_context` del conjunto) y hay máquinas
en las tres. Por la ADR de danil-workspace `2026-12-06-una-organizacion-activa-un-contexto`, la carga son las
lecturas de **una** organización más `/v1/identity/me` (sin contexto): falla si alguna petición o relé lleva el
contexto, el id de organización o el id de un workspace o máquina de otra organización.
Cada workspace tiene el paquete Business en su repo `.agents/` (árbol, manifiesto y un `agent.json` por agente).
Responde cada petición con 800 ms de latencia (`REQUESTS_LATENCY_MS`, como `me` en producción), atiende el relé de
cada máquina con el motor simulado de `attachFixtures` (sin él el motor nunca dice qué workspace está abierto y el
dock de agentes no se pide) y cierra cualquier otro WebSocket; espera `networkidle`, simula una vuelta a la pestaña (oculta → visible y `focus`) a la mitad
de la ventana y sigue mirando hasta `REQUESTS_WATCH_MS` (20 s). Cuenta **todos** los GET a `/v1/…` por ruta
normalizada (cada id es `{id}`, sin query): la misma ruta en dos organizaciones son dos lecturas y fallan, porque
de las organizaciones que no se están viendo no se lee nada al arrancar (se leen al abrirlas).

```bash
cd scripts/verify-parity && npm ci && npx playwright install chromium   # una vez
node scripts/verify-front/requests.mjs        # /v1/identity/me=1 … /v1/workspaces/preferences=1
REQUESTS_BUILD=1 node scripts/verify-front/requests.mjs   # recompila antes
REQUESTS_VERBOSE=1 node scripts/verify-front/requests.mjs # cada petición con su contexto y tiempo
REQUESTS_STACK=credits/balance REQUESTS_CONSOLE=STACK REQUESTS_VERBOSE=1 node scripts/verify-front/requests.mjs # quién la pide
```

Una relectura que sigue a una escritura que la invalida no cuenta (`AFTER_WRITE`, con su razón): hoy solo
`/v1/machines` tras encender una máquina apagada (`POST …/tickets` con `wake: true`, 2xx) en ese mismo contexto.
Sale 1 si alguna ruta pasa de 1 y no está en `ALLOWED` (vacío: cada entrada lleva su razón escrita). Sin
Playwright o sin su Chromium sale 3, que `pnpm verify` cuenta como SKIPPED; en CI se instalan ambos. El borde
simulado repite `X-Danil-Session-Applied[-Org]` como el real: sin ese eco la web descarta cada respuesta con
contexto y reintenta, y la cuenta no sería la de producción.

Las lecturas se comparten con `sharedRead` (`packages/platform-client/src/shared-read.ts`): la misma
lectura en curso, o la de hace menos de 3 s, para todos; un fallo no se guarda y una escritura la olvida.
Máquinas: `features/machines/src/queries/machines-query.ts`. Sesión, catálogo y `me` en la web:
`webSessionCommands` (`packages/session/src/web-session-contexts.ts`); `me` de cada contexto se conserva
hasta que una escritura de identity o workspaces, un cambio del conjunto, un 401 o cerrar sesión lo olvida.
El saldo en la web: `scopedCreditsRead` (`packages/platform-client/src/treasury.ts`), que también usa el aviso
del plan (`shareCreditsBalance`).

## Montaje con una tarea abierta (`mount-budget.mjs`)

Abrir Danil Web con una tarea abierta no bloquea el hilo principal más de `MOUNT_LONG_TASK_MS` (320 ms, calibrado en el runner de CI) ni deja más
de `MOUNT_MAX_NODES` (2.000) nodos en el DOM. Sirve `apps/desktop/dist-web` (como `requests.mjs`: sin build compila
con base `/`; `MOUNT_BUILD=1` recompila siempre) con el borde simulado de `scripts/verify-parity/edge-fixtures.mjs`
cargado como quien usa la app a diario (`attachFixtures(page, { tasks: 20, turns: 60 })`: 21 tareas en la barra y
122 mensajes con listas y código en `t1`). Abre la tarea —queda guardada como la última—, recarga con la CPU 4× más
lenta (CDP `Emulation.setCPUThrottlingRate`) y mide con la Long Tasks API la tarea larga más larga de la recarga y
los nodos cuando la conversación ya está pintada. Repite `MOUNT_RUNS` (3) veces y compara la mediana. Corre en
`pnpm verify` con los pasos medidos (sin nada al lado) y en CI de cada PR a `dev` (`requests-gate.yml`).

| Build | Tarea larga (CPU 4×) | Nodos |
|---|---|---|
| `dev` 60db8e41, antes de partir el montaje | 261 ms | 2.377 |
| `perf/web-light-mount` | 166 ms | 1.731 |

Mediana de 5 corridas en la VM de agentes. Lo que se partió: `bajar()` y el foco del compositor ya no fuerzan layout
en el tic del montaje; la barra lateral monta las filas cerca de lo visible (`packages/ui/src/lib/row-window.ts`,
el resto reserva su alto); y reabrir la última tarea cede el hilo después de pintar la barra.

```bash
node scripts/verify-front/mount-budget.mjs                       # montaje (CPU 4×…): tarea larga … ms, … nodos
MOUNT_VERBOSE=1 node scripts/verify-front/mount-budget.mjs       # cada corrida y sus tareas largas
MOUNT_TRACE=/tmp/montaje.json MOUNT_RUNS=1 node scripts/verify-front/mount-budget.mjs  # traza para DevTools (infla los tiempos)
```

## Typing lag con streaming (`typing-lag.mjs`)

Teclear en el composer de Danil Web mientras un turno escribe no puede notarse (danil-workspace
`docs/plans/2026-12-07-rendimiento-desk-y-web-3-olas.md`, entregable 3D). **Fase informativa:** el workflow
`.github/workflows/typing-lag-gate.yml` corre en cada PR a `dev` con `continue-on-error` y
`TYPING_LAG_REPORT_ONLY=1`; publica la tabla en el resumen del job y no bloquea. Se promueve a bloqueante cuando
haya baseline de CI.

Sirve `apps/desktop/dist-web` en loopback (como `requests.mjs`: sin build compila con base `/`; `TYPING_LAG_BUILD=1`
recompila siempre) con el borde simulado de `scripts/verify-parity/edge-fixtures.mjs` y un relé RPC1 local
(`typing-lag-engine.mjs`, `page.routeWebSocket`) que habla el protocolo real: `subscribe`/`call` → `result` y frames
`events` con eventos `chat`, que la web lleva por `@danil/engine-client` → `deltaFrames.ts` →
`threads-store-core.ts` hasta el DOM. **Cero red externa:** todo lo que no es el servidor local ni el borde
simulado se aborta (sale en `blocked_external_origins`) y cualquier otro WebSocket se cierra.

Escenario:

1. Tarea con **120 mensajes previos** (texto, GFM con tablas y tareas, bloques de código y KaTeX).
2. **Referencia:** 1 s quieto y una tanda de 100 teclas sin streaming → `p95_idle`.
3. **Carga:** `started` en el hilo abierto y en **2 hilos vivos en fondo** (`liveThreads`); stream a **60 deltas/s**
   en el abierto y 30 deltas/s en cada uno de fondo (un frame `events` por delta, ritmo por reloj transcurrido).
   Cuando el primer delta se pinta, empiezan `tool`/`tool_done` cada 250 ms (cada paso abre un tramo y pliega lo
   anterior en la actividad del turno). El hilo se lleva al pie para que siga al stream.
4. **Tecleo:** 20 teclas de calentamiento y **3 tandas de 100 teclas** a 25 ms por CDP `Input.dispatchKeyEvent`
   sobre el textarea real del composer (`textarea[enterkeyhint="send"]`).

Cada tecla mide *input-to-next-paint*: `keydown.timeStamp` → `requestAnimationFrame` → `MessageChannel`. Las long
tasks salen de `PerformanceObserver('longtask')`. Antes de cada tanda el composer se vacía y al final su valor debe
ser **exactamente** lo tecleado (LCS: teclas perdidas, de más o desordenadas). Las métricas son la mediana de las 3
tandas; long tasks y caracteres suman las tres. El cálculo es puro en `typing-lag-stats.mjs`
(`node --test scripts/verify-front/typing-lag-stats.test.mjs`).

| Métrica | Umbral por omisión | Variable |
|---|---:|---|
| `p50` | 20 ms | `TYPING_LAG_MAX_P50_MS` |
| `p95` | 45 ms | `TYPING_LAG_MAX_P95_MS` |
| `delta_p95` (`p95 - p95_idle`) | 25 ms | `TYPING_LAG_MAX_DELTA_P95_MS` |
| `p99` | 80 ms | `TYPING_LAG_MAX_P99_MS` |
| `long_tasks_over_120ms` | 0 | `TYPING_LAG_MAX_LONG_TASKS` |
| `dropped_chars` | 0 | `TYPING_LAG_MAX_DROPPED_CHARS` |

```bash
cd scripts/verify-parity && npm ci && npx playwright install chromium   # una vez (ver nota de Node abajo)
node scripts/verify-front/typing-lag.mjs                       # resumen + línea `TYPING_LAG_JSON {…}`
TYPING_LAG_REPORT_ONLY=1 node scripts/verify-front/typing-lag.mjs   # informa y sale 0 aunque falle
TYPING_LAG_JSON=1 node scripts/verify-front/typing-lag.mjs     # solo el JSON, en una línea
TYPING_LAG_VERBOSE=1 node scripts/verify-front/typing-lag.mjs  # cada llamada RPC1 y las pilas de errores de la página
TYPING_LAG_SCREENSHOT=/tmp/hilo.png node scripts/verify-front/typing-lag.mjs   # el hilo al final de la última tanda
```

Escenario configurable: `TYPING_LAG_HISTORY` (120), `TYPING_LAG_DELTAS_PER_S` (60), `TYPING_LAG_BG_DELTAS_PER_S` (30),
`TYPING_LAG_TOOL_EVERY_MS` (250), `TYPING_LAG_KEY_MS` (25), `TYPING_LAG_WARMUP_KEYS` (20), `TYPING_LAG_BATCH_KEYS`
(100), `TYPING_LAG_BATCHES` (3), `TYPING_LAG_IDLE_MS` (1000). `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` mide con otro
Chromium (p. ej. Google Chrome); los números no son comparables con los del headless shell de Playwright, que es
el de CI. Los números se validan (finitos, enteros donde toca y con mínimo: `TYPING_LAG_HISTORY` >= 2, tandas, teclas
y ritmos >= 1) y las banderas (`TYPING_LAG_REPORT_ONLY`, `TYPING_LAG_BUILD`, `TYPING_LAG_JSON`, `TYPING_LAG_VERBOSE`)
solo aceptan `1`/`true` o `0`/`false`/vacío: otro valor sale 1 antes de abrir nada.

Salida: 0 si todo pasa; 1 si se incumple un umbral, hubo errores de la página (`page_errors`, también en el resumen
del job), el entorno está mal escrito o el arnés se rompió (incluido que el relé no cargue el hilo en 30 s); 3 sin
Playwright o sin su Chromium (SKIPPED de `pnpm verify`). `TYPING_LAG_REPORT_ONLY=1` sale 0 ante umbrales o errores de
la página, nunca ante un arnés roto: en CI ese 1 queda como advertencia visible gracias a `continue-on-error`.

Nota: `playwright install` 1.49 se queda colgado al descomprimir con Node 26; con Node 22 (el de CI) termina.
