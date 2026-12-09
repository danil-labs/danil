/**
 * El diálogo de Cloudflare que abren «Conectar» y «Administrar» en el catálogo
 * de Conectores. Sin conectar: OAuth primero, el token sellado como
 * alternativa y la guía para crear la cuenta. Conectado: la cuenta, lo que el
 * agente puede usar, «Acciones de pago: siempre pregunta» fijo, Reconectar y
 * Desconectar (confirmado dentro del mismo diálogo).
 */
import Check from "lucide-solid/icons/check";
import ChevronRight from "lucide-solid/icons/chevron-right";
import ExternalIcon from "lucide-solid/icons/external-link";
import { createSignal, For, type JSX, onCleanup, Show } from "solid-js";
import { openExternalTarget } from "../../../../host/src/file-preview.ts";
import { Badge } from "../../../../ui/src/Badge";
import { Button } from "../../../../ui/src/Button";
import { Dialog, DialogContent, DialogTitle } from "../../../../ui/src/Dialog";
import { ENLACE } from "../../../../ui/src/ExternalLink";
import { type Failure, statusFromFailure } from "../../../../ui/src/Failure";
import { StatusNote } from "../../../../ui/src/StatusNote";
import { Input } from "../../../../ui/src/Input";
import { t } from "../../../../ui/src/lib/i18n";
import { cn } from "../../../../ui/src/lib/utils";
import { MarcaConector } from "../../../../ui/src/toolMarks";
import { TOOL_LABELS } from "../../../../ui/src/toolMarkNames";
import type { CloudflareStatus } from "../model/connectors";
import { OAUTH_POLL_MS, OAUTH_WAIT_MS } from "../model/connectors";
import {
  cloudflareTokenSaving,
  cloudflareToken,
  deleteCloudflareToken,
  disconnectCloudflareConnection,
  invalidateCloudflareEngineAccount,
  saveCloudflareToken,
  startCloudflareConnection,
} from "../queries/cloudflare";
import { CloudflareWorkspaceAccount } from "./CloudflareWorkspaceAccount";
import type { MaquinasDeAjustes } from "../model/machines-port";

const CLOUDFLARE_SIGNUP = "https://dash.cloudflare.com/sign-up";
const CLOUDFLARE_TOKENS = "https://dash.cloudflare.com/profile/api-tokens";
const CAPABILITIES = ["workers", "r2", "d1", "domains"] as const;
const PREREQUISITES = ["payment", "registrant", "agreement"] as const;

const open = (url: string) => void openExternalTarget(url).catch(() => {});
const failed = (code: string | null): Failure => ({ what: t("settings.connectors.cloudflare.failed"), detail: code ?? "" });

/** Un desplegable sin `<details>`: el botón del sistema con su flecha y `aria-expanded`. */
function Disclosure(props: { label: string; open: boolean; onToggle: () => void; children: JSX.Element }) {
  return (
    <div class="grid gap-2.5 border-b border-border py-3 last:border-b-0">
      <Button variant="ghost" size="compact" class="-ml-2 justify-self-start text-ui font-semibold text-neutral-950" aria-expanded={props.open} onClick={props.onToggle}>
        <ChevronRight size={14} aria-hidden class={cn("text-neutral-500 transition-transform duration-150", props.open && "rotate-90")} />
        {props.label}
      </Button>
      <Show when={props.open}>{props.children}</Show>
    </div>
  );
}

