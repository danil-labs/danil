# Catálogo de UI — Danil Móvil

<!-- Generado por packages/ui/scripts/ui-catalog.mjs. No se edita a mano: `pnpm ui:catalog`. -->

Antes de crear un componente, busca aquí por necesidad. Si existe, úsalo sin pisar su aspecto con `class`; si casi existe, añade una variante en `apps/mobile/src/ui`; si no existe, créalo en su capa con `/** @layer atom|molecule|organism — cuándo usarlo */`. Regla completa: skill `reuse-ui-catalog` de danil-labs/danil-workspace.

## Tokens

### Colores

`THEMES.light` y `THEMES.dark` de `packages/ui/src/tokens.ts` (vía `@danil/design`).

| Token | Claro | Oscuro |
|---|---|---|
| `bg` | `#f9f9f9` | `#111113` |
| `surface` | `#ffffff` | `#212124` |
| `muted` | `#f3f4f8` | `#19191c` |
| `raised` | `#ffffff` | `#2c2c30` |
| `border` | `rgba(10,13,35,0.1)` | `rgba(255,255,255,0.08)` |
| `borderStrong` | `rgba(10,13,35,0.16)` | `rgba(255,255,255,0.14)` |
| `text` | `#0a0d23` | `#ececef` |
| `textMuted` | `#62647a` | `#9a9aa3` |
| `primary` | `#6539f5` | `#ececef` |
| `onPrimary` | `#ffffff` | `#111113` |
| `userBubble` | `#efeafe` | `#3c3b36` |
| `incomingBubble` | `#f3f4f8` | `#2c2c30` |
| `success` | `#15803d` | `#4ade80` |
| `error` | `#dc2626` | `#f87171` |
| `info` | `#1d4ed8` | `#93c5fd` |
| `warningStrong` | `#92400e` | `#fbbf24` |
| `approving` | `#f59e0b` | igual |
| `asked` | `#f4eb7b` | igual |
| `failedMark` | `#dc2626` | `#f87171` |
| `unseenMark` | `#5fcc79` | igual |
| `delivered` | `#62647a` | `#9a9aa3` |
| `merged` | `#6539f5` | igual |

### Radios

`borderRadius: RADIUS.<token>` de `packages/ui/src/scale.ts`.

| Token | px |
|---|---|
| `sm` | 4 |
| `md` | 6 |
| `lg` | 8 |

### Texto

`fontSize: TEXT.<token>` de `packages/ui/src/scale.ts`.

| Token | px |
|---|---|
| `2xs` | 10 |
| `caption` | 11 |
| `label` | 12 |
| `ui` | 13 |
| `body` | 14 |
| `lead` | 15 |

## Átomos (43)

Un elemento con variantes, sin dominio ni red.

