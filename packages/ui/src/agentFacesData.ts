/**
 * Los trazos de las caras de los agentes, aparte de `agentFaces.ts` porque son
 * ~110 KB: quien pinta una cara los pide cuando la necesita (`AgentIcon.tsx`) y
 * el arranque de la ventana no los carga. `/m` los importa directo
 * (`@terminus/design/agentFacesData`).
 */
import type { AgentFaceId, AgentFaceShape } from "./agentFaces.ts";
import { AGENT_FACE_DIRECCION } from "./agent-face-direccion.ts";
import { AGENT_FACE_DISENO } from "./agent-face-diseno.ts";
import { AGENT_FACE_FINANZAS } from "./agent-face-finanzas.ts";
import { AGENT_FACE_RH } from "./agent-face-rh.ts";
import { AGENT_FACE_VENTAS } from "./agent-face-ventas.ts";

export const AGENT_FACE_SHAPES: Record<AgentFaceId, AgentFaceShape> = {
  ventas: AGENT_FACE_VENTAS,
  direccion: AGENT_FACE_DIRECCION,
  diseno: AGENT_FACE_DISENO,
  finanzas: AGENT_FACE_FINANZAS,
  rh: AGENT_FACE_RH,
};
