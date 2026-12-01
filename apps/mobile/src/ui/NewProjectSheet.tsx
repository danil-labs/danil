import { TEXT } from "@terminus/design";
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { agentDisplayName, agentListKey } from "../lib/accountAgents";
import { failureText, type Agent, type Folder } from "../lib/engine";
import { t } from "../lib/i18n";
import type { CreateWorkspaceProjectInput, WorkspaceProject } from "../lib/workspaceProjects";
import { AgentAvatar } from "./AgentAvatar";
import { FolderIcon } from "./FolderIcon";
import { Icon } from "./Icon";
import { Sheet } from "./Sheet";
import { useTheme } from "./theme";

/**
 * Sheet modal para crear un Proyecto del workspace («Nuevo proyecto»):
 * nombre, repositorios/carpetas vinculados y Danil Bots asociados.
 */
export function NewProjectSheet({
  visible,
  folders,
  bots,
  onClose,
  onCreate,
  onCreated,
}: {
  visible: boolean;
  folders: readonly Folder[];
  bots: readonly Agent[];
  onClose: () => void;
  onCreate: (input: CreateWorkspaceProjectInput) => Promise<WorkspaceProject>;
  onCreated?: (project: WorkspaceProject) => void;
}) {
  const theme = useTheme();
  const [name, setName] = useState("");
  const [selectedFolders, setSelectedFolders] = useState<string[]>([]);
  const [selectedBots, setSelectedBots] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setName("");
    setSelectedFolders([]);
    setSelectedBots([]);
    setError(null);
  }, [visible]);

  const toggle = (list: string[], value: string) =>
    list.includes(value) ? list.filter((item) => item !== value) : [...list, value];

  const close = () => {
    if (busy) return;
    onClose();
  };

  const submit = async () => {
    const clean = name.trim();
    if (!clean || busy) return;
    setBusy(true);
    setError(null);
    try {
      const created = await onCreate({
        name: clean,
        folderIds: selectedFolders,
        botNames: selectedBots,
      });
      onClose();
      onCreated?.(created);
    } catch (cause) {
      setError(failureText(cause));
    } finally {
      setBusy(false);
    }
  };

  const canSubmit = Boolean(name.trim()) && !busy;

  return (
    <Sheet visible={visible} title={t("projects.new")} onClose={close}>
      <View testID="new-project-sheet" style={styles.body}>
        <View style={styles.field}>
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

        {folders.length > 0 ? (
          <View style={styles.field}>
            <Text style={[styles.label, { color: theme.textMuted }]}>{t("projects.folders")}</Text>
            <View style={[styles.checklist, { borderColor: theme.border, backgroundColor: theme.bg }]}>
              {folders.map((folder) => {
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
              })}
            </View>
          </View>
        ) : null}

        {bots.length > 0 ? (
          <View style={styles.field}>
            <Text style={[styles.label, { color: theme.textMuted }]}>{t("projects.bots")}</Text>
            <View style={[styles.checklist, { borderColor: theme.border, backgroundColor: theme.bg }]}>
              {bots.map((bot) => {
                const checked = selectedBots.includes(bot.name);
                return (
                  <Pressable
                    key={agentListKey(bot)}
                    testID={`new-project-bot-${bot.name}`}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked }}
                    disabled={busy}
                    onPress={() => setSelectedBots((prev) => toggle(prev, bot.name))}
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
                    <AgentAvatar name={bot.name} size={20} />
                    <Text numberOfLines={1} style={[styles.rowText, { color: theme.text }]}>
                      {agentDisplayName(bot)}
                    </Text>
                  </Pressable>
                );
              })}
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
            <Text style={[styles.btnText, { color: theme.onPrimary }]}>{t("projects.create")}</Text>
          </Pressable>
        </View>
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: {
    paddingHorizontal: 18,
    paddingBottom: 14,
    gap: 14,
  },
  field: {
    gap: 6,
  },
  label: {
    fontSize: TEXT.caption,
    fontWeight: "600",
  },
  input: {
    fontSize: 16,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    minHeight: 44,
  },
  checklist: {
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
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
    borderRadius: 4,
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
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryBtn: {
    flex: 1.4,
    minHeight: 44,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  btnText: {
    fontSize: 15,
    fontWeight: "600",
  },
});