| Componente | Dónde | Cuándo usarlo | Variantes o props | Usos |
|---|---|---|---|---:|
| `ActivityCaption` | `chat/ActivityIndicator.tsx:184` | Rótulo animado de lo que el agente está haciendo. | `active`, `text?`, `thinking?`, `numberOfLines?`, `style?` | 3 |
| `ActivityDots` | `chat/ActivityIndicator.tsx:54` | Puntos animados de actividad del agente. | `active?`, `paused?`, `size?`, `color?` | 4 |
| `AgentAvatar` | `AgentAvatar.tsx:79` | Avatar de un agente por su icono o su respaldo. | `name`, `size?`, `host?`, `folder?`, `working?` | 13 |
| `AnimatedChevron` | `chat/AnimatedChevron.tsx:11` | Chevron que gira al abrir o plegar. | `open`, `size?`, `color` | 3 |
| `Avatar` | `components.tsx:8` | A square with the first letter, like a workspace or a person in Slack. | `name`, `size?`, `round?` | 3 |
| `BackButton` | `list.tsx:55` | El botón atrás: en iOS y la web, «‹ Pantalla» en una píldora; en Android, la flecha sola. | `label`, `onPress?` | 1 |
| `BrandMark` | `BrandMark.tsx:14` | Marca de un proveedor por su id. | `id`, `size?`, `color` | 16 |
| `Chip` | `list.tsx:292` | Un chip de filtro (Buscar, Inbox): el elegido, oscuro. | `label`, `count?`, `active`, `onPress`, `testID?` | 2 |
| `CodeFallback` | `chat/CodeFallback.tsx:9` | Texto de un diagrama cuando no se puede dibujar. | `text` | 2 |
| `ContactAvatar` | `InboxParts.tsx:22` | Avatar de un contacto con sus iniciales y el punto de su canal. | `row`, `size?` | 1 |
| `CountBadge` | `list.tsx:187` | Un número en una píldora: | `count`, `color?`, `variant?` | 4 |
| `DanilWordmark` | `BrandMark.tsx:55` | «Danil.» en letras, la de la web; `height` en px. | `height`, `color` | 1 |
| `Dot` | `components.tsx:75` | Un punto de estado de color (máquina encendida, canal, aviso); `size` en px, 8 por omisión. | `color`, `size?` | 9 |
| `FolderIcon` | `FolderIcon.tsx:10` | Icono del tipo de carpeta de trabajo. | `folder?`, `size?` | 8 |
| `GroupFooter` | `list.tsx:151` | La nota debajo de un grupo. | `children` | 23 |
| `GroupHeader` | `list.tsx:117` | El rótulo de un grupo: | `children`, `count?`, `strong?`, `right?`, `folded?`, `onToggle?`, `foldLabel?` | 24 |
| `Icon` | `Icon.tsx:10` | Icono de Lucide, igual en iOS, Android y la web. | `name`, `size?`, `color`, `strokeWidth?`, `fill?` | 144 |
| `IconTile` | `list.tsx:174` | El cuadrado de color con su ícono blanco, al principio de una fila. | `icon`, `color`, `size?` | 1 |
| `KeyboardScreen` | `KeyboardScreen.tsx:11` | Pantalla cuyo campo de texto se mantiene sobre el teclado. | `children`, `style?` | 6 |
| `LabelTag` | `InboxParts.tsx:12` | Etiqueta de una conversación del Inbox. | `label`, `theme` | 1 |
| `LargeTitle` | `list.tsx:101` | El título grande (34) de una pantalla raíz o de una lista. | `children`, `note?` | 7 |
| `MachineChip` | `TaskCard.tsx:23` | Chapa de la máquina que corre una tarea. | `name`, `on`, `size?` | 1 |
| `Marked` | `chat/WorkRow.tsx:32` | Texto con lo buscado resaltado. | `text`, `needle`, `theme` | 5 |
| `NoMatch` | `Search.tsx:50` | Lo que se ve cuando la búsqueda no deja nada. | — | 10 |
| `ProjectBadge` | `ProjectBadge.tsx:16` | Insignia de un proyecto: su imagen o su icono teñido. | `icon?`, `color?`, `iconImage?`, `size?`, `radius?`, `bare?`, `testID?` | 3 |
| `PullChip` | `TaskCard.tsx:50` | Chapa del PR de una tarea con su estado de CI. | `pull`, `git?`, `compact?` | 3 |
| `QueueAction` | `QueuedRow.tsx:13` | La acción en texto de un mensaje en cola: «Mandar ahora», «Enviar de nuevo». | `label`, `busy?`, `onPress`, `testID?` | 5 |
| `RoundButton` | `list.tsx:73` | Un botón redondo de la cabecera (⋯, +, la ficha del contacto). | `icon`, `label`, `onPress`, `testID?` | 2 |
| `SandboxedPage` | `chat/Page.tsx:7` | Página HTML de la máquina en un `iframe` aislado. | `html` | 1 |
| `SectionTitle` | `components.tsx:30` |  | `children` | 1 |
| `Segmented` | `list.tsx:266` | El control segmentado (Tema, Mantener despierta). | `options`, `value`, `onChange`, `testID?`, `style?` | 2 |
| `SelectorChip` | `Composer.tsx:1157` | Selector compacto sobre el cuadro de una tarea nueva: icono, rótulo y valor. | `icon?`, `left?`, `label?`, `value`, `onPress?`, `testID?`, `muted?` | 8 |
| `SendButton` | `SendButton.tsx:11` | El botón redondo de mandar del cuadro de escribir; con `stop`, el de detener el turno (cuadro sobre el color del texto). | `disabled?`, `onPress`, `label`, `testID?`, `stop?` | 3 |
| `SheetSection` | `Sheet.tsx:122` | Encabezado de grupo dentro de una `Sheet`. | `children` | 6 |
| `SheetTitle` | `components.tsx:23` | El título de una hoja (`formSheet`). | `children` | 3 |
| `SlideIn` | `SlideIn.tsx:15` | Entrada lateral de una pantalla apilada en el navegador. | `children`, `enter?` | 3 |
| `Tag` | `list.tsx:315` | Una etiqueta corta junto a un nombre («Pronto», el canal, «Archivada», «Recomendado»): | `children`, `variant?`, `tone?`, `color?`, `caps?`, `style?` | 5 |
| `Tap` | `list.tsx:30` | Un `Pressable` con la respuesta de cada plataforma. | `style?`, `pressedColor?` | 32 |
| `TaskMark` | `TaskStatus.tsx:55` | Marca de estado de una tarea o de un grupo plegado. | `state`, `delivered?`, `size?`, `identity?` | 2 |
| `TaskOrbit` | `TaskOrbit.tsx:8` | Indicador orbital de una tarea que trabaja. | `children?`, `size?` | 3 |
| `ToolBrandMark` | `BrandMark.tsx:69` | Marca del servicio de una herramienta, o baldosa con su inicial. | `server`, `size?`, `color` | 4 |
| `WebFrame` | `chat/WebFrame.tsx:16` | `iframe` aislado de una visualización en el navegador. | `html`, `minHeight?`, `maxHeight?`, `inset?`, `onError?`, `onReady?` | 2 |
| `WorkspaceAvatar` | `WorkspaceAvatar.tsx:11` | Ficha de un workspace: su logo o su inicial. | `id`, `name`, `size?` | 2 |

