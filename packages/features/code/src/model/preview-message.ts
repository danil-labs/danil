export type PreviewSignal = "closed" | "auth-required";

/** El aviso de la vista previa cuenta solo si lo manda su propio marco: cualquier otra página abierta puede escribirle a esta ventana. */
export function previewSignal(
  event: Pick<MessageEvent, "source" | "data">,
  frame: Pick<HTMLIFrameElement, "contentWindow"> | undefined,
  tunnelId: string | null,
): PreviewSignal | null {
  if (!frame?.contentWindow || event.source !== frame.contentWindow) return null;
  const data = event.data as { type?: unknown; tunnelId?: unknown } | null;
  if (!data || typeof data !== "object") return null;
  if (tunnelId && typeof data.tunnelId === "string" && data.tunnelId !== tunnelId) return null;
  if (data.type === "danil:preview-closed") return "closed";
  if (data.type === "danil:preview-auth-required") return "auth-required";
  return null;
}
