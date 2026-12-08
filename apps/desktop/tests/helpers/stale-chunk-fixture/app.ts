/**
 * The send path of the chat in small, with the real pieces: the chunk guard after the boot, the composer's
 * drafts (kept across a reload), the hold of a send in flight, and the failure row of the thread
 * (`mensajeDeFallo` → `prosaDelFallo` and its gesture). `send` asks for `./handoverSend` the way
 * `packages/features/chat/src/queries/send.ts` does.
 */
import "../../../../../packages/ui/src/locales/catalogs.ts";
import { createRoot } from "solid-js";
import { createDraftsStore } from "../../../../../packages/features/drafts/src/index.ts";
import { chunkBootSucceeded } from "../../../../../packages/shell/src/web/chunk-reload";
import { holdReload } from "../../../../../packages/ui/src/lib/new-version.ts";
import { gestoDeLaFila, mensajeDeFallo, prosaDelFallo } from "../../../../../packages/features/chat/src/model/failures.ts";
import { t } from "../../../../../packages/ui/src/lib/i18n.ts";

const KEY = "task-1";

export function start() {
  createRoot(() => {
    const drafts = createDraftsStore({
      key: () => KEY, workspace: () => "ws-1", generation: () => 1, project: () => "p1",
      projects: () => [], sources: () => [], prepareAttachments: async paths => paths,
    });
    const root = document.getElementById("root") as HTMLElement;
    const box = document.createElement("textarea");
    box.setAttribute("data-box", "");
    const send = document.createElement("button");
    send.setAttribute("data-send", "");
    send.textContent = "Enviar";
    const thread = document.createElement("div");
    thread.setAttribute("data-thread", "");
    root.append(box, send, thread);
    queueMicrotask(() => { box.value = drafts.input(); });
    box.addEventListener("input", () => drafts.changeText(box.value));

    send.addEventListener("click", async () => {
      const text = drafts.input();
      drafts.changeText("");
      box.value = "";
      const soltar = holdReload();
      let sent = false;
      try {
        const { sendWithHandover } = await import("./handoverSend");
        const answer = await sendWithHandover(text);
        const row = document.createElement("p");
        row.setAttribute("data-sent", "");
        row.textContent = answer.answer;
        thread.append(row);
        sent = true;
      } catch (error) {
        const msg = { role: "system", meta: "fallo", ...mensajeDeFallo(error) };
        const row = document.createElement("p");
        row.setAttribute("data-failure", "");
        const gesture = gestoDeLaFila(msg, true);
        row.textContent = prosaDelFallo(msg) + (gesture ? ` — ${t(gesture.clave)}` : "") + (msg.fallo.detail ? ` [${msg.fallo.detail}]` : "");
        thread.append(row);
      } finally {
        soltar();
      }
      // `send-gates.ts`: a send that did not leave puts its text back in the box.
      if (!sent) {
        drafts.restoreFailed(KEY, { text }, []);
        box.value = drafts.input();
      }
    });

    // `packages/shell/src/web/window.tsx`: the app is up; a gone chunk that does not reload goes to the update notice.
    chunkBootSucceeded(() => {
      document.body.setAttribute("data-stale-notice", "");
      return true;
    });
    document.body.setAttribute("data-booted", "");
  });
}
