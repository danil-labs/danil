import "../../../../ui/src/locales/onboardingPhrases";
import { createEffect, createSignal, For, on, onCleanup, onMount, Show } from "solid-js";
import { t } from "../../../../ui/src/lib/i18n";
import { cn } from "../../../../ui/src/lib/utils";
import { Button } from "../../../../ui/src/Button";
import { TourSpotlight } from "../components/TourSpotlight";
import {
  type Box,
  type SessionPlan,
  placeCard,
  STEP_TARGETS,
  stepCopy,
  stepExamples,
  type TourAudience,
  type TourExample,
  tourSteps,
  UNKNOWN_AUDIENCE,
  type WelcomeStep,
} from "../model/welcome-tour";
import { markWelcomeSeen, readTour, readTourAudience, readWelcome } from "../queries/welcome-tour";

const TITLE_ID = "welcome-tour-title";
/** Cero morado en el recorrido: el foco de teclado también es gris. */
const GRAY_FOCUS = "focus-visible:outline-neutral-500";

const find = (selector: string) => (typeof document === "undefined" ? null : document.querySelector<HTMLElement>(selector));

/** Una pieza cuenta si está en pantalla y tiene tamaño: una sección oculta o un riel plegado no se señala. */
function visible(selector: string): boolean {
  const el = find(selector);
  if (!el) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
}

function boxOf(selector: string): Box | null {
  const el = find(selector);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 ? { top: r.top, left: r.left, width: r.width, height: r.height } : null;
}

/** Escribe en el composer como si fuera la persona: el campo avisa su `input` y el borrador queda en el chat. */
function fillComposer(text: string) {
  const field = find(`${STEP_TARGETS.composer} textarea`);
  if (!(field instanceof HTMLTextAreaElement)) return;
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(field, text);
  field.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
  field.focus();
}

/**
 * La bienvenida de la primera vez (una por persona, guardada en identity): un saludo y un recorrido que señala
 * las piezas reales de la interfaz —Proyectos, Inbox, agentes, canales (solo Business y Enterprise), créditos y
 * composer— con un foco gris. Los textos y ejemplos cambian con el plan y el rol. Se monta con un workspace
 * abierto; si no se puede leer a la persona, no sale. Saltar, cerrar o terminar cuentan como vista.
 */