function Header(props: { status: CloudflareStatus }) {
  const s = () => props.status;
  const account = () => {
    const v = s();
    return v.kind === "connected" || v.kind === "needs_reconnect" ? v : null;
  };
  return (
    <div class="flex min-w-0 items-center gap-3 border-b border-border pb-4">
      <span class="grid size-10 shrink-0 place-items-center rounded-lg border border-border bg-surface-muted text-neutral-950" aria-hidden="true">
        <MarcaConector name={TOOL_LABELS.cloudflare} mark="cloudflare" size={22} />
      </span>
      <div class="grid min-w-0 flex-1 gap-0.5">
        <DialogTitle class="m-0 flex min-w-0 flex-wrap items-center gap-2 text-sm font-semibold">
          {account() ? TOOL_LABELS.cloudflare : t("settings.connectors.cloudflare.connect_title")}
          <Show when={s().kind === "connected"}>
            <Badge tone="success">{t("settings.connectors.state.connected")}</Badge>
          </Show>
          <Show when={s().kind === "needs_reconnect"}>
            <Badge tone="warning">{t("settings.connectors.state.needs_reconnect")}</Badge>
          </Show>
        </DialogTitle>
        <Show
          when={account()}
          fallback={<Dialog.Description class="m-0 text-xs text-neutral-500">{t("settings.connectors.cloudflare.summary_long")}</Dialog.Description>}
        >
          {(a) => (
            <Dialog.Description class="m-0 truncate text-xs text-neutral-500">
              {[
                a().account,
                a().email,
                (() => { const v = a(); return v.kind === "connected" && v.via === "token"; })() ? t("settings.connectors.cloudflare.via_token") : null,
                t("settings.connectors.cloudflare.only_you"),
              ]
                .filter(Boolean)
                .join(" · ")}
            </Dialog.Description>
          )}
        </Show>
      </div>
    </div>
  );
}

/** Los tres pasos para crear la cuenta y lo que Cloudflare pide antes de cobrar. */
function CreateAccountGuide(props: { onConnect: () => void; canConnect: boolean }) {
  const step = (n: number, title: string, body: string, action?: JSX.Element) => (
    <li class="grid grid-cols-[20px_minmax(0,1fr)_auto] items-start gap-2.5 text-ui">
      <span class="grid size-5 place-items-center rounded-full border border-border-strong text-caption font-semibold text-neutral-700" aria-hidden="true">{n}</span>
      <span class="grid gap-0.5">
        <span>{title}</span>
        <span class="text-xs text-neutral-500">{body}</span>
      </span>
      {action ?? <span />}
    </li>
  );
  return (
    <div class="grid gap-3">
      <ol class="m-0 grid list-none gap-2.5 p-0">
        {step(
          1,
          t("settings.connectors.cloudflare.guide.step1"),
          t("settings.connectors.cloudflare.guide.step1_body"),
          <Button variant="secondary" size="sm" onClick={() => open(CLOUDFLARE_SIGNUP)}>
            {t("settings.connectors.cloudflare.open_cloudflare")}
            <ExternalIcon size={12} aria-hidden />
          </Button>,
        )}
        {step(2, t("settings.connectors.cloudflare.guide.step2"), t("settings.connectors.cloudflare.guide.step2_body"))}
        {step(
          3,
          t("settings.connectors.cloudflare.guide.step3"),
          t("settings.connectors.cloudflare.guide.step3_body"),
          <Button variant="secondary" size="sm" disabled={!props.canConnect} onClick={props.onConnect}>
            {t("settings.connectors.cloudflare.sign_in")}
          </Button>,
        )}
      </ol>
      <div class="grid gap-1.5 rounded-md border border-border bg-surface-muted px-3 py-2">
        <p class="m-0 text-xs font-semibold text-neutral-950">{t("settings.connectors.cloudflare.prereq.title")}</p>
        <ul class="m-0 grid list-disc gap-0.5 pl-4 text-xs text-neutral-700">
          <For each={PREREQUISITES}>{(p) => <li>{t(`settings.connectors.cloudflare.prereq.${p}`)}</li>}</For>
        </ul>
        <p class="m-0 text-xs text-neutral-500">{t("settings.connectors.cloudflare.prereq.where")}</p>
      </div>
    </div>
  );
}

