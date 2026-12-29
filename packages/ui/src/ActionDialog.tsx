import { children, type JSX, onCleanup, Show, splitProps } from "solid-js";
import { Dialog, DialogContent, DialogTitle } from "./Dialog";
import { cn } from "./lib/utils";

const WIDTH = { sm: "max-w-[480px]", md: "max-w-[560px]" } as const;

export type ActionDialogProps = Omit<JSX.HTMLAttributes<HTMLElement>, "title" | "class" | "onSubmit"> & {
  open: boolean;
  /** Escape, clic fuera. Mientras `busy`, no se llama. */
  onClose: () => void;
  busy?: boolean;
  size?: keyof typeof WIDTH;
  /** `PluginMark` o `IconTile`. */
  lead?: JSX.Element;
  title: JSX.Element;
  /** El estado, junto al título (`Badge`). */
  badge?: JSX.Element;
  /** Nunca se recorta. */
  description?: JSX.Element;
  /** Con esto el cuerpo y el pie son un formulario: el botón principal lleva `type="submit"`. */
  onSubmit?: () => void;
  /** Los botones (`Button size="sm"`), el principal al final. */
  actions: JSX.Element;
  /** Una acción aparte, a la izquierda del pie (desconectar). */
  aside?: JSX.Element;
};

/**
 * Al pulsar una acción, su botón se deshabilita o desaparece y el navegador manda el foco a la página: Escape deja de
 * cerrar y el lector de pantalla se va del diálogo. Aquí el foco vuelve a la ventana.
 */
function keepFocus(dialog: HTMLElement) {
  const observer = new MutationObserver(() => {
    const at = document.activeElement;
    if (at === null || at === document.body || (dialog.contains(at) && at.matches(":disabled"))) dialog.focus({ preventScroll: true });
  });
  observer.observe(dialog, { subtree: true, childList: true, attributes: true, attributeFilter: ["disabled"] });
  onCleanup(() => observer.disconnect());
}

/**
 * Un diálogo con su cabecera (marca, título, estado y descripción), un cuerpo que se desplaza si no cabe y un solo
 * pie con las acciones juntas a la derecha. Sin rayas: el espacio separa.
 * @layer organism — Diálogo con cabecera, cuerpo y pie de acciones; úsalo antes que armar un `Dialog` a mano.
 */
export function ActionDialog(props: ActionDialogProps) {
  const [own, rest] = splitProps(props, [
    "open", "onClose", "busy", "size", "lead", "title", "badge", "description", "onSubmit", "actions", "aside", "children",
  ]);
  const close = () => {
    if (!own.busy) own.onClose();
  };
  /** El cuerpo se resuelve aquí y no arriba: dentro del diálogo, un desplegable suyo sabe que va por encima. */
  const Inside = () => {
    const body = children(() => own.children);
    const present = () => body.toArray().some((node) => node !== null && node !== undefined && node !== false && node !== "");
    return (
      <>
        <Show when={present()}>
          {/* El margen negativo deja sitio al contorno de foco, que un cuerpo que se desplaza recortaría. */}
          <div class="-mx-1 grid min-h-0 content-start gap-4 overflow-y-auto px-1 py-1">{body()}</div>
        </Show>
        <div class="flex flex-wrap items-center justify-end gap-2" data-dialog-footer="">
          <Show when={own.aside}>
            <div class="mr-auto flex items-center">{own.aside}</div>
          </Show>
          {own.actions}
        </div>
      </>
    );
  };
  const frame = "flex min-h-0 flex-col gap-4";
  return (
    <Dialog open={own.open} onOpenChange={(open) => { if (!open) close(); }}>
      <DialogContent ref={keepFocus} class={cn("flex max-h-[calc(100dvh-48px)] flex-col gap-4 p-5", WIDTH[own.size ?? "sm"])} {...(rest as object)}>
        <header class="flex min-w-0 shrink-0 items-start gap-3">
          {own.lead}
          <div class="grid min-w-0 flex-1 gap-1">
            <div class="flex min-w-0 flex-wrap items-center gap-2">
              <DialogTitle class="m-0 min-w-0 text-base font-semibold wrap-anywhere text-neutral-950">{own.title}</DialogTitle>
              {own.badge}
            </div>
            <Show when={own.description}>
              <Dialog.Description class="m-0 text-ui leading-relaxed text-neutral-500">{own.description}</Dialog.Description>
            </Show>
          </div>
        </header>
        <Show when={own.onSubmit} fallback={<div class={frame}><Inside /></div>}>
          <form
            class={frame}
            novalidate
            onSubmit={(event) => {
              event.preventDefault();
              own.onSubmit?.();
            }}
          >
            <Inside />
          </form>
        </Show>
      </DialogContent>
    </Dialog>
  );
}
