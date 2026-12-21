import { router } from "expo-router";
import type { ReactNode } from "react";
import { type Task } from "../lib/engine";
import type { Host } from "../lib/hosts";
import { t } from "../lib/i18n";
import { MobileScreenHeader } from "./MobileScreenHeader";

/**
 * Minimal transparent mobile task header delegating directly to the shared
 * `MobileScreenHeader` (same 2-button shell as Home and Agent).
 * @layer molecule — Cabecera de la pantalla de una tarea.
 */
export function TaskHeader(props: {
  title: string;
  hostId: string;
  host?: Host;
  hostOf: (id: string) => Host | undefined;
  workspace: string;
  folder: string;
  id: string;
  task?: Task;
  tasks: Task[];
  running: boolean;
  onFinished: () => void;
  onChanged: () => void;
  onOpenDrawer?: () => void;
  right?: ReactNode;
}) {
  return (
    <MobileScreenHeader
      testID="task-header"
      leftTestID="task-header-left"
      leftIcon={props.onOpenDrawer ? "menu" : "arrow-left"}
      leftLabel={props.onOpenDrawer ? t("drawer.open") : t("task.back")}
      onLeftPress={() => {
        if (props.onOpenDrawer) props.onOpenDrawer();
        else if (router.canGoBack()) router.back();
        else router.replace("/");
      }}
      right={props.right}
    />
  );
}
