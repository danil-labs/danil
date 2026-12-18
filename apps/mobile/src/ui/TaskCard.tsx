import { RADIUS, TEXT, agentMarkId, markedState } from "@danil/design";
import { type CardPull, type TaskCard as Card, type PullTone, cardPull, canFinishTask, type TaskGit, taskTitle } from "@danil/tasks";
import * as Haptics from "expo-haptics";
import { memo } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { secondLine } from "../lib/cardLine";
import { sameCard } from "../lib/reconcile";
import type { Folder, Task } from "../lib/engine";
import { lang, t, w } from "../lib/i18n";
import { AgentAvatar } from "./AgentAvatar";
import { BrandMark } from "./BrandMark";
import { FolderIcon } from "./FolderIcon";
import { Icon, type IconName } from "./Icon";
import { TaskMark } from "./TaskStatus";
import { type Theme, useTheme } from "./theme";

/**
 * La chapa de la máquina que corre la tarea, como `MachineChip` del escritorio:
 * el servidor y su nombre; apagada, más tenue (nunca como error).
 * @layer atom — Chapa de la máquina que corre una tarea.
 */
export function MachineChip({ name, on, size = 12 }: { name: string; on: boolean; size?: number }) {
  const theme = useTheme();
  return (
    <View style={[styles.chip, { opacity: on ? 1 : 0.6 }]} accessibilityLabel={on ? name : w("shell.machines.task_off", { name })}>
      <Icon name="server" size={Math.max(11, size)} color={theme.textMuted} />
      <Text numberOfLines={1} style={[styles.meta, { color: theme.textMuted, minWidth: 0, flexShrink: 1, fontSize: size }]}>
        {name}
      </Text>
    </View>
  );
}

const PULL_ICONS: Record<CardPull["state"], IconName> = {
  open: "git-pull-request",
  draft: "git-pull-request-draft",
  closed: "git-pull-request-closed",
  merged: "git-merge",
  merged_other_head: "git-branch",
};

const toneColor = (theme: Theme, tone: PullTone) =>
  tone === "open" ? theme.unseenMark : tone === "closed" || tone === "failure" ? theme.failedMark : tone === "merged" ? theme.merged : theme.textMuted;

/**
 * El PR de la tarea, como `ChipDeGit` del riel: su icono y `#número`, rojo si el CI falló.
 * @layer atom — Chapa del PR de una tarea con su estado de CI.
 */
export function PullChip({ pull, git, compact = false }: { pull: CardPull; git?: TaskGit | null; compact?: boolean }) {
  const theme = useTheme();
  const checks = git?.pull_known && git.head === git.pull?.head_sha ? git.pull?.checks : undefined;
  const state = t(`task.git.${pull.state}`);
  const checkLabel = !git?.stale && (pull.state === "open" || pull.state === "draft") && (checks === "pending" || checks === "failure") ? t(`task.git.checks.${checks}`) : state;
  const label = git?.stale ? t("task.git.stale_short") : checkLabel;
  return (
    <View testID="task-pull" style={[styles.chip, { minWidth: 0, maxWidth: 180, gap: compact ? 3 : 4 }]} accessibilityLabel={`#${pull.number}, ${state}${label === state ? "" : `, ${label}`}`}>
      <Icon name={PULL_ICONS[pull.state]} size={11} color={toneColor(theme, pull.tone)} />
      <Text numberOfLines={1} style={[styles.meta, { minWidth: 0, flexShrink: 1, fontSize: compact ? TEXT.caption : TEXT.label, color: toneColor(theme, pull.numberTone) }]}>
        #{pull.number}{compact ? "" : ` · ${label}`}
      </Text>
      {compact && (git?.stale ? <Icon name="clock" size={11} color={theme.textMuted} /> : pull.state === "open" && git?.head === git?.pull?.head_sha ? (
        git?.pull?.review === "changes_requested" ? <Icon name="message-square-warning" size={11} color={theme.warningStrong} /> : checks === "failure" ? <Icon name="circle-x" size={11} color={theme.failedMark} /> : checks === "pending" ? <Icon name="circle-dashed" size={11} color={theme.warningStrong} /> : git?.pull?.review === "approved" ? <Icon name="user-check" size={11} color={theme.unseenMark} /> : checks === "success" ? <Icon name="circle-check" size={11} color={theme.unseenMark} /> : null
      ) : null)}
    </View>
  );
}

type TaskCardProps = {
  task: Task;
  card: Card;
  git?: TaskGit | null;
  folderOf: (key: string) => Folder | undefined;
  onPress: () => void;
  onLongPress?: () => void;
  onFinish?: () => void;
  online: boolean;
  /** La hora corta a la derecha («2 min»); el menú queda en la pulsación larga. */
  when?: string;
  /** Una etiqueta al final de la segunda línea («Archivada» en Buscar). */
  tag?: string;
  /** Nombre explícito de máquina cuando se quiere mostrar siempre (igual que en el riel web). */
  machineLabel?: string | null;
  /** `"card"` añade marco sutil redondeado (drawer, agente, subtareas); `"row"` es fila plana. */
  surface?: "row" | "card";
  /** Resalta la tarea abierta actualmente en el drawer. */
  active?: boolean;
  testID?: string;
};

