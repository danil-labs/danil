/**
 * The globals `@tauri-apps/api` reads, answered by the web transport. Every
 * Tauri import in the front keeps working unchanged: `invoke`, `Channel`,
 * `listen` and the plugins all end in `__TAURI_INTERNALS__.invoke`.
 */
import type { WebTransport } from "../../session/src/transport.ts";

type Internals = {
  invoke: (command: string, args?: Record<string, unknown>, options?: { headers?: HeadersInit }) => Promise<unknown>;
  transformCallback(callback?: (response: unknown) => void, once?: boolean): number;
  unregisterCallback(id: number): void;
  convertFileSrc(path: string, protocol?: string): string;
  metadata: { currentWindow: { label: string }; currentWebview: { windowLabel: string; label: string } };
};

type Buttons = string | Record<string, string | string[]> | undefined;

/**
 * `plugin:dialog|message` es el único comando que invocan `message`, `ask` y `confirm` de
 * `@tauri-apps/plugin-dialog`; responde la etiqueta del botón pulsado (`confirm`/`ask` la comparan con la
 * suya). Aquí se resuelve con los diálogos del navegador.
 */
export function answerDialogMessage(target: Pick<Window, "alert" | "confirm">, args: Record<string, unknown> = {}): string {
  const text = String(args.message ?? "");
  const buttons = args.buttons as Buttons;
  // Etiquetas [aceptar, rechazar] y si hay que preguntar o solo avisar.
  let labels: [string, string] | null = null;
  let ok = "Ok";
  if (typeof buttons === "string") {
    if (buttons === "OkCancel") labels = ["Ok", "Cancel"];
    else if (buttons === "YesNo" || buttons === "YesNoCancel") labels = ["Yes", "No"];
  } else if (buttons) {
    const [custom] = Object.values(buttons);
    if ("OkCancelCustom" in buttons) labels = buttons.OkCancelCustom as [string, string];
    else if ("YesNoCancelCustom" in buttons) {
      const [yes, no] = buttons.YesNoCancelCustom as string[];
      labels = [yes, no];
    } else if ("OkCustom" in buttons) ok = String(custom);
  }
  if (!labels) {
    target.alert(text);
    return ok;
  }
  return target.confirm(text) ? labels[0] : labels[1];
}

export function installIpc(target: Window, transport: Pick<WebTransport, "handle">) {
  let lastId = 0;
  const internals: Internals = {
    invoke: (command, args, options) => {
      if (command === "plugin:event|listen") return Promise.resolve(++lastId);
      if (command === "plugin:dialog|message") return Promise.resolve(answerDialogMessage(target, args));
      return transport.handle(command, args, options);
    },
    // Nothing calls back: channels and Tauri events have no sender in a browser.
    transformCallback: () => ++lastId,
    unregisterCallback: () => {},
    // Files live on the remote computer: a browser cannot read their paths.
    convertFileSrc: () => "",
    metadata: {
      currentWindow: { label: "main" },
      currentWebview: { windowLabel: "main", label: "main" },
    },
  };
  Object.assign(target, {
    __TAURI_INTERNALS__: internals,
    __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
  });
}
