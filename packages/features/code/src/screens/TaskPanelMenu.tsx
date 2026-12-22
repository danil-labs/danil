import { Show, createSignal } from "solid-js";
import Ellipsis from "lucide-solid/icons/ellipsis";
import { capabilities } from "../../../../host/src/platform";
import { copyText } from "../../../../host/src/clipboard";
import { machineOf } from "../../../../host/src/machine";
import { Button } from "../../../../ui/src/Button";
import { ITEM_DE_MENU, Popover, PopoverContent, PopoverTrigger } from "../../../../ui/src/Popover";
import { Pressable } from "../../../../ui/src/Pressable";
import { t } from "../../../../ui/src/lib/i18n";
import { isPreviewTab, type TaskFiles } from "../../../../ui/src/lib/taskFiles";
import { openExternal, openTreeExternal } from "../queries";
import { arbolesDe } from "../queries/treeKind";

/** The «⋯» of the task panel, in its tab row: what applies to the task and, on Files or Changes, to the open files. */
export function TaskPanelMenu(props: {
  files: TaskFiles;
  panelKey: string;
  project: string;
  /** Empty in a draft: there is no task to export or to open yet. */
  session: string;
  /** Files or Changes is the tool in front. */
  filesInFront: boolean;
  /** Writes the conversation as a file of the task and opens it; the caller says what failed. */
  onExportChat: () => Promise<void>;
}) {
  const [open, setOpen] = createSignal(false);
  const [exporting, setExporting] = createSignal(false);
  const panel = () => props.files.panel(props.panelKey);
  const openFiles = () => props.filesInFront && panel().tabs.length > 0;
  // The file is on this computer: it can be opened or shown here.
  const here = () => capabilities().nativeWindow && !machineOf(props.session);
  const activeFile = () => {
    const tab = panel().tabs.find((item) => item.id === panel().active);
    return tab && !isPreviewTab(tab) ? tab : null;
  };
  const trees = () => arbolesDe(props.project, props.session);
  const run = (action: () => Promise<unknown>) => { setOpen(false); void action().catch(() => {}); };
  const openTaskFolder = async () => {
    const path = (await trees())[0]?.path;
    if (path) await openExternal(path);
  };
  const copyTaskPath = async () => {
    const path = (await trees())[0]?.path;
    if (path) await copyText(path);
  };
  const openOutside = async () => {
    const tab = activeFile();
    if (tab) await openTreeExternal({ project: props.project, session: props.session, tree: tab.tree, path: tab.path }, machineOf(props.session));
  };
  const showInFolder = async () => {
    const tab = activeFile();
    const tree = tab && (await trees()).find((item) => item.key === tab.tree);
    if (!tab || !tree) return;
    const sep = tree.path.includes("\\") ? "\\" : "/";
    const path = `${tree.path.replace(/[\\/]$/, "")}${sep}${tab.path.split("/").join(sep)}`;
    await openExternal(path.slice(0, path.lastIndexOf(sep)));
  };
  const exportChat = async () => {
    setExporting(true);
    try { await props.onExportChat(); } finally { setExporting(false); }
  };
  return (
    <Show when={props.session || openFiles()}>
      <Popover open={open()} onOpenChange={setOpen} placement="bottom-end">
        <PopoverTrigger as={(trigger: object) => <Button {...trigger} type="button" variant="ghost" size="iconBar" muted
          title={t("code.panel.more")} aria-label={t("code.panel.more")}><Ellipsis size={14} /></Button>} />
        <PopoverContent class="w-56 p-1">
          <Show when={props.session}>
            <Show when={here()}>
              <Pressable class={ITEM_DE_MENU} onClick={() => run(openTaskFolder)}>{t("shell.folder.open")}</Pressable>
              <Pressable class={ITEM_DE_MENU} onClick={() => run(copyTaskPath)}>{t("shell.folder.copy")}</Pressable>
            </Show>
            <Pressable class={ITEM_DE_MENU} disabled={exporting()} onClick={() => run(exportChat)}>
              {exporting() ? t("code.panel.export_chat.busy") : t("code.panel.export_chat")}
            </Pressable>
          </Show>
          <Show when={openFiles()}>
            <Show when={props.session}><div class="my-1 h-px bg-border" /></Show>
            <Show when={activeFile() && here()}>
              <Pressable class={ITEM_DE_MENU} onClick={() => run(openOutside)}>{t("code.file.open_external")}</Pressable>
              <Pressable class={ITEM_DE_MENU} onClick={() => run(showInFolder)}>{t("code.panel.show_in_folder")}</Pressable>
            </Show>
            <Pressable class={ITEM_DE_MENU}
              onClick={() => { setOpen(false); props.files.close(props.panelKey, panel().tabs.map((tab) => tab.id)); }}>
              {t("code.panel.close_files")}
            </Pressable>
          </Show>
        </PopoverContent>
      </Popover>
    </Show>
  );
}
