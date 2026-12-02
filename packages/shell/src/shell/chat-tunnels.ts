import { type Accessor } from "solid-js";
import { t } from "../../../ui/src/lib/i18n";
import { taskPreviewTabId, type TaskFiles } from "../../../ui/src/lib/taskFiles";
import { setRemoteLoopback, type RemoteLoopback } from "../../../ui/src/lib/chat/remoteLoopback";
import { tunnelFailureOf } from "../../../features/machines/src/model/port-tunnels";
import {
  listenTunnelChanges,
  portTunnels,
  refreshTunnels,
  remoteMachineOf,
  tunnelState,
  wakeMachine,
} from "../../../features/machines/src/queries/port-tunnels-live";
import { refetchMachines } from "../../../features/machines/src/queries/store";
import { prepareOutside } from "./tunnel-open";

export type ChatTunnelDeps = {
  sessionId: Accessor<string | null>;
  workspaceActivo?: Accessor<string | null>;
  archivosDeTarea?: TaskFiles;
  panelKeyForSession?: () => string | null;
};

type PreviewOpenDetail = {
  port: number;
  path?: string;
  tunnelId?: string | null;
  label?: string | null;
  taskKey?: string;
};

type PreviewOutsideDetail = {
  port: number;
  path?: string;
  machine?: string | null;
  tunnelId?: string | null;
  externalUrl?: string | null;
  url?: string | null;
};

function withPreviewPath(baseUrl: string, path: string): string {
  if (!path || path === "/") return baseUrl;
  try {
    return new URL(path, baseUrl).href;
  } catch {
    return baseUrl;
  }
}

/**
 * Conecta los enlaces de vista previa del chat (`danil://preview` y `localhost`)
 * tanto con el panel de archivos de la tarea (`TaskFiles`) como con los túneles
 * autenticados (`port_tunnel_v1`) cuando la tarea corre en otra máquina o en la web.
 */
