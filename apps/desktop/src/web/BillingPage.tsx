import "../../../../packages/ui/src/locales/onboardingPhrases";
import "../../../../packages/ui/src/locales/settingsPhrases";
import { loadAppPhrases } from "../../../../packages/ui/src/locales/catalogs";
import { createEffect, createResource, createSignal, onCleanup, Show, untrack } from "solid-js";
import { render } from "solid-js/web";
import PlanWelcome from "../../../../packages/features/onboarding/src/screens/PlanWelcome";
import { platformFetch } from "../../../../packages/platform-client/src/client.ts";
import { announcesOrganizations, isOrganizationSelectionRequired } from "../../../../packages/platform-client/src/organizations.ts";
import { planOnboarding } from "../../../../packages/platform-client/src/plan-onboarding.ts";
import { agreementLookup, billingV2 } from "../../../../packages/platform-client/src/treasury";
import { BillingLoading, BillingNotice } from "../../../../packages/session/src/BillingPageView";
import PaymentLinkCheckout from "../../../../packages/session/src/PaymentLinkCheckout";
import EnterpriseCode from "../../../../packages/session/src/EnterpriseCode";
import { rememberAgreement, rememberedAgreement } from "../../../../packages/session/src/agreement-code";
import CreateWorkspacePlan from "../../../../packages/session/src/CreateWorkspacePlan";
import { billingScope } from "../../../../packages/session/src/billing-scope";
import { readLastLoginOrg, readLastWorkspace, WEB_LAST_WORKSPACE_KEY } from "../../../../packages/session/src/last-workspace";
import { organizationNamingPending, settleOrganizationNaming } from "../../../../packages/session/src/organization-naming";
import { organizationSession } from "../../../../packages/session/src/organization-session";
import { isPaymentLinkId } from "../../../../packages/session/src/payment-link";
import { PlatformSessionError, platformSession, platformTransport } from "../../../../packages/session/src/platform-session";
import type { WebSessionDeployment } from "../../../../packages/session/src/session-config";
import { aplicarLengua, t } from "../lib/i18n";
import { seguirElTema } from "../lib/theme";
import { SessionLoading } from "./auth/SessionLoading";
import { signInError, WorkosAuthPage } from "./auth/workos";
import BillingPlan from "./BillingPlan";
import { accountsBefore, billingHref, payingScope, planWelcomeHref, rememberBillingLogin, rememberOtherAccount, setBillingScope, settleOtherAccount, settlePayingScope } from "./billing-route";
import { BILLING_RETURN_KEY, checkoutReturn, returningCheckout } from "./billing-v2-return";
import CheckoutReturn from "./CheckoutReturn";
import { isOrganizationAuthRequired } from "./organization-context";
import "./phrases";

const RETRY_FIRST_MS = 2_000;
const RETRY_CEILING_MS = 30_000;

/** Regla 10: un 404/501/503 (o la red) se reintenta solo; un 4xx definitivo espera al botón. */
function transient(error: unknown) {
  if (error instanceof PlatformSessionError) return error.status === 404 || error.status === 501 || error.status === 503;
  return error instanceof TypeError && (error as { code?: unknown }).code !== "ERR_INVALID_ARG_TYPE";
}

export function startBilling(options: WebSessionDeployment, root: HTMLElement) {
  seguirElTema();
  // Pinta frases de ajustes y del alta (`locale-app-<código>`): monta cuando están dentro.
  void loadAppPhrases().then(() => {
    // El marco de carga de la app (`web.html`) no es de esta página: se quita antes de montar.
    root.replaceChildren();
    aplicarLengua();
    const dispose = render(() => <BillingPage options={options} />, root);
    window.addEventListener("pagehide", event => { if (!event.persisted) dispose(); });
  });
}

