import { createSignal } from "solid-js";
import type { GroupSend } from "../../../session/src/group-account";
import { t } from "../../../ui/src/lib/i18n";
import { cn } from "../../../ui/src/lib/utils";
import { RETARDO_TOOLTIP, TooltipContent, TooltipRoot, TooltipTrigger } from "../../../ui/src/Tooltip";
import type { AttentionState } from "./attention";
import { NewAccountTile } from "./NewAccountTile";
import { OrganizationWorkspaceTooltip } from "./OrganizationWorkspaceTooltip";
import type { watchOrganizationCredits } from "./organization-credits-watch";
import type { OrgTile } from "./organization-rail-model";
import { MarcaDeWorkspace } from "./WorkspaceMarks";

export function OrganizationWorkspaceTile(props: { tile: OrgTile; stale?: boolean; menuOpen?: boolean; suppressTooltips?: boolean; active: boolean; state: AttentionState | null; stateLabel: string; send: GroupSend; credits: ReturnType<typeof watchOrganizationCredits>; onOpen: () => void; onMenu: (target: HTMLElement) => void; onMove: (step: -1 | 1) => void }) {
  const [hover, setHover] = createSignal(false);
  return <NewAccountTile id={props.tile.id}><TooltipRoot open={hover() && !props.menuOpen && !props.suppressTooltips} disabled={props.menuOpen || props.suppressTooltips} openDelay={RETARDO_TOOLTIP} placement="right" gutter={6} onOpenChange={setHover}>
    <TooltipTrigger as="button" type="button" data-workspace-tile={props.tile.id} data-workspace-context={props.tile.context.context_id} data-attention={props.state ?? undefined} data-attention-stale={props.stale ? "" : undefined} aria-current={props.active ? "true" : undefined} data-offline={props.tile.context.offline ? "" : undefined} aria-label={`${props.tile.name}, ${props.tile.context.email ?? ""}${props.tile.context.offline ? `: ${t("shell.workspaces.offline")}` : ""}${props.stale ? `: ${t("shell.rail.attention_stale")}` : props.stateLabel ? `: ${props.stateLabel}` : ""}`} class={cn("group relative grid min-h-10 w-full shrink-0 place-items-center outline-none select-none", props.tile.context.offline && "opacity-60")} onClick={() => props.onOpen()} onContextMenu={(event: MouseEvent) => { event.preventDefault(); props.onMenu(event.currentTarget as HTMLElement); }} onKeyDown={(event: KeyboardEvent) => { if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) { event.preventDefault(); props.onMenu(event.currentTarget as HTMLElement); } else if (event.altKey && ["ArrowUp", "ArrowDown"].includes(event.key)) { event.preventDefault(); props.onMove(event.key === "ArrowUp" ? -1 : 1); } }}>
      <span aria-hidden="true" data-active={props.active ? "" : undefined} class={cn("relative grid size-[calc(2rem+8px)] place-items-center rounded-[10px] border-2 p-[2px] motion-safe:animate-fade-in", props.active ? "border-neutral-950" : "border-transparent")}>
        <span class={cn("relative grid size-full place-items-center rounded-md text-label font-semibold group-focus-visible:bg-neutral-200", props.active ? "bg-neutral-200 text-neutral-950" : "bg-surface text-neutral-700 group-hover:bg-neutral-200 group-hover:text-neutral-950")}>
          <span class="absolute inset-0 overflow-hidden rounded-[inherit]"><span class="relative grid size-full place-items-center"><MarcaDeWorkspace id={props.tile.id} context={props.tile.context.context_id} name={props.tile.name} logo={props.tile.logo} /></span></span>
        </span>
      </span>
    </TooltipTrigger>
    <TooltipContent><OrganizationWorkspaceTooltip stale={props.stale} tile={props.tile} active={hover()} send={props.send} credits={props.credits} /></TooltipContent>
  </TooltipRoot></NewAccountTile>;
}
