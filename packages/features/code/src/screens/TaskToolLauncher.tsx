import { For, Show, createMemo } from "solid-js";
import FileIcon from "lucide-solid/icons/file";
import Globe from "lucide-solid/icons/globe";
import Search from "lucide-solid/icons/search";
import { Pressable } from "../../../../ui/src/Pressable";
import { TeclaDeAtajo } from "../../../../ui/src/Shortcut";
import { linkText, taskLinks, webText, type LinkTarget } from "../../../../ui/src/lib/taskLinks";
import { t } from "../../../../ui/src/lib/i18n";
import { TASK_TOOLS, type TaskFiles, type TaskRecent, type TaskTool } from "../../../../ui/src/lib/taskFiles";
import { createTaskChanges } from "../queries/taskChanges";
import { TOOL_ICON, TOOL_SHORTCUT, toolName } from "./task-tool-meta";

/** The same events the chat's links send: a preview opens as a tab of Files, a page opens outside. */
function openTarget(target: LinkTarget) {
  if (target.kind === "preview") {
    window.dispatchEvent(new CustomEvent("harness:open-preview", {
      detail: { port: target.port, path: target.path, label: target.label ?? undefined, tunnelId: target.tunnelId ?? undefined },
    }));
  } else {
    window.dispatchEvent(new CustomEvent("harness:abrir-fuera", { detail: target.url }));
  }
}

const LINK_LIMIT = 5;
const ICON = "shrink-0 text-neutral-500";

/** A page reads as its address; a search reads as one («Buscar: ballena», with the search icon). */
function PageLabel(props: { query: string | null; text: string }) {
  return (
    <>
      <Show when={props.query} fallback={<Globe size={14} class={ICON} />}><Search size={14} class={ICON} /></Show>
      <span class="min-w-0 truncate">{props.query ? t("shell.browser.search_for", { query: props.query }) : props.text}</span>
    </>
  );
}
const ROW = "flex w-full min-w-0 items-center gap-2 rounded-md px-1.5 py-1.5 text-left text-label text-neutral-950 hover:bg-neutral-950/5";

/**
 * A new tab of the task panel: the five tools with their shortcut and a useful fact, then the links
 * the chat of this task mentioned and what the panel showed lately.
 */
export function TaskToolLauncher(props: {
  files: TaskFiles;
  panelKey: string;
  project: string;
  session: string;
  visible: boolean;
  working: number;
  links: () => string[];
}) {
  const changes = createTaskChanges(() => props.project, () => props.session, () => props.visible);
  const meta = (tool: TaskTool) => {
    if (tool === "subtasks") return props.working > 0 ? t("code.tools.working", { count: props.working }) : "";
    if (tool === "changes") {
      // A failed read (machine asleep, no tree) only drops the number: the launcher still opens Changes.
      const count = changes.state === "ready" || changes.state === "refreshing" ? changes.latest?.files.length ?? 0 : 0;
      return count > 0 ? t("code.tools.changed", { count }) : "";
    }
    return "";
  };
  const links = createMemo(() => taskLinks(props.links(), LINK_LIMIT));
  const recent = () => props.files.panel(props.panelKey).recent;
  const openRecent = (item: TaskRecent) => {
    if (item.kind === "file") props.files.open(props.panelKey, { tree: item.tree, path: item.path, changes: false, pinned: true });
    else if (item.kind === "web") openTarget({ kind: "web", url: item.url, query: item.query });
    else openTarget({ kind: "preview", port: item.port, path: item.path, label: item.title, tunnelId: null });
  };
  return (
    <div data-task-tool-launcher="" class="flex flex-col gap-2 p-4">
      <For each={TASK_TOOLS}>{(tool) => (
        <Pressable data-launch-tool={tool}
          class="flex h-11 w-full min-w-0 items-center gap-2.5 rounded-lg border border-border bg-surface px-3 text-left text-sm transition-[background-color,border-color] duration-150 hover:border-border-strong hover:bg-surface-muted"
          onClick={() => props.files.showTool(props.panelKey, tool)}>
          {TOOL_ICON[tool]({ size: 15, class: "shrink-0 text-neutral-500" })}
          <span class="shrink-0 font-semibold text-neutral-950">{toolName(tool)}</span>
          <Show when={meta(tool)}>{(text) => <span class="min-w-0 truncate text-xs text-neutral-500">{text()}</span>}</Show>
          <TeclaDeAtajo accion={TOOL_SHORTCUT[tool]} class="ml-auto text-neutral-500" />
        </Pressable>
      )}</For>
      <Show when={links().length > 0}>
        <h3 class="m-0 mt-3 px-0.5 text-caption font-semibold text-neutral-500">{t("code.tools.from_task")}</h3>
        <For each={links()}>{(link) => (
          <Pressable class={ROW} title={link.target.kind === "web" ? link.target.url : undefined} onClick={() => openTarget(link.target)}>
            <PageLabel query={link.target.kind === "web" ? link.target.query : null} text={linkText(link.target)} />
          </Pressable>
        )}</For>
      </Show>
      <Show when={recent().length > 0}>
        <h3 class="m-0 mt-3 px-0.5 text-caption font-semibold text-neutral-500">{t("code.tools.recent")}</h3>
        <For each={recent()}>{(item) => (
          <Pressable class={ROW} title={item.kind === "file" ? item.path : item.kind === "web" ? item.url : item.title} onClick={() => openRecent(item)}>
            <Show when={item.kind !== "file"} fallback={<><FileIcon size={14} class={ICON} /><span class="min-w-0 truncate">{item.kind === "file" ? item.path : ""}</span></>}>
              <PageLabel
                query={item.kind === "web" ? item.query : null}
                text={item.kind === "web" ? webText(item.url) : item.kind === "preview" ? item.title : ""} />
            </Show>
          </Pressable>
        )}</For>
      </Show>
    </div>
  );
}
