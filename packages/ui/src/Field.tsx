import { createUniqueId, type JSX, Show } from "solid-js";

/** Lo que el campo le pasa a su control para quedar unido a la etiqueta, la ayuda y el error. */
export type FieldControl = { id: string; "aria-describedby": string | undefined; "aria-invalid": "true" | undefined };

/**
 * Etiqueta, control y, debajo, la ayuda o lo que hay que corregir. Lo que falta por corregir se dice aquí, junto al
 * campo y sin «Hubo un error»: no falló nada.
 * @layer molecule — Campo de formulario: etiqueta, control, ayuda y error unidos para el lector de pantalla.
 */
export function Field(props: {
  label: JSX.Element;
  /** A la derecha de la etiqueta. */
  aside?: JSX.Element;
  hint?: JSX.Element;
  error?: string | null;
  children: (control: FieldControl) => JSX.Element;
}) {
  const id = createUniqueId();
  const note = () => Boolean(props.error || props.hint);
  return (
    <div class="grid min-w-0 gap-1.5">
      <div class="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <label for={id} class="text-xs font-medium text-neutral-700">{props.label}</label>
        {props.aside}
      </div>
      {props.children({
        id,
        get "aria-describedby"() { return note() ? `${id}-note` : undefined; },
        get "aria-invalid"() { return props.error ? ("true" as const) : undefined; },
      })}
      <FieldNote id={`${id}-note`} hint={props.hint} error={props.error} />
    </div>
  );
}

/**
 * La línea bajo un campo o un grupo de opciones. El error ocupa el lugar de la ayuda y se anuncia al aparecer.
 * @layer atom — Ayuda o error de un campo o de un grupo de opciones.
 */
export function FieldNote(props: { id?: string; hint?: JSX.Element; error?: string | null }) {
  return (
    <div id={props.id} aria-live="polite" class="text-xs empty:hidden">
      <Show when={props.error} fallback={<Show when={props.hint}><span class="text-neutral-500">{props.hint}</span></Show>}>
        <span class="text-error-strong" data-field-error="">{props.error}</span>
      </Show>
    </div>
  );
}
