/**
 * La entrada de la persona sobre la vista en vivo del navegador: ratón, rueda y
 * teclado traducidos a eventos CDP de la misma sesión que usa el agente.
 */
import {
  browserInput,
  scaleViewportPoint,
  type BrowserSessionInfo,
} from "../../../../engine-client/src/index.ts";

function mouseButtonOf(button: number): "left" | "middle" | "right" {
  if (button === 1) return "middle";
  if (button === 2) return "right";
  return "left";
}

function modifiersOf(e: MouseEvent | KeyboardEvent | WheelEvent): number {
  let mask = 0;
  if (e.altKey) mask |= 1;
  if (e.ctrlKey) mask |= 2;
  if (e.metaKey) mask |= 4;
  if (e.shiftKey) mask |= 8;
  return mask;
}

export function createBrowserInput(deps: {
  session: () => BrowserSessionInfo | null;
  viewport: () => { width: number; height: number };
  /** `true` sin sesión lista: la entrada no sale. */
  disabled: () => boolean;
  stage: () => HTMLElement | undefined;
  image: () => HTMLElement | undefined;
  /** Cada entrada que sí sale hacia el motor. */
  onSend: () => void;
  onError: (err: unknown) => void;
}) {
  let dragging = false;
  let lastMoveAt = 0;

  const pointOf = (e: MouseEvent) => {
    const el = deps.image() ?? deps.stage();
    if (!el) return { x: 0, y: 0 };
    const vp = deps.viewport();
    return scaleViewportPoint(e.clientX, e.clientY, el.getBoundingClientRect(), vp.width, vp.height);
  };

  const sendInput = (input: Parameters<typeof browserInput>[0]["input"]) => {
    const cur = deps.session();
    if (!cur || deps.disabled()) return;
    deps.onSend();
    void browserInput({ sessionId: cur.session_id, input }).catch(deps.onError);
  };

  const onMouseDown = (e: MouseEvent) => {
    if (deps.disabled()) return;
    deps.stage()?.focus();
    dragging = true;
    const pt = pointOf(e);
    sendInput({
      kind: "mouse",
      event_type: "mousePressed",
      x: pt.x,
      y: pt.y,
      button: mouseButtonOf(e.button),
      click_count: e.detail || 1,
      modifiers: modifiersOf(e),
    });
  };

  const onMouseUp = (e: MouseEvent) => {
    if (deps.disabled()) return;
    dragging = false;
    const pt = pointOf(e);
    sendInput({
      kind: "mouse",
      event_type: "mouseReleased",
      x: pt.x,
      y: pt.y,
      button: mouseButtonOf(e.button),
      click_count: 1,
      modifiers: modifiersOf(e),
    });
  };

  const onMouseMove = (e: MouseEvent) => {
    if (!dragging || deps.disabled()) return;
    const now = performance.now();
    if (now - lastMoveAt < 50) return;
    lastMoveAt = now;
    const pt = pointOf(e);
    sendInput({
      kind: "mouse",
      event_type: "mouseMoved",
      x: pt.x,
      y: pt.y,
      modifiers: modifiersOf(e),
    });
  };

  const onWheel = (e: WheelEvent) => {
    if (deps.disabled()) return;
    e.preventDefault();
    const pt = pointOf(e);
    sendInput({
      kind: "wheel",
      x: pt.x,
      y: pt.y,
      delta_x: Math.round(e.deltaX),
      delta_y: Math.round(e.deltaY),
      modifiers: modifiersOf(e),
    });
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (deps.disabled()) return;
    e.preventDefault();
    const printable = e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey;
    if (printable) {
      sendInput({ kind: "text", text: e.key });
      return;
    }
    sendInput({
      kind: "key",
      event_type: "keyDown",
      key: e.key,
      code: e.code,
      modifiers: modifiersOf(e),
      ...(e.keyCode ? { windows_virtual_key_code: e.keyCode } : {}),
    });
  };

  const onKeyUp = (e: KeyboardEvent) => {
    if (deps.disabled()) return;
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) return;
    e.preventDefault();
    sendInput({
      kind: "key",
      event_type: "keyUp",
      key: e.key,
      code: e.code,
      modifiers: modifiersOf(e),
      ...(e.keyCode ? { windows_virtual_key_code: e.keyCode } : {}),
    });
  };

  const onMouseLeave = () => {
    dragging = false;
  };

  return { onMouseDown, onMouseUp, onMouseMove, onMouseLeave, onWheel, onKeyDown, onKeyUp };
}
