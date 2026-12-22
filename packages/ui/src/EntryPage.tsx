import CircleCheck from "lucide-solid/icons/circle-check";
import GitPullRequest from "lucide-solid/icons/git-pull-request";
import { For, type JSX, Show } from "solid-js";
import { DanilWordmark, MarcaAgente } from "./icons";
import { t } from "./lib/i18n";
import { cn } from "./lib/utils";
import { SidebarCard } from "./SidebarCard";
import { SignalDot, taskSignalTone } from "./SignalDot";
import { Spinner } from "./Spinner";

/** Tareas inventadas, cada una con la marca de quien la hace. */
const TASKS = [
  { provider: "claude", title: () => t("web.entry.task.charge"), working: false },
  { provider: "codex", title: () => t("web.entry.task.sessions"), working: true },
  { provider: "antigravity", title: () => t("web.entry.task.permissions"), working: true },
  { provider: "opencode", title: () => t("web.entry.task.timezone"), working: true },
] as const;

const FILE = "billing/charge.ts";
const DIFF = [
  { kind: "ctx", line: 12, text: "export async function charge(order: Order) {" },
  { kind: "del", line: 13, text: "  return gateway.charge(order);" },
  { kind: "add", line: 13, text: "  const key = `charge-${order.id}`;" },
  { kind: "add", line: 14, text: "  return retry(3, () =>" },
  { kind: "add", line: 15, text: "    gateway.charge(order, { key }));" },
  { kind: "ctx", line: 16, text: "}" },
] as const;
const ADDED = DIFF.filter((row) => row.kind === "add").length;
const REMOVED = DIFF.filter((row) => row.kind === "del").length;

/** El cambio terminado: su PR, el diff con los tokens de `features/code` y sus comprobaciones. */
function Change() {
  return (
    <div class="flex min-w-0 flex-1 flex-col justify-center gap-6 p-6 text-ui xl:p-8">
      <div class="flex min-w-0 items-center gap-2">
        <GitPullRequest size={16} class="shrink-0 text-success-strong" aria-hidden="true" />
        <span class="min-w-0 flex-1 truncate font-semibold">{t("web.entry.task.charge")}</span>
        <span class="shrink-0 text-success-strong">{t("projects.git.open")}</span>
      </div>
      <div class="min-w-0 overflow-hidden rounded-md bg-surface-muted pb-2 font-mono text-caption leading-[1.8]">
        <div class="flex gap-2 px-3 py-2">
          <span class="min-w-0 flex-1 truncate">{FILE}</span>
          <span class="text-success-strong">+{ADDED}</span>
          <span class="text-error-strong">−{REMOVED}</span>
        </div>
        <For each={DIFF}>
          {(row) => (
            <div class={cn("flex border-l-2 border-transparent", row.kind === "add" && "border-success bg-diff-add", row.kind === "del" && "border-error bg-diff-del")}>
              <span class={cn("w-9 shrink-0 pr-2 text-right text-neutral-500 tabular-nums", row.kind === "add" && "text-success-strong", row.kind === "del" && "text-error-strong")}>{row.line}</span>
              <span class="pr-4 pl-1 whitespace-pre">{row.text}</span>
            </div>
          )}
        </For>
      </div>
      <span class="flex items-center gap-2">
        <CircleCheck size={16} class="shrink-0 text-success-strong" aria-hidden="true" />
        {t("projects.git.checks_success", { checks: t("projects.git.checks_default") })}
      </span>
    </div>
  );
}

/**
 * Danil trabajando, armado con las piezas de la app y datos inventados. Es una ilustración: `inert` la saca del
 * teclado y del lector de pantalla. En un teléfono no se muestra.
 */
function Example() {
  return (
    <div inert class="hidden min-w-0 overflow-hidden rounded-surface bg-surface shadow-lg select-none md:flex" data-entry-example="">
      <div class="flex w-[272px] shrink-0 flex-col gap-1 bg-surface-muted p-4">
        <For each={TASKS}>
          {(task) => (
            <SidebarCard
              active={!task.working}
              class={cn("border-transparent py-3", task.working && "bg-transparent")}
              leading={<MarcaAgente id={task.provider} size={16} />}
              title={task.title()}
              trailing={
                <Show when={task.working} fallback={<SignalDot tone={taskSignalTone("unseen")} />}>
                  <Spinner size={14} speed="slow" class="text-primary" />
                </Show>
              }
            />
          )}
        </For>
      </div>
      <Change />
    </div>
  );
}

/**
 * La entrada a Danil sin sesión: la marca y el producto trabajando. No sabe de sesiones: quien la usa pone sus
 * acciones en `children`.
 * @layer organism — Pantalla de entrada sin sesión; las acciones de acceso van en `children`.
 */
export function EntryPage(props: { children: JSX.Element }) {
  return (
    <main class="h-full overflow-y-auto bg-bg font-sans text-neutral-950" data-web-auth="workos">
      <div class="mx-auto grid min-h-full w-full max-w-[1160px] content-center items-center gap-16 px-5 py-8 sm:px-8 lg:grid-cols-[minmax(0,15rem)_minmax(0,1fr)] lg:gap-12 xl:grid-cols-[minmax(0,18rem)_minmax(0,1fr)] xl:gap-20">
        <div class="mx-auto grid w-full max-w-sm gap-10 lg:max-w-none">
          <h1 class="m-0" aria-label={t("common.brand_name")}><DanilWordmark height={44} /></h1>
          <div class="grid gap-3">{props.children}</div>
        </div>
        <Example />
      </div>
    </main>
  );
}