const sameFolder = (a: Folder | undefined, b: Folder | undefined) =>
  a?.key === b?.key && a?.name === b?.name && a?.kind === b?.kind && a?.cloud === b?.cloud;

const sameProps = (a: TaskCardProps, b: TaskCardProps) =>
  a.task === b.task &&
  a.git === b.git &&
  a.online === b.online &&
  a.when === b.when &&
  a.tag === b.tag &&
  a.machineLabel === b.machineLabel &&
  a.surface === b.surface &&
  a.active === b.active &&
  a.testID === b.testID &&
  !a.onFinish === !b.onFinish &&
  !a.onLongPress === !b.onLongPress &&
  sameCard(a.card, b.card) &&
  sameFolder(a.card.folder ? a.folderOf(a.card.folder) : undefined, b.card.folder ? b.folderOf(b.card.folder) : undefined);

/**
 * Tarjeta de tarea con estructura idéntica a la web de escritorio (`sessions-card.tsx`):
 * - Columna principal:
 *   1. `[AgentAvatar 16px?]  Título` (+ pin opcional)
 *   2. `[BrandMark 13px]  [FolderIcon + carpeta]  [Server + máquina]  [Git PR/rama]`
 * - Columna derecha (`.task-card-end`):
 *   1. Estado (`TaskMark`: órbita si corre, punto de señal si espera/falló/sin leer)
 *   2. Hora corta tabular (`tabular-nums`)
 * @layer organism — Tarjeta de una tarea en la lista, con su agente, título y estado.
 */
export const TaskCard = memo(TaskCardView, sameProps);

