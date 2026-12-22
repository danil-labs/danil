import { For, Show, type JSX } from "solid-js";

type Fact = { label: string; value: JSX.Element };

const Facts = (props: { items: readonly Fact[] }) => (
  <dl class="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-caption">
    <For each={props.items}>
      {(fact) => (
        <>
          <dt class="text-neutral-500">{fact.label}</dt>
          <dd class="m-0 min-w-0 break-words text-neutral-950">{fact.value}</dd>
        </>
      )}
    </For>
  </dl>
);

/**
 * @layer molecule — Tarjeta de aprobación en el chat: algo que pidió un agente y que una persona
 * aprueba o rechaza (borrar un canal, lanzar una campaña). Recibe datos y acciones; no pide nada a la red.
 * El estado va en `status` (un `Badge` o una línea) y los botones en `actions`.
 */
export function ApprovalCard(props: {
  icon: JSX.Element;
  title: JSX.Element;
  /** Quién lo pidió o de dónde viene, en una línea. */
  subtitle?: JSX.Element;
  /** Qué pasa si se aprueba, en una frase. */
  detail?: JSX.Element;
  /** Lo que hace falta para decidir, por renglón: sobre qué y dónde. */
  facts?: readonly Fact[];
  /** Lo técnico, cerrado hasta que alguien lo abra: identificadores, herramienta y argumentos. */
  more?: { label: string; facts: readonly Fact[] };
  /** Estado actual: insignia o aviso breve. */
  status?: JSX.Element;
  /** Aviso bajo el cuerpo (plan, error): un `StatusNote`. */
  notice?: JSX.Element;
  actions?: JSX.Element;
  "data-approval"?: string;
}) {
  return (
    <section
      class="my-2 grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 rounded-lg border border-border-strong bg-surface-raised p-3 shadow-sm"
      data-approval-card={props["data-approval"] ?? ""}
    >
      <div class="flex min-w-0 items-start gap-3">
        <span class="grid size-9 shrink-0 place-items-center rounded-md border border-border bg-surface-muted text-neutral-950" aria-hidden="true">
          {props.icon}
        </span>
        <div class="grid min-w-0 flex-1 gap-0.5">
          <div class="flex min-w-0 flex-wrap items-center gap-2">
            <span class="min-w-0 break-words text-ui font-semibold text-neutral-950">{props.title}</span>
            {props.status}
          </div>
          <Show when={props.subtitle}>
            <span class="text-caption text-neutral-500">{props.subtitle}</span>
          </Show>
        </div>
      </div>
      <Show when={props.detail}>
        <p class="m-0 text-ui break-words text-neutral-700">{props.detail}</p>
      </Show>
      <Show when={props.facts?.length}>
        <Facts items={props.facts ?? []} />
      </Show>
      <Show when={props.more?.facts.length ? props.more : null}>
        {(more) => (
          <details data-approval-more="">
            <summary class="w-fit cursor-pointer text-caption text-neutral-500">{more().label}</summary>
            <div class="mt-2"><Facts items={more().facts} /></div>
          </details>
        )}
      </Show>
      {props.notice}
      <Show when={props.actions}>
        <div class="flex flex-wrap items-center justify-end gap-2">{props.actions}</div>
      </Show>
    </section>
  );
}
