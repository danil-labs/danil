import Check from "lucide-solid/icons/check";
import { createSignal, Match, onCleanup, onMount, Show, Switch } from "solid-js";
import { t } from "../../../../ui/src/lib/i18n";
import { Button } from "../../../../ui/src/Button";
import { Input } from "../../../../ui/src/Input";
import { Spinner } from "../../../../ui/src/Spinner";
import { BillingCard, Eyebrow, INK, SECONDARY } from "../../../../session/src/BillingPageView";
import { workspaceCreationNotYet } from "../../../../platform-client/src/plan-onboarding.ts";
import { createFirstWorkspace, nameOrganization, organizationWorkspaces, type PlanWelcomeApi } from "../queries/plan-welcome";

/** Cómo va la máquina de la organización: se está creando, ya está, o tarda más de lo esperado (nunca «No disponible»). */
export type PlanMachine = "creating" | "ready" | "slow";

type Step = "name" | "checking" | "workspace" | "ai" | "github" | "creating" | "done";

const NAME_MAX = 80;
const validName = (value: string) => {
  const name = value.normalize("NFC").trim();
  return name.length > 0 && [...name].length <= NAME_MAX && !/[\u0000-\u001f\u007f-\u009f<>]/u.test(name);
};
/** Identity (`POST /v1/identity/organizations/{org}/name`, `normalizeReservationName`): NFC, trim, 1 a 80 caracteres. */
const orgNameOf = (value: string) => value.normalize("NFC").trim();
const validOrgName = validName;

/**
 * Lo que ve la persona al volver del pago (regla 6 y 7 de Alejandro, 2026-11-30):
 * «Bienvenido a tu cuenta Team/Pro» y, en orden, solo lo que falta:
 * 1. Team: «¿Cómo se llama tu organización?» (se compró con un nombre provisional).
 * 2. Si la organización no tiene workspace: «Crea tu primer workspace» (nombre → cuenta de IA o después →
 *    GitHub o después → crear, con su carga).
 * 3. «Vamos a echar un vistazo», que abre la app (y su tour de bienvenida).
 * La máquina se muestra con una carga digna mientras se crea; un error o una espera larga no detienen el alta.
 */