## Moléculas (42)

Átomos combinados con un propósito.

| Componente | Dónde | Cuándo usarlo | Variantes o props | Usos |
|---|---|---|---|---:|
| `ActivityNotice` | `ActivityNotice.tsx:13` | Aviso de la pila de arriba con la actividad en curso. | — | 1 |
| `ApprovalCard` | `ApprovalCard.tsx:20` | Aprobación de una persona en el chat del teléfono: qué, dónde y botones; decidida, se ve resuelta. | `approval`, `now`, `enlace`, `linked?`, `trabajando`, `quiet?`, `untold?`, `onDecide` | 2 |
| `Attachments` | `chat/Message.tsx:77` | Adjuntos de un mensaje leídos de la máquina. | `paths` | 1 |
| `Broadcasts` | `Broadcasts.tsx:7` | Avisos generales de la plataforma en la pila de arriba. | — | 1 |
| `ChatHeroStage` | `ChatHeroStage.tsx:12` | Escenario centrado de inicio de una tarea o un agente: emblema, título y texto. | `testID?`, `badge`, `title`, `subtitle?`, `onSubtitlePress?`, `description?`, `onDescriptionPress?`, `compact?` … | 3 |
| `ChatImage` | `chat/Embeds.tsx:132` | Imagen de un mensaje que se agranda al tocarla. | `uri`, `alt?`, `name?` | 3 |
| `CreditsNotice` | `CreditsNotice.tsx:15` | Aviso de Danil Credits sin saldo o no admitido, encima del cuadro de escribir. | `reading`, `onUseOther?`, `onConnect?` | 1 |
| `FreeModels` | `FreeModels.tsx:18` | Aceptación de los modelos gratuitos de un workspace. | `hosts`, `scopeOf`, `theme`, `tick` | 1 |
| `GithubOrganizations` | `GithubOrganizations.tsx:10` | Las organizaciones de GitHub que ya dieron acceso a una cuenta, plegadas y con su propio scroll al abrir. | `login`, `organizations` | 1 |
| `Group` | `list.tsx:157` | Un grupo con esquinas redondeadas; las filas se separan con una línea que empieza tras el ícono. | `children`, `inset?`, `style?` | 39 |
| `HeaderToolsDial` | `HeaderToolsDial.tsx:40` | Botón de herramientas de la cabecera que despliega sus acciones. | `actions`, `testID?` | 4 |
| `HistoryDetail` | `chat/HistoryDetail.tsx:15` | Detalle de un turno que no cupo en la página, traído al pedirlo. | `reference`, `turnId?` | 1 |
| `ListRow` | `list.tsx:199` |  | `left?`, `icon?`, `title`, `subtitle?`, `value?`, `right?`, `chevron?`, `destructive?` … | 54 |
| `LocalFile` | `chat/Embeds.tsx:152` | Archivo de la máquina nombrado en un mensaje: imagen o tarjeta que abre el visor. | `path`, `alt?` | 2 |
| `MachineNote` | `MachineNote.tsx:15` | Nota neutra sobre el estado de las máquinas. | `hosts`, `fleet` | 1 |
| `MachineStorage` | `MachineStorage.tsx:15` | Uso de disco de una máquina. | `hosts`, `workspace`, `theme` | 1 |
| `MermaidDiagram` | `chat/Mermaid.tsx:50` | Diagrama Mermaid dibujado a partir de su texto. | `definition` | 1 |
| `MessageBody` | `chat/Message.tsx:16` | Cuerpo de un mensaje con su Markdown y respuestas rápidas. | `text`, `streaming?`, `images?`, `onQuickReply?` | 2 |
| `MessageFooter` | `chat/MessageFooter.tsx:18` | Pie de un mensaje con copiar, bifurcar, fecha y modelo. | `role`, `text`, `at?`, `turnId?`, `authorProvider?`, `sessionProvider?`, `vendor?`, `model?` … | 3 |
| `MobileLoginUnavailable` | `MobileLoginUnavailable.tsx:6` | Pantalla de inicio de sesión no disponible. | — | 1 |
| `MobileScreenHeader` | `MobileScreenHeader.tsx:14` | Cabecera mínima de dos botones de Inicio, tarea y agente. | `testID?`, `leftTestID?`, `leftIcon?`, `leftLabel`, `onLeftPress`, `right?` | 4 |
| `NavBar` | `list.tsx:83` | La cabecera de una pantalla apilada: atrás, un título centrado opcional y lo de la derecha. | `back?`, `title?`, `subtitle?`, `right?` | 13 |
| `NoticeCard` | `NoticeStack.tsx:21` | Tarjeta de un aviso, en la pila de arriba o encima del cuadro de escribir. | — | 4 |
| `NoticeStack` | `NoticeStack.tsx:12` | Pila de avisos de arriba, uno debajo del otro. | `children` | 1 |
| `NotificationBell` | `NotificationBell.tsx:11` | La campana de Inicio: abre lo que espera a la persona, con un punto si hay algo. | — | 1 |
| `OpenMessaging` | `OpenMessaging.tsx:12` | Frase y botón que abren una sección de Mensajería. | `hint`, `testID?` | 4 |
| `PermissionCard` | `PermissionCard.tsx:17` | Aprobar o rechazar un permiso en el chat o en la hoja. | `permission`, `position?`, `disabled`, `busy`, `onDecide` | 2 |
| `Popover` | `Popover.tsx:55` | Menú anclado: popover en la web y superficie elevada en el teléfono. | `anchor`, `items`, `onClose`, `align?`, `testID?` | 1 |
| `QueuedRow` | `QueuedRow.tsx:23` | Un mensaje en cola: su estado, el texto, sus acciones y quitarlo. | `text`, `from?`, `unsure?`, `mono?`, `children?`, `onRemove?`, `testID?` | 2 |
| `ReasoningRow` | `chat/ReasoningRow.tsx:19` | Razonamiento del turno, plegado en el carril de actividad. | `line`, `open`, `onToggle`, `compact?` | 2 |
| `Row` | `components.tsx:36` | Fila genérica con título, detalle y acción. | `left?`, `title`, `subtitle?`, `right?`, `bold?`, `onPress?`, `testID?` | 1 |
| `SearchField` | `Search.tsx:20` | Buscador de una lista: lupa, campo y borrar. | `value`, `onChange`, `placeholder`, `testID?` | 2 |
| `SheetOption` | `Sheet.tsx:131` | Opción de una `Sheet`: icono, rótulo, detalle y si está elegida. | `label`, `tag?`, `detail?`, `icon?`, `left?`, `selected?`, `disabled?`, `onPress` … | 50 |
| `SidebarCard` | `SidebarCard.tsx:12` | Shared card primitive for the mobile navigation drawer (Projects, Agents, Tasks). | `leading?`, `title`, `subtitle?`, `trailing?`, `active?`, `onPress?`, `onLongPress?`, `accessibilityLabel?` … | 2 |
| `StatusNote` | `StatusNote.tsx:47` | Estado o error de una operación; el único aviso de estado de Móvil. | `status`, `variant?`, `text?`, `allowRetry?`, `actions?`, `actionLabels?`, `onAction?`, `style?` … | 12 |
| `StorageNotice` | `StorageNotice.tsx:26` | Aviso de disco casi lleno en la pila de arriba. | — | 1 |
| `TaskActions` | `TaskActions.tsx:16` | Acciones de una tarea desde la conversación o la pulsación larga. | `host`, `task`, `running`, `onRemoved`, `onChanged` | 1 |
| `TaskFinishConfirmation` | `TaskFinishConfirmation.tsx:13` | Confirmación de terminar una tarea. | `host`, `workspace`, `folder`, `id`, `shared`, `ready`, `onBlocked`, `onFinished` | 1 |
| `TaskHeader` | `TaskHeader.tsx:13` | Cabecera de la pantalla de una tarea. | `title`, `hostId`, `host?`, `hostOf`, `workspace`, `folder`, `id`, `task?` … | 1 |
| `TurnStatus` | `chat/TurnStatus.tsx:18` | Qué corre en el turno y cuánto lleva. | `run`, `since`, `waiting`, `rowsVisible?`, `fallbackLabel?`, `noSpace?` | 2 |
| `UpdateNotice` | `UpdateNotice.tsx:14` | Aviso de una versión nueva de la web del teléfono. | — | 1 |
| `WorkRow` | `chat/WorkRow.tsx:51` | Un paso de la actividad del turno. | `row`, `id`, `open`, `full`, `needle`, `onToggle`, `onLayout`, `theme` … | 2 |

