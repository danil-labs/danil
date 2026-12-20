import { createSignal, onCleanup, onMount, Show, untrack } from "solid-js";
import { render } from "solid-js/web";
import {
  completeCredentialProviderOAuth,
  webProvidersTransport,
} from "../../../../packages/platform-client/src/credential-providers.ts";
import { edgeTransport } from "../../../../packages/platform-client/src/edge.ts";
import type { WebSessionDeployment } from "../../../../packages/session/src/session-config";
import { Button } from "../../../../packages/ui/src/Button";
import { aplicarLengua, t } from "../lib/i18n";
import { seguirElTema } from "../lib/theme";
import { SessionLoading } from "./auth/SessionLoading";
import { clearPendingOAuthContext, parseOAuthReturn, readPendingOAuthContext } from "./oauth-return";
import "./phrases";

export function startOAuthReturn(options: WebSessionDeployment, root: HTMLElement) {
  root.replaceChildren();
  aplicarLengua();
  seguirElTema();
  const dispose = render(() => <OAuthReturnPage options={options} />, root);
  window.addEventListener("pagehide", (event) => {
    if (!event.persisted) dispose();
  });
}

type ViewState = "loading" | "connected" | "failed";

type SessionsResponse = {
  default_context?: unknown;
  items?: Array<{ contexts?: Array<{ context_id?: unknown }> }>;
};

function fallbackSessionContext(body: SessionsResponse | null): string | null {
  if (!body || typeof body !== "object") return null;
  if (typeof body.default_context === "string" && body.default_context) return body.default_context;
  const items = Array.isArray(body.items) ? body.items : [];
  for (const item of items) {
    const contexts = Array.isArray(item?.contexts) ? item.contexts : [];
    for (const ctx of contexts) {
      if (typeof ctx?.context_id === "string" && ctx.context_id) return ctx.context_id;
    }
  }
  return null;
}

function OAuthReturnPage(props: { options: WebSessionDeployment }) {
  const options = untrack(() => props.options);
  const home = new URL(import.meta.env.BASE_URL, location.origin).href;
  const params = parseOAuthReturn(location.pathname, location.search);

  const lifetime = new AbortController();
  let closeTimer: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => {
    lifetime.abort();
    if (closeTimer) clearTimeout(closeTimer);
  });

  const [state, setState] = createSignal<ViewState>("loading");
  const [errorCode, setErrorCode] = createSignal<string | null>(null);
  const [errorDetail, setErrorDetail] = createSignal<string | null>(null);

  function showConnected() {
    setState("connected");
    closeTimer = setTimeout(() => {
      try {
        window.close();
      } catch {
        // El navegador puede bloquear cerrar la pestaña si no se abrió por script.
      }
    }, 1200);
  }

  async function completeFlow() {
    try {
      window.history.replaceState(null, "", window.location.pathname);
    } catch {
      // Ignora error si history no está disponible.
    }

    if (params?.error) {
      clearPendingOAuthContext();
      setErrorCode(params.error);
      setErrorDetail(params.errorDescription);
      setState("failed");
      return;
    }
    // La conexión de un plugin vuelve ya cerrada por el servidor: solo se dice cómo terminó.
    if (params?.connection) {
      clearPendingOAuthContext();
      if (params.connection.status === "connected") {
        showConnected();
        return;
      }
      setErrorCode(params.connection.error ?? params.connection.status);
      setState("failed");
      return;
    }
    if (!params?.state || !params.connectCode) {
      clearPendingOAuthContext();
      setErrorCode("invalid_request");
      setState("failed");
      return;
    }

    const requestWithSignal: typeof fetch = (input, init) =>
      fetch(input, {
        ...init,
        signal: init?.signal ? AbortSignal.any([init.signal, lifetime.signal]) : lifetime.signal,
      });

    let context = readPendingOAuthContext();
    if (!context) {
      const res = await edgeTransport(options, requestWithSignal).call("identity/sessions").catch(() => null);
      if (lifetime.signal.aborted) return;
      const body = res ? ((await res.json().catch(() => null)) as SessionsResponse | null) : null;
      context = fallbackSessionContext(body);
    }

    const contextFetch: typeof fetch = (input, init) => {
      if (!context) return requestWithSignal(input, init);
      const url = new URL(input instanceof Request ? input.url : String(input), location.origin);
      if (url.pathname !== "/v1/credentials/oauth/complete") return requestWithSignal(input, init);
      const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
      if (!headers.has("X-Danil-Session")) headers.set("X-Danil-Session", context);
      return requestWithSignal(input, { ...init, headers });
    };

    const transport = webProvidersTransport(edgeTransport(options, contextFetch));
    const answer = await completeCredentialProviderOAuth(transport, {
      state: params.state,
      connect_code: params.connectCode,
    });
    if (lifetime.signal.aborted) return;

    clearPendingOAuthContext();
    if (answer.kind === "ok" && answer.value.outcome === "connected") {
      showConnected();
      return;
    }

    setErrorCode(answer.kind === "ok" ? answer.value.outcome : (answer.code ?? "failed"));
    setState("failed");
  }

  onMount(() => {
    void completeFlow();
  });

  return (
    <Show when={state() !== "loading"} fallback={<SessionLoading minimal />}>
      <main class="flex h-full items-center justify-center bg-bg px-6 py-10 text-neutral-950">
        <div class="grid w-full max-w-md gap-4 rounded-lg border border-border bg-surface p-6 text-center shadow-sm">
          <Show when={state() === "connected"}>
            <h1 class="m-0 text-lg font-semibold">{t("web.oauth_return.connected_title")}</h1>
            <p class="m-0 text-sm text-neutral-500">{t("web.oauth_return.connected_body")}</p>
          </Show>
          <Show when={state() === "failed"}>
            <h1 class="m-0 text-lg font-semibold">{t("web.oauth_return.failed_title")}</h1>
            <p class="m-0 text-sm text-neutral-500">{t("web.oauth_return.failed_body")}</p>
            <Show when={errorCode()}>{(code) => <p class="m-0 font-mono text-xs text-error-strong">{code()}</p>}</Show>
            <Show when={errorDetail()}>
              {(detail) => <p class="m-0 break-words text-xs text-neutral-500">{detail().slice(0, 500)}</p>}
            </Show>
          </Show>
          <div class="flex flex-wrap justify-center gap-2 pt-1">
            <Button type="button" variant="secondary" size="sm" onClick={() => window.close()}>
              {t("web.oauth_return.close")}
            </Button>
            <Button as="a" size="sm" href={home}>
              {t("web.oauth_return.back")}
            </Button>
          </div>
        </div>
      </main>
    </Show>
  );
}
