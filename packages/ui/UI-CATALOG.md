# Catálogo de UI — Danil Desk y Web

<!-- Generado por packages/ui/scripts/ui-catalog.mjs. No se edita a mano: `pnpm ui:catalog`. -->

Antes de crear un componente, busca aquí por necesidad. Si existe, úsalo sin pisar su aspecto con `class`; si casi existe, añade una variante en `packages/ui/src`; si no existe, créalo en su capa con `/** @layer atom|molecule|organism — cuándo usarlo */`. Regla completa: skill `reuse-ui-catalog` de danil-labs/danil-workspace.

## Tokens

### Colores

Clase: `bg-<token>`, `text-<token>`, `border-<token>`… Claro es Violeta y oscuro es Grafito (`CSS_THEME_BLOCKS` de `tokens.ts`).

| Token | Claro | Oscuro |
|---|---|---|
| `primary` | `var(--color-brand-purple)` | `#ececef` |
| `primary-dark` | `#5429e5` | `#ffffff` |
| `secondary` | `#f4eb7b` | igual |
| `accent` | `#5fcc79` | igual |
| `diff-add` | `#e6f4ea` | `#122a1b` |
| `diff-del` | `#fdecec` | `#3a1a1f` |
| `diff-add-word` | `#aedfbc` | `#1c4a2d` |
| `diff-del-word` | `#f7c9c9` | `#6c2a3c` |
| `success` | `#5fcc79` | igual |
| `error` | `#ef4444` | igual |
| `warning` | `#f59e0b` | igual |
| `info` | `#3b82f6` | igual |
| `terminal` | `#101421` | igual |
| `terminal-bar` | `#1b2030` | igual |
| `terminal-line` | `#30384e` | igual |
| `terminal-text` | `#dfe5f1` | igual |
| `terminal-muted` | `#aab4cb` | igual |
| `terminal-ok` | `#8fdfb0` | igual |
| `terminal-warn` | `#f4eb7b` | igual |
| `terminal-error` | `#fca5a5` | igual |
| `terminal-accent` | `#b6a0ff` | igual |
| `success-strong` | `#166534` | `#4ade80` |
| `error-strong` | `#dc2626` | `#f87171` |
| `warning-strong` | `#92400e` | `#fbbf24` |
| `info-strong` | `#1d4ed8` | `#93c5fd` |
| `emphasis` | `#6539f5` | `#ececef` |
| `link` | `#277c3c` | `#f4eb7b` |
| `syntax-keyword` | `#6d28d9` | `#c4b5fd` |
| `syntax-string` | `#166534` | `#86efac` |
| `syntax-number` | `#92400e` | `#fcd34d` |
| `syntax-function` | `#1e40af` | `#93c5fd` |
| `syntax-type` | `#115e59` | `#5eead4` |
| `syntax-tag` | `#9f1239` | `#fda4af` |
| `syntax-attribute` | `#7e22ce` | `#d8b4fe` |
| `syntax-comment` | `#585a6e` | `#8b8b94` |
| `editor-selection` | `color-mix(in srgb, var(--color-primary) 14%, var(--color-surface-muted))` | `color-mix(in srgb, var(--color-primary) 16%, var(--color-surface-muted))` |
| `editor-match` | `color-mix(in srgb, var(--color-warning) 20%, var(--color-surface-muted))` | igual |
| `editor-active-line` | `color-mix(in srgb, var(--color-neutral-950) 4%, transparent)` | igual |
| `brand-yellow` | `#f4eb7b` | igual |
| `brand-navy` | `#0a0d23` | igual |
| `brand-purple` | `#6539f5` | igual |
| `neutral-50` | `#fafbfd` | `#111113` |
| `neutral-100` | `#f3f4f8` | `#1e1e21` |
| `neutral-200` | `#e2e4ee` | `#2c2c30` |
| `neutral-300` | `#d0d3e0` | `#424248` |
| `neutral-500` | `#62647a` | `#9a9aa3` |
| `neutral-700` | `#3c3f50` | `#b4b4bc` |
| `neutral-900` | `#14162a` | `#d4d4d8` |
| `neutral-950` | `var(--color-brand-navy)` | `#ececef` |
| `bg` | `#f9f9f9` | `#111113` |
| `surface` | `#ffffff` | `#212124` |
| `surface-raised` | `#ffffff` | `#2c2c30` |
| `chat-user` | `color-mix(in srgb, var(--color-primary) 8%, var(--color-surface-raised))` | `color-mix(in srgb, var(--color-brand-yellow) 8%, var(--color-surface-raised))` |
| `chat-user-border` | `color-mix(in srgb, var(--color-primary) 20%, transparent)` | `color-mix(in srgb, var(--color-brand-yellow) 22%, transparent)` |
| `side` | `var(--color-primary)` | `#4fe3d8` |
| `chat-incoming` | `var(--color-surface-muted)` | `var(--color-surface-raised)` |
| `inbox-bubble-in` | `#ffffff` | `#1b1b1e` |
| `inbox-bubble-out` | `#d9fdd3` | `#ececef` |
| `inbox-bubble-out-text` | `var(--color-neutral-950)` | `#08080a` |
| `inbox-bubble-out-muted` | `var(--color-neutral-500)` | `#52525b` |
| `inbox-bubble-out-label` | `var(--color-neutral-700)` | `#52525b` |
| `inbox-channel-whatsapp` | `#25d366` | igual |
| `inbox-channel-instagram` | `#e1306c` | igual |
| `inbox-channel-messenger` | `#1877f2` | igual |
| `surface-muted` | `#f3f4f8` | `#19191c` |
| `rail` | `#edeff5` | `#161618` |
| `border` | `rgb(10 13 35 / 0.1)` | `rgb(255 255 255 / 0.08)` |
| `border-strong` | `rgb(10 13 35 / 0.16)` | `rgb(255 255 255 / 0.14)` |