export function mountChatTunnels(input: Accessor<string | null> | ChatTunnelDeps): () => void {
  const deps: ChatTunnelDeps = typeof input === "function" ? { sessionId: input } : input;
  // La lista del motor se lee una vez por máquina: corrige un enlace que se cerró mientras no se miraba.
  const reconciled = new Set<string>();

  const targetFor = (machineId: string, port: number, session: string, path = "/") => ({
    machine: machineId,
    port,
    session,
    path,
    workspace: deps.workspaceActivo?.() ?? null,
    task: session,
  });

  const openPreviewTab = (detail: PreviewOpenDetail) => {
    const port = Number(detail.port);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) return;
    const previewPath = typeof detail.path === "string" && detail.path.startsWith("/") ? detail.path : "/";
    const session = deps.sessionId();
    const machine = remoteMachineOf(session);
    const taskKey = detail.taskKey || deps.panelKeyForSession?.() || session || "";
    const title = detail.label || t("code.preview.tab_title", { port });

    if (!deps.archivosDeTarea || !taskKey) {
      if (machine && session) {
        void portTunnels.openUrl(targetFor(machine.id, port, session, previewPath)).then(
          (url) => window.dispatchEvent(new CustomEvent("harness:abrir-sitio", { detail: url })),
          () => {},
        );
      } else {
        window.dispatchEvent(new CustomEvent("harness:abrir-sitio", { detail: `http://127.0.0.1:${port}${previewPath}` }));
      }
      return;
    }

    if (!machine || !session) {
      const localUrl = `http://127.0.0.1:${port}${previewPath}`;
      deps.archivosDeTarea.openPreview(taskKey, {
        title,
        port,
        previewPath,
        url: localUrl,
        externalUrl: localUrl,
        machine: null,
        tunnelId: null,
        loading: false,
        closed: false,
        error: null,
      });
      return;
    }

    const tabId = taskPreviewTabId(port, previewPath);
    deps.archivosDeTarea.openPreview(taskKey, {
      title,
      port,
      previewPath,
      url: null,
      externalUrl: null,
      machine: machine.id,
      tunnelId: detail.tunnelId ?? null,
      loading: true,
      closed: false,
      error: null,
    });

    const target = targetFor(machine.id, port, session, previewPath);
    void (async () => {
      try {
        const ready = await portTunnels.ensure(target);
        const authUrl = await portTunnels.openUrl(target);
        deps.archivosDeTarea?.updatePreview(taskKey, tabId, {
          url: authUrl,
          externalUrl: ready.previewUrl ? withPreviewPath(ready.previewUrl, previewPath) : authUrl,
          machine: machine.id,
          tunnelId: ready.tunnelId,
          loading: false,
          closed: false,
          error: null,
        });
      } catch (err) {
        const reason = tunnelFailureOf(err);
        deps.archivosDeTarea?.updatePreview(taskKey, tabId, {
          loading: false,
          closed: true,
          error: t(`markdown.link.failed.${reason}`, { port, machine: machine.name }),
        });
      }
    })();
  };

  const onOpenPreview = (e: Event) => {
    const detail = (e as CustomEvent<PreviewOpenDetail | null>).detail;
    if (!detail || typeof detail !== "object") return;
    openPreviewTab(detail);
  };

  const onOpenOutside = (e: Event) => {
    const detail = (e as CustomEvent<PreviewOutsideDetail | null>).detail;
    if (!detail || typeof detail !== "object") return;
    const port = Number(detail.port);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) return;
    const previewPath = typeof detail.path === "string" && detail.path.startsWith("/") ? detail.path : "/";
    const session = deps.sessionId();
    const machine = remoteMachineOf(session);
    const machineId = detail.machine ?? machine?.id ?? null;

    if (!machineId || !session) {
      window.dispatchEvent(new CustomEvent("harness:abrir-fuera", { detail: detail.externalUrl ?? detail.url ?? `http://127.0.0.1:${port}${previewPath}` }));
      return;
    }
    const salir = prepareOutside();
    portTunnels.openUrl(targetFor(machineId, port, session, previewPath)).then(salir, () => salir(null));
  };

  window.addEventListener("harness:open-preview", onOpenPreview);
  window.addEventListener("harness:preview-reload", onOpenPreview);
  window.addEventListener("harness:preview-open-outside", onOpenOutside);

  setRemoteLoopback((port): RemoteLoopback | null => {
    const session = deps.sessionId();
    const machine = remoteMachineOf(session);
    if (!machine || !session) return null;
    if (!reconciled.has(machine.id)) {
      reconciled.add(machine.id);
      void refreshTunnels(machine.id);
    }
    return {
      port,
      machine: machine.name,
      status: machine.status,
      state: () => tunnelState(machine.id, port),
      open(where, path) {
        const previewPath = path && path.startsWith("/") ? path : "/";
        if (where === "outside") {
          const salir = prepareOutside();
          portTunnels.openUrl(targetFor(machine.id, port, session, previewPath)).then(salir, () => salir(null));
          return;
        }
        openPreviewTab({ port, path: previewPath });
      },
      copyUrl: (path) => portTunnels.copyUrl(targetFor(machine.id, port, session, path ?? "/")),
      stop: () => portTunnels.stop(machine.id, port),
      retry() {
        if (machine.status !== "awake") void refetchMachines();
        else void portTunnels.ensure(targetFor(machine.id, port, session, "/")).catch(() => {});
      },
      async wake() {
        await wakeMachine(machine.id).catch(() => false);
        await refetchMachines();
      },
    };
  });

  const off = listenTunnelChanges();
  return () => {
    window.removeEventListener("harness:open-preview", onOpenPreview);
    window.removeEventListener("harness:preview-reload", onOpenPreview);
    window.removeEventListener("harness:preview-open-outside", onOpenOutside);
    setRemoteLoopback(null);
    off();
  };
}
