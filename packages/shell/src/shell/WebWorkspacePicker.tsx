import FolderPlus from "lucide-solid/icons/folder-plus";
import LogIn from "lucide-solid/icons/log-in";
import { Pressable } from "../../../ui/src/Pressable";
import type { WorkspaceAddLink } from "../../../session/src/workspace-add-link";
import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js";
import { t } from "../../../ui/src/lib/i18n";
import { cn } from "../../../ui/src/lib/utils";
import { Input } from "../../../ui/src/Input";
import { Spinner } from "../../../ui/src/Spinner";
import { classifyPlanState } from "../../../host/src/platform";
import { workspaceCreationNotYet } from "../../../platform-client/src/plan-onboarding.ts";
import { openCreateWorkspace, RAIL_MENU_ITEM } from "./rail-menu";
import { organizationDisplayLabel } from "./organization-label";
import { onWindowReturn } from "./session-return";
import { type PickerOrg, type PickerRow, pickerDestination, type WorkspacePicker } from "../../../session/src/workspace-picker";

const rowClass = cn(RAIL_MENU_ITEM, "flex items-center gap-2.5 rounded-lg border border-border bg-surface px-2.5 py-2 disabled:cursor-default");
const sectionLabel = "m-0 px-1 pb-1 text-caption font-semibold text-neutral-500";
const markClass = "grid size-8 shrink-0 place-items-center rounded-md text-label font-semibold";
const pillClass = "ml-auto shrink-0 rounded-full px-2.5 py-1 text-caption font-semibold";