### Radios

Clase: `rounded-<token>`; además `rounded-full` y `rounded-none`.

| Token | Valor |
|---|---|
| `sm` | `4px` |
| `md` | `6px` |
| `lg` | `8px` |
| `tile` | `12px` |
| `surface` | `14px` |
| `popover` | `16px` |
| `menu` | `20px` |
| `composer` | `24px` |
| `composer-sheet` | `19px` |

### Sombras

Clase: `shadow-<token>`; además `shadow-none`.

| Token | Valor |
|---|---|
| `sm` | `0 1px 2px rgb(10 13 35 / 0.06)` |
| `md` | `0 2px 8px rgb(10 13 35 / 0.08)` |
| `lg` | `0 8px 24px rgb(10 13 35 / 0.1)` |

### Texto

Clase: `text-<token>`.

| Token | Valor |
|---|---|
| `2xs` | `0.625rem` |
| `caption` | `0.6875rem` |
| `label` | `0.75rem` |
| `ui` | `0.8125rem` |
| `body` | `0.875rem` |
| `lead` | `0.9375rem` |

## Átomos (96)

Un elemento con variantes, sin dominio ni red.

| Componente | Dónde | Cuándo usarlo | Variantes o props | Usos |
|---|---|---|---|---:|
| `AgentAvatar` | `AgentAvatar.tsx:166` | Avatar de un agente por su icono o su respaldo. | `name`, `status`, `size?`, `class?`, `icon?` | 12 |
| `AnsiText` | `AnsiText.tsx:13` | Salida de terminal con colores ANSI y enlaces opcionales. | `text`, `enlaces?` | 2 |
| `AstroShape` | `AstroShape.tsx:8` | Dibujo de un astro o una cara de agente a partir de su árbol de formas. | `node` | 3 |
| `Back` | `icons.tsx:55` | Icono de atrás. | `size?` | 1 |
| `Badge` | `Badge.tsx:42` | Etiqueta corta de estado o categoría; elige `tone` y `forma`. | `forma`: **etiqueta**, dato; `tone`: **neutral**, active, info, success, warning, danger, terminal | 87 |
| `BarButton` | `BarButton.tsx:11` | El conmutador de una barra con texto (visor, sesiones de terminal): | `pressed`, `title?`, `onClick`, `disabled?`, `class?`, `role?`, `children` | 5 |
| `BitbucketMark` | `icons.tsx:110` | Marca de Bitbucket. | `size?` | 1 |
| `BordeDeColumna` | `MarkdownTable.tsx:170` | Borde arrastrable de una columna de `MarkdownTable`. | — | 1 |
| `Button` | `Button.tsx:117` | Toda acción con aspecto de botón; elige `variant`, `size` y `muted`, nunca pises su aspecto con `class`. | `variant`: **primary**, secondary, outline, ghost, chrome, danger, terminal, soft, attention, send; `size`: xs, compact, sm, **md**, lg, iconCompact, iconBar, icon, iconMini, pill, pillIcon, composer, composerIcon; `muted`: true | 602 |
| `CancelButton` | `IconAction.tsx:10` | Botón circular «×» para cancelar lo que está en curso. | `label`, `onClick`, `disabled?`, `class?` | 2 |
| `CarouselContent` | `Carousel.tsx:159` | Pista del `Carousel` que contiene los elementos. | `ComponentProps` | 1 |
| `CarouselItem` | `Carousel.tsx:173` | Una diapositiva dentro de `CarouselContent`. | `ComponentProps` | 1 |
| `CarouselNext` | `Carousel.tsx:233` | Flecha «siguiente» del `Carousel`. | `class?`, `aria-label?` | 1 |
| `CarouselPrevious` | `Carousel.tsx:224` | Flecha «anterior» del `Carousel`. | `class?`, `aria-label?` | 1 |
| `Close` | `icons.tsx:45` | Icono de cerrar. | `size?` | 3 |
| `ContextMenuContent` | `ContextMenu.tsx:19` | Panel flotante del `ContextMenu`. | — | 1 |
| `ContextMenuItem` | `ContextMenu.tsx:33` | Renglón accionable de un `ContextMenu`. | — | 3 |
| `ContextMenuTrigger` | `ContextMenu.tsx:16` | Zona que abre el `ContextMenu`. | = `Kobalte.Trigger` | 1 |
| `CopiarEnlace` | `markdown-widgets.tsx:28` | Botón para copiar un enlace del Markdown. | `destino`, `onCopied?`, `withIcon?` | 2 |
| `CuaMark` | `toolMarks.tsx:27` | Marca del uso de computadora. | `size?` | 1 |
| `DanilWordmark` | `icons.tsx:153` | «Danil.» en letras, del color del texto; `height` en px. | `height` | 1 |
| `DashedRing` | `Spinner.tsx:55` | Anillo punteado de una tarea que el motor aún registra. | `size?` | 2 |
| `DeclaredEmpty` | `DeclaredViewParts.tsx:64` | Texto de vacío de una vista declarada. | `children` | 1 |
| `DialogTitle` | `Dialog.tsx:37` | Título accesible de un `Dialog`. | = `Kobalte.Title` | 30 |
| `DropdownMenuContent` | `DropdownMenu.tsx:20` | Panel flotante de un `DropdownMenu`. | — | 5 |
| `DropdownMenuGroup` | `DropdownMenu.tsx:17` | Grupo de renglones dentro de un `DropdownMenu`. | = `Kobalte.Group` | 1 |
| `DropdownMenuGroupLabel` | `DropdownMenu.tsx:37` | Título de un grupo de un `DropdownMenu`. | — | 1 |
| `DropdownMenuItem` | `DropdownMenu.tsx:31` | Renglón accionable de un `DropdownMenu`. | — | 8 |
| `DropdownMenuSeparator` | `DropdownMenu.tsx:45` | Raya entre grupos de un `DropdownMenu`. | — | 3 |
| `DropdownMenuTrigger` | `DropdownMenu.tsx:15` | Botón que abre un `DropdownMenu`. | = `Kobalte.Trigger` | 5 |
| `ExternalLink` | `ExternalLink.tsx:10` | Enlace que abre fuera de la app con su estilo de enlace. | `url`, `class?`, `children` | 5 |
| `FieldNote` | `Field.tsx:41` | Ayuda o error de un campo o de un grupo de opciones. | `id?`, `hint?`, `error?` | 3 |
| `Formula` | `markdown-widgets.tsx:165` | Fórmula matemática del Markdown. | `tex`, `bloque` | 2 |
| `GitHubMark` | `icons.tsx:94` | Marca de GitHub. | `size?` | 2 |
| `GitMark` | `icons.tsx:101` | Marca de git. | `size?` | 1 |
| `GoogleDriveMark` | `toolMarks.tsx:13` | Marca de Google Drive. | `size?` | 1 |
| `IconButton` | `IconButton.tsx:11` | El botón de icono de una barra (visor, terminal, navegador): | `label`, `onClick`, `disabled?`, `class?`, `children` | 19 |
| `IconTile` | `IconTile.tsx:8` | Recuadro con el icono o la marca de una tarjeta o de la cabecera de un diálogo. | `Omit` | 3 |
| `IconoDeArchivo` | `FileIcon.tsx:11` | Icono de un archivo según su nombre o extensión. | `ruta`, `size?`, `class?` | 7 |
| `Input` | `Input.tsx:49` | Campo de texto de una línea. | `variant`: **default**, ghost, range, picker, filePicker, plain; `density`: **md**, sm | 73 |
| `KeyedList` | `KeyedList.tsx:5` | Lista que conserva cada fila por su clave al reordenar. | `each`, `by`, `children` | 16 |
| `MachineIcon` | `MachineIcon.tsx:9` | Icono de una máquina: VM que Danil despierta o máquina de la persona. | `wakes?`, `size?`, `class?` | 7 |
| `MarcaAgente` | `icons.tsx:210` | Marca de un agente por su id. | `id`, `size?` | 30 |
| `MarcaConector` | `toolMarks.tsx:54` | Marca de un conector o servidor MCP por su nombre. | `name`, `mark?`, `size?` | 1 |
| `MarcaFuente` | `sources.tsx:24` | Marca del origen de un material: GitHub, Bitbucket, repo o carpeta. | `location`, `kind` | 2 |
| `MarcaGitHost` | `icons.tsx:245` | Marca de un servicio de código. | `id`, `size?` | 13 |
| `MarcaHerramienta` | `toolMarks.tsx:38` | Marca de una herramienta con dueño, o baldosa con su inicial. | `source`, `size?`, `fallback?` | 1 |
| `MarcaPlugin` | `toolMarks.tsx:91` | Marca de un plugin por su id. | `id`, `size?` | 2 |
| `MarcaProveedor` | `icons.tsx:237` | Marca de un proveedor de código o conexión. | `id`, `size?` | 1 |
| `MarcaServicio` | `marcas.tsx:27` | Marca de un servicio por su id, cargada al verse. | `id`, `size?`, `class?`, `fallback?` | 15 |
| `McpMark` | `icons.tsx:89` | Marca de un servidor MCP. | `size?` | 1 |
| `MessagingChannelIcon` | `MessagingChannelIcon.tsx:27` | Icono de un canal de mensajería con su color de marca. | `type`, `size?`, `class?` | 1 |
| `Miniatura` | `EnlargeableImage.tsx:179` | Botón-miniatura que abre el visor de imágenes. | `src`, `alt`, `marcada`, `onOpen` | 3 |
| `Next` | `icons.tsx:64` | Icono de siguiente. | `size?` | 1 |
| `PluginIcon` | `PluginIcon.tsx:65` | Icono de un plugin por el nombre que declara su manifiesto; para su tarjeta o diálogo, `PluginMark`. | `name`, `size?`, `class?` | 5 |
| `PluginMark` | `PluginMark.tsx:15` | Marca de un plugin en su tarjeta, su fila o la cabecera de su diálogo. | `source` | 5 |
| `PopoverAnchor` | `Popover.tsx:34` | Referencia de alineación de un `Popover` cuando el disparador no sirve. | = `Kobalte.Anchor` | 4 |
| `PopoverContent` | `Popover.tsx:48` | Panel flotante de un `Popover`. | — | 34 |
| `PopoverTrigger` | `Popover.tsx:29` | Disparador de un `Popover`. | = `Kobalte.Trigger` | 26 |
| `Pressable` | `Pressable.tsx:10` | Envoltorio clicable sin aspecto propio para filas o tarjetas enteras; si se ve como botón, usa `Button`. | `JSX.ButtonHTMLAttributes` | 206 |
| `Print` | `icons.tsx:73` | Icono de imprimir. | `size?` | 1 |
| `ProgressBar` | `ProgressBar.tsx:49` | Barra de avance determinado con `value` y `max`. | `value`, `max`, `OBLIGATORIO`, `label`, `segments?`, `barClass?` | 8 |
| `ProjectGlyph` | `ProjectIcon.tsx:69` | Icono Lucide de un proyecto, sin contenedor. | `icon?`, `size?`, `class?` | 3 |
| `ProjectIconBadge` | `ProjectIcon.tsx:83` | Insignia de un proyecto: su imagen o su icono teñido. | `icon?`, `color?`, `iconImage?`, `size?`, `class?` | 2 |
| `QuotaRing` | `QuotaRing.tsx:17` | Anillo pequeño de cuota usada sobre el icono de un proveedor. | `remaining`, `stale?`, `inline?`, `toneClass?` | 2 |
| `RefreshSpinner` | `Spinner.tsx:46` | Icono de refrescar que gira mientras actualiza. | — | 4 |
| `RemoteImage` | `RemoteImage.tsx:12` | Imagen que vive en el disco de otra máquina y llega como `data:`. | `path`, `alt?` | 0 |
| `RemoveButton` | `IconAction.tsx:32` | Botón de icono para quitar o desconectar algo en su sitio. | `label`, `icon`, `onClick`, `disabled?` | 4 |
| `RowMenuTrigger` | `RowMenuTrigger.tsx:11` | Botón de tres puntos que abre el menú de una fila del riel. | `rail?`, `open?`, `label`, `title`, `class?`, `data-project-menu-trigger?` | 2 |
| `ScreenBarTitle` | `ScreenBar.tsx:27` | Título con icono de una `ScreenBar`. | `icon?`, `children` | 2 |
| `SectionLabel` | `SectionLabel.tsx:8` | Rótulo pequeño en mayúsculas de una sección de panel. | `as?`, `children` | 3 |
| `Select` | `Select.tsx:60` | Selector desplegable de una opción. | `variant`: **default**, ghost; `density`: **md**, sm | 17 |
| `SidebarContent` | `sidebar.tsx:43` | Cuerpo desplazable del `Sidebar`. | `JSX.HTMLAttributes` | 2 |
| `SidebarHeader` | `sidebar.tsx:37` | Cabecera del `Sidebar`. | `JSX.HTMLAttributes` | 1 |
| `SidebarMenu` | `sidebar.tsx:57` | Lista de entradas del `Sidebar`. | `JSX.HTMLAttributes` | 5 |
| `SidebarMenuButton` | `sidebar.tsx:95` | Botón de una entrada del riel con su globo cuando está plegado. | `type?`, `as?`, `isActive?`, `selectionMark?`, `tooltip?` | 7 |
| `SidebarMenuItem` | `sidebar.tsx:68` | Una entrada de `SidebarMenu`. | `JSX.HTMLAttributes` | 5 |
| `SignalDot` | `SignalDot.tsx:12` | Punto de señal de estado con su tono. | `tone`, `pulse?`, `class?`, `title?` | 29 |
| `Skeleton` | `Skeleton.tsx:19` | Bloque que late mientras llega un contenido de forma conocida. | `class?`, `tone?`, `filas?`, `live?` | 26 |
| `Spinner` | `Spinner.tsx:14` | El loader de toda la app. | `size?`, `class?`, `label?`, `speed?` | 56 |
| `TabsContent` | `Tabs.tsx:11` | Contenido de una pestaña de `Tabs`. | = `Kobalte.Content` | 5 |
| `TabsList` | `Tabs.tsx:14` | Fila de pestañas de `Tabs`. | — | 2 |
| `TabsTrigger` | `Tabs.tsx:20` | Una pestaña de `TabsList`. | — | 5 |
| `TeclaDeAtajo` | `Shortcut.tsx:9` | Una tecla de un atajo de teclado. | `accion`, `class?` | 6 |
| `TerminalBody` | `Terminal.tsx:39` | Superficie de texto de un `Terminal` con el tema de terminal. | `JSX.HTMLAttributes` | 2 |
| `TerminalCursor` | `Terminal.tsx:53` | Cursor parpadeante de un `Terminal` que sigue trabajando. | `class?` | 0 |
| `TerminalName` | `Terminal.tsx:31` | Nombre en la barra de un `Terminal`. | `JSX.HTMLAttributes` | 0 |
| `Textarea` | `Textarea.tsx:31` | Campo de texto de varias líneas. | `variant`: **default**, ghost | 8 |
| `ToastPortal` | `Toast.tsx:12` | Portal donde se montan los toasts. | `children?` | 11 |
| `Toggle` | `Toggle.tsx:6` | Interruptor de encendido y apagado. | `checked`, `onChange`, `label`, `disabled?`, `class?` | 6 |
| `TooltipContent` | `Tooltip.tsx:22` | Globo de ayuda. | — | 14 |
| `TooltipRoot` | `Tooltip.tsx:17` | Raíz de un globo de ayuda; compón con `TooltipTrigger` y `TooltipContent`. | = `Kobalte` | 14 |
| `TooltipTrigger` | `Tooltip.tsx:19` | Elemento que muestra el globo de ayuda. | = `Kobalte.Trigger` | 14 |
| `WithMentions` | `WithMentions.tsx:15` | Texto con sus menciones pintadas como entidades. | `children`, `class?`, `taskMentions?`, `onOpenTask?` | 2 |
| `WorkdirIcon` | `WorkdirIcon.tsx:17` | Icono del tipo de carpeta de trabajo. | `kind`, `cloud?`, `size?`, `class?` | 0 |
| `ZoteroMark` | `toolMarks.tsx:22` | Marca de Zotero. | `size?` | 1 |