function TokenForm(props: { onSaved: () => void }) {
  const [value, setValue] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  const [failure, setFailure] = createSignal<Failure | null>(null);
  async function save(e: Event) {
    e.preventDefault();
    const v = value().trim();
    if (!v || busy()) return;
    setBusy(true);
    const f = await saveCloudflareToken(v);
    setBusy(false);
    setFailure(f);
    if (!f) {
      setValue("");
      props.onSaved();
    }
  }
  return (
    <Show
      when={cloudflareTokenSaving().here && cloudflareTokenSaving().ready}
      fallback={
        <p class="m-0 text-xs text-neutral-500">
          {cloudflareTokenSaving().here ? t("settings.connectors.cloudflare.token_unavailable") : t("settings.connectors.cloudflare.token_web_only")}
        </p>
      }
    >
      <form class="grid gap-2" onSubmit={(e) => void save(e)}>
        <div class="flex items-center gap-2">
          <Input
            type="password"
            autocomplete="off"
            class="min-w-0 flex-1"
            aria-label={t("settings.connectors.cloudflare.token_field")}
            placeholder={t("settings.connectors.cloudflare.token_placeholder")}
            value={value()}
            onInput={(e) => setValue(e.currentTarget.value)}
          />
          <Button type="submit" variant="secondary" size="sm" disabled={busy() || !value().trim()}>
            {t("settings.connectors.cloudflare.token_save")}
          </Button>
        </div>
        <p class="m-0 text-caption text-neutral-500">
          {t("settings.connectors.cloudflare.token_help")}{" "}
          <a class={ENLACE} href={CLOUDFLARE_TOKENS} onClick={(ev) => { ev.preventDefault(); open(CLOUDFLARE_TOKENS); }}>
            {t("settings.connectors.cloudflare.token_open")}
          </a>
        </p>
        <p class="m-0 text-caption text-neutral-500">{t("settings.connectors.cloudflare.token_sealed")}</p>
        <Show when={failure()}>{(f) => <StatusNote status={statusFromFailure(f())} />}</Show>
      </form>
    </Show>
  );
}

