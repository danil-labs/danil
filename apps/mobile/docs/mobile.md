# Danil móvil

La app web del teléfono (Expo para web con React Native Web y TypeScript),
servida en `<base>m/` junto a Danil web, para ver y dirigir Danil desde el
teléfono: qué tareas te necesitan, aprobar o rechazar permisos, contestar
preguntas, escribirle a una tarea o a un agente y crear tareas nuevas. No es un
editor ni una terminal.

Trabaja sobre las máquinas de la persona a través de **Danil Machines**: por
omisión su VM administrada por Danil, y además cualquier otra máquina donde
Danil o su Seldon Host esté conectado a su cuenta (una Mac, otro VPS). Cada
máquina sigue siendo la dueña de sus tareas; el teléfono es otro cliente más,
como la web de escritorio.

## Navegación y actividad del chat

El drawer de `apps/mobile/src/ui/MobileDrawer.tsx` muestra el botón compacto del logo del workspace (sin texto de nombre, abre `/workspaces` al tocar), seguido de Nueva tarea, una sola entrada **Inbox** (abre la experiencia de mensajería `/chats` o `/inbox` sin duplicados) y las secciones plegables **Danil Bots**, **Proyectos** y **Tareas**. **Proyectos** (`apps/mobile/src/lib/workspaceProjects.ts`, `apps/mobile/src/ui/NewProjectSheet.tsx`, `apps/mobile/src/app/project/[workspace]/[id].tsx`) consume `/v1/workspaces/:id/projects` y `workspace_projects_v1` con respaldo tolerante ante `404`/`501`/`command_unsupported`; cada proyecto aparece en una fila compacta y sus tareas viven dentro de su vista de proyecto sin mezclarse con **Tareas**. **Tareas** lista solo tareas sueltas con el disparador de filtro (`apps/mobile/src/app/filter.tsx`, únicamente Agrupar y Ordenar) y el flujo `+` (`apps/mobile/src/ui/NewTaskSheet.tsx`: chat sin carpeta, iniciar en una carpeta añadida y acciones rápidas de carpeta compatibles con web móvil). Las tarjetas de tarea en el drawer, la vista de proyecto, la pantalla de agente, búsqueda y `TaskSubtasksSheet.tsx` reutilizan un único componente `apps/mobile/src/ui/TaskCard.tsx` con la misma estructura de dos filas que el riel web (`sessions-card.tsx`: fila 1 con avatar de agente opcional a la izquierda, título y marca de estado a la derecha; fila 2 con `BrandMark` del proveedor, carpeta, máquina, git y hora tabular a la derecha).

La cabecera minimalista (`apps/mobile/src/ui/MobileScreenHeader.tsx`) y la etapa central (`apps/mobile/src/ui/ChatHeroStage.tsx`) se comparten entre Nueva tarea (`apps/mobile/src/app/(home)/index.tsx`), tareas (`apps/mobile/src/ui/TaskHeader.tsx`), proyectos (`apps/mobile/src/app/project/[workspace]/[id].tsx`) y la página del bot (`apps/mobile/src/app/agent/[workspace]/[name].tsx`), con objetivos táctiles de 44 × 44 y `apps/mobile/src/ui/HeaderToolsDial.tsx` con velo transparente local.

El composer (`apps/mobile/src/ui/Composer.tsx`) usa superficie elevada (`theme.raised`) y borde `theme.borderStrong` en modo oscuro para distinguirse del fondo, y tocar cualquier miniatura de imagen adjunta la abre a pantalla completa mediante el visor compartido `apps/mobile/src/ui/ImageLightbox.tsx` (reutilizado también por `ChatImage`).

`apps/mobile/src/lib/workspaceSelection.ts` y `apps/mobile/src/lib/workspaces.tsx` preservan el último workspace seleccionado separado de los respaldos transitorios (`groups[0]`), leyéndolo de forma síncrona para que no se reinicie al primero al recargar. `apps/mobile/src/lib/authGuard.ts` y `AuthGate` en `apps/mobile/src/app/_layout.tsx` redirigen a `/signin` desde cualquier ruta protegida (como `/task/mch_…`) si se pierde la sesión, y la pantalla de tarea muestra una vista de recuperación con acceso al inicio y a workspaces si su máquina ya no existe en la sesión actual.

`apps/mobile/src/lib/activityStream.ts` y `apps/mobile/src/lib/steps.ts` conservan `id`, `segment_id` y `message_id` del stream vivo, incorporan los eventos `reasoning` y respetan el ancla `before_piece` del historial (con respaldo explícito cuando falta, sin inventar orden). Las herramientas y el razonamiento del mismo turno se agrupan en orden cronológico en un solo desplegable con altura acotada y scroll interno (`apps/mobile/src/ui/chat/Work.tsx`). La presentación y narración viven en `apps/mobile/src/lib/activityLabels.ts` sobre `@danil/chat`; las filas de pasos (`WorkRow.tsx`), razonamiento con Markdown (`ReasoningRow.tsx`), estado vivo (`TurnStatus.tsx`) y hoja completa (`WorkSheet.tsx`) están separadas por responsabilidad. `apps/mobile/src/ui/chat/ActivityIndicator.tsx` comparte directamente las 4 animaciones LDRS v1.1.9 (`quantum`, `trio`, `leapfrog`, `jellyTriangle`), el ciclo `createActivityMotionCycle`, los verbos de `@danil/chat` y el shimmer CSS de escritorio (`packages/ui/src/styles/activity/activity-indicator.css`).

Evidencia de código: `danil-labs/danil` `dev` (actualizada en el mismo PR). El despliegue se acredita por separado en el PR de promoción y en Cloudflare Workers Builds.

## Decisiones

