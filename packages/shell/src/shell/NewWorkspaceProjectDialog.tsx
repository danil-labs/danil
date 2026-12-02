import Check from "lucide-solid/icons/check";
import Trash2 from "lucide-solid/icons/trash-2";
import Upload from "lucide-solid/icons/upload";
import { createEffect, createMemo, createSignal, For, on, Show } from "solid-js";
import {
  machines,
  refetchMachines,
  runOn,
} from "../../../features/machines/src/queries/store";
import { capabilities } from "../../../host/src/platform";
import { Button } from "../../../ui/src/Button";
import { Dialog, DialogContent, DialogTitle } from "../../../ui/src/Dialog";
import { Input } from "../../../ui/src/Input";
import { enfocar } from "../../../ui/src/lib/focus";
import { t } from "../../../ui/src/lib/i18n";
import type { Project } from "../../../ui/src/lib/model";
import { resizeProjectIconImage } from "../../../ui/src/lib/projectImage";
import { cn } from "../../../ui/src/lib/utils";
import { ProjectGlyph, ProjectIconBadge } from "../../../ui/src/ProjectIcon";
import {
  DEFAULT_PROJECT_COLOR,
  DEFAULT_PROJECT_ICON,
  normalizeProjectColor,
  normalizeProjectIcon,
  normalizeProjectIconImage,
  PROJECT_COLOR_PALETTE,
  PROJECT_ICON_IDS,
  PROJECT_ICON_IMAGE_ACCEPT,
  type ProjectIconId,
  projectColorTint,
} from "../../../ui/src/projectIcons";
import { ProjectFoldersField } from "./ProjectFoldersField";
import { ProjectMachineField } from "./ProjectMachineField";
import {
  resolveInitialProjectMachineId,
  selectableProjectMachines,
} from "./project-machine";
import type {
  CreateWorkspaceProjectInput,
  WorkspaceProjectItem,
} from "./ProjectsSection";

/**
 * Modal for creating or editing a Workspace Project:
 * - Name + live icon/image preview badge
 * - Standard Lucide icon grid, curated color palette, and small square image upload (96x96 <= 64 KB)
 * - Target machine selector (cloud VM or local/paired computer)
 * - Searchable repository/folder checklist (no Danil Bots selector)
 */
