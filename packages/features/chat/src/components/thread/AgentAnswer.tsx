import { createMemo, createSignal, Index, lazy, Show, Suspense, type JSX } from "solid-js";
import { imagenInerte } from "../../../../../ui/src/lib/chat/links";
import { t } from "../../../../../ui/src/lib/i18n";
import { splitNextSteps, type NextStepsPart } from "../../../../../ui/src/lib/chat/nextSteps";
import { sharedLazy } from "../../../../../ui/src/lib/sharedLazy";
import { Markdown } from "../../../../../ui/src/Markdown";
import { Spinner } from "../../../../../ui/src/Spinner";
import NextSteps from "../NextSteps";
import { splitChatVisuals, type ChatVisual as Visual } from "../../model/visualDirective";
import type { MessagingConnectPart, splitMessagingConnectLinks } from "../../model/messagingConnectLinks";
import { hasAllowedConnectOriginPrefix, type MessagingChannelType } from "../../model/messagingMcpApp";
import type { VisualBudget } from "../../model/visualBudget";

const ChatVisual = lazy(() => import("../ChatVisual"));
const CarruselDeImagenes = sharedLazy(async () => ({
  default: (await import("../../../../../ui/src/EnlargeableImage")).CarruselDeImagenes,
}));

// Casi ninguna respuesta trae un enlace de conexión: el que lo parte baja con la
// primera que lo trae. Mientras llega, o si falla, el enlace se lee como texto.
const [splitConnectLinks, setSplitConnectLinks] = createSignal<typeof splitMessagingConnectLinks | null>(null);
let loadingConnectLinks = false;
function loadConnectLinks() {
  if (loadingConnectLinks) return;
  loadingConnectLinks = true;
  void import("../../model/messagingConnectLinks")
    .then((module) => setSplitConnectLinks(() => module.splitMessagingConnectLinks))
    .catch(() => { loadingConnectLinks = false; });
}

export type RespuestaRapida = {
  /** Falso si la caja tampoco podría mandar: sin cuenta o con una pregunta abierta. */
  puede: boolean;
  usada: (texto: string) => boolean;
  onElegir: (texto: string) => Promise<boolean>;
};


/**
 * La respuesta del agente con sus respuestas rápidas pintadas como botones.
 * `Index` y no `For`: cada token trae partes nuevas y `For` remontaría el
 * markdown entero en cada una.
 */
export function TextoConSiguientes(props: {
  texto: string;
  vivo: boolean;
  rapida: RespuestaRapida | null;
  owner: string;
  visualBudget: VisualBudget;
  readVisual?: (file: string) => Promise<string>;
  openVisual?: (file: string) => Promise<void>;
  skipConnectUrls?: ReadonlySet<string>;
  hintConnectChannel?: MessagingChannelType | null;
  renderConnectCard?: (card: Extract<MessagingConnectPart, { kind: "connect_card" }>) => JSX.Element;
}) {
  const partes = createMemo(() => {
    const visuals = props.readVisual ? splitChatVisuals(props.texto, props.vivo) : [{ kind: "markdown" as const, markdown: props.texto }];
    const withSteps = visuals.flatMap<Visual | NextStepsPart>((part) => part.kind === "visual" ? [part] : splitNextSteps(part.markdown, props.vivo));
    if (!props.renderConnectCard) return withSteps;
    return withSteps.flatMap<Visual | NextStepsPart | MessagingConnectPart>((part) => {
      if (part.kind !== "markdown" || !hasAllowedConnectOriginPrefix(part.markdown)) return [part];
      const split = splitConnectLinks();
      if (!split) {
        loadConnectLinks();
        return [part];
      }
      return split(part.markdown, {
        streaming: props.vivo,
        skipUrls: props.skipConnectUrls,
        hintChannel: props.hintConnectChannel,
      });
    });
  });
  const [enviando, setEnviando] = createSignal(false);
  const elegir = async (texto: string) => {
    if (!props.rapida || enviando()) return;
    setEnviando(true);
    try {
      await props.rapida.onElegir(texto);
    } finally {
      setEnviando(false);
    }
  };
  return (
    <Index each={partes()}>
      {(parte) => {
        const visual = () => {
          const p = parte();
          return p.kind === "visual" ? p : null;
        };
        const bloque = () => {
          const p = parte();
          return p.kind === "next_steps" ? p : null;
        };
        const connectCard = () => {
          const p = parte();
          return p.kind === "connect_card" ? p : null;
        };
        const connectUrl = () => (props.renderConnectCard ? (connectCard()?.url ?? null) : null);
        const markdown = () => {
          const p = parte();
          return p.kind === "markdown" ? p.markdown : "";
        };
        return (
          <Show
            when={visual() && props.readVisual}
            fallback={
              <Show
                when={connectUrl()}
                keyed
                fallback={
                  <Show when={bloque()} fallback={<Markdown>{markdown()}</Markdown>}>
                    <Show when={bloque()?.prose}>
                      <Markdown>{bloque()?.prose ?? ""}</Markdown>
                    </Show>
                    <Show when={props.rapida}>
                      <NextSteps
                        options={bloque()?.options ?? []}
                        usada={(texto) => props.rapida?.usada(texto) ?? false}
                        habilitado={Boolean(props.rapida?.puede && bloque()?.complete) && !enviando()}
                        onElegir={(texto) => void elegir(texto)}
                      />
                    </Show>
                  </Show>
                }
              >
                {(_url) => {
                  const card = connectCard();
                  return card ? props.renderConnectCard!(card) : null;
                }}
              </Show>
            }
          >
            <Suspense
              fallback={
                <div
                  class="my-4 flex w-full items-center gap-3 rounded-lg border border-border bg-surface-raised px-3 py-2.5 text-left"
                  data-chat-visual-loading=""
                  aria-busy="true"
                >
                  <span class="min-w-0 flex-1">
                    <span class="block truncate text-sm font-semibold text-neutral-950">
                      {visual()?.title || t("chat.visual.title")}
                    </span>
                  </span>
                  <span class="grid size-8 shrink-0 place-items-center text-neutral-500">
                    <Spinner size={16} label={t("chat.visual.loading")} />
                  </span>
                </div>
              }
            >
              <Show when={visual()}>
                {(v) => (
                  <ChatVisual
                    visual={v()}
                    owner={props.owner}
                    budget={props.visualBudget}
                    read={(file) => props.readVisual!(file)}
                    open={props.openVisual}
                  />
                )}
              </Show>
            </Suspense>
          </Show>
        );
      }}
    </Index>
  );
}


export function ImagenesEntregadas(props: { items: string[] }) {
  const imagenes = () => props.items.map(imagenInerte).filter((url): url is string => url !== null);
  return (
    <Show when={imagenes().length > 0}>
      <div class="pt-2">
        <CarruselDeImagenes srcs={imagenes()} />
      </div>
    </Show>
  );
}
