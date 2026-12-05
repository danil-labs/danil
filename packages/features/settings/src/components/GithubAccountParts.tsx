import Ellipsis from "lucide-solid/icons/ellipsis";
import RefreshCw from "lucide-solid/icons/refresh-cw";
import Unplug from "lucide-solid/icons/unplug";
import { Show, createSignal, type JSX } from "solid-js";
import { t } from "../../../../ui/src/lib/i18n";
import { imagenInerte } from "../../../../ui/src/lib/chat/links";
import { cn } from "../../../../ui/src/lib/utils";
import { Button } from "../../../../ui/src/Button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "../../../../ui/src/DropdownMenu";
import type { createConexionDeGithub } from "./GithubAccountConnection";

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

export type CalloutTone = "neutral" | "warning" | "error";

/** Un aviso de la sección con su única acción: reconectar, ver planes o reintentar. */
export function GitCallout(props: { tone?: CalloutTone; icon: JSX.Element; title: string; description: JSX.Element; action?: JSX.Element; role?: "alert" | "status" }) {
  const tone = () => props.tone ?? "neutral";
  return (
    <div
      role={props.role}
      data-git-callout={tone()}
      class={cn(
        "my-2 flex flex-wrap items-center gap-3 rounded-lg border px-3.5 py-3",
        tone() === "warning" && "border-warning/40 bg-warning/10",
        tone() === "error" && "border-error-strong/40 bg-error/5",
        tone() === "neutral" && "border-border bg-surface-muted",
      )}
    >
      <span class={cn("shrink-0", tone() === "warning" && "text-warning-strong", tone() === "error" && "text-error-strong", tone() === "neutral" && "text-neutral-500")}>
        {props.icon}
      </span>
      <div class="grid min-w-0 flex-1 gap-0.5">
        <div class="text-sm font-semibold text-neutral-950">{props.title}</div>
        <div class="text-ui leading-[19px] text-neutral-500">{props.description}</div>
      </div>
      {props.action}
    </div>
  );
}

export function createPartesDeGithub(conexion: ReturnType<typeof createConexionDeGithub>) {
  const { busy, check, disconnect } = conexion;

  /** Comprobar y desconectar viven en el menú ⋯ de la cuenta; desconectar al final y en rojo. */
  const AccountMenu = () => (
    <DropdownMenu>
      <DropdownMenuTrigger as={Button} variant="ghost" size="iconCompact" aria-label={t("providers.github.more_actions")} disabled={busy() !== null}>
        <Ellipsis size={16} aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent class="z-[90]" data-owns-escape>
        <DropdownMenuItem disabled={busy() !== null} onSelect={() => void check()}>
          <RefreshCw size={14} aria-hidden />
          {t("providers.github.check_connection")}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem class="text-error-strong" disabled={busy() !== null} onSelect={() => void disconnect()}>
          <Unplug size={14} aria-hidden />
          {t("providers.github.disconnect")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return { AccountMenu };
}