export default function NewWorkspaceProjectDialog(props: {
  open: boolean;
  folders: Project[];
  /** Active workspace id, used to resolve the default target machine. */
  workspace?: string | null;
  /** When provided, dialog runs in Edit mode prefilled with this Project. */
  project?: WorkspaceProjectItem | null;
  onClose: () => void;
  onSave: (input: CreateWorkspaceProjectInput, projectId?: string) => void | Promise<void>;
}) {
  const [name, setName] = createSignal("");
  const [icon, setIcon] = createSignal<ProjectIconId>(DEFAULT_PROJECT_ICON);
  const [color, setColor] = createSignal<string>(DEFAULT_PROJECT_COLOR);
  const [iconImage, setIconImage] = createSignal<string | null>(null);
  const [imageError, setImageError] = createSignal<string | null>(null);
  const [selectedFolders, setSelectedFolders] = createSignal<string[]>([]);
  const [folderQuery, setFolderQuery] = createSignal("");
  const [busyImage, setBusyImage] = createSignal(false);
  const [selectedMachineId, setSelectedMachineId] = createSignal<string | null>(null);
  const [machineTouched, setMachineTouched] = createSignal(false);
  let fileInput: HTMLInputElement | undefined;

  const isEdit = () => Boolean(props.project);
  const availableMachines = createMemo(() =>
    selectableProjectMachines(machines(), Boolean(capabilities().nativeWindow)),
  );
  const selectedMachine = createMemo(
    () =>
      availableMachines().find((m) => m.id === selectedMachineId()) ??
      availableMachines()[0] ??
      null,
  );

  const dialogTarget = createMemo(
    () => [props.open, props.project] as const,
    undefined,
    { equals: (a, b) => a[0] === b[0] && a[1] === b[1] },
  );

  createEffect(
    on(
      dialogTarget,
      ([open, current]) => {
        if (!open) return;
        setName(current?.name ?? "");
        setIcon(normalizeProjectIcon(current?.icon));
        setColor(normalizeProjectColor(current?.color));
        setIconImage(normalizeProjectIconImage(current?.iconImage));
        setSelectedFolders(current?.folderIds ? [...current.folderIds] : []);
        setFolderQuery("");
        setImageError(null);
        setMachineTouched(false);
        setSelectedMachineId(
          resolveInitialProjectMachineId(
            availableMachines(),
            current?.machineId,
            runOn(props.workspace ?? null),
          ),
        );
        void refetchMachines();
      },
    ),
  );

  createEffect(() => {
    if (!props.open || machineTouched()) return;
    const next = resolveInitialProjectMachineId(
      availableMachines(),
      props.project?.machineId,
      runOn(props.workspace ?? null),
    );
    if (next && next !== selectedMachineId()) setSelectedMachineId(next);
  });

  const toggleFolder = (id: string) =>
    setSelectedFolders((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );

  const close = () => {
    setImageError(null);
    props.onClose();
  };

  const handleFileChange = async (file: File | undefined) => {
    if (!file) return;
    setImageError(null);
    setBusyImage(true);
    try {
      const dataUrl = await resizeProjectIconImage(file);
      setIconImage(dataUrl);
    } catch {
      setImageError(t("shell.sidebar.projects_image_error"));
    } finally {
      setBusyImage(false);
      if (fileInput) fileInput.value = "";
    }
  };

  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    const trimmed = name().trim();
    if (!trimmed || busyImage()) return;
    const chosenMachineId = selectedMachine()?.id ?? selectedMachineId() ?? undefined;
    void props.onSave(
      {
        name: trimmed,
        icon: icon(),
        color: color(),
        iconImage: iconImage(),
        folderIds: selectedFolders(),
        ...(chosenMachineId ? { machineId: chosenMachineId } : {}),
      },
      props.project?.id,
    );
    close();
  };

  return (
    <Dialog open={props.open} onOpenChange={(next) => { if (!next) close(); }}>
      <DialogContent class="max-w-[480px]" data-new-workspace-project-dialog="">
        <DialogTitle class="m-0 text-lead font-semibold">
          {isEdit() ? t("shell.sidebar.projects_edit") : t("shell.sidebar.projects_new")}
        </DialogTitle>
        <form class="grid gap-3.5 pt-3" onSubmit={submit}>
          {/* Live preview badge + Name input */}
          <div class="flex items-end gap-3">
            <div class="shrink-0 pb-0.5" data-project-preview-badge="">
              <ProjectIconBadge
                icon={icon()}
                color={color()}
                iconImage={iconImage()}
                size={40}
                class="rounded-[10px] border border-border"
              />
            </div>
            <label class="grid min-w-0 flex-1 gap-1 text-ui">
              <span class="text-caption font-medium text-neutral-500">
                {t("shell.sidebar.projects_name")}
              </span>
              <Input
                ref={enfocar}
                data-project-name-input=""
                value={name()}
                placeholder={t("shell.sidebar.projects_name")}
                onInput={(e) => setName(e.currentTarget.value)}
              />
            </label>
          </div>

          {/* Icon + Color + Small Image Upload */}
          <div class="grid gap-2" data-project-appearance="">
            <div class="flex items-center justify-between gap-2">
              <span class="text-caption font-medium text-neutral-500">
                {t("shell.sidebar.projects_icon")}
              </span>
              <div class="flex items-center gap-1.5">
                <input
                  ref={fileInput}
                  type="file"
                  accept={PROJECT_ICON_IMAGE_ACCEPT}
                  data-project-image-input=""
                  class="sr-only"
                  onChange={(e) => void handleFileChange(e.currentTarget.files?.[0])}
                />
                <Button
                  type="button"
                  variant="outline"
                  size="compact"
                  data-project-upload-image=""
                  disabled={busyImage()}
                  onClick={() => fileInput?.click()}
                >
                  <Upload size={12} aria-hidden="true" />
                  <span>{t("shell.sidebar.projects_image_upload")}</span>
                </Button>
                <Show when={iconImage()}>
                  <Button
                    type="button"
                    variant="ghost"
                    size="compact"
                    data-project-remove-image=""
                    onClick={() => {
                      setIconImage(null);
                      setImageError(null);
                    }}
                  >
                    <Trash2 size={12} aria-hidden="true" />
                    <span>{t("shell.sidebar.projects_image_remove")}</span>
                  </Button>
                </Show>
              </div>
            </div>

            <Show when={imageError()}>
              {(message) => (
                <p
                  role="alert"
                  data-project-image-error=""
                  class="m-0 text-caption text-danger"
                >
                  {message()}
                </p>
              )}
            </Show>

            {/* Curated hex color palette */}
            <div class="flex flex-wrap items-center gap-1.5" data-project-color-picker="">
              <For each={PROJECT_COLOR_PALETTE}>
                {(hex) => {
                  const active = () => !iconImage() && color() === hex;
                  return (
                    <button
                      type="button"
                      data-project-color={hex}
                      aria-label={hex}
                      aria-pressed={active()}
                      onClick={() => {
                        setColor(hex);
                        if (iconImage()) setIconImage(null);
                      }}
                      class={cn(
                        "grid size-6 shrink-0 cursor-pointer place-items-center rounded-full border-0 transition-transform hover:scale-110 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
                        active() && "ring-2 ring-neutral-950 ring-offset-2 ring-offset-surface-raised",
                      )}
                      style={{ "background-color": hex }}
                    >
                      <Show when={active()}>
                        <Check size={12} stroke-width={3} class="text-white" aria-hidden="true" />
                      </Show>
                    </button>
                  );
                }}
              </For>
            </div>

            {/* Standard Lucide icon grid */}
            <div
              data-project-icon-picker=""
              class="grid grid-cols-8 gap-1 rounded-md border border-border bg-surface p-1.5"
            >
              <For each={PROJECT_ICON_IDS}>
                {(id) => {
                  const active = () => !iconImage() && icon() === id;
                  return (
                    <button
                      type="button"
                      data-project-icon={id}
                      aria-label={id}
                      aria-pressed={active()}
                      onClick={() => {
                        setIcon(id);
                        if (iconImage()) setIconImage(null);
                      }}
                      class={cn(
                        "grid h-8 cursor-pointer place-items-center rounded-md border border-transparent bg-transparent text-neutral-500 transition-colors hover:bg-surface-muted hover:text-neutral-950 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-primary",
                        active() && "border-border-strong",
                      )}
                      style={
                        active()
                          ? { "background-color": projectColorTint(color(), "24"), color: color() }
                          : undefined
                      }
                    >
                      <ProjectGlyph icon={id} size={15} />
                    </button>
                  );
                }}
              </For>
            </div>
          </div>

          {/* Target machine selector (Desktop & Web) */}
          <ProjectMachineField
            options={availableMachines()}
            allMachines={machines()}
            selectedId={selectedMachine()?.id ?? selectedMachineId()}
            onOpen={() => {
              void refetchMachines();
            }}
            onSelect={(id) => {
              setMachineTouched(true);
              setSelectedMachineId(id);
            }}
          />

          {/* Searchable Repositories / Folders picker */}
          <ProjectFoldersField
            folders={props.folders}
            query={folderQuery()}
            onQuery={setFolderQuery}
            selectedIds={selectedFolders()}
            onToggle={toggleFolder}
            selectedMachine={selectedMachine()}
            allMachines={machines()}
          />

          <div class="flex items-center justify-end gap-2 pt-1">
            <Button type="button" variant="ghost" size="sm" onClick={close}>
              {t("shell.sidebar.projects_cancel")}
            </Button>
            <Button type="submit" size="sm" disabled={!name().trim() || busyImage()}>
              {isEdit() ? t("shell.sidebar.projects_save") : t("shell.sidebar.projects_create")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
