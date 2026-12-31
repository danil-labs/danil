# @danil/ui

## Qué hace
Biblioteca de primitivas y componentes visuales puros y reutilizables.
Construida con SolidJS, Tailwind CSS y Kobalte; sin lógica de dominio ni llamadas a clientes de red (regla R4).

## Qué expone
Exporta desde `src/` componentes y utilidades visuales:
- Componentes base: `Button`, `Input`, `Select`, `Dialog`, `Popover`, `DropdownMenu`, `ContextMenu`, `Badge`, `Spinner`, `Toast`, `Table`, `Tabs`, `Toggle`, `Textarea`.
- Visualización de datos y texto: `Markdown`, `Mermaid`, `FilePreview`, `EmptyState`, `ProgressBar`, `AnsiText`, `EnlargeableImage`.
- Variantes de campo y de carga (2.1, p2-1f), cada una con las clases exactas del crudo que reemplaza:
  - `Input variant="range"` (`accent-primary`; el ancho, `w-40` o `w-full`, va en `class`), `variant="picker"` (la búsqueda dentro de un selector, con la lupa a la izquierda), `variant="filePicker"` (el `type="file"` oculto que abre un botón) y `variant="plain"` (sin clases propias: casillas nativas y campos únicos que traen su className, como `Pressable`).
  - `Spinner speed="slow"` (giro lento del riel, quieto con movimiento reducido), `RefreshSpinner` (el `RefreshCw` que gira con `spinning`) y `DashedRing` (el anillo punteado de la tarea que el motor todavía registra).
- Piezas compartidas por features y `session` (B-FR-3): `SettingsLayout.tsx` (`SettingsPanel`, `SettingsSection`, `SettingsRow`, `SettingsBlock`), `LoginCodeForm.tsx` (`LoginCodeForm`), `lib/accounts.ts` (tipos de cuentas de agente), `lib/account-profile.ts` (la persona de la cuenta: `AccountProfile`, `AccountProfileSource`, foto) y `lib/github-account-failures.ts` (los fallos de GitHub de la cuenta).
- Pantallas del área principal y lugares de plugins (una sola forma para el núcleo y los plugins):
  - `ScreenBar` + `ScreenBarTitle` (la barra de una pantalla: Terminal, Navegador), `ScreenState` (cargando, sin soporte, cerrada o error centrado; el error va como `StatusNote`), `InlineErrorBanner` (error no fatal descartable bajo la barra, pintado por `StatusNote`).
  - `IconButton` (botón de icono de barra, con `disabled`), `BarButton` (conmutador con texto: `secondary` pulsado, `ghost` suelto; lo usan el visor de archivos y las sesiones de terminal), `Input`/`Select density="sm"` (28 px, para barras y formularios compactos).
  - `DataTable` (encabezado fijo y filas alternas; la usan el visor `.csv`/`.tsv` y las vistas declaradas) y `DeclaredPluginView` (`render: "declared"`: tabla, tarjetas, lista y formulario armados con estos átomos; formas en `DeclaredViewParts.tsx`, modelo en `lib/declared-view.ts`).
  - `RAIL_ITEM_CLASS` en `sidebar.tsx`: la fila de toda entrada del riel (Nueva tarea, Terminal, Navegador, plugins).
- Iconos, catálogos de idioma (`lib/i18n.ts`, `locales/*`) y tokens: catálogo de iconos (`icons.tsx`), marcas (`marcas.tsx`), y estilos globales.
- Íconos de agente: una sola librería (`agentIcons.ts`: `AGENT_ICONS`, `AGENT_ICONS_VERSION`, `agentIconId`, `agentIcon`) con los astros (`astro.ts`, `astro-shapes-*.ts`) y las caras (`agentFaces.ts`: `bubble`, `cloud`, `blossom`, `block`, `heart`; trazos perezosos en `agentFacesData.ts` y `agent-face-<id>.ts`, generados por `apps/desktop/scripts/agent-faces.py`), al mismo nivel y nombrados por su aspecto. El agente declara su ícono en `agent.json` → `extensions.danil.icon`; el motor lo devuelve como `icon` y el front lo pinta o pinta el respaldo. Fuera del front, la lista de ids se lee de `agent-icons.json`, generado con `pnpm -C packages/ui agent-icons:manifest` (no se edita a mano). Las pinta un solo componente, `AgentAvatar` (`packages/ui/src/AgentAvatar.tsx`; `/m` aplica la misma regla en `apps/mobile/src/ui/AgentAvatar.tsx`).

- Disco de la máquina: `lib/disk-space.ts` (sin imports; parsea `storage_status`, decide el aviso por nivel, reconoce `disk_full` y trae la comparación y los cerrados que comparten la ventana y el teléfono; lo reexporta `src/index.ts`). `lib/failure.ts` dice la frase de `full` para cualquier fallo `disk_full` ([docs/API.md](../../docs/API.md) § «Disco de la máquina»).
- Ventana sin mirar: `lib/windowActivity.ts` escribe `data-window-state` (`active`, `unfocused`, `hidden`) y `styles/window-state.css` para las animaciones: todas con la ventana oculta, solo las decorativas sin foco. Al reanudar, `realignSharedClock` (`lib/sharedClock.ts`) las devuelve al paso común.
- Tiempo del hilo principal: `lib/idle.ts` (`afterIdle`, `afterDelayAndIdle`, `yieldToBrowser` para partir una tarea larga y `afterPaint` para leer layout —o enfocar— sin forzarlo) y `lib/row-window.ts` (`createRowWindow`: cuántas filas de una lista larga se montan; las demás reservan su alto y se montan al acercarse a lo visible; la usa el riel de tareas).

## Qué consume
- SolidJS, Kobalte (`@kobalte/core`), Lucide (`lucide-solid`), Tailwind CSS.
- Prohibido importar paquetes de dominio `@danil/*` (R4).

## Qué contratos toca
- Rutas `/v1` del borde: ninguna.
- Comandos RPC1 del motor: ninguno directo (5 llamadas residuales a `engine-client` en `FilePreview` y `preview_file` en proceso de extracción a `host`/`queries`).

## Qué falta según la fase 2 del plan
- Fase 2.1: recibir todos los componentes visuales reutilizables identificados en las features (`MachineIcon`, `FileIcon`, `SettingsLayout`, `Governed`, `ProgressRing`, etc.) según `ui-inventory.md`.
- Saneamiento completo de imports hacia `engine-client` para blindar R4.

La narración y la prioridad de actividad viven en `src/lib/chat/activityNarration.ts` y
`activityPresentation.ts`: funciones puras con traducción inyectada, sin UI ni stores.
