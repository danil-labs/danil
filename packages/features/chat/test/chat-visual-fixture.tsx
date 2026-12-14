import { createSignal } from "solid-js";
import { render } from "solid-js/web";
import ChatVisual from "../src/components/ChatVisual";
import MessagingMcpCard from "../src/screens/MessagingMcpCard";
import { ThreadRowContext, type ThreadRowScope } from "../src/model/threadRow";
import { createVisualBudget } from "../src/model/visualBudget";
import { LEGACY_NAME } from "../../../ui/src/lib/legacyCompat";

export const VISUAL_HEIGHT_EVENT = `${LEGACY_NAME}:visual-height`;
export const VISUAL_ESCAPE_EVENT = `${LEGACY_NAME}:visual-escape`;
export const VISUAL_THEME_EVENT = `${LEGACY_NAME}:visual-theme`;

export type VisualIdentity = {
  owner: string;
  id: string;
  file: string;
  title: string;
};

export function mountChatVisual(root: HTMLElement, options: {
  read: (file: string) => Promise<string>;
  owner?: string;
  file?: string;
  id?: string;
  title?: string;
  budget?: ReturnType<typeof createVisualBudget>;
  rowState?: Map<string, unknown>;
}) {
  const budget = options.budget ?? createVisualBudget();
  const state = options.rowState ?? new Map<string, unknown>();
  const [spec, setSpec] = createSignal<VisualIdentity>({
    owner: options.owner ?? "owner-1",
    id: options.id ?? "v1",
    file: options.file ?? "chart.html",
    title: options.title ?? "Chart",
  });
  let slot = 0;
  let retained = 0;
  const scope: ThreadRowScope = {
    state,
    nextSlot: () => slot++,
    retain: () => {
      retained += 1;
      return () => { retained -= 1; };
    },
  };
  const dispose = render(() => (
    <ThreadRowContext.Provider value={scope}>
      <ChatVisual
        visual={{
          kind: "visual",
          id: spec().id,
          file: spec().file,
          title: spec().title,
        }}
        owner={spec().owner}
        budget={budget}
        read={options.read}
      />
    </ThreadRowContext.Provider>
  ), root);
  return {
    budget,
    state,
    retained: () => retained,
    setVisual: (next: Partial<VisualIdentity>) => setSpec((prev) => ({ ...prev, ...next })),
    dispose,
  };
}

export function mountMessagingCard(root: HTMLElement, options?: {
  entity?: "conversation" | "campaign";
  id?: string;
  url?: string;
}) {
  const entity = options?.entity ?? "conversation";
  const id = options?.id ?? "conv_1";
  const url = options?.url ?? `https://messaging.danil.ai/?mode=card&entity=${entity}&id=${id}`;
  return render(() => (
    <MessagingMcpCard target={{ entity, id, url }} workspaceId="42" contextId="ctx_1" />
  ), root);
}