## Organismos (20)

Sección con layout propio que recibe datos por props.

| Componente | Dónde | Cuándo usarlo | Variantes o props | Usos |
|---|---|---|---|---:|
| `AddFolderSheets` | `AddFolder.tsx:42` | Hojas «Nueva carpeta» y «Clonar repo» de una tarea nueva. | `mode`, `host`, `workspace`, `onClose`, `onDone` | 3 |
| `ApprovalLink` | `ApprovalLink.tsx:20` | Hoja con las aprobaciones que abre un enlace; va una vez, en la raíz de la app. | — | 1 |
| `ChatVisual` | `chat/Embeds.tsx:46` | Visualización HTML del agente, aislada y a su alto. | `file`, `title` | 1 |
| `Composer` | `Composer.tsx:169` | Cuadro de escribir de una tarea con adjuntar, texto, modelo y enviar. | `host`, `workspace`, `folder`, `session`, `providers`, `provider`, `model`, `permissionMode?` … | 5 |
| `EngineQueueList` | `QueuedRow.tsx:55` | La cola que guarda el motor de la tarea: por qué está en pausa, «mandar» y «Enviar de nuevo» lo que quizá ya salió. | `queue`, `busy`, `blocked`, `onSend`, `onResend`, `ahora`, `onRemove?` | 1 |
| `EntryScreen` | `EntryScreen.tsx:13` | Pantalla de entrada sin sesión, o sin respuesta de identity. | `onEnter`, `onRetry?` | 1 |
| `FreeConsentSheet` | `FreeModels.tsx:128` | Hoja del sí explícito a los modelos gratuitos. | `row`, `theme`, `onClose`, `onSaved` | 2 |
| `ImageLightbox` | `ImageLightbox.tsx:21` | Visor de imagen a pantalla completa con descarga opcional. | `uri`, `alt?`, `visible`, `onClose`, `download?` | 2 |
| `Markdown` | `chat/Markdown.tsx:31` | Markdown de un mensaje con tablas, código, diagramas e imágenes. | `text`, `streaming?`, `size?` | 4 |
| `MediaView` | `files/MediaView.tsx:20` | Video o audio de una tarea reproducido por partes. | `kind`, `load` | 1 |
| `MobileDrawer` | `MobileDrawer.tsx:96` | Cajón de navegación izquierdo del teléfono. | `visible`, `onClose`, `activeTaskId?`, `activeProjectId?`, `onNewTask`, `onNewTaskInProject` | 4 |
| `NewProjectSheet` | `NewProjectSheet.tsx:26` | Hoja para crear o editar un proyecto del workspace. | `visible`, `folders`, `hosts?`, `defaultHostId?`, `project?`, `onClose`, `onSave?`, `onCreate?` … | 2 |
| `NewTaskSheet` | `NewTaskSheet.tsx:17` | Hoja «Nueva tarea» con sus orígenes. | `visible`, `folders`, `machineLabelOf?`, `multipleMachines?`, `canAddFolder`, `hasGitHub`, `onClose`, `onNewChat` … | 1 |
| `PdfView` | `files/PdfView.tsx:46` | PDF de una tarea dibujado página a página. | `base64?`, `bytes?`, `onPage?` | 3 |
| `Sheet` | `Sheet.tsx:28` | Hoja desde abajo para los selectores; compón con `SheetSection` y `SheetOption`. | `visible`, `title?`, `search?`, `detents?`, `onClose`, `onHidden?`, `children` | 27 |
| `TaskCard` | `TaskCard.tsx:119` | Tarjeta de una tarea en la lista, con su agente, título y estado. | `task`, `card`, `git?`, `folderOf`, `onPress`, `onLongPress?`, `onFinish?`, `online` … | 6 |
| `TaskSubtasksSheet` | `TaskSubtasksSheet.tsx:19` | Hoja con las subtareas delegadas por la tarea actual. | `visible`, `subtasks`, `marks`, `folders`, `machineLabelOf`, `onClose` | 2 |
| `TunnelSheet` | `chat/TunnelSheet.tsx:20` | Hoja de un `localhost` de una tarea que corre en su máquina. | `scope`, `port`, `onClose` | 1 |
| `WorkGroup` | `chat/Work.tsx:32` | Grupo de actividad del turno con cabecera y pasos. | `line`, `needle`, `paused`, `onOpen`, `expanded`, `onToggle`, `fallbackLabel?` | 1 |
| `WorkSheet` | `chat/WorkSheet.tsx:19` | Hoja con toda la ejecución en vivo. | `state`, `run`, `last`, `focus`, `find`, `onClose` | 1 |