function TaskCardView({
  task,
  card,
  git: observed,
  folderOf,
  onPress,
  onLongPress,
  onFinish,
  online,
  when,
  tag,
  machineLabel,
  surface = "row",
  active = false,
  testID,
}: TaskCardProps) {
  const theme = useTheme();
  const git = observed && !online ? { ...observed, stale: true } : observed;
  const folder = card.folder ? folderOf(card.folder) ?? { id: card.folder, key: card.folder, host: task.host, name: card.folder } : null;
  const pull = cardPull(git);
  const chips = secondLine(card, pull);
  const ready = online && canFinishTask(task, git, card.activity.viva || card.activity.aprobando);
  const branch = !git?.shared_with ? git?.branch : null;
  const kn = git?.kind === "kn" && !git.shared_with ? git.kn : null;
  const providerId = card.mark ?? card.provider ?? task.provider ?? null;
  const hasBrandMark = Boolean(providerId && (providerId === "danil" || agentMarkId(providerId)));
  const machine = card.machine ?? (machineLabel ? { id: machineLabel, on: online } : null);
  const showMachine = Boolean(machine && (chips.includes("machine") || machineLabel));

  const cardBaseBg = theme.dark ? "rgba(255,255,255,0.055)" : "rgba(15,23,42,0.038)";
  const cardActiveBg = theme.dark ? "rgba(255,255,255,0.11)" : "rgba(15,23,42,0.075)";
  const cardPressedBg = theme.dark ? "rgba(255,255,255,0.09)" : "rgba(15,23,42,0.065)";

  return (
    <Pressable
      testID={testID ?? `task-${task.host}-${task.id}`}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      onLongPress={
        onLongPress
          ? () => {
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
              onLongPress();
            }
          : undefined
      }
      delayLongPress={350}
      accessibilityActions={onLongPress ? [{ name: "longpress", label: t("task.actions.menu") }] : undefined}
      onAccessibilityAction={(event) => {
        if (event.nativeEvent.actionName === "longpress") onLongPress?.();
      }}
      android_ripple={{ color: theme.border }}
      style={({ pressed }) =>
        surface === "card"
          ? [
              styles.framedCard,
              {
                backgroundColor: active ? cardActiveBg : pressed ? cardPressedBg : cardBaseBg,
                borderColor: active ? theme.borderStrong : theme.border,
              },
            ]
          : [
              styles.rowCard,
              { backgroundColor: active ? cardActiveBg : pressed && Platform.OS !== "android" ? theme.border : "transparent" },
            ]
      }
    >
      <View style={styles.main}>
        <View style={styles.titleRow}>
          {task.agent ? (
            <View testID="task-agent" style={styles.agentFace}>
              <AgentAvatar name={task.agent} size={16} />
            </View>
          ) : null}
          <Text numberOfLines={1} style={[styles.title, { color: theme.text }]}>
            {taskTitle(lang, task) || task.id}
          </Text>
          {card.pinned ? (
            <View accessibilityRole="image" accessibilityLabel={w("projects.sessions.pinned")}>
              <Icon name="pin" size={12} color={theme.textMuted} />
            </View>
          ) : null}
        </View>

        <View style={styles.metaRow}>
          <View
            testID="task-provider"
            accessibilityRole="image"
            accessibilityLabel={providerId ?? t("home.title")}
            {...(Platform.OS === "web" && providerId ? { title: providerId } : {})}
            style={[styles.provider, task.agent ? styles.providerAligned : null]}
          >
            {hasBrandMark ? (
              <BrandMark id={providerId} size={13} color={theme.textMuted} />
            ) : (
              <Icon name="message-square" size={12} color={theme.textMuted} />
            )}
          </View>

          {chips.includes("folder") && folder ? (
            <View testID="task-folder" style={styles.slot} accessibilityLabel={folder.name}>
              <FolderIcon folder={folder} size={12} />
              <Text numberOfLines={1} style={[styles.meta, styles.clip, { color: theme.textMuted }]}>
                {folder.name ?? folder.id}
              </Text>
            </View>
          ) : null}

          {showMachine && machine ? (
            <View testID="task-machine" style={styles.slot}>
              <MachineChip name={machine.id} on={machine.on} size={12} />
            </View>
          ) : null}

          {pull || kn || branch ? (
            <View testID="task-git" style={styles.gitSlot}>
              {pull ? (
                <PullChip pull={pull} git={git} compact />
              ) : kn ? (
                <View accessibilityRole="image" accessibilityLabel={w(kn === "clean" ? "projects.kn.clean" : kn === "saved" ? "projects.kn.saved" : "projects.kn.draft")}>
                  <Icon name={kn === "draft" ? "file-pen-line" : kn === "saved" ? "file-check" : "file"} size={12} color={git?.stale ? theme.textMuted : kn === "saved" ? theme.merged : theme.textMuted} />
                </View>
              ) : (
                <>
                  <Icon name="git-branch" size={11} color={theme.textMuted} />
                  <Text numberOfLines={1} style={[styles.meta, styles.clip, { color: theme.textMuted }]}>{branch}</Text>
                </>
              )}
            </View>
          ) : null}

          {tag ? (
            <Text numberOfLines={1} style={[styles.tag, { color: theme.textMuted, backgroundColor: theme.muted }]}>
              {tag}
            </Text>
          ) : null}

          {onFinish && ready ? (
            <Pressable
              testID={`finish-${task.host}-${task.id}`}
              accessibilityRole="button"
              accessibilityLabel={`${t("task.header.finish")}: ${taskTitle(lang, task)}`}
              hitSlop={8}
              onPress={(event) => {
                event.stopPropagation?.();
                onFinish();
              }}
              style={styles.rocket}
            >
              <Icon name="rocket" size={14} color={theme.merged} />
            </Pressable>
          ) : null}
        </View>
      </View>

      <View style={styles.end}>
        <View style={styles.endMark}>
          <TaskMark state={markedState(card.activity)} size={14} />
        </View>
        {when ? (
          <Text testID="task-time" numberOfLines={1} style={[styles.when, { color: theme.textMuted }]}>
            {when}
          </Text>
        ) : (
          <View style={styles.whenSpacer} />
        )}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  rowCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 9,
    minHeight: 54,
  },
  framedCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderRadius: RADIUS.lg,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 11,
    paddingVertical: 8,
    minHeight: 54,
  },
  main: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    height: 22,
    minWidth: 0,
  },
  agentFace: {
    width: 16,
    height: 16,
    flexShrink: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  title: {
    flex: 1,
    minWidth: 0,
    fontSize: TEXT.body,
    fontWeight: "500",
    lineHeight: 18,
  },
  metaRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    height: 16,
    minWidth: 0,
    overflow: "hidden",
  },
  provider: {
    flexShrink: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  providerAligned: {
    width: 16,
  },
  slot: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    minWidth: 0,
    flexShrink: 1,
    overflow: "hidden",
  },
  gitSlot: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    minWidth: 0,
    flexShrink: 1,
    overflow: "hidden",
  },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    minWidth: 0,
    flexShrink: 1,
  },
  meta: {
    fontSize: TEXT.label,
    lineHeight: 16,
  },
  clip: {
    flexShrink: 1,
    minWidth: 0,
  },
  tag: {
    fontSize: TEXT.caption,
    fontWeight: "600",
    paddingHorizontal: 5,
    paddingVertical: 1,
    maxWidth: 64,
    minWidth: 0,
    flexShrink: 1,
    borderRadius: RADIUS.sm,
    overflow: "hidden",
  },
  rocket: {
    width: 18,
    height: 18,
    flexShrink: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  end: {
    flexShrink: 0,
    alignItems: "flex-end",
    gap: 2,
  },
  endMark: {
    minWidth: 16,
    height: 22,
    alignItems: "center",
    justifyContent: "center",
  },
  when: {
    height: 16,
    lineHeight: 16,
    fontSize: TEXT.caption,
    fontVariant: ["tabular-nums"],
    textAlign: "right",
  },
  whenSpacer: {
    height: 16,
  },
});
