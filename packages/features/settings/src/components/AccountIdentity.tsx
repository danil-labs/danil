import { createEffect, createSignal, on, onMount, Show } from "solid-js";
import { cn } from "../../../../ui/src/lib/utils";
import {
  type AccountProfile,
  type AccountProfileSource,
  initials,
  PROFILE_CHANGED,
  PhotoError,
  preparePhoto,
} from "../../../../ui/src/lib/account-profile";
import { failureCode } from "../queries/danil-account";
import { said } from "./danil-said";

/** La cara de la persona: su foto o sus iniciales. */
export function AccountAvatar(props: { profile: AccountProfile | null; class?: string }) {
  return (
    <span
      data-account-avatar={props.profile?.photo ? "photo" : "initials"}
      class={cn(
        "flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-surface-muted font-semibold text-neutral-700 uppercase",
        props.class,
      )}
    >
      <Show when={props.profile?.photo} fallback={initials(props.profile?.name, props.profile?.email)}>
        {(src) => <img src={src()} alt="" class="size-full object-cover" draggable={false} />}
      </Show>
    </span>
  );
}

/**
 * La persona y sus acciones: la lee una vez de `source`. `refresh: false`
 * no la pide al montar. `watch` la vuelve a pedir cuando cambia.
 */
export function createAccountIdentity(
  source: AccountProfileSource,
  { refresh = true, watch }: { refresh?: boolean; watch?: () => unknown } = {},
) {
  const [profile, setProfile] = createSignal<AccountProfile | null>(null);
  const [busy, setBusy] = createSignal(false);
  const [problem, setProblem] = createSignal<string | null>(null);
  let turn = 0;
  const show = (next: Promise<AccountProfile | null>) => {
    const mine = ++turn;
    return next.then((p) => {
      if (mine === turn) setProfile(p);
    });
  };

  if (watch) createEffect(on(watch, () => void show(source.read()).catch(() => {}), { defer: true }));
  onMount(() => {
    if (!refresh) return;
    void source.read().then((p) => setProfile(p)).catch(() => {});
  });

  async function run(action: () => Promise<AccountProfile | null>) {
    setBusy(true);
    setProblem(null);
    try {
      await show(action());
      window.dispatchEvent(new CustomEvent(PROFILE_CHANGED));
    } catch (e) {
      setProblem(e instanceof PhotoError ? said(e.code) : said(failureCode(e)));
    } finally {
      setBusy(false);
    }
  }

  return {
    profile,
    readonly: source.readonly,
    busy,
    problem,
    changePhoto: (file: File) => run(async () => source.setPhoto(await preparePhoto(file))),
    removePhoto: () => run(() => source.removePhoto()),
  };
}