export default function WelcomeTour(props: { session?: () => SessionPlan | null }) {
  const [person, setPerson] = createSignal<string | null>(null);
  const [audience, setAudience] = createSignal<TourAudience>(UNKNOWN_AUDIENCE);
  const [steps, setSteps] = createSignal<WelcomeStep[]>([]);
  // -1 es el saludo; 0..n-1, los pasos.
  const [step, setStep] = createSignal(-1);
  const [box, setBox] = createSignal<Box | null>(null);
  const [viewport, setViewport] = createSignal({ width: 0, height: 0 });
  const [cardSize, setCardSize] = createSignal({ width: 336, height: 220 });
  let card: HTMLDivElement | undefined;
  let primary: HTMLButtonElement | undefined;

  onMount(() => {
    void readTour({ welcome: readWelcome, audience: () => readTourAudience(props.session) }).then((tour) => {
      if (!tour) return;
      setAudience(tour.audience);
      setPerson(tour.person);
    });
  });

  const current = (): WelcomeStep | undefined => steps()[step()];

  const measure = () => {
    setViewport({ width: window.innerWidth, height: window.innerHeight });
    const id = current();
    setBox(id ? boxOf(STEP_TARGETS[id]) : null);
    if (card) setCardSize({ width: card.offsetWidth, height: card.offsetHeight });
  };

  createEffect(on([person, step], () => {
    if (!person()) return;
    requestAnimationFrame(() => {
      measure();
      primary?.focus();
    });
  }));

  // Teclado mientras está abierto: Esc cierra desde cualquier parte, Tab y Mayús+Tab no salen de la tarjeta, y al
  // cerrar el foco vuelve a donde estaba.
  createEffect(on(person, (who) => {
    if (!who) return;
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        close();
        return;
      }
      if (event.key !== "Tab" || !card) return;
      const focusables = [...card.querySelectorAll<HTMLElement>("button:not([disabled]), a[href], [tabindex]:not([tabindex='-1'])")];
      if (focusables.length === 0) return;
      const first = focusables[0];
      const lastOne = focusables[focusables.length - 1];
      const inside = card.contains(document.activeElement);
      if (event.shiftKey && (!inside || document.activeElement === first)) {
        event.preventDefault();
        lastOne.focus();
      } else if (!event.shiftKey && (!inside || document.activeElement === lastOne)) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey, true);
    onCleanup(() => {
      document.removeEventListener("keydown", onKey, true);
      if (before?.isConnected && !card?.contains(before)) before.focus();
    });
  }));

  createEffect(on(person, (who) => {
    if (!who) return;
    const sync = () => requestAnimationFrame(measure);
    window.addEventListener("resize", sync);
    window.addEventListener("scroll", sync, true);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(sync);
    observer?.observe(document.body);
    onCleanup(() => {
      window.removeEventListener("resize", sync);
      window.removeEventListener("scroll", sync, true);
      observer?.disconnect();
    });
  }));

  function close() {
    const who = person();
    setPerson(null);
    if (who) void markWelcomeSeen(who);
  }

  function start() {
    // Solo lo que hoy está en pantalla: con el riel plegado o una sección oculta, ese paso no sale.
    const available = tourSteps(audience(), (id) => visible(STEP_TARGETS[id]));
    if (available.length === 0) return close();
    setSteps(available);
    setStep(0);
  }

  const last = () => step() === steps().length - 1;
  const next = () => (step() < 0 ? start() : last() ? close() : setStep(step() + 1));

  function tryExample(example: TourExample) {
    if (example.kind === "expand") {
      const section = find(`[data-rail-section="${example.section}"][data-collapsed="true"] [data-rail-section-toggle]`);
      section?.click();
      requestAnimationFrame(measure);
      return;
    }
    close();
    // Después de cerrar: un menú o un panel que se abre no queda debajo del foco.
    requestAnimationFrame(() => {
      if (example.kind === "open") find(example.target)?.click();
      else fillComposer(t(example.text));
    });
  }

  const place = () => placeCard(box(), viewport(), cardSize());
  const copy = () => {
    const id = current();
    return id ? stepCopy(id, audience()) : { title: "onboarding.welcome.hello.title", body: "onboarding.welcome.hello.body" };
  };
  const examples = () => {
    const id = current();
    return id ? stepExamples(id, audience()) : [];
  };

  return (
    <Show when={person()}>
      <TourSpotlight box={box()} place={place()} titleId={TITLE_ID} onDismiss={close} cardRef={(el) => (card = el)}>
        <div class="flex items-center justify-between gap-2" data-welcome-tour={current() ?? "hello"}>
          <Show when={step() >= 0} fallback={<span />}>
            <span class="rounded-full border border-border bg-surface-muted px-2 py-0.5 text-2xs font-semibold text-neutral-700">
              {t("onboarding.welcome.step_of", { n: step() + 1, total: steps().length })}
            </span>
          </Show>
          <Button size="sm" variant="ghost" class={GRAY_FOCUS} onClick={close} data-welcome-skip="">
            {t(step() < 0 ? "onboarding.welcome.later" : "onboarding.welcome.skip")}
          </Button>
        </div>
        <h2 id={TITLE_ID} class="m-0 text-base font-semibold tracking-[-0.01em] text-neutral-950">{t(copy().title)}</h2>
        <p class="m-0 text-body leading-[1.5] text-neutral-700">{t(copy().body)}</p>
        <Show when={examples().length > 0}>
          <div class="flex flex-col gap-1.5 rounded-lg border border-border bg-surface px-2.5 py-2" data-welcome-examples="">
            <span class="text-2xs font-semibold tracking-[0.04em] text-neutral-500 uppercase">{t("onboarding.welcome.try")}</span>
            <div class="flex flex-wrap gap-1.5">
              <For each={examples()}>
                {(example) => (
                  <Button size="sm" variant="secondary" class={GRAY_FOCUS} onClick={() => tryExample(example)} data-welcome-example={example.kind}>
                    {t(example.label)}
                  </Button>
                )}
              </For>
            </div>
          </div>
        </Show>
        <div class="mt-1 flex items-center gap-2 border-t border-border pt-2.5">
          <Show when={step() >= 0}>
            <div class="flex gap-1.5" aria-hidden="true">
              <For each={steps()}>
                {(_, i) => <span class={cn("h-1.5 rounded-full", i() === step() ? "w-4 bg-neutral-950" : "w-1.5 bg-neutral-300")} />}
              </For>
            </div>
          </Show>
          <span class="flex-1" />
          <Show when={step() > 0}>
            <Button size="sm" variant="ghost" class={GRAY_FOCUS} onClick={() => setStep(step() - 1)} data-welcome-back="">
              {t("onboarding.welcome.back")}
            </Button>
          </Show>
          <Button size="sm" variant="terminal" class={GRAY_FOCUS} ref={(el: HTMLButtonElement) => (primary = el)} onClick={next} data-welcome-next="">
            {t(step() < 0 ? "onboarding.welcome.start" : last() ? "onboarding.welcome.done" : "onboarding.welcome.next")}
          </Button>
        </div>
      </TourSpotlight>
    </Show>
  );
}