- **Expo para web (React Native Web, TypeScript)**, exportada con
  `npx expo export --platform web` desde `apps/desktop/scripts/web-mobile.mjs`
  (`pnpm -C apps/desktop web:phone`) y servida junto a Danil web en `<base>m/`.
- **Cuenta de Danil.** Se entra por el borde `/v1` (`apps/mobile/src/lib/edge.ts`,
  `apps/mobile/src/lib/edge-account.tsx`, `apps/mobile/src/app/signin.tsx`), igual que la web de
  escritorio: la cookie de sesión de identity (WorkOS) del mismo origen,
  organizaciones y `/v1/machines` con ticket de un solo uso.
- **Las reglas de la web valen igual** (`@danil/computers`): abrir la app
  nunca enciende una máquina; cada máquina se ve solo encendida, apagada o
  encendiéndose, nunca como error; escribir, crear una tarea, aprobar o
  contestar despiertan una VM administrada por el relay; una máquina propia
  apagada no se puede despertar y se dice en tono neutro. Qué se puede
  encender lo decide `wakes()`, la misma regla que la web (#154): manda
  `wakeable` si el plano de control lo da, luego `kind` (`physical`, `vps`…),
  luego el proveedor (`aws-ec2`, o ninguno en filas viejas). Un motor que no
  habla el contrato (`outdated`) no recibe acciones. Con la VM apagada las
  lecturas vienen de la copia del relay (`cached: {updated_at}`) y la app dice
  de qué hora es; sin copia, `machine_off` es una lista vacía. Una VM que se
  apaga mientras la app la ve se vuelve a leer una vez de esa copia, que trae
  lo último que guardó al apagarse. El chat abierto se relee al volver a la
  app o a la pantalla, cuando su máquina cambia (encendida, apagada, el enlace
  que se reabre) y tras `segment_saved`; las lecturas se juntan y no borran lo
  que se escribe en vivo.
- **Lista cerrada de comandos en los dos caminos** (`APP_COMMANDS` en
  `packages/protocol`): son funciones de ventana con el contrato renombrado.
  El relay de Danil Machines solo bloquea las funciones de escritorio, así que
  la lista la hace cumplir el cliente (`apps/mobile/src/lib/hosts.ts`, `command_not_allowed`);
  el bridge de desarrollo contesta 403 con la misma lista. Ver «Lista cerrada» abajo.
- **La lista de tareas es la del sidebar del escritorio (#151)**, adaptada al
  teléfono y derivada del mismo código (`@danil/tasks`): lista plana de todas
  las carpetas y todas las máquinas, un solo filtro, tarjeta de dos líneas y
  dock de agentes (ver «Patrones del teléfono»). Las palabras salen de las
  mismas claves que los catálogos del escritorio (`WORDS` en
  `@danil/design`, vigiladas por el guard `shared-design`).
- **Inicio como única raíz, sin barra de pestañas:** cabecera minimalista con el
  botón del drawer lateral izquierdo (`apps/mobile/src/ui/MobileDrawer.tsx`) y el
  dial de herramientas derecho (`apps/mobile/src/ui/HeaderToolsDial.tsx`), etapa
  central con el workspace activo y compositor abajo. Todo lo demás se apila
  encima con su atrás. Nada flota.
- **Tema claro y oscuro** según el sistema, con los tokens por omisión del
  escritorio en `packages/ui/src/styles/global.css`: Violeta en claro y Grafito en oscuro.
- **Solo los workspaces vinculados a la cuenta.** Con la sesión de Danil
  iniciada en una computadora, su motor vincula todos sus workspaces; no hay
  vínculo a mano. Cada fila de `/v1/computers`
  trae `workspaces`, los ids que esa máquina vinculó a la cuenta que entró; el
  relay ya rechaza el resto (`workspace_not_linked`) y el teléfono filtra otra
  vez la lista, la atención y los eventos, por el workspace del sobre y por el
  de `payload.workspace` (`linkedWorkspaces`, `onlyLinked`, `linkedEvents` en
  `@danil/computers`; prueba en `npm test`). `attention` llega como la lista
  entera de la máquina, que reemplaza, o como una entrada suelta, que cambia solo
  su workspace (`mergeAttention`). Una fila sin el campo es de un plano de control
  anterior y no se filtra.
- **La lista de workspaces es de la cuenta.** Además de lo que listan las
  máquinas, el teléfono lee el registro de la cuenta (`GET /v1/workspaces`,
  `listWorkspaces`) al listar las computadoras: un workspace cuyas máquinas
  duermen y no tienen copia en el relay sigue en la lista, con sus carpetas del
  registro en la máquina donde nacieron (`workspaceEntries`,
  `withAccountFolders` en `engine.ts`). Lo que una máquina contesta manda; el
  registro solo llena lo que falta. Las tareas siguen siendo de cada máquina:
  las de una dormida salen de la copia del relay o no salen, y crear una ahí la
  enciende. «Sin workspaces» solo se dice con el registro vacío y ninguna
  máquina con un workspace ligado. Sin la ruta (un plano de control anterior o
  sin red), lo de antes.
- **El fondo de los chats es del workspace** (`chat_background`): la imagen
  propia se pinta detrás de la conversación con el velo del workspace
  (`chatBackgroundView` en `@danil/protocol`). Los patrones del escritorio
  (`dusk`) salen de CSS con tokens que `@danil/design` no repite, así que en
  el teléfono un patrón es el fondo liso del tema.
- **El teléfono no ve la pantalla de la máquina.** Habla los comandos de la
  ventana a través del relay (o del bridge en desarrollo).
- **Enlaces y visualizaciones del chat.** Un enlace a una tarea abre la tarea
  solo si es del mismo workspace; si no, lo dice (`chat.link.other_workspace`,
  como la ventana). Las visualizaciones (`apps/mobile/src/ui/chat/WebFrame.tsx`)
  y páginas HTML (`apps/mobile/src/ui/chat/Page.tsx`) corren en un `iframe` con
  `srcDoc` y `sandbox={SANDBOX_ARTEFACTO}` (`allow-scripts` sin
  `allow-same-origin`).
- **Mermaid:** el paquete `mermaid` de npm (`apps/mobile/src/ui/chat/Mermaid.tsx`),
  cargado bajo demanda al primer diagrama; la política de la página no deja
  traerlo de afuera.

## Empaquetado web y PWA

La app se compila para web y vive dentro de Danil web en `<base>m/`
(`apps/desktop/scripts/web-mobile.mjs`, ejecutado por `pnpm -C apps/desktop web:phone`).
Con `DANIL_WEB_PHONE=1`, la web de escritorio manda ahí a los teléfonos y cada
una tiene un enlace a la otra («Ver la versión de escritorio» en la hoja de
workspaces, que va a la raíz que fijó la compilación,
`EXPO_PUBLIC_TERMINUS_WEB_BASE`).

- **Sesión:** la de Danil en el mismo origen (`apps/mobile/src/lib/edge-account.tsx`), como
  la web de escritorio; sin sesión `apps/mobile/src/app/signin.tsx` manda a identity
  (WorkOS) volviendo a `WEB_BASE`, desde donde los teléfonos regresan aquí. Tras
  cerrar sesión a propósito (`SIGNED_OUT`) o si identity no contesta, ofrece
  entrar o reintentar sin redirigir sola.
- **Instalable (PWA):** `public/index.html` es la plantilla de Expo con las
  etiquetas de iOS y Android y `viewport-fit=cover`; `public/icons/` sale de
  `assets/icon.png` (192, 512, maskable 512 con el isotipo al 66 % y
  `apple-touch-icon` de 180). El manifest y sus cabeceras los escribe
  `apps/desktop/scripts/web-phone-pwa.mjs`: `id` y `start_url` `<base>m/`
  (no se cambian: obligaría a reinstalar) y `scope: "/"`, porque el inicio de
  sesión de Danil vive en `/` y en iOS fuera del scope abriría Safari aparte.
  `index.html`, el manifest y `sw.js` se revalidan y solo `_expo/static/*`
  (con hash) se guarda largo. En iOS la app instalada no comparte
  almacenamiento con Safari: se inicia sesión una vez dentro de ella.
- **Avisos push:** `apps/mobile/public/sw.js` solo muestra avisos (`push` y
  `notificationclick`, sin `fetch` ni caché) y vive con scope `<base>m/`. Lo
  registra la app cuando la persona activa «Avisos de tareas» en Cuenta de
  Danil; la suscripción se guarda en Danil Machines, cuyo relay avisa cuando una
  tarea termina, se detiene o pide algo, también con el navegador cerrado. El
  aviso trae los identificadores y, si el relay ya leyó la carpeta, el nombre de
  la tarea; la ruta (`?to=/task/…`) la arma el worker con los ids, nunca con el
  texto. En Chrome hay una sola notificación por tarea (`tag`): la última
  sustituye a la anterior y solo vuelve a sonar cuando la tarea pide algo y no
  había nada suyo en pantalla; «terminó» se actualiza en silencio. Safari en
  iPhone e iPad ignora `tag`, `renotify` y `silent`, así que no puede sustituir
  ni callar: a esos dispositivos el relay no les manda `finished`, solo
  `approving`, `asked`, `failed` y `sign_in`. Con la app abierta, la campana y
  el chat leen la clase del turno (`sin_cupo`, la credencial, …) y dicen la
  misma frase que el escritorio. El destino del aviso de inicio de sesión lo
  escribe el build (`phoneWorker`, hacia `<base>m/signin`). En iPhone solo
  funciona instalada en el inicio (iOS 16.4 o posterior). Cerrar sesión borra
  la suscripción antes de soltar el token.
- **Lo que se recuerda:** `localStorage` (`apps/mobile/src/lib/store.ts`, o memoria en modo
  demo).
- **Archivos y multimedia:** las visualizaciones y páginas HTML usan `iframe`
  (`apps/mobile/src/ui/chat/WebFrame.tsx`, `apps/mobile/src/ui/chat/Page.tsx`); los PDF se dibujan con
  `pdfjs-dist` y `public/pdf.worker.min.mjs` (`apps/mobile/src/ui/files/PdfView.tsx`,
  copiado por `apps/mobile/scripts/pdf-worker.mjs`); audio y video se traen por partes
  (`tree_read_part`) y se reproducen desde un `blob:`
  (`apps/mobile/src/ui/files/MediaView.tsx`); compartir y descargar usan `navigator.share`
  cuando el navegador acepta archivos o descarga directa
  (`apps/mobile/src/ui/files/share.ts`).
- **Actualizaciones, teclado y selección:** `apps/mobile/src/lib/update.ts` y
  `apps/mobile/src/ui/UpdateNotice.tsx` detectan un deploy nuevo al volver a la página o si
  falla un trozo de Metro; `apps/mobile/src/lib/viewport.ts` fija la raíz a `visualViewport`
  con el teclado abierto; `apps/mobile/src/lib/selection.ts` selecciona la palabra al hacer
  doble toque; `apps/mobile/src/ui/SlideIn.tsx` anima las transiciones horizontales de la
  pila en el navegador.
- **Inbox (`/chats`):** el `<iframe>` de `messaging.danil.ai` con el puente de
  Modalidad 1 de `PluginFrame` (cero tokens en el `<iframe>`): `danil/http` va al borde
  por `packages/platform-client/src/messaging-proxy.ts`, que decide las rutas
  (`/v1/messaging/*`, `/v1/agents/*`, `/v1/inventory/*` y `/v1/connectors/*`), y los
  eventos llegan como `danil/event`. El contexto (`danil:context` y `hostContext` de
  MCP Apps) lleva organización (`orgId`, y los campos aditivos opcionales `orgName`,
  `orgKind`, `planKey`, `planLabel` y `capabilities: ["org-switcher"]` cuando hay
  selector disponible), workspace, tema, `platform: "mobile"` y `viewport`, y
  cambia sin recargar; la notificación JSON-RPC 2.0 `{ jsonrpc: "2.0", method: "danil/org-switcher:open" }`
  (sin `params`) navega a `/settings` para cambiar de organización. El margen de abajo lo pone el teléfono, porque dentro del
  `<iframe>` `env(safe-area-inset-bottom)` vale 0. Sin workspace
  pide elegir uno; sin red lo dice; sin respuesta en 20 s ofrece reintentar. Una
  petición cancelada contesta `request_cancelled`. La lógica vive en
  `apps/mobile/src/lib/messagingFrame.ts` (`apps/mobile/scripts/messaging-frame.test.ts`). Agentes de
  atención, Campañas y Canales del alfa llevan a Inbox (`apps/mobile/src/lib/openMessaging.ts`).

## Patrones del teléfono

| Escritorio | Teléfono | Por qué |
|---|---|---|
| Lista plana «Tareas»: cada tarea suelta en su sitio, la que te necesita lo dice su marca | Igual, en una sola columna dentro del drawer (`MobileDrawer.tsx`) | La tarea no salta de lugar cuando cambia de estado y las de Proyectos no se mezclan |
| Botón «Filtrar y agrupar» con popover (solo agrupar y ordenar) | El mismo botón en la cabecera de Tareas; abre `filter.tsx` con solo Agrupar y Ordenar (sin filtros de carpeta ni agente) | Un popover no cabe ni se toca bien con el dedo; la hoja ocupa el ancho del teléfono |
| Tarjeta de dos líneas: estado + título + chincheta; debajo, lo que pide o carpeta, agente, máquina y PR | Igual, sacado de `taskCard`; sin PR ni worktree (el teléfono no lee git); la máquina solo con más de una | Misma información en el mismo orden; lo que el teléfono no puede saber no se inventa |
| Danil Bots (dock compacto arriba de Proyectos) | Sección «Danil Bots» en el drawer: fila compacta de avatares al plegar y lista con búsqueda al desplegar; «+» abre la hoja con todos (`/agents`) | Mantiene la jerarquía Inbox → Danil Bots → Proyectos → Tareas sin robar alto al chat |
| Proyectos (filas compactas + diálogo Nuevo proyecto + vista de Proyecto) | Sección «Proyectos» bajo Danil Bots con filas compactas, hoja `NewProjectSheet.tsx` (`+`) y vista `project/[workspace]/[id].tsx` | Reemplaza por completo los Espacios con tolerancia a `404`/`501`/`command_unsupported` |
| Tarjeta flotante al pasar el mouse (`TaskHoverCard`): título, último mensaje, Carpeta, Agente, Proveedor; Abrir, Fijar, Archivar | **Mantener pulsada** la tarjeta abre una hoja (`preview`, `Sheet`) con lo mismo, de `taskPreview` (`@danil/tasks`), más Máquina si hay más de una; Abrir, Fijar/Desfijar y Archivar con los comandos de la ventana, y «Cambiarle el nombre» (`rename_session`, como el menú de la fila) | El teléfono no tiene hover; mantener pulsado es su gesto de vista previa |
| Cuadro de escribir (`Chat.tsx`): adjuntar y permisos a la izquierda; modelo y razonamiento, y enviar/detener a la derecha; `/`, `@`, `!`; cola con «Mandar ahora» | El mismo cuadro y la misma fila (`apps/mobile/src/ui/Composer.tsx`), con el texto que crece hasta seis líneas; los selectores son hojas desde abajo; `/` y `@` abren la lista sobre el cuadro; `!` lo vuelve terminal («Ejecutar»). En una tarea nueva, encima del cuadro: «Ejecutar en» (más de una máquina), Carpeta, Rama base (con git) y Agente | Popovers y menús no se tocan con el dedo; una fila compacta y hojas sí |
| Ajustes → Proveedores de IA en la web (#154): una tarjeta por proveedor y correo, consumo una vez, chapas de máquina, «Iniciar sesión en otra máquina» | La misma pantalla (`accounts`), desde la hoja de workspaces (sección Máquinas); el inicio sin pantalla de la máquina (enlace y código) va en una hoja; cerrar sesión pide confirmar | Es la misma regla (`groupAccounts` en `@danil/computers`); el teléfono abre el enlace en el navegador y ahí mismo se copia el código |
| Pestaña Memoria de la vista de proyecto: alcance Proyecto, Workspace o encargado; escribir a mano, editar, borrar; historial por entrada y copias `.conflicto-*` marcadas | Pantalla `memory/[workspace]` desde la hoja de workspaces (sección Memoria, un renglón por workspace de la cuenta): alcance Workspace o cada proyecto del registro; editar y escribir en una tarjeta en la misma pantalla; el historial se despliega bajo la entrada y tocar una versión muestra su texto. Habla **directo con el Worker** (`/v1/workspaces/:id/memory/*`, cliente de `@danil/computers`, lógica en `apps/mobile/src/lib/memory.ts`), nunca con el relay: funciona con todas las máquinas apagadas y no enciende ninguna. Avisa la copia de un conflicto al guardar, un borrado que no pisó (409) y una memoria ocupada (503) sin perder lo escrito | La memoria vive en el repo de la cuenta (D8): el teléfono no tiene motor que la guarde; los encargados no están en el registro, así que su memoria todavía no se ofrece |
| Íconos de Lucide | Los mismos trazos (`apps/mobile/src/ui/lucide.ts`, `apps/mobile/src/ui/Icon.tsx`) con react-native-svg; las marcas de proveedor de `packages/ui/src/icons.tsx` en `apps/mobile/src/ui/BrandMark.tsx` | Mismos íconos vectoriales que el escritorio |

## Cómo está armado

```
                                       ┌─▶ VM de Danil (conector)
[App web Expo (<base>m/)] ──WSS──▶ [relay de Danil Machines] ─┤
      │                                                       └─▶ Mac / VPS con Seldon Host
      └──HTTP + token (desarrollo)──▶ [bridge] ──RPC1──▶ [motor del lab]
```

- `apps/mobile/src/lib/account.tsx` y `apps/mobile/src/lib/edge-account.tsx`: la
  sesión de la cuenta de Danil a través del borde `/v1`.
- `apps/mobile/src/lib/machines.tsx`: `/v1/machines` y una sola flota para
  todas (`accountFleet`, `@danil/fleet`, una sesión de relay por máquina, lo
  último de cada una guardado en `sliceStorage.ts`), más el bridge si está
  emparejado (`bridgeHost`); la atención de cada una y la actividad de la campana.
- `apps/mobile/src/lib/hosts.ts` y `engine.ts` (sin React Native): una máquina, la lista
  cerrada y lo que el teléfono hace con su motor. Las tareas de un workspace
  salen de `list_live_sessions` por carpeta y para `""`, como la ventana; una
  tarea nueva es `send_message` sin sesión; la conversación, `load_session`;
  aprobaciones y preguntas, `pending_requests` y el turno de la pregunta.
- `apps/mobile/src/lib/workspaces.tsx`: el reparto entre máquinas, con la regla de la web
  (`groupWorkspaces`): un workspace de la cuenta tiene el mismo id en cada
  máquina (`apps/desktop/docs/account-workspace.md`), así que dos filas son el
  mismo workspace solo si su id es igual, nunca por nombre ni remoto. Se ven
  una vez; sus carpetas y tareas vienen de cada máquina, marcadas con ella
  (`host/id`), y cada acción va a la máquina de la tarea con el id que ella le
  da al workspace. Los Proyectos se cargan desde `/v1/workspaces/:id/projects`
  o `workspace_projects_v1` con respaldo local en `apps/mobile/src/lib/workspaceProjects.ts`.

La campana de actividad registra los avisos igual para los dos caminos: una
tarea que entra en `approving`, `asked` o `failed` (evento `attention`) o un
turno que termina bien (`chat` con `done`; el motor marca `unseen` en cuanto
arranca el turno).

| Ruta | Qué es |
|---|---|
| `signin` | Entrada web con identity (WorkOS) por el borde `/v1`; tras salir a propósito o si identity no contesta, ofrece entrar o reintentar |
| `(home)/index` | Inicio: botón del drawer (`MobileDrawer.tsx`: Nueva tarea, Inbox, Danil Bots, Proyectos y Tareas sueltas), dial de herramientas, etapa central y compositor con selector de máquina, carpeta (o Sin carpeta) y rama |
| `project/[workspace]/[id]` | Vista de Proyecto: cabecera, carpetas y Danil Bots vinculados, lista de tareas del proyecto (separadas de Tareas) y compositor para crear nuevas tareas en el proyecto |
| `search` | Buscar: el ⌘K del escritorio con sus chips; Recientes sin texto; Tareas (también subtareas), Archivadas (`archived_tasks`), Carpetas, Inbox y Acciones |
| `personalize` | Personalizar: secciones de Inicio (en alfa), Agrupar y Ordenar |
| `profile` | Menú de perfil: Cuenta de Danil, Tema, Mantener despierta, Configuración y Almacenamiento |
| `settings` | Configuración (Proveedores de IA, actividad, memoria, máquinas, bridge); con `section=account`, Cuenta de Danil |
| `inbox`, `inbox-thread` | El Inbox de Danil web de solo lectura y su conversación |
| `chats` | Inbox embebido (`messaging.danil.ai`) con puente Modalidad 1 |
| `task-tools` | Herramientas del chat: sus subtareas |
| `(home)/notifications` | «Ahora» de todas las máquinas y «Antes», lo que llegó con la app abierta. Si se detuvo, el subtítulo dice por qué (el cupo, la credencial), leído del turno sin encender la máquina |
| `(home)/new` | Nueva tarea: el cuadro de escribir con «Ejecutar en» (la última usada, si no la VM), carpeta (o Sin carpeta), rama base y agente; `!` la crea con un comando. La hoja de Carpeta termina en «Nueva carpeta» y «Clonar repo» (ver «Carpetas nuevas») |
| `preview` | Menú de una tarea (⋯ o pulsación larga): PR, Abrir, Cambiarle el nombre, Fijar, Archivar, Eliminar y Finalizar con confirmación; el cohete de la lista abre directamente la confirmación |
| `accounts` | Proveedores de IA: cuentas por proveedor y correo, consumo, máquinas, iniciar y cerrar sesión |
| `filter` | Hoja «Filtrar y agrupar» (solo Agrupar y Ordenar) |
| `agents` | Hoja «Ver todos» de Danil Bots |
| `workspaces` | Cambiar de workspace: cada uno con sus máquinas y lo que te necesita (las máquinas, la cuenta y el bridge están en `settings`) |
| `agent/[workspace]/[name]` | Conversaciones con el agente y cuadro para empezar otra |
| `task/[host]/[workspace]/[folder]/[id]` | Conversación en la máquina de la tarea: aprobaciones, preguntas y el cuadro de escribir (modelo, permisos, adjuntos, `/`, `@`, `!`, cola y detener). Un fallo muestra la frase de su clase y, si es el cupo o la credencial, el enlace a Cuentas |
| `pair` | Bridge de desarrollo; también `pair?url=…&token=…` |

Las tareas nuevas proponen el proveedor y el modelo de la tarea más reciente de
esa máquina (o del agente); si no hay ninguna, el primer proveedor disponible.
El cuadro deja cambiarlos, igual que el razonamiento y los permisos.

## Lista cerrada

`APP_COMMANDS` (`packages/engine-client/src/commands.ts`) agrupa lo que piden la
vista previa, el cuadro de escribir y las cuentas; cada grupo lleva su
comentario allí:

| Para qué | Lecturas | Acciones |
|---|---|---|
| Vista previa y finalizar | `task_blockers` | `set_session_pinned`, `rename_session`, `set_task_archived`, `finish_task`, `delete_session`, `prepare_session_continuation` (bifurcar / crear tarea desde un turno en el pie del mensaje) |
| Cuadro de escribir | `list_models`, `list_permission_modes`, `list_slash_menu`, `list_mentions`, `project_base_branches` | `run_shell_command`, `stop_shell_command`, `guardar_adjunto`, `guardar_imagen_pegada` (motores anteriores), `prepare_attachments`, `attachment_fetch_start`, `attachment_fetch_status`, `attachment_fetch_cancel` y `attachment_upload_part` (`attachment_url_v1`), `set_permission_mode` (guarda y aplica el modo de la tarea corra o no; a automático aprueba lo pendiente) |
| Cambiar de proveedor (`provider_handoff_v1`) | `load_session` (con `can_hand_over` y `hand_over_blocked`) | `set_session_provider` (el siguiente turno abre sesión nueva o retoma la aparcada) |
| Guardar el modelo del chip en la tarea (`session_model_v1`) | — | `set_session_model` (modelo y esfuerzo juntos, solo lo que la persona eligió; el siguiente turno sin modelo sigue con ese) |
| Almacenamiento por máquina (en Consumos) | `list_workspaces` sin workspace para capacidad; `list_storage` al abrir el detalle del workspace | — |
| Aviso de disco (`storage_status`, plan «disco lleno» E4) | `list_workspaces` sin workspace de cada máquina encendida, cada minuto con la app activa (`apps/mobile/src/lib/storage.ts` `readStorageLevels`, `apps/mobile/src/ui/StorageNotice.tsx`); nunca una apagada | — |
| Cola que guarda el motor (`chat_queue_dispatch_v1`): lo que quedó en pausa se ve y se manda; lo que quizá salió ofrece «Enviar de nuevo» | `load_queue` | `queue_resume` (suelta la cola), `save_queue` (quitar un mensaje) |
| Reloj del turno en curso | `list_live_turns` | — |
| OpenCode como en la ventana: superficies («OpenCode» con Go, «Modelos gratuitos») y su consentimiento | `list_surfaces`, `consent_text` (el texto y su versión; el sí guardado se lee de `list_workspaces`) | `set_provider_consent` (aceptar o retirar los gratuitos en el workspace; la clave de Go queda en la ventana) |
| El pase del Router IA gratis en un workspace de organización (`free_router_platform_v1`): el teléfono lo pide y lo renueva solo, con el cliente de la web (`apps/mobile/src/lib/free-router-pass.ts`); nada de esto enciende la máquina | `list_workspaces` (la política, solo con la máquina encendida) | `set_free_router_union`, `free_router_binding`, `prove_free_router_binding`, `set_free_router_grant`, `release_free_router_owner` (al cerrar sesión) |
| Identidad de agentes | `list_agent_profiles`, `preview_file` | — |
| Cuentas de IA | `list_accounts`, `account_status`, `account_limits` | `add_account`, `login_account`, `submit_login_code`, `cancel_login`, `discard_account`, `remove_account`, `set_active_account` (el próximo turno corre con esta cuenta; no enciende la máquina) |
| Fondo del chat | `chat_background` | — |
| Chat enriquecido | `tree_show` (el árbol `terminus-chat-visuals`), `chat_visual_part`, `preview_file`, `attachment_preview` | — |
| Archivos de la tarea | `list_task_trees`, `tree_files`, `tree_show` (cualquier árbol de la tarea, solo lectura) | — |
| Visor de archivos | `tree_read_part` (los bytes por partes de 512 KiB, `tree_parts_v1`: video, audio y Compartir), `tree_upload_part` (`download_url_v1`: un tramo del archivo directo a S3 para descargas grandes), `tree_office_preview` (el PDF de un Office), `file_read_part` y `attachment_read_part` (`chat_file_parts_v1`: Compartir lo que el chat nombra fuera de los árboles, una ruta suelta o un adjunto `entradas/…`, hasta 100 MiB) | — |
| Carpetas nuevas | `get_project_directory`, `project_clone_status` | `create_project`, `start_project_clone`, `cancel_project_clone` |
| Registros de actividad por máquina | `list_activity`, `read_activity`, `read_activity_log` | — |
| PR en la tarjeta | `list_session_git` (por carpeta, con las visibles en `priority`) | — |
| Llevar trabajo | `work_status`, `work_key` | `work_export`, `work_read_part`, `work_write_part`, `work_import`, `work_cancel` |
| Mantener despierta (UI nueva) | `keep_awake_status` | `set_keep_awake` (`on`, `agent`, `off`) |
| Túneles de puertos (`port_tunnel_v1`) | `port_tunnel_list` | `port_tunnel_open`, `port_tunnel_close` (el `localhost` de un mensaje se abre por el túnel privado de la máquina de la tarea) |
| Archivadas (UI nueva) | `archived_tasks` (todas las carpetas; el relay la guarda en su espejo) | — |

**Máquinas con un motor anterior.** Las funciones de la UI nueva se agrupan en
`APP_FEATURES` (`packages/protocol`). Un motor que no conoce un comando contesta
`command` (o el relay `unsupported` / `command_not_allowed`, o la frase
`shell.service.command`); `Host.call` lo anota y falla con
`command_unsupported` y el comando en `detail` (`isUnknownCommand`,
`CommandSupport`). La UI pregunta `host.available(feature)`: `unknown` hasta la
primera respuesta, `yes` si contestó la lectura de la función y `no` si
rechazó cualquiera de sus comandos; el cambio avisa por `onChange`. La máquina
nunca sale desactualizada por eso, y al volver a encenderse se vuelve a saber.
`command_not_allowed` con `detail.scope` no cuenta: es el relay diciendo que un
comando `scope: "machine"` (como `set_keep_awake`) solo pasa desde la sesión por
omisión de la máquina. Sale `command_not_here` y la función no se oculta.

En Consumos, «Almacenamiento» consulta el resumen de disco al desplegarlo y el
workspace seleccionado al abrir una máquina o medir manualmente. No hay
barridos periódicos del detalle ni acciones de limpieza. Capacidad física y tamaño lógico
se muestran separados; un motor sin resumen conserva «capacidad no disponible».
Las respuestas de un contexto anterior se descartan y una desconexión conserva
la fecha de los datos anteriores, marcados como desactualizados.

El aviso de disco sale del campo opcional `storage_status` de `machine_resources`. `warn` es una tarjeta con «×» y
las cifras en la pila de avisos (`apps/mobile/src/ui/NoticeStack.tsx`, con `ActivityNotice` y `UpdateNotice`, sin encimarse).
`critical`, y `full` sin turno vivo, van en el flujo: en el inicio, en las notas de arriba del cuadro; en la tarea,
junto a las notas de la máquina. Con turno vivo, `full` lo dice `apps/mobile/src/ui/chat/TurnStatus.tsx` (`noSpace`) en lugar de los
puntos. Sin el campo no se pinta nada. Un fallo `disk_full` dice esa misma frase (`failureKey`). Contrato y claves en
[docs/API.md](../../../docs/API.md) § «Disco de la máquina».

**Qué enciende la VM.** El relay solo enciende con su lista de intención
(`INTENT_COMMANDS`: escribir, crear, aprobar, `!`, iniciar sesión…). Fijar,
renombrar, archivar, subir una imagen, agregar o quitar una cuenta y cambiar Mantener despierta no están en ella: para
esas (`WAKES_FIRST` en `apps/mobile/src/lib/hosts.ts`) el teléfono pide encenderla al plano de
control (`POST /v1/computers/:id/start`) y espera a que conteste antes de
mandarlas. Marcar vista, detener o cancelar nunca encienden; abrir la app, una
tarea, la vista previa o las cuentas tampoco.

**Carpetas nuevas.** En la hoja de Carpeta de la tarea nueva o desde el botón `+` de Tareas (`apps/mobile/src/ui/NewTaskSheet.tsx`), «Crear carpeta vacía» / «Nueva carpeta»
(`create_project` con nombre, sin ruta) y «Añadir desde URL» / «Clonar repo» (dirección y nombre
opcional) crean la carpeta en la máquina elegida en «Ejecutar en», dentro de su
carpeta de proyectos (`get_project_directory`; en una VM administrada,
`SELDON_PROJECTS_DIR`, `~/code`). El relay solo llama `service invoke`, que no
abre el canal de `clone_project`: el clon se pide con `start_project_clone`
(contesta enseguida) y sigue en la máquina; su avance llega en el evento
`project_clone` (`waiting`, `receiving`… y al final `done` con el proyecto o el
error) y el teléfono pregunta además `project_clone_status` cada cinco segundos
por si se perdió un evento (`cloneRepo` en `apps/mobile/src/lib/engine.ts`).
Cerrar la hoja no detiene el clon; «Cancelar clon» manda `cancel_project_clone`.
Las dos son intenciones del relay: encienden la VM apagada.

**Llevar trabajo.** En la tarea nueva, la hoja de Carpeta lista también las
carpetas de git de otras máquinas del workspace. Elegir una para crear la tarea
en otra máquina lleva su trabajo sin subir con `@danil/carry`
(`apps/mobile/src/lib/carry.ts`): siempre sellado con la llave del destino
(`work_key`, fijada la primera vez en el almacenamiento local), partes de
512 KiB y los `.env` sugeridos; si la llave cambió no lleva nada. El teléfono
nunca trae trabajo de vuelta. `work_import` y `work_cancel` son intenciones del
relay; las partes no.

**Adjuntos.** El camino del motor para un archivo que viene de otro cliente es
`guardar_adjunto` (en base64): imágenes PNG, JPEG, WebP y GIF y documentos PDF,
texto, Office y OpenDocument, con el nombre original y un tope de 25 MiB. El
socket corta en 16 MiB por mensaje, así que por ese camino el teléfono se queda
en 11 MB. Con `attachment_url_v1`, los archivos más grandes o de cualquier tipo
se suben en partes a S3 (`apps/mobile/src/lib/largeAttachments.ts`). Un motor
anterior no anuncia `attachment_documents_v1` y el teléfono solo le manda
imágenes por `guardar_imagen_pegada`. Mientras no se sepa qué anuncia la
máquina (no ha saludado), el archivo se intenta mandar igual.

**Inicio de sesión sin pantalla** (#67 del motor): `add_account` deja la
cuenta vacía y `login_account` con modo `tuberia` arranca el CLI; los eventos
`account` de esa máquina traen el enlace (`url`), el código a comparar
(`confirm`, Codex y Grok, que terminan solos) o la petición de pegarlo
(`code`, Claude y Antigravity: `submit_login_code`) y el final (`done`, con
texto si falló). Cancelar es `cancel_login` y `discard_account`, que no borra
una cuenta que llegó a autenticarse.

## Probarla

Sin la sesión de nadie, contra el Danil Machines falso (`apps/mobile/scripts/fake-computers.mjs`:
login, `/v1/computers`, `/start` y el relay con espejo, con una VM apagada y una
Mac propia que comparten un workspace, cada motor con sus ids; además fijar y
archivar, el cuadro de escribir, adjuntos con las reglas del motor y cuentas de
Claude y Codex con su consumo y el inicio sin pantalla —en Claude el código
bueno es `good-code`—):

```bash
cd apps/mobile
npm ci
npm run typecheck
npm test
npm run computers:smoke            # la capa de datos en Node
npm run computers:fake             # o el falso en :8787
npm start                          # Metro en web (expo start --web)
```

Para construir el bundle web de producción junto a Danil web (en `apps/desktop/dist-web/m/`):

```bash
TERMINUS_WEB_BASE=/ DANIL_WEB_API_ORIGIN=https://edge.danil.ai DANIL_WEB_PHONE=1 pnpm -C apps/desktop web:build
TERMINUS_WEB_BASE=/ DANIL_WEB_API_ORIGIN=https://edge.danil.ai DANIL_WEB_PHONE=1 pnpm -C apps/desktop web:phone
```

El camino de desarrollo con el motor del lab:

```bash
pnpm engine:download && node apps/desktop/scripts/engine.mjs engine   # motor del lab
node apps/mobile/bridge/bridge.mjs                                      # imprime dirección y token
```

## Interacción y diseño

Las piezas de interfaz viven en `apps/mobile/src/ui/list.tsx` (cabecera, título
grande, grupos, filas de 48 o más, segmentado, chips),
`apps/mobile/src/ui/Popover.tsx` (menú anclado),
`apps/mobile/src/ui/NewProjectSheet.tsx` (hoja Nuevo proyecto) y
`apps/mobile/src/ui/NewTaskSheet.tsx` (hoja `+` de Tareas).

- Navegación atrás con «‹ Pantalla» y la historia del navegador; toque con gris
  y anillo de foco solo con teclado.
- El tema se elige en el perfil (Claro, Oscuro, El del sistema) y se recuerda
  (`apps/mobile/src/lib/appearance.ts`); `useTheme()` lo respeta. En claro la lista va sobre
  `surface-muted`; menús y popovers usan `surface-raised` y `border-strong`
  (`raised`, `borderStrong` en `@danil/design`).
- Las subtareas no salen en Inicio: viven en el chat (Herramientas) y en Buscar.
- Lo que necesita comandos nuevos se enseña solo si están en `APP_COMMANDS` y
  la máquina no dijo que no los conoce (`ready()` en `apps/mobile/src/lib/pending.ts`, sobre
  `host.available`): Mantener despierta (en la primera máquina) y
  Archivadas en Buscar. El árbol de trabajo del chat todavía no está en la lista y no se ve.
- El chat lleva bajo el título la fila máquina / carpeta / rama con buscar en
  el chat, subtareas y la barra de uso de la cuenta activa del proveedor
  (mide la ventana que corre ahora, la de cinco horas, no la más apretada;
  detalle con sus ventanas, cuál está en uso, Usar esta para cambiarla,
  Actualizar y Gestionar cuentas). La memoria de la conversación
  (`session_usage`) no está en la lista cerrada.
- La ficha del workspace (cabecera de Inicio y filas de Workspaces) pinta su
  logo de la cuenta (`logo_url` de `GET /v1/workspaces`), leído con la sesión y
  con las reglas de `readAccountAsset` de `@danil/computers`, las mismas de
  la web de escritorio (`apps/mobile/src/lib/workspaceLogo.ts`,
  `apps/mobile/src/ui/WorkspaceAvatar.tsx`). Sin logo, mientras carga o si
  falla, la inicial. En el falso, `--broken-logo` lo hace fallar y `--no-logo`
  lo quita.
- Usa las fuentes del sistema (`system-ui` / sans del dispositivo).

## Notas del plano de control

1. **Decir qué máquina se puede encender.** `GET /v1/computers` hoy da
   `provider`; la web y la app ya leen `wakeable` y `kind` si llegan. Sin
   ellos, una máquina propia registrada sin proveedor se tomaría por VM. Con
   `kind: "physical"` (o `wakeable: false`) la app no le manda intenciones; sin
   eso, el relay la intentaría encender y volvería `start_failed`.
2. **Contrato del motor.** Ningún cliente (teléfono, web ni ventana) marca
   desactualizada una computadora por el hash de su `commands.json` ni le manda
   al relay `?contracts=`: solo cuando el relay o el motor contestan
   `version_mismatch`/`outdated`. Un motor con otro contrato sigue en servicio y
   falla solo la orden que no conoce; un cambio de contrato nunca deja sin uso
   máquinas enteras (decisión del 2026-10-29). `machineCompatibility` sigue en
   `@danil/computers` sin usarse en los clientes.
3. **Lista de permiso por cliente en el relay.** El relay solo bloquea funciones
   de escritorio; la lista cerrada del teléfono la hace cumplir el cliente. Si
   se quiere que el servidor también la imponga, el relay necesita saber que la
   sesión es del teléfono (otro subprotocolo, p. ej. `danil.computers.v1.mobile`).

Las imágenes del chat usan miniaturas cuadradas de 140 × 140; al tocarlas se
abre el original completo. En el composer, las imágenes muestran una miniatura
local de 64 × 64 durante la subida y después de ella. El recorte es solo visual:
no cambia el archivo enviado. Los documentos conservan su chip y los adjuntos
pueden eliminarse también mientras se suben.
