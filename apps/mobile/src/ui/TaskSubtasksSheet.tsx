import { TEXT } from "@danil/design";
import { StyleSheet, Text, View } from "react-native";
import { cardOf, type Marks } from "../lib/cards";
import { taskKey, type Folder, type Task } from "../lib/engine";
import { folderByKey } from "../lib/folderIcon";
import { lang, t } from "../lib/i18n";
import { shortWhen } from "../lib/when";
import { openTask } from "./components";
import { Sheet } from "./Sheet";
import { TaskCard } from "./TaskCard";
import { useTheme } from "./theme";

/**
 * Bottom sheet displaying subtasks delegated by the current task.
 * Reuses the unified web-faithful `TaskCard` so subtasks match the sidebar and
 * desktop browser layout identically.
 * @layer organism — Hoja con las subtareas delegadas por la tarea actual.
 */
export function TaskSubtasksSheet({
  visible,
  subtasks,
  marks,
  folders,
  machineLabelOf,
  onClose,
}: {
  visible: boolean;
  subtasks: readonly Task[];
  marks: Marks;
  folders: readonly Folder[];
  machineLabelOf: (hostId: string) => string;
  onClose: () => void;
}) {
  const theme = useTheme();
  return (
    <Sheet visible={visible} title={t("task.tools.subtasks_title")} onClose={onClose}>
      <View style={styles.body}>
        {subtasks.length === 0 ? (
          <Text style={[styles.empty, { color: theme.textMuted }]}>{t("task.tools.empty")}</Text>
        ) : (
          subtasks.map((task) => (
            <TaskCard
              key={taskKey(task)}
              testID={`subtask-sheet-${task.id}`}
              surface="card"
              task={task}
              card={cardOf(task, marks)}
              folderOf={(key) => folderByKey(folders, key)}
              machineLabel={machineLabelOf(task.host)}
              when={shortWhen(task.last_turn_at ?? task.updated_at, lang)}
              online
              onPress={() => {
                onClose();
                openTask(task.host, task.workspace, task.folder, task.id);
              }}
            />
          ))
        )}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: {
    paddingHorizontal: 16,
    paddingBottom: 12,
    gap: 8,
  },
  empty: {
    fontSize: TEXT.body,
    paddingVertical: 12,
    textAlign: "center",
  },
});
