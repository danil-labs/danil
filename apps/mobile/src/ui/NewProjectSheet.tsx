import { DEFAULT_PROJECT_COLOR, DEFAULT_PROJECT_ICON, filterFoldersByQuery, normalizeProjectColor, normalizeProjectIcon, normalizeProjectIconImage, PROJECT_COLOR_PALETTE, PROJECT_ICON_IDS, PROJECT_ICON_IMAGE_ACCEPT, RADIUS, projectColorTint, TEXT, type ProjectIconId } from "@danil/design";
import { useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { failureText, type Folder } from "../lib/engine";
import type { Host } from "../lib/hosts";
import { t, w } from "../lib/i18n";
import { resizeProjectIconImage } from "../lib/projectImage";
import {
  foldersForProjectHost,
  resolveInitialProjectHostId,
  type CreateWorkspaceProjectInput,
  type WorkspaceProject,
} from "../lib/workspaceProjects";
import { FolderIcon } from "./FolderIcon";
import { Icon } from "./Icon";
import { ProjectBadge } from "./ProjectBadge";
import { Sheet } from "./Sheet";
import { ON_COLOR, RADIUS_FULL, TEXT_INPUT, useTheme } from "./theme";

/**
 * Sheet modal para crear o editar un Proyecto del workspace («Nuevo proyecto» / «Editar proyecto»):
 * nombre con insignia en vivo, ícono Lucide + color o imagen pequeña 96x96, y buscador instantáneo
 * de repositorios/carpetas (sin selector de Danil Bots).
 * @layer organism — Hoja para crear o editar un proyecto del workspace.
 */
export function NewProjectSheet({
  visible,
  folders,
  hosts = [],
  defaultHostId = null,
  project,
  onClose,
  onSave,
  onCreate,
  onCreated,
}: {
  visible: boolean;
  folders: readonly Folder[];
  /** Available target machines (cloud VM or local/paired computer) for the current workspace. */
  hosts?: readonly Pick<Host, "id" | "label" | "power" | "managed">[];
  /** Preferred/current host id when creating a new Project. */
  defaultHostId?: string | null;
  /** Cuando viene definido, el sheet opera en modo edición precargado con este Proyecto. */
  project?: WorkspaceProject | null;
  onClose: () => void;
  onSave?: (input: CreateWorkspaceProjectInput, projectId?: string) => Promise<WorkspaceProject | null>;
  onCreate?: (input: CreateWorkspaceProjectInput) => Promise<WorkspaceProject>;
  onCreated?: (project: WorkspaceProject) => void;
}) {
  const theme = useTheme();
  const [name, setName] = useState("");
  const [icon, setIcon] = useState<ProjectIconId>(DEFAULT_PROJECT_ICON);
  const [color, setColor] = useState<string>(DEFAULT_PROJECT_COLOR);
  const [iconImage, setIconImage] = useState<string | null>(null);
  const [selectedHostId, setSelectedHostId] = useState<string | null>(null);
  const [hostTouched, setHostTouched] = useState(false);
  const [selectedFolders, setSelectedFolders] = useState<string[]>([]);
  const [folderQuery, setFolderQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isEdit = Boolean(project);

  useEffect(() => {
    if (!visible) return;
    setName(project?.name ?? "");
    setIcon(normalizeProjectIcon(project?.icon));
    setColor(normalizeProjectColor(project?.color));
    setIconImage(normalizeProjectIconImage(project?.iconImage));
    setSelectedHostId(null);
    setHostTouched(false);
    setSelectedFolders(project?.folderIds ? [...project.folderIds] : []);
    setFolderQuery("");
    setError(null);
  }, [visible, project]);

  const activeHostId = useMemo(
    () =>
      hostTouched
        ? selectedHostId
        : (selectedHostId ?? resolveInitialProjectHostId(hosts, project?.machineId, defaultHostId)),
    [hostTouched, selectedHostId, hosts, project?.machineId, defaultHostId],
  );

  const scopedFolders = useMemo(
    () => foldersForProjectHost(folders, activeHostId, selectedFolders),
    [folders, activeHostId, selectedFolders],
  );

  const filteredFolders = useMemo(
    () => filterFoldersByQuery(scopedFolders, folderQuery),
    [scopedFolders, folderQuery],
  );

  const toggle = (list: string[], value: string) =>
    list.includes(value) ? list.filter((item) => item !== value) : [...list, value];

  const close = () => {
    if (busy) return;
    onClose();
  };

  const pickImage = () => {
    if (busy || typeof document === "undefined") return;
    const input = document.createElement("input");
    input.type = "file";
    input.accept = PROJECT_ICON_IMAGE_ACCEPT;
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return;
      setBusy(true);
      setError(null);
      void resizeProjectIconImage(file)
        .then((dataUrl) => setIconImage(dataUrl))
        .catch(() => setError(t("projects.image_error")))
        .finally(() => setBusy(false));
    };
    input.click();
  };

  const submit = async () => {
    const clean = name.trim();
    if (!clean || busy) return;
    setBusy(true);
    setError(null);
    const payload: CreateWorkspaceProjectInput = {
      name: clean,
      icon,
      color,
      iconImage,
      folderIds: selectedFolders,
      ...(activeHostId ? { machineId: activeHostId } : {}),
    };
    try {
      const saved = onSave
        ? await onSave(payload, project?.id)
        : onCreate
          ? await onCreate(payload)
          : null;
      onClose();
      if (saved && !isEdit) onCreated?.(saved);
    } catch (cause) {
      setError(failureText(cause));
    } finally {
      setBusy(false);
    }
  };

  const canSubmit = Boolean(name.trim()) && !busy;

  return (
    <Sheet visible={visible} title={isEdit ? t("projects.edit") : t("projects.new")} onClose={close}>
      <View testID="new-project-sheet" style={styles.body}>
        {/* Live preview badge + Name input */}
        <View style={styles.nameRow}>
          <View style={styles.previewWrap}>
            <ProjectBadge
              testID="new-project-preview"
              icon={icon}
              color={color}
              iconImage={iconImage}
              size={44}
              radius={12}
            />
          </View>
          <View style={styles.nameCol}>
            <Text style={[styles.label, { color: theme.textMuted }]}>{t("projects.name")}</Text>
            <TextInput
              testID="new-project-name"
              autoFocus
              value={name}
              onChangeText={setName}
              onSubmitEditing={() => void submit()}
              placeholder={t("projects.name")}
              placeholderTextColor={theme.textMuted}
              editable={!busy}
              returnKeyType="done"
              style={[
                styles.input,
                { color: theme.text, backgroundColor: theme.muted, borderColor: theme.border },
              ]}
            />
          </View>
        </View>

        {/* Icon + Color + Small Image Upload */}
        <View style={styles.field} testID="new-project-appearance">
          <View style={styles.fieldHeader}>
            <Text style={[styles.label, { color: theme.textMuted }]}>{t("projects.icon")}</Text>
            <View style={styles.imageActions}>
              <Pressable
                testID="new-project-upload-image"
                accessibilityRole="button"
                disabled={busy}
                onPress={pickImage}
                style={({ pressed }) => [
                  styles.smallBtn,
                  { borderColor: theme.border, backgroundColor: pressed ? theme.muted : "transparent" },
                ]}
              >
                <Icon name="upload" size={12} color={theme.text} />
                <Text style={[styles.smallBtnText, { color: theme.text }]}>
                  {t("projects.image_upload")}
                </Text>
              </Pressable>
              {iconImage ? (
                <Pressable
                  testID="new-project-remove-image"
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={() => setIconImage(null)}
                  style={({ pressed }) => [
                    styles.smallBtn,
                    { borderColor: theme.border, backgroundColor: pressed ? theme.muted : "transparent" },
                  ]}
                >
                  <Icon name="trash-2" size={12} color={theme.textMuted} />
                  <Text style={[styles.smallBtnText, { color: theme.textMuted }]}>
                    {t("projects.image_remove")}
                  </Text>
                </Pressable>
              ) : null}
            </View>
          </View>

          {/* Curated 12-color palette */}
          <View style={styles.colorRow} testID="new-project-colors">
            {PROJECT_COLOR_PALETTE.map((hex) => {
              const active = !iconImage && color === hex;
              return (
                <Pressable
                  key={hex}
                  testID={`new-project-color-${hex.slice(1)}`}
                  accessibilityRole="button"
                  accessibilityLabel={hex}
                  accessibilityState={{ selected: active }}
                  disabled={busy}
                  onPress={() => {
                    setColor(hex);
                    if (iconImage) setIconImage(null);
                  }}
                  style={[
                    styles.colorSwatch,
                    { backgroundColor: hex },
                    active ? { borderColor: theme.text, borderWidth: 2 } : null,
                  ]}
                >
                  {active ? <Icon name="check" size={13} color={ON_COLOR} strokeWidth={3} /> : null}
                </Pressable>
              );
            })}
          </View>

          {/* Standard Lucide icon grid */}
          <View
            testID="new-project-icons"
            style={[styles.iconGrid, { borderColor: theme.border, backgroundColor: theme.bg }]}
          >
            {PROJECT_ICON_IDS.map((id) => {
              const active = !iconImage && icon === id;
              return (
                <Pressable
                  key={id}
                  testID={`new-project-icon-${id}`}
                  accessibilityRole="button"
                  accessibilityLabel={id}
                  accessibilityState={{ selected: active }}
                  disabled={busy}
                  onPress={() => {
                    setIcon(id);
                    if (iconImage) setIconImage(null);
                  }}
                  style={({ pressed }) => [
                    styles.iconCell,
                    active
                      ? { backgroundColor: projectColorTint(color, "28"), borderColor: color }
                      : pressed
                        ? { backgroundColor: theme.muted, borderColor: "transparent" }
                        : { borderColor: "transparent" },
                  ]}
                >
                  <Icon name={id} size={16} color={active ? color : theme.textMuted} />
                </Pressable>
              );
            })}
          </View>
        </View>

        {/* Target machine selector (cloud VM or local/paired computer) */}
        {hosts.length > 0 ? (
          <View style={styles.field} testID="new-project-machines">
            <Text style={[styles.label, { color: theme.textMuted }]}>{w("shell.machines.label")}</Text>
            <View style={styles.hostRow}>
              {hosts.map((h) => {
                const selected = h.id === activeHostId;
                const online = h.power() === "on";
                return (
                  <Pressable
                    key={h.id}
                    testID={`new-project-machine-${h.id}`}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    disabled={busy}
                    onPress={() => {
                      setHostTouched(true);
                      setSelectedHostId(h.id);
                    }}
                    style={({ pressed }) => [
                      styles.hostChip,
                      {
                        borderColor: selected ? theme.primary : theme.border,
                        backgroundColor: selected
                          ? theme.primary
                          : pressed
                            ? theme.muted
                            : theme.bg,
                      },
                    ]}
                  >
                    <Icon
                      name={h.managed ? "server" : "laptop"}
                      size={13}
                      color={selected ? theme.onPrimary : theme.textMuted}
                    />
                    <View
                      style={[
                        styles.hostDot,
                        {
                          backgroundColor: online
                            ? theme.success
                            : selected
                              ? theme.onPrimary
                              : theme.textMuted,
                          opacity: online ? 1 : 0.45,
                        },
                      ]}
                    />
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.hostChipText,
                        { color: selected ? theme.onPrimary : theme.text },
                      ]}
                    >
                      {h.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        ) : null}

        {/* Searchable Repo / Folder checklist */}
        {scopedFolders.length > 0 ? (
          <View style={styles.field} testID="new-project-folders">
            <Text style={[styles.label, { color: theme.textMuted }]}>{t("projects.folders")}</Text>
            <View
              style={[
                styles.searchWrap,
                { backgroundColor: theme.muted, borderColor: theme.border },
              ]}
            >
              <Icon name="search" size={14} color={theme.textMuted} />
              <TextInput
                testID="new-project-folder-search"
                value={folderQuery}
                onChangeText={setFolderQuery}
                placeholder={t("projects.folders_search")}
                placeholderTextColor={theme.textMuted}
                editable={!busy}
                style={[styles.searchInput, { color: theme.text }]}
              />
            </View>
            <View style={[styles.checklist, { borderColor: theme.border, backgroundColor: theme.bg }]}>
              {filteredFolders.length === 0 ? (
                <Text testID="new-project-folders-empty" style={[styles.noMatch, { color: theme.textMuted }]}>
                  {t("projects.folders_no_match")}
                </Text>
              ) : (
                filteredFolders.map((folder) => {
                  const checked = selectedFolders.includes(folder.id);
                  return (
                    <Pressable
                      key={folder.key}
                      testID={`new-project-folder-${folder.id}`}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked }}
                      disabled={busy}
                      onPress={() => setSelectedFolders((prev) => toggle(prev, folder.id))}
                      style={({ pressed }) => [
                        styles.checkRow,
                        pressed ? { backgroundColor: theme.muted } : null,
                      ]}
                    >
                      <View
                        style={[
                          styles.box,
                          {
                            borderColor: checked ? theme.text : theme.textMuted,
                            backgroundColor: checked ? theme.text : "transparent",
                          },
                        ]}
                      >
                        {checked ? <Icon name="check" size={12} color={theme.bg} strokeWidth={3} /> : null}
                      </View>
                      <FolderIcon folder={folder} size={14} />
                      <Text numberOfLines={1} style={[styles.rowText, { color: theme.text }]}>
                        {folder.name}
                      </Text>
                    </Pressable>
                  );
                })
              )}
            </View>
          </View>
        ) : null}

        {error ? (
          <Text accessibilityRole="alert" style={[styles.error, { color: theme.error }]}>
            {error}
          </Text>
        ) : null}

        <View style={styles.actions}>
          <Pressable
            testID="new-project-cancel"
            accessibilityRole="button"
            disabled={busy}
            onPress={close}
            style={({ pressed }) => [
              styles.secondaryBtn,
              { borderColor: theme.border, backgroundColor: pressed ? theme.muted : "transparent" },
            ]}
          >
            <Text style={[styles.btnText, { color: theme.text }]}>{t("task.header.cancel")}</Text>
          </Pressable>
          <Pressable
            testID="new-project-submit"
            accessibilityRole="button"
            disabled={!canSubmit}
            onPress={() => void submit()}
            style={({ pressed }) => [
              styles.primaryBtn,
              {
                backgroundColor: theme.primary,
                opacity: !canSubmit ? 0.5 : pressed ? 0.88 : 1,
              },
            ]}
          >
            <Text style={[styles.btnText, { color: theme.onPrimary }]}>
              {isEdit ? t("projects.save") : t("projects.create")}
            </Text>
          </Pressable>
        </View>
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: {
    paddingHorizontal: 18,
    paddingBottom: 16,
    gap: 14,
  },
  nameRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 12,
  },
  previewWrap: {
    paddingBottom: 1,
  },
  nameCol: {
    flex: 1,
    gap: 6,
  },
  field: {
    gap: 8,
  },
  fieldHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  label: {
    fontSize: TEXT.caption,
    fontWeight: "600",
  },
  input: {
    fontSize: TEXT_INPUT,
    borderRadius: RADIUS.lg,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    minHeight: 44,
  },
  imageActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  smallBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: RADIUS.lg,
    borderWidth: StyleSheet.hairlineWidth,
  },
  smallBtnText: {
    fontSize: TEXT.caption,
    fontWeight: "500",
  },
  colorRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  colorSwatch: {
    width: 26,
    height: 26,
    borderRadius: RADIUS_FULL,
    alignItems: "center",
    justifyContent: "center",
  },
  iconGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 4,
    padding: 6,
    borderRadius: RADIUS.lg,
    borderWidth: StyleSheet.hairlineWidth,
  },
  iconCell: {
    width: 38,
    height: 36,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  hostRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  hostChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    minHeight: 34,
    maxWidth: "100%",
    borderRadius: RADIUS_FULL,
    borderWidth: StyleSheet.hairlineWidth,
  },
  hostDot: {
    width: 7,
    height: 7,
    borderRadius: RADIUS_FULL,
  },
  hostChipText: {
    fontSize: TEXT.ui,
    fontWeight: "500",
    flexShrink: 1,
  },
  searchWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderRadius: RADIUS.lg,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 10,
    minHeight: 38,
  },
  searchInput: {
    flex: 1,
    fontSize: TEXT.body,
    paddingVertical: 6,
  },
  checklist: {
    borderRadius: RADIUS.lg,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
  },
  noMatch: {
    fontSize: TEXT.caption,
    textAlign: "center",
    paddingVertical: 14,
  },
  checkRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 12,
    minHeight: 42,
  },
  box: {
    width: 18,
    height: 18,
    borderRadius: RADIUS.sm,
    borderWidth: 1.5,
    alignItems: "center",
    justifyContent: "center",
  },
  rowText: {
    flex: 1,
    fontSize: TEXT.body,
  },
  error: {
    fontSize: TEXT.ui,
  },
  actions: {
    flexDirection: "row",
    gap: 10,
    paddingTop: 4,
  },
  secondaryBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: RADIUS.lg,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryBtn: {
    flex: 1.4,
    minHeight: 44,
    borderRadius: RADIUS.lg,
    alignItems: "center",
    justifyContent: "center",
  },
  btnText: {
    fontSize: TEXT.lead,
    fontWeight: "600",
  },
});