export function CloudflareDialog(props: {
  open: boolean;
  status: CloudflareStatus;
  onOpenChange: (open: boolean) => void;
  /** Vuelve a leer proveedores y credenciales. */
  refresh: () => Promise<CloudflareStatus>;
  maquinas?: MaquinasDeAjustes;
}) {
  const [waiting, setWaiting] = createSignal<{ url: string } | null>(null);
  const [timedOut, setTimedOut] = createSignal(false);
  const [failure, setFailure] = createSignal<Failure | null>(null);
  const [tokenOpen, setTokenOpen] = createSignal(false);
  const [guideOpen, setGuideOpen] = createSignal(false);
  const [confirming, setConfirming] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  const [engineSync, setEngineSync] = createSignal(0);
  let poll: ReturnType<typeof setTimeout> | undefined;
  let attempt = 0;
  let alive = true;

  const syncEngine = async () => {
    await invalidateCloudflareEngineAccount();
    if (alive) setEngineSync((n) => n + 1);
  };

  const stopWaiting = () => {
    attempt++;
    if (poll) clearTimeout(poll);
    poll = undefined;
    setWaiting(null);
  };
  onCleanup(() => {
    alive = false;
    stopWaiting();
  });

  const connected = () => props.status.kind === "connected" || props.status.kind === "needs_reconnect";
  const canConnect = () => !busy() && props.status.kind !== "unavailable" && props.status.kind !== "not_offered";

  async function connect() {
    if (!canConnect()) return;
    setFailure(null);
    setTimedOut(false);
    setBusy(true);
    const answer = await startCloudflareConnection();
    setBusy(false);
    if (!alive) return;
    if (answer.kind !== "ok") {
      setFailure(failed(answer.code));
      return;
    }
    const mine = ++attempt;
    const deadline = Date.now() + OAUTH_WAIT_MS;
    // Reconectar: lo que cuenta es una conexión nueva, no la que ya estaba.
    const before = props.status;
    const isNew = (s: CloudflareStatus) =>
      s.kind === "connected" && s.via === "oauth" && (before.kind !== "connected" || before.via !== "oauth" || s.since !== before.since);
    setWaiting({ url: answer.value });
    open(answer.value);
    const tick = async () => {
      if (!alive || mine !== attempt) return;
      const status = await props.refresh();
      if (!alive || mine !== attempt) return;
      if (isNew(status)) {
        stopWaiting();
        await syncEngine();
        return;
      }
      if (Date.now() >= deadline) {
        stopWaiting();
        setTimedOut(true);
        return;
      }
      poll = setTimeout(() => void tick(), OAUTH_POLL_MS);
    };
    poll = setTimeout(() => void tick(), OAUTH_POLL_MS);
  }

  async function disconnect() {
    setBusy(true);
    setFailure(null);
    const s = props.status;
    let f: Failure | null = null;
    if (s.kind === "connected" && s.via === "token") {
      const token = cloudflareToken();
      if (token) f = await deleteCloudflareToken(token.id);
    } else {
      const answer = await disconnectCloudflareConnection();
      if (answer.kind !== "ok") f = failed(answer.code);
    }
    if (!alive) return;
    setBusy(false);
    setFailure(f);
    if (!f) {
      setConfirming(false);
      await syncEngine();
      await props.refresh();
    }
  }

  const close = () => {
    stopWaiting();
    setConfirming(false);
    setTimedOut(false);
    setFailure(null);
    props.onOpenChange(false);
  };

  return (
    <Dialog open={props.open} onOpenChange={(o) => (o ? props.onOpenChange(true) : close())}>
      <DialogContent class="grid max-h-[calc(100dvh-48px)] max-w-[560px] grid-rows-[auto_minmax(0,1fr)_auto] gap-0" data-connector-dialog="cloudflare">
        <Header status={props.status} />
        <div class="min-h-0 overflow-auto">
          <Show
            when={connected()}
            fallback={
              <div class="grid">
                <div class="grid gap-2 border-b border-border py-3">
                  <Show
                    when={waiting()}
                    fallback={
                      <>
                        <Button class="w-full" disabled={!canConnect()} onClick={() => void connect()}>
                          {t("settings.connectors.cloudflare.sign_in")}
                        </Button>
                        <p class="m-0 text-caption text-neutral-500">
                          {props.status.kind === "unavailable"
                            ? t("settings.connectors.cloudflare.unavailable")
                            : props.status.kind === "not_offered"
                              ? t("settings.connectors.cloudflare.not_offered")
                              : t("settings.connectors.cloudflare.sign_in_help")}
                        </p>
                      </>
                    }
                  >
                    {(w) => (
                      <div class="flex min-w-0 items-center gap-3" data-cloudflare-waiting="">
                        <div class="grid min-w-0 flex-1 gap-0.5">
                          <span class="text-sm">{t("settings.connectors.cloudflare.waiting")}</span>
                          <span class="text-ui text-neutral-500">
                            <a class={ENLACE} href={w().url} onClick={(ev) => { ev.preventDefault(); open(w().url); }}>
                              {t("settings.connectors.cloudflare.open_cloudflare")}
                            </a>{" "}
                            {t("settings.connectors.cloudflare.waiting_hint")}
                          </span>
                        </div>
                        <Button variant="outline" size="compact" onClick={stopWaiting}>
                          {t("settings.connectors.cancel")}
                        </Button>
                      </div>
                    )}
                  </Show>
                  <Show when={timedOut()}>
                    <p class="m-0 text-ui text-warning-strong" role="status">{t("settings.connectors.cloudflare.timed_out")}</p>
                  </Show>
                </div>
                <Disclosure label={t("settings.connectors.cloudflare.use_token")} open={tokenOpen()} onToggle={() => setTokenOpen((o) => !o)}>
                  <TokenForm onSaved={() => void syncEngine().then(() => props.refresh())} />
                </Disclosure>
                <Disclosure label={t("settings.connectors.cloudflare.no_account")} open={guideOpen()} onToggle={() => setGuideOpen((o) => !o)}>
                  <CreateAccountGuide canConnect={canConnect()} onConnect={() => void connect()} />
                </Disclosure>
              </div>
            }
          >
            <div class="grid">
              <Show when={props.status.kind === "needs_reconnect"}>
                <p class="m-0 border-b border-border py-3 text-ui text-warning-strong">{t("settings.connectors.cloudflare.needs_reconnect_body")}</p>
              </Show>
              <Show when={props.open}>
                <CloudflareWorkspaceAccount
                  connectedSince={props.status.kind === "connected" && props.status.via === "oauth" ? props.status.since : null}
                  syncVersion={engineSync()}
                  maquinas={props.maquinas}
                />
              </Show>
              <p class="m-0 pt-3 text-caption font-medium uppercase tracking-wide text-neutral-500">{t("settings.connectors.cloudflare.can_use")}</p>
              <ul class="m-0 grid list-none p-0">
                <For each={CAPABILITIES}>
                  {(c) => (
                    <li class="flex min-w-0 items-start gap-2.5 border-b border-border py-2.5" data-cloudflare-capability={c}>
                      <Check size={14} aria-hidden class="mt-0.5 shrink-0 text-success-strong" />
                      <span class="grid min-w-0 gap-0.5">
                        <span class="text-sm">{t(`settings.connectors.cloudflare.cap.${c}`)}</span>
                        <span class="text-ui text-neutral-500">{t(`settings.connectors.cloudflare.cap.${c}_body`)}</span>
                      </span>
                    </li>
                  )}
                </For>
                <li class="flex min-w-0 items-start gap-3 py-2.5" data-cloudflare-paid="always_ask">
                  <span class="grid min-w-0 flex-1 gap-0.5">
                    <span class="text-sm">{t("settings.connectors.cloudflare.paid")}</span>
                    <span class="text-ui text-neutral-500">{t("settings.connectors.cloudflare.paid_body")}</span>
                  </span>
                  <Badge>{t("settings.connectors.cloudflare.always_ask")}</Badge>
                </li>
              </ul>
              <p class="m-0 pb-3 text-caption text-neutral-500">{t("settings.connectors.cloudflare.prereq.connected")}</p>
              <Show when={confirming()}>
                <div class="mb-3 grid gap-2 rounded-md border border-border bg-surface-muted px-3 py-2" data-cloudflare-disconnect="">
                  <p class="m-0 text-xs text-neutral-950">{t("settings.connectors.cloudflare.disconnect_body")}</p>
                  <div class="flex justify-end gap-2">
                    <Button variant="outline" size="compact" onClick={() => setConfirming(false)}>
                      {t("settings.connectors.cancel")}
                    </Button>
                    <Button variant="danger" size="compact" disabled={busy()} onClick={() => void disconnect()}>
                      {t("settings.connectors.cloudflare.disconnect_yes")}
                    </Button>
                  </div>
                </div>
              </Show>
            </div>
          </Show>
          <Show when={failure()}>{(f) => <div class="pb-3"><StatusNote status={statusFromFailure(f())} /></div>}</Show>
        </div>
        <div class="flex items-center gap-2 border-t border-border pt-3">
          <Show when={connected()}>
            <Button variant="ghost" size="sm" disabled={busy() || confirming()} onClick={() => setConfirming(true)}>
              {t("settings.connectors.disconnect")}
            </Button>
          </Show>
          <span class="flex-1" />
          <Show when={connected() && !(props.status.kind === "connected" && props.status.via === "token")}>
            <Button variant={props.status.kind === "needs_reconnect" ? "primary" : "secondary"} size="sm" disabled={!canConnect() || !!waiting()} onClick={() => void connect()}>
              {waiting() ? t("settings.connectors.cloudflare.waiting") : t("settings.connectors.reconnect")}
            </Button>
          </Show>
          <Button variant={connected() && props.status.kind !== "needs_reconnect" ? "primary" : "outline"} size="sm" onClick={close}>
            {connected() ? t("settings.connectors.done") : t("settings.connectors.cancel")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
