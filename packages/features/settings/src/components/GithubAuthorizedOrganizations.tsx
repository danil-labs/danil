import ChevronRight from "lucide-solid/icons/chevron-right";
import { For, Show } from "solid-js";
import { Button } from "../../../../ui/src/Button";
import { t } from "../../../../ui/src/lib/i18n";
import { cn } from "../../../../ui/src/lib/utils";

/** Las organizaciones de GitHub que ya dieron acceso a una cuenta: plegadas, y con su propio scroll al abrir. */
export function GithubAuthorizedOrganizations(props: { organizations: string[]; open: boolean; onToggle: () => void }) {
  const label = () => t("providers.github.account.organizations", { count: props.organizations.length });
  return (
    <div data-github-organizations="">
      <Show when={props.organizations.length > 0} fallback={t("providers.github.account.organizations_empty")}>
        <Button variant="ghost" size="compact" type="button" class="-ml-2" aria-expanded={props.open} onClick={props.onToggle}>
          {label()}
          <ChevronRight size={12} aria-hidden class={cn("transition-transform", props.open && "rotate-90")} />
        </Button>
        <Show when={props.open}>
          <ul class="m-0 mt-1 max-h-40 list-none overflow-y-auto rounded-lg bg-surface-muted px-3 py-2" aria-label={label()} tabIndex={0}>
            <For each={props.organizations}>{(login) => <li class="truncate text-neutral-700">{login}</li>}</For>
          </ul>
        </Show>
      </Show>
    </div>
  );
}