function BillingPage(props: { options: WebSessionDeployment }) {
  const options = untrack(() => props.options);
  const home = new URL(import.meta.env.BASE_URL, location.origin).href;
  // `?agreement=1`: canjear un código de Enterprise. Crea su propia empresa: ni un pago a medias ni una organización elegida cuentan.
  const agreement = new URLSearchParams(location.search).has("agreement");
  const returning = !agreement && (!!checkoutReturn(location.href).id || !!sessionStorage.getItem(BILLING_RETURN_KEY));
  const query = new URLSearchParams(location.search);
  const plan = query.get("plan") ?? "";
  const initialPlan = plan || undefined;
  const initialPromotion = query.get("promo") ?? undefined;
  // `?variant=business` preselecciona ese tipo dentro de Team (solo un identificador de variante bien formado).
  const variantParam = query.get("variant") ?? "";
  const initialVariant = /^[a-z][a-z0-9_]{0,31}$/.test(variantParam) ? variantParam : undefined;
  // La cuenta y la organización pedidas mandan: si ninguna cuenta del navegador las tiene, se pide entrar con la correcta
  // y nunca se enseña ni se cobra otra (`billingScope`).
  const requestedOrg = agreement ? undefined : query.get("org") || undefined;
  const [attemptedRequested, setAttemptedRequested] = createSignal<string>();
  const [orgError, setOrgError] = createSignal(false);
  const returnError = signInError(location.search);
  const [expired, setExpired] = createSignal(false);
  const [otherAccount, setOtherAccount] = createSignal(false);
  const [authOrg, setAuthOrg] = createSignal<string>();
  const [attemptedDefault, setAttemptedDefault] = createSignal<string>();
  const fromDesk = query.get("return") === "desk";
  // `?create=1`: «Crear workspace» del «+» del riel (web, `/m` y Desk) lleva aquí a elegir Pro o Team.
  const creating = query.get("create") === "1";
  // `?org=…&welcome=name|workspace` (F7): retomar desde `/` el alta pagada de esa organización, sin el retorno de Stripe.
  const welcomeStep = query.get("welcome");
  const resuming = !creating && !!requestedOrg && (welcomeStep === "name" || welcomeStep === "workspace");
  // `?payment_link=plnk_…`: el link que mandó Danil. Trae su organización y su plan: aquí no se elige ninguno.
  const paymentLink = query.get("payment_link");
  const code = agreement ? rememberedAgreement() : null;
  const invited = paymentLink !== null || agreement;
  const lifetime = new AbortController();
  const request: typeof fetch = (input, init) => platformFetch(input, {
    ...init,
    signal: init?.signal ? AbortSignal.any([init.signal, lifetime.signal]) : lifetime.signal,
  });
  const returned = agreement ? null : returningCheckout(location.href);
  const before = accountsBefore();
  const scope = billingScope(options, request, {
    org: requestedOrg, account: query.get("account") || undefined, paying: agreement ? null : payingScope(), returning, before,
    remembered: readLastWorkspace(undefined, WEB_LAST_WORKSPACE_KEY),
    probe: returned ? { path: `billing/checkout-sessions/${returned}`, every: true }
      : paymentLink && isPaymentLinkId(paymentLink) ? { path: `billing/payment-links/${paymentLink}`, every: false }
      : code ? { ...agreementLookup(code), every: false } : undefined,
  });
  setBillingScope(scope.current);
  if (!returning) void scope.ready().then(() => { settlePayingScope(scope.current()); settleOtherAccount(scope.current(), before); }, () => {});
  onCleanup(() => setBillingScope(null));
  const raw = platformTransport(options, scope.request);
  const api = platformSession(options, scope.request);
  async function authorized<T>(call: () => Promise<T>): Promise<T> {
    try { return await call(); }
    catch (error) {
      if (error instanceof PlatformSessionError && error.status === 401) {
        setOtherAccount(error.code === "other_account");
        if (error.code === "organization_auth_required") setAuthOrg(scope.authOrg() ?? undefined);
        setExpired(true);
      }
      throw error;
    }
  }
  // Con otra cuenta en la cookie se entra añadiendo: un login completo la sacaría.
  const signInUrl = () => otherAccount() || strayed()
    ? api.loginUrl(home, undefined, "select_account", "add")
    : api.loginUrl(home, authOrg(), undefined, scope.several() ? "add" : undefined);
  const transport = {
    call: (path: string, init?: RequestInit) => authorized(() => raw.call(path, init)),
    mutation: (path: string, init?: RequestInit) => authorized(async () => {
      try { return await raw.mutation(path, init); }
      catch (error) {
        if (path === "identity/organizations/select" && isOrganizationAuthRequired(error)) {
          setAuthOrg(JSON.parse(String(init?.body)).organization_id);
        }
        throw error;
      }
    }),
  };
  // Las lecturas del selector: un fallo (salvo el 401, que pide entrar) se muestra con su reintento.
  const orgTransport = {
    ...transport,
    call: async (path: string, init?: RequestInit) => {
      try {
        const response = await transport.call(path, init);
        if (path === "capabilities" && !announcesOrganizations(await response.clone().json().catch(() => null))) setOrgError(true);
        return response;
      } catch (error) {
        if (!lifetime.signal.aborted && !(error instanceof PlatformSessionError && error.status === 401)) setOrgError(true);
        throw error;
      }
    },
  };
  const session = organizationSession(orgTransport, lifetime.signal, () => {});
  const selection = session.selection;
  const [state, setState] = createSignal(selection.state());
  const unsubscribe = selection.subscribe(() => setState(selection.state()));
  onCleanup(() => { lifetime.abort(); unsubscribe(); selection.stop(); });
  const [profile, { refetch }] = createResource(async () => {
    try { return await authorized(() => api.me()); }
    catch (error) {
      if (isOrganizationSelectionRequired(error) || (error instanceof PlatformSessionError && error.code === "workspace_selection_required")) return null;
      throw error;
    }
  });
  let profileAttempt = 0;
  let profileTimer: ReturnType<typeof setTimeout> | undefined;
  const cancelProfileRetry = () => { clearTimeout(profileTimer); profileTimer = undefined; };
  onCleanup(cancelProfileRetry);
  createEffect(() => {
    if (profile.loading) return;
    const error = profile.error;
    if (!error) { profileAttempt = 0; cancelProfileRetry(); return; }
    if (expired() || lifetime.signal.aborted || !transient(error)) return;
    cancelProfileRetry();
    const wait = Math.min(RETRY_CEILING_MS, RETRY_FIRST_MS * 2 ** profileAttempt++);
    profileTimer = setTimeout(() => { profileTimer = undefined; if (!lifetime.signal.aborted) void refetch(); }, wait);
    (profileTimer as unknown as { unref?: () => void }).unref?.();
  });
  function retryProfile() { cancelProfileRetry(); void refetch(); }
  createEffect(() => {
    if (!invited && !profile.loading && !profile.error && !expired()) session.load();
  });
  const ready = () => { const current = state(); return current.kind === "ready" ? current : undefined; };
  const active = () => {
    const current = ready();
    return current?.items.find(org => org.id === current.active);
  };
  const personApi = billingV2(transport, null);
  /** Leer y cobrar de una organización va siempre con su contexto: es la que se está viendo. */
  const organizationApi = (id: string) => billingV2(scope.of(transport, id), id);
  const welcomeApi = planOnboarding(transport);
  const identifiedProfile = () => profile.error ? null : profile();
  // P2-3: personal solo por el tipo explícito (lista o perfil). El plan no lo dice: una Pro puede ser personal o no.
  const isPersonal = (org: { id: string; type?: string }) =>
    org.type === "personal" || identifiedProfile()?.organizations.find(item => item.id === org.id)?.type === "personal";
  const personal = () => ready()?.items.find(isPersonal);
  // P0-2: sin `?org=`, la organización con la que se trabajaba (último workspace abierto, luego último login) va
  // antes que la personal; abrir `/billing` desde una Team no debe pasar la sesión a la personal Free.
  const remembered = [readLastWorkspace(undefined, WEB_LAST_WORKSPACE_KEY)?.org, readLastLoginOrg()];
  const preferred = () => {
    const items = ready()?.items ?? [];
    return remembered.map(id => items.find(org => org.id === id)).find(Boolean) ?? personal();
  };
  // Regla 10: `name_state` es opcional; mientras identity no lo publique, solo el checkout de esta computadora lo sabe.
  const provisionalName = (id: string) => identifiedProfile()?.organizations.find(item => item.id === id)?.name_state === "provisional";
  createEffect(() => { if (ready()) setOrgError(false); });
  // `?org=` (lo abre Desk con `deskBillingUrl`) manda sobre la organización personal.
  const requested = () => requestedOrg && ready()?.items.some(org => org.id === requestedOrg) ? requestedOrg : undefined;
  /** La lista llegó y la organización pedida no está o no quedó elegida: no hay plan que enseñar con esta cuenta. */
  const strayed = () => {
    const current = ready();
    if (!requestedOrg || returning || creating || invited || !current || current.busy || current.error || current.active === requestedOrg) return false;
    return !requested() || attemptedRequested() === requestedOrg;
  };
  const resumeTarget = () => resuming && !!requested();
  const resumed = () => resumeTarget() && active()?.id === requestedOrg ? active() : undefined;
  createEffect(() => {
    const current = ready();
    const id = requested();
    if (!current || current.busy || !id || attemptedRequested() === id) return;
    setAttemptedRequested(id);
    if (current.active === id) return;
    void selection.choose(id);
  });
  function retryOrganizations() {
    setOrgError(false);
    selection.stop();
    void selection.load();
  }
  createEffect(() => {
    const current = ready();
    const id = preferred()?.id;
    // Al volver de Stripe o al retomar un alta, la organización es la pagada: elegir otra le quitaría la sesión.
    if (returning || resuming || invited || !current || current.busy || current.active || requested() || !id || attemptedDefault() === id) return;
    setAttemptedDefault(id);
    void selection.choose(id);
  });
  // Mientras se elige la organización (pedida o recordada) aún no hay plan que enseñar: se espera, no se supone.
  const choosing = () => {
    const current = ready();
    // Con una organización pedida no se enseña el plan de ninguna otra mientras se abre la suya.
    if (current && requestedOrg && !returning && !resuming && current.active !== requestedOrg) return true;
    if (!current || current.active || returning || resuming) return false;
    const id = requested() ?? preferred()?.id;
    return !!id && (requested() ? attemptedRequested() : attemptedDefault()) !== id;
  };
  async function select(id: string) {
    if (ready()?.active !== id) await selection.choose(id);
    if (ready()?.active !== id) throw new Error("billing_selection_pending");
    // `choose` ya agrega la organización elegida a la lista; releer queda solo de respaldo.
    if (!active()) await selection.load();
  }
  const addAccount = { href: api.loginUrl(home, undefined, "select_account", "add"), onLogin: () => rememberOtherAccount(scope.accounts().map(item => item.id)) };
  /** La empresa recién aceptada: la lista se lee hasta ahora, y elegirla falla mientras su alta no termina. */
  async function openCompany(id: string) {
    if (!ready()) await selection.load();
    await select(id);
    // Desde aquí manda la empresa: recargar sigue en su bienvenida y el código ya no hace falta.
    history.replaceState(history.state, "", planWelcomeHref(id, "workspace"));
    rememberAgreement(null);
  }
  function useCode(next: string | null) {
    rememberAgreement(next);
    // Otro código puede tocarle a otra cuenta: la que estaba fijada no lo decide.
    const url = new URL(location.href);
    url.searchParams.delete("account");
    history.replaceState(history.state, "", url.href);
    location.reload();
  }
  function useAccount(id: string) {
    const url = new URL(location.href);
    url.searchParams.set("account", id);
    location.assign(url.href);
  }
  return <Show when={!(expired() || authOrg() || returnError || strayed())} fallback={
    <WorkosAuthPage loginUrl={signInUrl()} error={returnError || (otherAccount() || strayed() ? "other_account" : "")} onLogin={rememberBillingLogin} note={agreement ? t("web.agreement.signin_note") : undefined} />
  }>
    <Show when={!profile.loading} fallback={<SessionLoading minimal />}>
      <main class="h-full overflow-y-auto bg-bg font-sans text-neutral-950 antialiased">
        <div class="mx-auto grid w-[min(1180px,calc(100%-32px))] gap-8 pt-6 pb-16 sm:w-[min(1180px,calc(100%-48px))] sm:pt-10">
          <nav class="flex min-w-0 items-center justify-between gap-3">
            <a href={home} class="inline-flex min-h-9 items-center gap-2 text-body font-semibold tracking-[-0.01em] text-neutral-950 no-underline">Danil</a>
            <Show when={active()?.name}>{name => <span class="min-w-0 truncate rounded-full border border-border-strong px-3 py-1 text-ui text-neutral-700">{name()}{(email => email ? ` · ${email}` : "")(scope.email())}</span>}</Show>
          </nav>
          <Show when={!profile.error} fallback={<BillingNotice urgent message={t("web.billing_v2.error")} onRetry={retryProfile} />}>
            <Show when={!invited} fallback={<section class="mx-auto grid w-full max-w-xl gap-4 sm:my-10">
              <Show when={!agreement} fallback={<EnterpriseCode api={personApi} code={code} onCode={useCode} signIn={addAccount}
                accounts={scope.accounts()} account={scope.current()?.account ?? undefined} onAccount={useAccount} open={openCompany}
                welcome={id => <PlanWelcome organizationId={id} accountId={identifiedProfile()?.id} plan="enterprise" needsName={false} api={welcomeApi} app={home} desk={fromDesk} />} />}>
                <PaymentLinkCheckout api={personApi} id={paymentLink ?? ""} app={home} signIn={addAccount}
                  organizationName={id => identifiedProfile()?.organizations.find(item => item.id === id)?.name} />
              </Show>
            </section>}>
            <Show when={ready()} fallback={<Show when={orgError()} fallback={<BillingLoading />}>
              <BillingNotice urgent message={t("web.billing_v2.error")} onRetry={retryOrganizations} />
            </Show>}>{current =>
              <Show when={!returning} fallback={<section class="mx-auto grid w-full max-w-xl gap-4 sm:my-10">
                <CheckoutReturn api={personApi} onActive={select} plan={id => organizationApi(id).organization()}
                  confirmation={{ app: home, billing: billingHref(), desk: fromDesk }}
                  welcome={info => {
                    // Regla 5: una organización Team nueva se compró con nombre provisional; se pregunta ahora.
                    const naming = organizationNamingPending(info().checkoutId) || provisionalName(info().organizationId);
                    return <PlanWelcome organizationId={info().organizationId} accountId={identifiedProfile()?.id} plan={info().plan ?? (naming ? "team" : undefined)}
                      needsName={naming} api={welcomeApi} app={home} desk={fromDesk}
                      onNamed={name => { settleOrganizationNaming(info().checkoutId); selection.rename(info().organizationId, name); }}
                      onLeave={() => { settleOrganizationNaming(info().checkoutId); sessionStorage.removeItem(BILLING_RETURN_KEY); }} />;
                  }} />
              </section>}>
              <Show when={current().error && !current().busy}><BillingNotice urgent message={t("web.billing_v2.error")} onRetry={() => { setAttemptedDefault(undefined); setAttemptedRequested(undefined); void selection.load(); }} /></Show>
              <Show when={current().busy && !creating && !resumeTarget()}><BillingLoading /></Show>
              <Show when={resumeTarget()}>
                <section class="mx-auto grid w-full max-w-xl gap-4 sm:my-10">
                  {/* Por id: renombrar la organización en la selección no debe reiniciar la bienvenida. */}
                  <Show when={resumed()?.id} keyed fallback={<Show when={!current().error}><BillingLoading /></Show>}>{id =>
                    <PlanWelcome organizationId={id} accountId={identifiedProfile()?.id} plan={resumed()?.plan} needsName={welcomeStep === "name" || provisionalName(id)}
                      api={welcomeApi} app={home} desk={fromDesk} onNamed={name => selection.rename(id, name)} />
                  }</Show>
                </section>
              </Show>
              <Show when={!current().busy && !current().error && !creating && current().active && !active()}><BillingNotice urgent message={t("web.billing_v2.error")} onRetry={retryOrganizations} /></Show>
              {/* No depende de `busy`: Pro elige la organización personal justo antes de pagar y la vista no se desmonta. */}
              <Show when={creating}>
                <Show when={personal()?.id} keyed fallback={<CreateWorkspacePlan api={personApi} context={identifiedProfile()?.id ?? "unselected"} initialPromotion={initialPromotion} initialChoice={plan === "team" || plan === "business" ? "team" : undefined} />}>{id =>
                  <CreateWorkspacePlan api={organizationApi(id)} context={`${identifiedProfile()?.id ?? "unselected"}:${id}`} personalPlan={personal()?.plan} selectPersonal={() => select(id)} initialPromotion={initialPromotion} initialChoice={plan === "team" || plan === "business" ? "team" : plan === "pro" ? "pro" : undefined} />
                }</Show>
              </Show>
              <Show when={!current().busy && !current().error && !creating && !resumeTarget() && choosing()}><BillingLoading /></Show>
              {/* P0-2: sin organización activa no hay plan confirmado; se lee el de la sesión y, si no llega, no se supone Free. */}
              <Show when={!current().busy && !current().error && !creating && !resumeTarget() && !choosing() && (!current().active || active())}><Show when={active()} keyed fallback={
                <BillingPlan api={personApi} personal role={() => ""} context={identifiedProfile()?.id ?? "unselected"} initialPlan={initialPlan} initialVariant={initialVariant} initialPromotion={initialPromotion} />
              }>{org =>
                <BillingPlan api={organizationApi(org.id)} personal={isPersonal(org)} fallbackPlan={org.plan} role={() => org.role ?? ""} context={`${identifiedProfile()?.id ?? "unselected"}:${org.id}`} initialPlan={initialPlan} initialVariant={initialVariant} initialPromotion={initialPromotion} />
              }</Show></Show>
            </Show>}</Show>
            </Show>
          </Show>
        </div>
      </main>
    </Show>
  </Show>;
}
