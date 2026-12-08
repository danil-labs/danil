import { Show } from "solid-js";
import { t } from "./lib/i18n";
import { prosa } from "./lib/prose.ts";
import { NEW_VERSION_KEY, type Failure } from "./lib/failure.ts";
import { reloadForNewVersion } from "./lib/new-version.ts";

export { asFailure, claveDe, detalleDe, prosaDe, NEW_VERSION_KEY, type Failure } from "./lib/failure.ts";

/** A newer deploy is out: the failure offers «Recargar», the only thing that fixes it. */
const newVersion = (f: Failure) => typeof f.what === "object" && f.what !== null && (f.what as { clave?: unknown }).clave === NEW_VERSION_KEY;

/** `notice`: algo que se arregla solo con esperar (regla 10), en gris y no en rojo. */
export function FailureNote(props: { f: Failure; tone?: "error" | "notice" }) {
  return (
    <div class={`flex flex-col gap-1 py-3 pr-3.5 font-mono text-xs ${props.tone === "notice" ? "text-neutral-600" : "text-error-strong"}`}>
      <span class="font-sans text-ui">
        {prosa(props.f.what)}
        <Show when={newVersion(props.f)}>
          {" "}
          <button type="button" class="cursor-pointer underline underline-offset-2" data-new-version-reload="" onClick={reloadForNewVersion}>
            {t("common.failure.reload")}
          </button>
        </Show>
      </span>
      <Show when={props.f.detail}>
        <details>
          <summary class="cursor-pointer font-sans text-caption text-neutral-500">
            {t("common.failure.detail")}
          </summary>
          <p class="m-0 mt-1 font-mono text-caption break-all whitespace-pre-wrap text-neutral-500">
            {props.f.detail}
          </p>
        </details>
      </Show>
    </div>
  );
}
