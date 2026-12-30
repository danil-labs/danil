import { Show, createSignal } from "solid-js";
import { imagenInerte } from "../../../../ui/src/lib/chat/links";
import { cn } from "../../../../ui/src/lib/utils";

/**
 * La foto de la cuenta o el logo de una organización, con la inicial detrás.
 * Solo se pinta un `data:image/…`: la política de la ventana no carga imágenes
 * remotas (`scripts/guards/csp.mjs`), así que una URL de GitHub se queda en la inicial.
 */
export function GitAvatar(props: { name: string; src?: string | null; round?: boolean; size: number }) {
  const [failed, setFailed] = createSignal(false);
  const src = () => (failed() ? null : imagenInerte(props.src));
  return (
    <span
      aria-hidden="true"
      class={cn(
        "relative grid shrink-0 place-items-center overflow-hidden bg-neutral-200 font-semibold text-neutral-700",
        props.round ? "rounded-full" : "rounded-md",
        props.size >= 32 ? "text-sm" : "text-caption",
      )}
      style={{ width: `${props.size}px`, height: `${props.size}px` }}
    >
      {props.name.slice(0, 1).toUpperCase()}
      <Show when={src()}>
        {(url) => <img data-git-avatar="" src={url()} alt="" class="absolute inset-0 size-full object-cover" onError={() => setFailed(true)} />}
      </Show>
    </span>
  );
}