export default function PlanWelcome(props: {
  plan?: string;
  organizationId: string;
  needsName: boolean;
  machine: PlanMachine;
  api: PlanWelcomeApi;
  app: string;
  desk: boolean;
  onNamed?: (name: string) => void;
  onLeave?: () => void;
}) {
  const lifetime = new AbortController();
  onCleanup(() => lifetime.abort());
  const [step, setStep] = createSignal<Step>(props.needsName ? "name" : "checking");
  const [orgName, setOrgName] = createSignal("");
  const [workspaceName, setWorkspaceName] = createSignal(t("onboarding.manual.default_name"));
  const [connectAi, setConnectAi] = createSignal(false);
  const [connectGithub, setConnectGithub] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  const [failure, setFailure] = createSignal("");
  const team = () => props.plan === "team" || props.plan === "business" || props.plan === "enterprise";

  async function checkWorkspaces() {
    setFailure("");
    setStep("checking");
    const list = await organizationWorkspaces(props.api).catch(() => null);
    if (lifetime.signal.aborted) return;
    // Sin lista (la máquina todavía no existe, o la ruta no responde) se ofrece crearlo: `POST` es idempotente.
    setStep(list?.some(item => !item.org || item.org === props.organizationId) ? "done" : "workspace");
  }
  onMount(() => { if (!props.needsName) void checkWorkspaces(); });

  async function saveName() {
    const name = orgNameOf(orgName());
    if (busy() || !validOrgName(name)) return;
    setBusy(true); setFailure("");
    try {
      if (await nameOrganization(props.api, props.organizationId, name)) props.onNamed?.(name);
      if (!lifetime.signal.aborted) void checkWorkspaces();
    } catch { if (!lifetime.signal.aborted) setFailure("web.plan_welcome.name_failed"); }
    finally { if (!lifetime.signal.aborted) setBusy(false); }
  }

  async function create() {
    const name = workspaceName().normalize("NFC").trim();
    if (busy() || !validName(name)) return;
    setBusy(true); setFailure(""); setStep("creating");
    try {
      await createFirstWorkspace(props.api, props.organizationId, name);
      if (!lifetime.signal.aborted) setStep("done");
    } catch (error) {
      if (lifetime.signal.aborted) return;
      // `EdgeRefusal.detail` es el `code` del problem+json.
      const code = (error as { detail?: unknown; code?: unknown } | null)?.detail ?? (error as { code?: unknown } | null)?.code;
      if (workspaceCreationNotYet(error)) { setFailure("web.plan_welcome.workspace_soon"); setStep("github"); return; }
      setFailure(code === "workspace_limit" ? "web.plan_welcome.workspace_limit" : code === "admin_required" ? "web.plan_welcome.workspace_admin" : "web.plan_welcome.workspace_failed");
      setStep("github");
    } finally { if (!lifetime.signal.aborted) setBusy(false); }
  }

  const appHref = (settings?: string) => {
    if (props.desk && !settings) return "terminus-notice://open";
    const url = new URL(props.app, location.origin);
    if (settings) url.searchParams.set("settings", settings);
    return url.href;
  };

  const later = (next: () => void) => <Button variant="ghost" class={SECONDARY} disabled={busy()} onClick={next}>{t("web.plan_welcome.later")}</Button>;

  return <div class="mx-auto grid w-full max-w-xl gap-8" data-plan-welcome={step()}>
    <header class="grid gap-3">
      <Eyebrow>{t("web.plan_welcome.eyebrow")}</Eyebrow>
      <h1 class="m-0 text-[clamp(28px,3.6vw,40px)] leading-[1.08] font-semibold tracking-[-0.035em] text-neutral-950">
        {t(team() ? "web.plan_welcome.title_team" : "web.plan_welcome.title_pro")}
      </h1>
      <p class="m-0 text-lead leading-[1.55] text-neutral-700">{t("web.plan_welcome.lead")}</p>
      <div class="flex items-start gap-2.5 rounded-xl border border-border bg-surface px-4 py-3 text-ui text-neutral-700" role="status" data-plan-welcome-machine={props.machine}>
        <Show when={props.machine === "ready"} fallback={<Spinner size={16} class="mt-0.5 shrink-0" speed={props.machine === "slow" ? "slow" : undefined} />}>
          <Check size={16} class="mt-0.5 shrink-0 text-success-strong" aria-hidden="true" />
        </Show>
        <span>{t(`web.plan_welcome.machine_${props.machine}`)}</span>
      </div>
    </header>

    <Switch>
      <Match when={step() === "name"}>
        <BillingCard title={t("web.plan_welcome.name_title")}>
          <form class="grid gap-4" onSubmit={event => { event.preventDefault(); void saveName(); }}>
            <p class="m-0 text-body text-neutral-700">{t("web.plan_welcome.name_lead")}</p>
            <label class="grid gap-1.5">
              <span class="text-ui font-semibold">{t("web.billing_v2.org_name")}</span>
              <Input value={orgName()} maxLength={NAME_MAX} autocomplete="organization" disabled={busy()} onInput={event => setOrgName(event.currentTarget.value)} data-plan-welcome-org-name="" />
            </label>
            <Show when={failure()}><p role={failure().endsWith("_soon") ? "status" : "alert"} class={failure().endsWith("_soon") ? "m-0 text-ui text-neutral-700" : "m-0 text-ui text-error-strong"}>{t(failure())}</p></Show>
            <div class="flex flex-wrap gap-2">
              <Button type="submit" class={INK} disabled={busy() || !validOrgName(orgName())}>{t("web.plan_welcome.continue")}</Button>
              {later(() => { setFailure(""); void checkWorkspaces(); })}
            </div>
          </form>
        </BillingCard>
      </Match>
      <Match when={step() === "checking"}>
        <div class="flex items-center gap-2.5 text-ui text-neutral-700" role="status"><Spinner size={16} /><span>{t("web.plan_welcome.checking")}</span></div>
      </Match>
      <Match when={step() === "workspace"}>
        <BillingCard title={t("web.plan_welcome.workspace_title")} aside={<span class="text-ui text-neutral-500">{t("web.plan_welcome.step", { n: 1, total: 3 })}</span>}>
          <form class="grid gap-4" onSubmit={event => { event.preventDefault(); if (validName(workspaceName())) setStep("ai"); }}>
            <p class="m-0 text-body text-neutral-700">{t("web.plan_welcome.workspace_lead")}</p>
            <label class="grid gap-1.5">
              <span class="text-ui font-semibold">{t("onboarding.workspace.name")}</span>
              <Input value={workspaceName()} maxLength={NAME_MAX} onInput={event => setWorkspaceName(event.currentTarget.value)} data-plan-welcome-workspace-name="" />
            </label>
            <div class="flex flex-wrap gap-2"><Button type="submit" class={INK} disabled={!validName(workspaceName())}>{t("web.plan_welcome.continue")}</Button></div>
          </form>
        </BillingCard>
      </Match>
      <Match when={step() === "ai"}>
        <BillingCard title={t("web.plan_welcome.ai_title")} aside={<span class="text-ui text-neutral-500">{t("web.plan_welcome.step", { n: 2, total: 3 })}</span>}>
          <p class="m-0 text-body text-neutral-700">{t("web.plan_welcome.ai_lead")}</p>
          <div class="flex flex-wrap gap-2">
            <Button class={INK} onClick={() => { setConnectAi(true); setStep("github"); }} data-plan-welcome-ai="connect">{t("web.plan_welcome.ai_connect")}</Button>
            {later(() => { setConnectAi(false); setStep("github"); })}
          </div>
        </BillingCard>
      </Match>
      <Match when={step() === "github"}>
        <BillingCard title={t("web.plan_welcome.github_title")} aside={<span class="text-ui text-neutral-500">{t("web.plan_welcome.step", { n: 3, total: 3 })}</span>}>
          <p class="m-0 text-body text-neutral-700">{t("web.plan_welcome.github_lead")}</p>
          <Show when={failure()}>
            <p role={failure().endsWith("_soon") ? "status" : "alert"} class={failure().endsWith("_soon") ? "m-0 text-ui text-neutral-700" : "m-0 text-ui text-error-strong"}>{t(failure())}</p>
            {/* Sin poder crearlo aquí (p. ej. el borde aún no lo permite desde la web), la persona sigue en la app. */}
            <div class="flex"><Button as="a" variant="secondary" class={SECONDARY} href={appHref()} onClick={() => props.onLeave?.()} data-plan-welcome-open="">{t("web.plan_welcome.open_app")}</Button></div>
          </Show>
          <div class="flex flex-wrap gap-2">
            <Button class={INK} disabled={busy()} onClick={() => { setConnectGithub(true); void create(); }} data-plan-welcome-github="connect">{t("web.plan_welcome.github_connect")}</Button>
            {later(() => { setConnectGithub(false); void create(); })}
          </div>
        </BillingCard>
      </Match>
      <Match when={step() === "creating"}>
        <BillingCard title={t("web.plan_welcome.creating_title")}>
          <div class="flex items-center gap-2.5 text-body text-neutral-700" role="status"><Spinner size={18} /><span>{t("web.plan_welcome.creating", { name: workspaceName().trim() })}</span></div>
        </BillingCard>
      </Match>
      <Match when={step() === "done"}>
        <BillingCard title={t("web.plan_welcome.done_title")}>
          <p class="m-0 text-body text-neutral-700">{t("web.plan_welcome.done_lead")}</p>
          <div class="flex flex-wrap gap-2">
            <Button as="a" class={INK} href={appHref()} onClick={() => props.onLeave?.()} data-plan-welcome-open="">{t("web.plan_welcome.look_around")}</Button>
            <Show when={connectAi()}><Button as="a" variant="secondary" class={SECONDARY} href={appHref("proveedores-ia")} onClick={() => props.onLeave?.()}>{t("web.plan_welcome.ai_connect")}</Button></Show>
            <Show when={connectGithub()}><Button as="a" variant="secondary" class={SECONDARY} href={appHref("fuentes")} onClick={() => props.onLeave?.()}>{t("web.plan_welcome.github_connect")}</Button></Show>
          </div>
          <Show when={props.desk}><p class="m-0 text-ui text-neutral-500">{t("web.billing_v2.desk_fallback")}</p></Show>
        </BillingCard>
      </Match>
    </Switch>
  </div>;
}
