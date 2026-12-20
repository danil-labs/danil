import CircleAlert from "lucide-solid/icons/circle-alert";
import type { MaquinasDeAjustes } from "../model/machines-port";
import type { SesionesDeAjustes } from "../model/sessions-port";
import { For, Match, Show, Suspense, Switch, createMemo, createSignal, onCleanup, onMount, type JSX } from "solid-js";
import { capabilities, isNoMachines } from "../../../../host/src/platform.ts";
import { statusFromFailure } from "../../../../ui/src/Failure";
import { StatusNote } from "../../../../ui/src/StatusNote";
import { Skeleton } from "../../../../ui/src/Skeleton";
import { MarcaGitHost } from "../../../../ui/src/icons";
import { t } from "../../../../ui/src/lib/i18n";
import { prosa } from "../../../../ui/src/lib/prose";
import { Badge } from "../../../../ui/src/Badge";
import { Button } from "../../../../ui/src/Button";
import { Callout } from "../../../../ui/src/Callout";
import { SettingsBlock, SettingsPanel, SettingsRow, SettingsSection } from "../../../../ui/src/SettingsLayout";
import { ExternalLink } from "../../../../ui/src/ExternalLink";
import { createProveedores } from "./ProvidersState";
import { GithubStateBadge } from "./GithubStateBadge";
import { createAccionesDeProveedores } from "./ProvidersActions";
import { createFilaDeProveedor } from "./ProvidersRow";
import { createConexionDeProveedor } from "./ProvidersConnected";
import { createFormularioDeProveedor } from "./ProvidersForm";
import { GithubAccount, LocalKeysBanner, CredentialsInUse } from "./ProvidersModel";
import { MachineOfflineBanner } from "./MachineOfflineBanner";
import { MachineRequiredNotice } from "./MachineRequiredNotice";
import { hasZoteroCredential } from "../model/connectors";
import { credentialsView, reloadCredentials } from "../queries/credentials-store";

/** Lo que la cuenta tiene guardado en este workspace; `null` mientras no se sabe. */
const listing = () => {
  const v = credentialsView();
  return v.kind === "ready" ? v.listing : null;
};

/**
 * `solo` limita el catálogo a uno o varios proveedores. Configuración los
 * compone por sección sin volver a hacer de cada uno un destino del riel.
 */
export type ProvidersProps = {
  workspace?: string | null;
  context?: string | null;
  sesiones?: SesionesDeAjustes;
  solo?: string | string[];
  integraciones?: (p: { solo: string[]; onCambio: () => void }) => JSX.Element;
  maquinas: MaquinasDeAjustes;
};

export default function Providers(props: ProvidersProps) {
  const [generation, setGeneration] = createSignal(1);
  onMount(() => {
    const changed = () => setGeneration((n) => n + 1);
    window.addEventListener("harness:workspace", changed);
    onCleanup(() => window.removeEventListener("harness:workspace", changed));
  });
  return (
    <Show when={generation()} keyed>
      {(_generation) => (
        <WorkspaceProviders
          workspace={props.workspace}
          context={props.context}
          sesiones={props.sesiones}
          solo={props.solo}
          integraciones={props.integraciones}
          maquinas={props.maquinas}
        />
      )}
    </Show>
  );
}

