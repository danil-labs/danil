import type { JSX } from "solid-js";
import { cn } from "../../../ui/src/lib/utils";

/** The box of the workspace strip: one size, radius and border for a workspace and for a stacked organization. Only the tone of the border says which one is open. */
export function WorkspaceBox(props: { active: boolean; class?: string; children: JSX.Element }) {
  return <span aria-hidden="true" data-workspace-box="" data-active={props.active ? "" : undefined} class={cn("relative grid size-[calc(2rem+8px)] place-items-center rounded-lg border-2 p-0.5 motion-safe:animate-fade-in", props.active ? "border-neutral-950" : "border-border", props.class)}>
    <span class={cn("relative grid size-full place-items-center rounded-md text-label font-semibold group-focus-visible:bg-neutral-200", props.active ? "bg-neutral-200 text-neutral-950" : "bg-surface text-neutral-700 group-hover:bg-neutral-200 group-hover:text-neutral-950")}>{props.children}</span>
  </span>;
}
