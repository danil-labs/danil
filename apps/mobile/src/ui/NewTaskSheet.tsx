import { carpetaFaltanteEnDisco, TEXT } from "@danil/design";
import { StyleSheet, Text, View } from "react-native";
import type { Folder } from "../lib/engine";
import { t } from "../lib/i18n";
import { FolderIcon } from "./FolderIcon";
import { Icon } from "./Icon";
import { Sheet, SheetOption } from "./Sheet";
import { useTheme } from "./theme";

/**
 * Hoja «Nueva tarea» (`+` en la sección Tareas), paridad con `TasksAddMenu` del escritorio:
 * - Chat sin carpeta
 * - Iniciar sesión en una carpeta añadida del workspace
 * - Acciones rápidas de carpeta soportadas en web móvil (GitHub, clonar desde URL, carpeta vacía)
 * @layer organism — Hoja «Nueva tarea» con sus orígenes.
 */
export function NewTaskSheet({
  visible,
  folders,
  machineLabelOf,
  multipleMachines,
  canAddFolder,
  hasGitHub,
  onClose,
  onNewChat,
  onNewTaskInFolder,
  onAddGitHub,
  onAddFromUrl,
  onAddEmptyFolder,
}: {
  visible: boolean;
  folders: readonly Folder[];
  machineLabelOf?: (hostId: string) => string;
  multipleMachines?: boolean;
  canAddFolder: boolean;
  hasGitHub: boolean;
  onClose: () => void;
  onNewChat: () => void;
  onNewTaskInFolder: (folder: Folder) => void;
  onAddGitHub: () => void;
  onAddFromUrl: () => void;
  onAddEmptyFolder: () => void;
}) {
  const theme = useTheme();
  const availableFolders = folders.filter((folder) => !carpetaFaltanteEnDisco(folder));

  return (
    <Sheet visible={visible} title={t("tasks.add.title")} onClose={onClose}>
      <View testID="new-task-sheet" style={styles.body}>
        <SheetOption
          testID="tasks-add-chat"
          icon="message-square"
          label={t("tasks.add.chat")}
          detail={t("tasks.add.no_folder")}
          onPress={() => {
            onClose();
            onNewChat();
          }}
        />

        <View style={[styles.rule, { backgroundColor: theme.border }]} />

        <Text style={[styles.groupTitle, { color: theme.textMuted }]}>{t("tasks.add.start_in")}</Text>
        {availableFolders.length === 0 ? (
          <Text style={[styles.empty, { color: theme.textMuted }]}>{t("tasks.add.folders_empty")}</Text>
        ) : (
          availableFolders.map((folder) => (
            <SheetOption
              key={folder.key}
              testID={`tasks-add-folder-${folder.id}`}
              left={<FolderIcon folder={folder} size={14} />}
              label={folder.name}
              detail={multipleMachines && machineLabelOf ? machineLabelOf(folder.host) : folder.working_directory ?? null}
              onPress={() => {
                onClose();
                onNewTaskInFolder(folder);
              }}
            />
          ))
        )}

        <View style={[styles.rule, { backgroundColor: theme.border }]} />

        {hasGitHub ? (
          <SheetOption
            testID="tasks-add-github"
            left={<Icon name="git-branch" size={16} color={theme.textMuted} />}
            label={t("tasks.add.github")}
            onPress={() => {
              onClose();
              onAddGitHub();
            }}
          />
        ) : null}
        <SheetOption
          testID="tasks-add-url"
          icon="globe"
          label={t("tasks.add.url")}
          disabled={!canAddFolder}
          onPress={() => {
            onClose();
            onAddFromUrl();
          }}
        />
        <SheetOption
          testID="tasks-add-empty"
          icon="folder"
          label={t("tasks.add.empty")}
          disabled={!canAddFolder}
          onPress={() => {
            onClose();
            onAddEmptyFolder();
          }}
        />
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: {
    paddingBottom: 10,
  },
  groupTitle: {
    fontSize: TEXT.caption,
    fontWeight: "600",
    paddingHorizontal: 18,
    paddingTop: 6,
    paddingBottom: 4,
  },
  empty: {
    fontSize: TEXT.ui,
    paddingHorizontal: 18,
    paddingVertical: 8,
  },
  rule: {
    height: StyleSheet.hairlineWidth,
    marginHorizontal: 18,
    marginVertical: 6,
  },
});
