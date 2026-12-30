import { anexarImagen, anexarRazonamiento, cerrarPasosCorriendo, mcpCallFromName, tramoGuardado, type ChatEvent } from "./transcript.ts";
import { markAnswered } from "./answerEnds.ts";
import type { Msg } from "../screens/Chat.tsx";
import { toolCancel } from "../../../../ui/src/lib/chat/cancel.ts";
import { isMcpNotice } from "../../../../ui/src/lib/chat/mcpNotice.ts";
import { type Paso, pasoDe } from "../../../../ui/src/lib/steps.ts";
import { clavesConocidas, t } from "../../../../ui/src/lib/i18n.ts";

/**
 * La fila que cierra un `tool_done`, o -1.
 *
 * Sin `segment_id`, un paso que sigue corriendo se busca en todo lo vivo: un mensaje metido a mitad
 * de turno queda entre la llamada y su cierre. Uno que `cerrarPasosCorriendo` ya apagó sin resultado
 * solo vale dentro del turno actual, porque Codex repite sus ids en cada turno.
 */
function filaDelCierre(m: readonly Msg[], id: string | undefined, segmentId: string | undefined): number {
  if (id === undefined) return -1;
  let turnoActual = true;
  let tramo: string | undefined;
  for (let i = m.length - 1; i >= 0; i--) {
    const fila = m[i];
    if (fila.role === "user" || (tramo && fila.tramo && fila.tramo !== tramo)) turnoActual = false;
    tramo ??= fila.tramo;
    const paso = fila.paso;
    if (paso?.id !== id) continue;
    if (segmentId && fila.tramo) {
      if (fila.tramo === segmentId) return i;
    } else if (paso.corriendo || (paso.ok === null && (segmentId || turnoActual))) {
      return i;
    }
  }
  return -1;
}

export type TranscriptMetadata = { provider?: string; author: NonNullable<Msg["author"]> | null; model?: string | null };
/** Paint-only facts. Turn lifecycle, gates and machine control remain with their owners. */
export function transcriptEvent(messages: Msg[], event: ChatEvent, metadata: TranscriptMetadata): Msg[] {
  const { kind, text, meta, id, target, detail, mcp_app, ok, task, message_id, segment_id } = event;
  let result = messages;
  const append = (update: (messages: Msg[]) => Msg[]) => { result = update(messages); };
      if (kind === "task_launched") {
        if (task && id) append(messages => messages.some(message => message.turno === id) ? messages : [
          ...messages, { role: "system", text: "", meta: "task_launched", fromTask: task, turno: id },
        ]);
        return result;
      }

      if (kind === "background") return markAnswered(cerrarPasosCorriendo(messages));
      if (kind === "segment_saved") {
        if (id) append((messages) => tramoGuardado(messages, id));
        return result;
      }


      if (kind === "tool") {
        append((m) => [
          ...m,
          {
            role: "system",
            text,
            meta: "usó",
            ...(segment_id ? { tramo: segment_id } : {}),
            paso: pasoDe(text, target ?? null, {
              id,
              detalle: detail ?? null,
              mcpApp: mcp_app ?? mcpCallFromName(text),
              corriendo: id !== undefined,
            }),
          },
        ]);
        return result;
      }

      if (kind === "tool_done") {
        const imagenes = detail?.kind === "output" ? detail.images : undefined;
        append((m) => {
          const cerrado = (p: Paso): Paso => ({
            ...p,
            corriendo: false,
            ok,
            cancel: toolCancel(event),
            detalle: detail ?? p.detalle,
            mcpApp: mcp_app
              ? {
                  ...p.mcpApp,
                  ...mcp_app,
                  arguments: mcp_app.arguments ?? p.mcpApp?.arguments,
                  result: mcp_app.result ?? p.mcpApp?.result,
                }
              : p.mcpApp ?? mcpCallFromName(text),
          });
          const i = filaDelCierre(m, id, segment_id);
          const conPaso: Msg[] =
            i < 0
              ? [
                  ...m,
                  {
                    role: "system",
                    text,
                    meta: "usó",
            ...(segment_id ? { tramo: segment_id } : {}),
                    paso: cerrado(pasoDe(text, target ?? null, { id })),
                  },
                ]
              : (() => {
                  const copia = [...m];
                  copia[i] = { ...m[i], paso: cerrado(m[i].paso as Paso) };
                  return copia;
                })();
          return imagenes?.length ? anexarImagen(conPaso, imagenes, segment_id) : conPaso;
        });
        return result;
      }


      if (kind === "command_output" || kind === "command_running") {
        const fila: Msg = {
          role: "system",
          text,
          meta: kind === "command_running" ? kind : (meta ?? "command_output"),
          agent: metadata.provider,
        };
        append((m) => [...m.filter((x) => x.meta !== "command_running"), fila]);
        return result;
      }

      if (kind === "notice" && meta === "delivery_pending") {
        append((m) => id && m.some((x) => x.turno === id) ? m : [
          ...m, { role: "system", text: "", meta: "delivery_pending", fromTask: task ?? undefined, turno: id },
        ]);
        return result;
      }
      if (kind === "notice") {
        // La de un aviso MCP llega entera: se traduce al pintarla con su lista.
        const message = clavesConocidas().has(text) && !isMcpNotice(text) ? t(text) : text;
        const preservedMeta = meta?.startsWith("handler_") || meta === "task_loop_detected" ? meta : "aviso";
        append((m) => [...m, { role: "system", text: message, meta: preservedMeta }]);
        return result;
      }

      if (kind === "presence") return result;

      if (kind === "image") {
        const imagenes = detail?.kind === "output" ? detail.images ?? [] : [];
        if (imagenes.length > 0) append((m) => anexarImagen(m, imagenes, segment_id));
        return result;
      }

      if (kind === "reasoning") {
        append((m) =>
          anexarRazonamiento(m, {
            text,
            messageId: message_id,
            segmentId: segment_id,
            author: metadata.author,
          }),
        );
        return result;
      }

  return result;
}
