import { ContextMenu as Kobalte } from "@kobalte/core/context-menu";
import { splitProps, type ComponentProps } from "solid-js";
import { cn } from "./lib/utils";
import { PANEL_DE_MENU, RENGLON_DE_MENU, SEPARADOR_DE_MENU, TITULO_DE_GRUPO } from "./menu-styles";

export { PANEL_DE_MENU, RENGLON_DE_MENU, SEPARADOR_DE_MENU, TITULO_DE_GRUPO };

/**
 * Menú de clic derecho sobre `@kobalte/core` 0.13.13, con el portal y los tokens
 * de `Popover.tsx`. Kobalte da el teclado: flechas entre renglones, Esc cierra.
 * El renglón resaltado lleva `data-highlighted` y el deshabilitado `data-disabled`.
 * @layer molecule — Menú de clic derecho; compón con `ContextMenuTrigger`, `ContextMenuContent` y `ContextMenuItem`.
 */
export const ContextMenu = Kobalte;
/** @layer atom — Zona que abre el `ContextMenu`. */
export const ContextMenuTrigger = Kobalte.Trigger;

/** @layer atom — Panel flotante del `ContextMenu`. */
export function ContextMenuContent(props: ComponentProps<typeof Kobalte.Content>) {
  const [propios, resto] = splitProps(props, ["class"]);

  return (
    <Kobalte.Portal>
      <Kobalte.Content
        class={cn(PANEL_DE_MENU, propios.class)}
        {...resto}
      />
    </Kobalte.Portal>
  );
}

/** @layer atom — Renglón accionable de un `ContextMenu`. */
export function ContextMenuItem(props: ComponentProps<typeof Kobalte.Item>) {
  const [propios, resto] = splitProps(props, ["class"]);

  return (
    <Kobalte.Item
      class={cn(RENGLON_DE_MENU, propios.class)}
      {...resto}
    />
  );
}