export function WebWorkspacePicker(props: {
  picker: WorkspacePicker;
  fromHarness?: WorkspaceAddLink | null;
  onHarnessAttempt?: () => void;
  close: () => void;
  add: (row: PickerRow) => Promise<void>;
  isOpen?: (row: PickerRow) => boolean;
  onSelect?: (row: PickerRow) => void;
}) {
  type CatalogResult = Awaited<ReturnType<WorkspacePicker["catalog"]>>;
  const [catalogFailed, setCatalogFailed] = createSignal(false);
  const [data, setData] = createSignal<CatalogResult | undefined>(undefined);
  const [loading, setLoading] = createSignal(true);
  let loadSeq = 0;
  let disposed = false;
  onCleanup(() => { disposed = true; });
  async function refetch() {
    const seq = ++loadSeq;
    setLoading(true);
    try {
      const result = await props.picker.catalog();
      if (disposed || seq !== loadSeq) return;
      setCatalogFailed(false);
      setData(() => result);
    } catch {
      if (disposed || seq !== loadSeq) return;
      setCatalogFailed(true);
    } finally {
      if (!disposed && seq === loadSeq) setLoading(false);
    }
  }
  void refetch();
  const [admittingOrg, setAdmittingOrg] = createSignal<string>();
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal("");
  // Volver a la ventana o a la pestaña relee el catálogo una vez (no una por aviso) y como mucho cada 30 s.
  onWindowReturn(() => void refetch());
  const nameOf = (org: PickerOrg) =>
    organizationDisplayLabel({ name: org.organization || org.email || t("shell.workspaces.label"), plan: org.plan, personal: org.personal }) ||
    org.organization ||
    org.email ||
    t("shell.workspaces.label");
  const subtitleOf = (org: PickerOrg) => {
    const repeated = (data()?.organizations.filter(other => nameOf(other) === nameOf(org)).length ?? 0) > 1;
    return [nameOf(org), repeated && org.email ? org.email : ""].filter(Boolean).join(" · ");
  };
  const stateOf = (org: PickerOrg) => org.catalog_state === "unavailable" ? t("shell.workspaces.catalog_unavailable") : "";
  // P1 de Alejandro y regla 11 (2026-11-30): ninguna fila deshabilitada. Cada organización es un destino útil o no
  // aparece (`pickerDestination`); al final, «Contratar un plan» (Free) o «Crear workspace» (de pago).
  const sections = createMemo(() => {
    const result = data();
    const ready: { org: PickerOrg; rows: PickerRow[] }[] = [];
    const pending: PickerOrg[] = [];
    const createFirst: PickerOrg[] = [];
    for (const org of result?.organizations ?? []) {
      const rows = result?.rows.filter(row => row.session === org.session && row.org === org.org) ?? [];
      const destination = pickerDestination(org, rows.length);
      if (destination === "workspaces") ready.push({ org, rows });
      else if (destination === "admit") pending.push(org);
      else if (destination === "create_first") createFirst.push(org);
    }
    return { ready, pending, createFirst };
  });
  // Regla 11: Free (todas sus organizaciones son Free) no ve «Crear workspace», solo «Contratar un plan», y si no hay
  // nada que agregar, el mensaje de Danil Desk. Sin saber el plan (lectura caída) no se le muestra a nadie la de Free.
  const freeOnly = () => {
    // Sin lista (cargando o lectura caída) no se sabe: no se rotula «Contratar un plan» a quien quizá ya paga.
    const orgs = data()?.organizations ?? [];
    return orgs.length > 0 && orgs.every(org => classifyPlanState(org.plan) === "free");
  };
  const nothing = () => !!data() && !sections().ready.length && !sections().pending.length && !sections().createFirst.length;
  const [naming, setNaming] = createSignal<string>();
  const [notice, setNotice] = createSignal("");
  /** La lista se pinta solo con algo dentro: carga, avisos, errores o filas (si no, quedaba una franja vacía). */
  const hasList = () => (!data() && loading()) || !!notice() || !!error() || !!catalogError() || !nothing();
  const [firstName, setFirstName] = createSignal("");
  // Una llave ASCII por intento (nunca el nombre: `Headers` rechaza «—», emoji o CJK); reintentar el mismo nombre la reusa.
  let attemptKey = crypto.randomUUID();
  const editName = (value: string) => { setFirstName(value); attemptKey = crypto.randomUUID(); };
  async function createFirst(org: PickerOrg) {
    const name = firstName().normalize("NFC").trim();
    if (busy() || !name) return;
    setError(""); setNotice(""); setBusy(true);
    try {
      const { row } = await props.picker.createFirst(org, name, attemptKey);
      setNaming(undefined);
      attemptKey = crypto.randomUUID();
      // Creado: si ya tiene fila abrible se agrega al riel; si no (sin `engine_workspace_id` todavía), ya existe y se
      // está preparando. Nunca «No pudimos crear» ni otra oferta de crearlo.
      if (row) { await props.picker.add(row, props.add).then(props.close, () => setNotice("shell.workspaces.create_first_preparing")); }
      else setNotice("shell.workspaces.create_first_preparing");
      void refetch();
    } catch (failure) {
      if (workspaceCreationNotYet(failure)) setNotice("shell.workspaces.create_first_soon");
      else setError("shell.workspaces.create_first_failed");
    } finally { setBusy(false); }
  }
  async function choose(row?: PickerRow) {
    if (busy()) return;
    if (row && props.isOpen?.(row) && props.onSelect) {
      props.onSelect(row);
      return;
    }
    setError(""); setBusy(true);
    try {
      if (row) { await props.picker.add(row, props.add); props.close(); }
      else await props.picker.connect();
    } catch { setError(row ? "shell.workspaces.add_failed" : "shell.workspaces.connect_failed"); void refetch(); }
    finally { setBusy(false); }
  }
  createEffect(() => {
    const target = props.fromHarness;
    const result = data();
    if (!target || !result) return;
    props.onHarnessAttempt?.();
    const matches = result.rows.filter((row) => row.org === target.organization && row.account_id === target.accountId
      && (!target.person || row.sub === target.person) && (!target.workspace || row.engine_workspace_id === target.workspace));
    if (matches.length === 1 && matches[0].engine_workspace_id) void choose(matches[0]);
  });
  async function admit(org: PickerOrg) {
    if (busy()) return;
    setError("");
    setBusy(true);
    setAdmittingOrg(org.org);
    try {
      if (await props.picker.admit(org) === "redirected") return;
      void refetch();
    } catch {
      setError("shell.workspaces.admission_failed");
    }
    setAdmittingOrg(undefined);
    setBusy(false);
  }
  const catalogError = () => catalogFailed() || data()?.partial;
  return <div data-web-workspace-picker="">
    <Show when={!(nothing() && freeOnly())} fallback={<p role="status" class="m-0 border-b border-border px-3 py-3 text-ui text-neutral-700" data-picker-free-desk="">{t("onboarding.free_empty.body")}</p>}>
      <p class="m-0 border-b border-border px-3 py-2.5 text-label font-semibold">{t("shell.workspaces.add")}</p>
    </Show>
    <Show when={hasList()}>
    <div class="max-h-64 space-y-2 overflow-y-auto p-3" data-picker-list="">
      <Show when={!data() && loading()}>
        <div class="animate-pulse space-y-2" role="status" aria-label={t("shell.workspaces.danil_loading")}>
          <For each={[0, 1]}>{() => <div class="space-y-1">
            <div aria-hidden="true" class="h-2.5 w-24 rounded-sm bg-surface-muted" />
            <div aria-hidden="true" class="flex items-center gap-2.5 rounded-lg border border-border p-2.5">
              <div class="size-8 shrink-0 rounded-md bg-surface-muted" />
              <div class="flex-1 space-y-1.5">
                <div class="h-2.5 w-3/4 rounded-sm bg-surface-muted" />
                <div class="h-2 w-1/2 rounded-sm bg-surface-muted" />
              </div>
              <div class="h-5 w-14 shrink-0 rounded-full bg-surface-muted" />
            </div>
          </div>}</For>
        </div>
      </Show>
      <Show when={notice()}>{key => <p role="status" class="m-0 rounded-md border border-border bg-surface-muted px-2.5 py-2 text-caption text-neutral-700" data-picker-notice="">{t(key())}</p>}</Show>
      <Show when={error() || catalogError()}>
        <div class="flex flex-wrap items-center justify-between gap-2 rounded-md border border-error/25 bg-error/10 px-2.5 py-2 text-caption text-error-strong">
          <p role="alert" class="m-0">{t(error() || "shell.workspaces.catalog_error")}</p>
          <Show when={catalogError()}>
            <Pressable role="menuitem" class="rounded-sm px-1.5 py-1 font-semibold hover:bg-error/10 focus-visible:outline-error" disabled={busy() || loading()} onClick={() => void refetch()}>
              {t("common.part.retry")}
            </Pressable>
          </Show>
        </div>
      </Show>

      <For each={sections().ready}>{({ org, rows }) => <section>
        <p class={sectionLabel}>{subtitleOf(org)}</p>
        <div class="space-y-1">
          <For each={rows}>{row => {
            const opened = () => Boolean(props.isOpen?.(row));
            return <Pressable role="menuitem" data-picker-workspace="" data-picker-org={org.org} data-picker-open={opened() ? "" : undefined} disabled={busy()} class={rowClass} onClick={() => void choose(row)}>
              <span aria-hidden="true" class={cn(markClass, "bg-primary/10 text-primary")}>{row.name.slice(0, 1).toUpperCase()}</span>
              <span class="min-w-0 flex-1 truncate font-medium">{row.name}</span>
              <span class={cn(pillClass, opened() ? "bg-surface-muted text-neutral-700" : "bg-neutral-950 text-neutral-50")}>{t(opened() ? "shell.workspaces.picker_open" : "shell.workspaces.picker_add")}</span>
            </Pressable>;
          }}</For>
        </div>
      </section>}</For>
      <Show when={sections().pending.length}>
        <section>
          <p class={sectionLabel}>{t("shell.workspaces.picker_requires_access")}</p>
          <div class="space-y-1">
            <For each={sections().pending}>{org =>
              <Pressable role="menuitem" data-picker-organization={org.org} aria-label={t("shell.workspaces.admit") + " " + subtitleOf(org)} aria-busy={admittingOrg() === org.org} disabled={busy()} class={rowClass} onClick={() => void admit(org)}>
                <span aria-hidden="true" class={cn(markClass, "border border-dashed border-border-strong bg-surface-muted text-neutral-700")}>{nameOf(org).slice(0, 1).toUpperCase()}</span>
                <span class="flex min-w-0 flex-1 flex-col text-left">
                  <span class="truncate font-medium">{subtitleOf(org)}</span>
                  <span class="truncate text-caption text-neutral-500">{admittingOrg() === org.org
                    ? t("shell.workspaces.picker_opening_access")
                    : stateOf(org) || t("shell.workspaces.picker_enable_access")}</span>
                </span>
                <span class={cn(pillClass, "bg-neutral-950 text-neutral-50")}>
                  <Show when={admittingOrg() === org.org} fallback={t("shell.workspaces.admit")}>
                    <Spinner size={14} />
                  </Show>
                </span>
              </Pressable>
            }</For>
          </div>
        </section>
      </Show>
      <For each={sections().createFirst}>{org =>
        <section data-picker-create-first={org.org}>
          <p class={sectionLabel}>{subtitleOf(org)}</p>
          <Show when={naming() === org.org} fallback={
            <Pressable role="menuitem" disabled={busy()} class={rowClass} onClick={() => { setNaming(org.org); setNotice(""); editName(t("onboarding.manual.default_name")); }}>
              <span aria-hidden="true" class={cn(markClass, "border border-dashed border-border-strong bg-surface-muted text-neutral-700")}><FolderPlus size={14} /></span>
              <span class="min-w-0 flex-1 truncate font-medium">{t("shell.workspaces.create_first")}</span>
            </Pressable>
          }>
            <form class="flex items-center gap-1.5" onSubmit={event => { event.preventDefault(); void createFirst(org); }}>
              <Input value={firstName()} maxLength={80} aria-label={t("shell.workspaces.create_first_name")} disabled={busy()} onInput={event => editName(event.currentTarget.value)} data-picker-create-first-name="" />
              <Pressable type="submit" role="menuitem" disabled={busy() || !firstName().trim()} class={cn(pillClass, "bg-neutral-950 text-neutral-50 disabled:opacity-50")}>
                <Show when={busy()} fallback={t("shell.workspaces.create_first_submit")}><Spinner size={14} /></Show>
              </Pressable>
            </form>
          </Show>
        </section>
      }</For>
    </div>
    </Show>
    {/* Sin lista, el encabezado ya trae su borde inferior: no se pinta otro encima. */}
    <div class={cn("p-2", hasList() && "border-t border-border")}>
      <Pressable role="menuitem" data-create-workspace={freeOnly() ? undefined : ""} data-hire-plan={freeOnly() ? "" : undefined} disabled={busy()} class={cn(RAIL_MENU_ITEM, "flex items-center gap-2")} onClick={() => { props.close(); void openCreateWorkspace(); }}>
        <FolderPlus size={15} aria-hidden="true" />
        <span>{t(freeOnly() ? "shell.workspaces.hire_plan" : "shell.workspaces.create")}<small class="block text-caption text-neutral-500">{t("shell.workspaces.create_subtitle")}</small></span>
      </Pressable>
    </div>
    <Show when={props.picker.canConnect}>
      <div class="border-t border-border p-2">
        <Pressable role="menuitem" data-picker-account="" disabled={busy()} class={cn(RAIL_MENU_ITEM, "flex items-center gap-2")} onClick={() => void choose()}>
          <LogIn size={15} aria-hidden="true" />
          {t("shell.workspaces.connect_account")}
        </Pressable>
      </div>
    </Show>
  </div>;
}
