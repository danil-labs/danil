import { createSignal, onCleanup, onMount, Show, untrack } from "solid-js";
import { render } from "solid-js/web";
import { platformFetch } from "../../../../packages/platform-client/src/client.ts";
import { machinesClient } from "../../../../packages/platform-client/src/machines.ts";
import { PlatformSessionError, platformSession, platformTransport } from "../../../../packages/session/src/platform-session";
import type { WebSessionDeployment } from "../../../../packages/session/src/session-config";
import { Button } from "../../../../packages/ui/src/Button";
import { aplicarLengua, t } from "../lib/i18n";
import { seguirElTema } from "../lib/theme";
import { SessionLoading } from "./auth/SessionLoading";
import { signInError, WorkosAuthPage } from "./auth/workos";
import { parsePreviewAuth, rememberPreviewAuthLogin } from "./preview-auth";
import "./phrases";

export function startPreviewAuth(options: WebSessionDeployment, root: HTMLElement) {
  root.replaceChildren();
  aplicarLengua();
  seguirElTema();
  const dispose = render(() => <PreviewAuthPage options={options} />, root);
  window.addEventListener("pagehide", (event) => { if (!event.persisted) dispose(); });
}

type ViewState = "loading" | "unauthorized" | "denied" | "ended" | "failed";

function PreviewAuthPage(props: { options: WebSessionDeployment }) {
  const options = untrack(() => props.options);
  const home = new URL(import.meta.env.BASE_URL, location.origin).href;
  const params = parsePreviewAuth(location.pathname, location.search);
  const returnError = signInError(location.search);

  const lifetime = new AbortController();
  onCleanup(() => lifetime.abort());
  const request: typeof fetch = (input, init) =>
    platformFetch(input, {
      ...init,
      signal: init?.signal ? AbortSignal.any([init.signal, lifetime.signal]) : lifetime.signal,
    });
  const transport = platformTransport(options, request);
  const api = platformSession(options, request);
  const machines = machinesClient({ endpoint: `${options.origin}/v1`, transport });

  const [state, setState] = createSignal<ViewState>(returnError ? "unauthorized" : params ? "loading" : "ended");

  async function attemptTicket() {
    if (!params) {
      setState("ended");
      return;
    }
    setState("loading");
    try {
      const answer = await machines.tunnelTicket(params.machine, params.tunnel, { next: params.next });
      if (lifetime.signal.aborted) return;
      if (answer.kind === "ok") {
        window.location.replace(answer.value.url);
        return;
      }
      if (answer.kind === "unauthorized") {
        setState("unauthorized");
        return;
      }
      if (answer.kind === "missing") {
        window.location.replace(`${home}?preview_ended=1`);
        return;
      }
      if (answer.kind === "error" && (answer.status === 403 || answer.code === "tunnel_forbidden")) {
        setState("denied");
        return;
      }
      setState("failed");
    } catch (error) {
      if (lifetime.signal.aborted) return;
      if (error instanceof PlatformSessionError && error.status === 401) {
        setState("unauthorized");
        return;
      }
      setState("failed");
    }
  }

  onMount(() => {
    if (!returnError && params) {
      void attemptTicket();
    }
  });

  return (
    <Show
      when={state() !== "unauthorized"}
      fallback={
        <WorkosAuthPage
          loginUrl={api.loginUrl(home)}
          error={returnError}
          onLogin={() => rememberPreviewAuthLogin(location.href)}
        />
      }
    >
      <Show when={state() !== "loading"} fallback={<SessionLoading minimal />}>
        <main class="flex h-full items-center justify-center bg-bg px-6 py-10 text-neutral-950">
          <div class="grid w-full max-w-md gap-4 rounded-xl border border-border bg-surface p-6 text-center shadow-sm">
            <Show when={state() === "denied"}>
              <h1 class="m-0 text-lg font-semibold">{t("web.preview_auth.denied_title")}</h1>
              <p class="m-0 text-sm text-neutral-600">{t("web.preview_auth.denied_body")}</p>
            </Show>
            <Show when={state() === "ended"}>
              <h1 class="m-0 text-lg font-semibold">{t("web.preview_auth.ended_title")}</h1>
            </Show>
            <Show when={state() === "failed"}>
              <p class="m-0 text-sm text-neutral-700">{t("web.preview_auth.failed")}</p>
            </Show>
            <div class="flex flex-wrap justify-center gap-2 pt-1">
              <Show when={state() === "failed"}>
                <Button type="button" variant="secondary" size="sm" onClick={() => void attemptTicket()}>
                  {t("web.preview_auth.retry")}
                </Button>
              </Show>
              <Button as="a" size="sm" href={home}>
                {t("web.preview_auth.back")}
              </Button>
            </div>
          </div>
        </main>
      </Show>
    </Show>
  );
}