## Moléculas (44)

Átomos combinados con un propósito.

| Componente | Dónde | Cuándo usarlo | Variantes o props | Usos |
|---|---|---|---|---:|
| `ActionRow` | `ActionRow.tsx:8` | Pie de acciones: los botones juntos a la derecha y, aparte, una acción a la izquierda. | `aside?`, `children` | 3 |
| `ApprovalCard` | `ApprovalCard.tsx:23` | Tarjeta de aprobación en el chat: algo que pidió un agente y que una persona | `icon`, `title`, `subtitle?`, `detail?`, `facts?`, `abra`, `more?`, `actual` … | 1 |
| `BloqueDeCodigo` | `markdown-widgets.tsx:84` | Bloque de código del Markdown con copiar y resaltado. | `texto`, `children` | 2 |
| `BotonConAtajo` | `Shortcut.tsx:41` | Botón con su atajo de teclado a la derecha. | `Omit` | 5 |
| `Callout` | `Callout.tsx:55` | Aviso en recuadro de una sección o encima del composer: tono, icono, título, texto y acciones. | `tone`: **neutral**, raised, warning, error; `layout`: **inline**, stacked | 29 |
| `Carousel` | `Carousel.tsx:53` | Carrusel horizontal con flechas; envuelve `CarouselContent` e `CarouselItem`. | `options?`, `plugins?`, `orientation?`, `setApi?` | 2 |
| `ContextMenu` | `ContextMenu.tsx:14` | Menú de clic derecho; compón con `ContextMenuTrigger`, `ContextMenuContent` y `ContextMenuItem`. | = `Kobalte` | 1 |
| `DeclaredActions` | `DeclaredViewParts.tsx:31` | Botones de acción declarados por un plugin. | `actions`, `locale`, `busyId`, `onRun` | 2 |
| `DialogContent` | `Dialog.tsx:40` | Panel centrado de un `Dialog` con su capa de fondo. | — | 32 |
| `DownloadButton` | `DownloadButton.tsx:14` | «Descargar» en la cabecera de un visor; lee los bytes al pulsar. | `name`, `read` | 3 |
| `DropdownMenu` | `DropdownMenu.tsx:13` | Menú que abre un botón; compón con `DropdownMenuTrigger`, `DropdownMenuContent` y `DropdownMenuItem`. | = `Kobalte` | 5 |
| `EmptyState` | `EmptyState.tsx:19` | Lista o panel vacío: icono, título, texto y acción opcional. | `title`, `description?` | 10 |
| `EnlargeableImage` | `EnlargeableImage.tsx:26` | Miniatura de imagen que se agranda al hacer clic. | `src`, `alt?`, `path?` | 2 |
| `Field` | `Field.tsx:11` | Campo de formulario: etiqueta, control, ayuda y error unidos para el lector de pantalla. | `label`, `aside?`, `hint?`, `error?`, `children` | 5 |
| `FinishTaskButton` | `FinishTaskButton.tsx:43` | Acción «Terminar tarea» con su animación de cierre. | `label`, `description`, `busy`, `onFinish`, `compact?` | 1 |
| `Governed` | `Governed.tsx:25` | Envuelve una sección para dejarla de solo lectura mientras Harness la bloquee. | `section`, `children` | 2 |
| `GovernedNotice` | `Governed.tsx:9` | Aviso de una sección que gobierna Harness. | `section` | 3 |
| `ImageStrip` | `ImageStrip.tsx:10` | Tira horizontal de miniaturas de varias imágenes. | `srcs`, `alt`, `actual`, `abierta`, `onOpen` | 0 |
| `InlineErrorBanner` | `InlineErrorBanner.tsx:15` | Aviso descartable para errores no fatales bajo la barra de una pantalla (navegador, terminal, marcos de plugin). | `failure`, `onDismiss` | 3 |
| `LazyPart` | `LazyPart.tsx:24` | Trozo de UI cargado bajo demanda con su espera y su aviso de fallo. | `children`, `fallback?` | 12 |
| `LazyWidgetBoundary` | `LazyPart.tsx:55` | Frontera que aísla un widget perezoso para que su fallo no tire el mensaje. | `children`, `fallback`, `loading?` | 5 |
| `MarkdownTable` | `MarkdownTable.tsx:16` | Tabla del Markdown con columnas que la persona puede ensanchar. | `children` | 1 |
| `MenuDeEnlaceRemoto` | `markdown-tunnel.tsx:27` | Menú de un `localhost` de una tarea que corre en otra máquina. | `remoto`, `path?`, `onClose?` | 2 |
| `MenuSelect` | `MenuSelect.tsx:22` | Selector de una opción con el menú de Danil y, aparte, una acción. | `label`, `value`, `options`, `disabled?`, `onChange`, `other?` | 1 |
| `MermaidDiagram` | `Mermaid.tsx:48` | Diagrama Mermaid dibujado a partir de su texto. | `definition` | 1 |
| `Panel` | `Panel.tsx:12` | Sección de página con fondo sólido sobre el área de trabajo. | `Omit` | 3 |
| `PermissionList` | `PermissionList.tsx:13` | Lista de permisos con su título: qué se podrá hacer y cuál falta. | `title`, `items`, `missingLabel`, `note?` | 1 |
| `Popover` | `Popover.tsx:27` | Panel flotante anclado a un disparador; compón con `PopoverTrigger` y `PopoverContent`. | = `Kobalte` | 34 |
| `ProviderQuota` | `ProviderQuota.tsx:50` | Marca de un proveedor con su cuota, dentro de `ProviderQuotaStrip`. | `id`, `mode`, `remaining`, `resetsAt?`, `stale?` | 2 |
| `ProviderQuotaStrip` | `ProviderQuota.tsx:12` | Fila de cuentas con su cuota en el pie del sidebar; pinta cada una con `ProviderQuota`. | `items`, `children` | 2 |
| `ScreenBar` | `ScreenBar.tsx:10` | La barra superior de una pantalla del área principal (terminal, navegador, pantallas de plugins): | `JSX.HTMLAttributes` | 2 |
| `ScreenState` | `ScreenState.tsx:10` | Lo que ocupa una pantalla mientras no hay contenido: | `children`, `action?`, `role?` | 6 |
| `SettingsBlock` | `SettingsLayout.tsx:112` | Fila de Configuración a todo el ancho para lo que no cabe en nombre y control. | `JSX.HTMLAttributes` | 30 |
| `SettingsRow` | `SettingsLayout.tsx:70` | Fila de Configuración: nombre y descripción a la izquierda, control a la derecha. | `nombre`, `lead?`, `label`, `description?`, `children?` | 60 |
| `SettingsSection` | `SettingsLayout.tsx:28` | Título y filas de una sección de Configuración. | `title?`, `derecha`, `aside?`, `description?` | 29 |
| `SidebarCard` | `SidebarCard.tsx:10` | Tarjeta de una sección del riel izquierdo con cabecera y cuerpo. | `leading?`, `title`, `subtitle?`, `trailing?`, `active?`, `onClick?`, `ariaLabel?`, `titleAttr?` … | 2 |
| `StatusNote` | `StatusNote.tsx:50` | Estado o error de una operación en fila, bloque o toast; el único aviso de estado. | `status`, `variant?`, `text?`, `allowRetry?`, `actions?`, `actionLabels?`, `onAction?`, `extra?` … | 87 |
| `Tabs` | `Tabs.tsx:9` | Pestañas de página; compón con `TabsList`, `TabsTrigger` y `TabsContent`. | = `Kobalte` | 2 |
| `Terminal` | `Terminal.tsx:20` | Ventana de terminal con su barra; compón con `TerminalName` y `TerminalBody`. | `JSX.HTMLAttributes` | 2 |
| `Toast` | `Toast.tsx:64` | Un aviso de la pila con su cierre. | `tone`: **status**, error | 26 |
| `ToastStack` | `Toast.tsx:24` | Pila de avisos que no interrumpen, abajo a la derecha. | `children?` | 3 |
| `ToggleRow` | `ToggleRow.tsx:9` | Renglón con nombre e interruptor dentro de una lista de opciones. | `Omit` | 2 |
| `ToolResultBlock` | `DeclaredViewParts.tsx:263` | Resultado crudo de una herramienta de plugin. | `result` | 2 |
| `TooltipAction` | `TooltipAction.tsx:9` | Botón de icono con su globo de ayuda. | — | 1 |

