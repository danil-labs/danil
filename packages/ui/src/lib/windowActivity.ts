/**
 * Si alguien puede estar mirando la ventana, en `data-window-state` del documento, para que las
 * animaciones se paren sin que cada pieza escuche por su cuenta (`styles/window-state.css`).
 *
 * - `hidden`: minimizada, tapada o en otra pestaña. Se para todo.
 * - `unfocused`: a la vista, pero la persona usa otra app. Se para lo decorativo; lo que dice que
 *   el agente sigue trabajando no, porque se leería como que se trabó.
 */
import { realignSharedClock } from "./sharedClock.ts";

export type WindowState = "active" | "unfocused" | "hidden";

type Target = Pick<EventTarget, "addEventListener" | "removeEventListener">;
type Page = Target & {
  readonly hidden: boolean;
  hasFocus: () => boolean;
  readonly documentElement: { dataset: DOMStringMap };
};

export function followWindowState(page: Page = document, view: Target = window): () => void {
  // `hasFocus` y no el propio `blur`: enfocar un iframe de la app también dispara `blur` en la ventana.
  const read = (): WindowState => (page.hidden ? "hidden" : page.hasFocus() ? "active" : "unfocused");
  const update = () => {
    const { dataset } = page.documentElement;
    const next = read();
    if (dataset.windowState === next) return;
    const resumes = dataset.windowState !== undefined;
    dataset.windowState = next;
    if (resumes && next !== "hidden") realignSharedClock();
  };
  update();
  page.addEventListener("visibilitychange", update);
  view.addEventListener("focus", update);
  view.addEventListener("blur", update);
  return () => {
    page.removeEventListener("visibilitychange", update);
    view.removeEventListener("focus", update);
    view.removeEventListener("blur", update);
    delete page.documentElement.dataset.windowState;
  };
}
