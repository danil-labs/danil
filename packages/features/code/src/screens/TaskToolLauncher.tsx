import { For, Show, createMemo } from "solid-js";
import FileIcon from "lucide-solid/icons/file";
import Globe from "lucide-solid/icons/globe";
import { Pressable } from "../../../../ui/src/Pressable";
import { TeclaDeAtajo } from "../../../../ui/src/Shortcut";
import { loopbackPreview, previewLink } from "../../../../ui/src/lib/chat/links";
import { t } from "../../../../ui/src/lib/i18n";
import { TASK_TOOLS, type TaskFiles, type TaskRecent, type TaskTool } from "../../../../ui/src/lib/taskFiles";
import { createTaskChanges } from "../queries/taskChanges";
import { TOOL_ICON, TOOL_SHORTCUT, toolName } from "./task-tool-meta";

type LinkTarget =
  | { kind: "preview"; port: number; path: string; label: string | null; tunnelId: string | null }
  | { kind: "web"; url: string };

/** A link of the chat the panel can open: a preview of a port of the task, or a web page. */
function linkTarget(raw: string): LinkTarget | null {
  const preview = previewLink(raw) ?? loopbackPreview(raw);
  if (preview) return { kind: "preview", ...preview };
  return /^https?:\/\//i.test(raw) ? { kind: "web", url: raw } : null;
}

const previewText = (port: number, path: string, label: string | null) => label ?? `:${port}${path === "/" ? "" : path}`;

function webText(url: string) {
  try {
    const parsed = new URL(url);
    return `${parsed.host}${parsed.pathname === "/" ? "" : parsed.pathname}`;
  } catch {
    return url;
  }
}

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
  const links = createMemo(() => {
    const seen = new Set<string>();
    const out: { raw: string; target: LinkTarget }[] = [];
    for (const raw of props.links()) {
      const target = linkTarget(raw);
      if (!target || seen.has(raw)) continue;
      seen.add(raw);
      out.push({ raw, target });
    }
    return out.slice(-LINK_LIMIT).reverse();
  });
  const recent = () => props.files.panel(props.panelKey).recent;
  const openRecent = (item: TaskRecent) => {
    if (item.kind === "file") props.files.open(props.panelKey, { tree: item.tree, path: item.path, changes: false, pinned: true });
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
            <Globe size={14} class="shrink-0 text-neutral-500" />
            <span class="min-w-0 truncate">
              {link.target.kind === "preview" ? previewText(link.target.port, link.target.path, link.target.label) : webText(link.target.url)}
            </span>
          </Pressable>
        )}</For>
      </Show>
      <Show when={recent().length > 0}>
        <h3 class="m-0 mt-3 px-0.5 text-caption font-semibold text-neutral-500">{t("code.tools.recent")}</h3>
        <For each={recent()}>{(item) => (
          <Pressable class={ROW} title={item.kind === "file" ? item.path : item.title} onClick={() => openRecent(item)}>
            <Show when={item.kind === "file"} fallback={<Globe size={14} class="shrink-0 text-neutral-500" />}>
              <FileIcon size={14} class="shrink-0 text-neutral-500" />
            </Show>
            <span class="min-w-0 truncate">{item.kind === "file" ? item.path : item.title}</span>
          </Pressable>
        )}</For>
      </Show>
    </div>
  );
}
