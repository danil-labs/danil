import ChevronRight from "lucide-solid/icons/chevron-right";
import ExternalIcon from "lucide-solid/icons/external-link";
import { Show, createSignal } from "solid-js";
import { t } from "../../../../ui/src/lib/i18n";
import { prosa } from "../../../../ui/src/lib/prose";
import { cn } from "../../../../ui/src/lib/utils";
import { Button } from "../../../../ui/src/Button";
import { openExternal } from "../queries/engine-open";
import type { Provider } from "./ProvidersModel";

/** Lo que va antes del campo, para que se entienda qué escribir (`bitbucket.org/` + el espacio). */
const PREFIXES: Record<string, Record<string, string>> = { bitbucket: { espacio: "bitbucket.org/" } };

export const fieldPrefix = (provider: string, field: string): string | null => PREFIXES[provider]?.[field] ?? null;

/**
 * «Cómo crear el token»: la ayuda del proveedor plegada, con un botón que abre su
 * página. Sustituye al enlace suelto, que se leía como texto y no como acción.
 */
export function TokenHowTo(props: { p: Provider }) {
  const [open, setOpen] = createSignal(false);
  const help = () => prosa(props.p.token_help);
  return (
    <Show when={help() || props.p.token_url}>
      <div class="py-2" data-token-howto="">
        <Button variant="ghost" size="sm" type="button" class="-ml-2" aria-expanded={open()} onClick={() => setOpen((v) => !v)}>
          <ChevronRight size={12} aria-hidden class={cn("transition-transform", open() && "rotate-90")} />
          {t("settings.providers.token_howto")}
        </Button>
        <Show when={open()}>
          <div class="mt-1 grid gap-2 rounded-lg bg-surface-muted px-3.5 py-3">
            <Show when={help()}>
              <p class="m-0 text-ui leading-[19px] text-neutral-700">{help()}</p>
            </Show>
            <Show when={props.p.token_url}>
              {(url) => (
                <div>
                  <Button variant="outline" size="sm" type="button" onClick={() => void openExternal({ target: url() }).catch(() => {})}>
                    {t("settings.providers.open_site", { name: props.p.name })}
                    <ExternalIcon size={13} aria-hidden />
                  </Button>
                </div>
              )}
            </Show>
          </div>
        </Show>
      </div>
    </Show>
  );
}
