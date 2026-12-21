import type { JSX } from "solid-js";
import FileDiff from "lucide-solid/icons/file-diff";
import Folder from "lucide-solid/icons/folder";
import GitBranch from "lucide-solid/icons/git-branch";
import Globe from "lucide-solid/icons/globe";
import SquareTerminal from "lucide-solid/icons/square-terminal";
import { t } from "../../../../ui/src/lib/i18n";
import type { AccionDeAtajo } from "../../../../ui/src/lib/shortcuts";
import type { TaskTool } from "../../../../ui/src/lib/taskFiles";

/** Icon, name and keyboard shortcut of each tool of the task panel (tab row, launcher, toolbar). */
export const TOOL_ICON: Record<TaskTool, (props: { size: number; class?: string }) => JSX.Element> = {
  subtasks: GitBranch,
  changes: FileDiff,
  files: Folder,
  terminal: SquareTerminal,
  browser: Globe,
};

export const TOOL_SHORTCUT: Record<TaskTool, AccionDeAtajo> = {
  subtasks: "panelSubtasks",
  changes: "panelChanges",
  files: "panelFiles",
  terminal: "panelTerminal",
  browser: "panelBrowser",
};

export const toolName = (tool: TaskTool) => t(`code.tools.${tool}`);