## Organismos (18)

Sección con layout propio que recibe datos por props.

| Componente | Dónde | Cuándo usarlo | Variantes o props | Usos |
|---|---|---|---|---:|
| `ActionDialog` | `ActionDialog.tsx:47` | Diálogo con cabecera, cuerpo y pie de acciones; úsalo antes que armar un `Dialog` a mano. | `open`, `onClose`, `busy?`, `size?`, `lead?`, `title`, `badge?`, `description?` … | 5 |
| `CarruselDeImagenes` | `EnlargeableImage.tsx:34` | Visor ampliado de varias imágenes con navegación. | `srcs`, `alt?`, `paths?` | 1 |
| `ChannelsUpgradeNotice` | `ChannelsUpgradeNotice.tsx:19` | Aviso de plan cuando el servidor rechaza conectar un canal por `plan_upgrade_required`. | `onSwitchOrganization?`, `onUpgradePlan`, `compact?`, `class?` | 1 |
| `DataTable` | `DataTable.tsx:12` | La tabla de datos: | `headers`, `rows`, `cell`, `mono?`, `truncatedNote?`, `class?` | 2 |
| `DeclaredCards` | `DeclaredViewParts.tsx:116` | Tarjetas de registros de una vista declarada. | `view`, `records`, `locale`, `compact?`, `busyId`, `onRun` | 1 |
| `DeclaredForm` | `DeclaredViewParts.tsx:197` | Formulario declarado por un plugin. | `fields`, `locale`, `busy`, `values`, `onChange`, `onSubmit` | 1 |
| `DeclaredList` | `DeclaredViewParts.tsx:181` | Lista de registros de una vista declarada. | `view`, `records` | 1 |
| `DeclaredPluginView` | `DeclaredPluginView.tsx:46` | Pantalla de un plugin declarado a partir de su manifiesto de UI. | `view`, `title?`, `locale?`, `data?`, `sheetRows?`, `truncated?`, `compact?`, `onInvokeTool?` | 3 |
| `DeclaredTable` | `DeclaredViewParts.tsx:69` | Tabla de registros de una vista declarada. | `columns`, `records`, `locale`, `truncated?` | 1 |
| `Dialog` | `Dialog.tsx:35` | Ventana modal con foco atrapado y cierre con Escape; compón con `DialogContent` y `DialogTitle`. | = `Kobalte` | 39 |
| `Documento` | `Document.tsx:21` | Visor de un documento con su hoja y su escala. | `html`, `nombre`, `onFilas`, `web`, `aSangre?` | 0 |
| `EntryPage` | `EntryPage.tsx:97` | Pantalla de entrada sin sesión; las acciones de acceso van en `children`. | `children` | 1 |
| `FilePreview` | `FilePreview.tsx:71` | Tarjeta de un archivo nombrado en una respuesta, con su vista previa (invoca al motor: deuda R4). | `path`, `alt?` | 2 |
| `LoginCodeForm` | `LoginCodeForm.tsx:10` | Formulario para pegar el código de inicio de sesión de un proveedor. | `value`, `onInput`, `onSubmit`, `submitting?`, `error?`, `mode?` | 1 |
| `Markdown` | `Markdown.tsx:20` | Texto Markdown de una respuesta con código, tablas, fórmulas y diagramas. | `children`, `class?`, `texto?` | 10 |
| `Markdown` | `markdown-render.tsx:25` | Texto Markdown de una respuesta con código, tablas, fórmulas y diagramas. | `children`, `class?`, `texto?` | 0 |
| `SettingsPanel` | `SettingsLayout.tsx:10` | Cuerpo de un destino de Configuración con sus secciones. | `JSX.HTMLAttributes` | 13 |
| `Sidebar` | `sidebar.tsx:22` | Riel de navegación; compón con `SidebarHeader`, `SidebarContent` y `SidebarMenu`. | `JSX.HTMLAttributes` | 2 |