function WorkspaceProviders(props: ProvidersProps) {
  const proveedores = createProveedores(() => props.workspace, () => props.maquinas);
  const { cargando, fallo, lista, githubAccount, scopeId, setGithubAccount, cancelarAcceso, montajes, actualizarAcceso, cliFailure, installingCli, installCli } = proveedores;
  const accionesDeProveedores = createAccionesDeProveedores(props, proveedores);
  const { visibles } = accionesDeProveedores;
  const githubOrgContext = createMemo(() => {
    const groups = props.sesiones?.sessionRailState()?.groups() ?? [];
    const ws = scopeId() ?? props.workspace ?? null;
    const ctx = props.context ?? null;
    const resolved = props.sesiones?.resolvePlatformContext?.(ws, ctx);
    const activeGroup =
      (ctx ? groups.find((g) => g.context_id === ctx) : undefined) ??
      (resolved?.contextId ? groups.find((g) => g.context_id === resolved.contextId) : undefined) ??
      (ws ? groups.find((g) => g.available?.some((w) => w.id === ws)) : undefined) ??
      (groups.length === 1 ? groups[0] : undefined);
    const organizationId = activeGroup?.org ?? resolved?.orgId ?? null;
    const catalogOrgs = capabilities().webRailCatalog?.organizations?.() ?? [];
    const catalogOrg = organizationId ? catalogOrgs.find((o) => o.org === organizationId) : undefined;
    const organizationName = activeGroup?.org_name?.trim() || catalogOrg?.org_name?.trim() || null;
    const personId =
      activeGroup?.person?.trim() ||
      activeGroup?.sub?.trim() ||
      (!capabilities().nativeWindow ? capabilities().webAccounts?.current?.user_id?.trim() : null) ||
      null;
    return { personId, organizationId, organizationName, workspaceId: resolved?.workspaceId ?? null, contextId: activeGroup?.context_id ?? resolved?.contextId ?? ctx };
  });
  onMount(() => void reloadCredentials(false));
  return (
    <Show when={!cargando()} fallback={<Skeleton filas={3} live />}>
      <Show when={!fallo()} fallback={<StatusNote status={statusFromFailure(fallo()!)} />}>
        <SettingsPanel>
          <MachineOfflineBanner maquinas={props.maquinas} hasCachedData={(lista()?.length ?? 0) > 1} />
          <For each={visibles()}>
            {(p) => {
              const fila = createFilaDeProveedor(p, proveedores);
              const { estado, falla, mostrarAreas } = fila;
              const { Conectado } = createConexionDeProveedor(p, proveedores, fila);
              const { Formulario, Areas } = createFormularioDeProveedor(p, proveedores, accionesDeProveedores, fila);
              return (
                <SettingsSection
                  description={p.id === "github" ? t("providers.github.section_desc") : undefined}
                  title={
                    <span class="inline-flex items-center gap-2">
                      <MarcaGitHost id={p.id} size={16} />
                      {p.name}
                    </span>
                  }
                  aside={
                    <Switch
                      fallback={
                        <Badge>{t("settings.providers.state.off")}</Badge>
                      }
                    >
                      {/* GitHub con la cuenta: la cabecera dice el estado; la acción va en el cuerpo. */}
                      <Match when={p.id === "github" && (githubAccount().mode === "account" || githubAccount().license)}>
                        <GithubStateBadge state={githubAccount()} />
                      </Match>
                      <Match when={p.id === "github"}>{null}</Match>
                      <Match when={estado() === "comprobando"}>
                        <Badge>{t("settings.providers.state.checking")}</Badge>
                      </Match>
                      {/* Antes que `conectado`: la conexión está guardada, pero
                          nadie ha podido confirmar hoy que siga valiendo. */}
                      <Match when={p.connected && p.unverified}>
                        <Badge tone="warning">
                          {t("settings.providers.state.unverified")}
                        </Badge>
                      </Match>
                      <Match when={p.connected}>
                        <Badge tone="success">{t("settings.providers.state.on")}</Badge>
                      </Match>
                    </Switch>
                  }
                >
                  <Show when={p.id === "github" ? scopeId() : null}>
                    {(id) => (
                      <Suspense fallback={null}>
                        <GithubAccount
                          scope={id()}
                          personId={githubOrgContext().personId}
                          organizationId={githubOrgContext().organizationId}
                          organizationName={githubOrgContext().organizationName}
                          workspaceId={githubOrgContext().workspaceId}
                          contextId={githubOrgContext().contextId}
                          onState={setGithubAccount}
                        />
                      </Suspense>
                    )}
                  </Show>
                  <Show when={p.id !== "github" && !isNoMachines()}>
                    <Switch>
                      <Conectado />

                      {/* Sin código que teclear: aquí la persona no copia nada,
                          elige repositorios en una página que ya está abierta. Lo
                          que la pantalla aporta es que la espera se ve y se puede
                          cortar. */}
                      <Match when={montajes()[p.id]}>
                        {(url) => (
                          <SettingsRow
                            label={t("settings.providers.setup_waiting", { name: p.name })}
                            description={
                              <ExternalLink url={url()}>
                                {t("settings.providers.open", { name: p.name })}
                              </ExternalLink>
                            }
                          >
                            <Button size="compact" disabled={estado() !== null} onClick={() => void actualizarAcceso(p.id)}>
                              {t("settings.providers.refresh_access")}
                            </Button>
                            <Button
                              variant="outline"
                              size="compact"
                              onClick={() => cancelarAcceso(p.id)}
                            >
                              {t("settings.providers.cancel")}
                            </Button>
                          </SettingsRow>
                        )}
                      </Match>

                      <Formulario />
                    </Switch>

                    <Show when={falla()}>
                      {(f) => (
                        <SettingsBlock>
                          <StatusNote status={statusFromFailure(f())} />
                        </SettingsBlock>
                      )}
                    </Show>

                    <Show when={estado() === "listando" && mostrarAreas()}>
                      <SettingsBlock>
                        <Skeleton filas={2} live class="h-6" />
                      </SettingsBlock>
                    </Show>

                    <Areas />
                  </Show>
                  {/* GitHub CLI se instala solo (motor y esta vista); aquí solo aparece si no se pudo. */}
                  <Show when={p.id === "github" && !isNoMachines() ? cliFailure() : null}>
                    {(f) => (
                      <Callout
                        class="my-2"
                        tone="error"
                        role="alert"
                        icon={<CircleAlert size={16} />}
                        title={t("providers.github.cli.failed_title")}
                        actions={
                          <Button variant="secondary" size="sm" disabled={installingCli()} onClick={() => void installCli()}>
                            {installingCli() ? t("providers.github.cli.installing") : t("providers.github.cli.retry")}
                          </Button>
                        }
                      >
                        <span class="block">{prosa(f().what)}</span>
                        <span class="block">{t("providers.github.cli.failed_desc")}</span>
                      </Callout>
                    )}
                  </Show>
                </SettingsSection>
              );
            }}
          </For>
          <Show when={isNoMachines()}>
            <MachineRequiredNotice />
          </Show>
          {/* Drive vive en Configuración › Conectores. Zotero salió del catálogo:
              solo lo ve aquí quien ya guardó su clave, para poder quitarla. */}
          <Show when={!props.solo && !isNoMachines() && props.integraciones && hasZoteroCredential(listing()) ? props.integraciones : null}>
            {(Integraciones) => (
              <SettingsSection title={t("onboarding.tools.references.group")} description={t("onboarding.tools.references.about")}>
                <div class="mt-3">
                  <Suspense fallback={null}>
                    {Integraciones()({ solo: ["zotero"], onCambio: () => {} })}
                    <LocalKeysBanner kinds={["zotero"]} maquinas={props.maquinas} />
                    <CredentialsInUse kinds={["zotero"]} title={t("danil.credentials.zotero_title")} />
                  </Suspense>
                </div>
              </SettingsSection>
            )}
          </Show>
        </SettingsPanel>
      </Show>
    </Show>
  );
}
