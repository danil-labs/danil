/**
 * Los trazos de las caras de la librería de íconos, aparte de `agentFaces.ts`
 * porque son ~80 KB: el avatar los pide al pintar la primera cara
 * (`packages/features/projects/src/screens/AgentAvatar.tsx`) y el arranque de
 * la ventana no los carga. `/m` los importa directo
 * (`@terminus/design/agentFacesData`).
 */
import type { AgentFaceId, AgentFaceShape } from "./agentFaces.ts";
import { AGENT_FACE_BLOCK } from "./agent-face-block.ts";
import { AGENT_FACE_BLOSSOM } from "./agent-face-blossom.ts";
import { AGENT_FACE_BUBBLE } from "./agent-face-bubble.ts";
import { AGENT_FACE_CLOUD } from "./agent-face-cloud.ts";
import { AGENT_FACE_HEART } from "./agent-face-heart.ts";

export const AGENT_FACE_SHAPES: Record<AgentFaceId, AgentFaceShape> = {
  bubble: AGENT_FACE_BUBBLE,
  cloud: AGENT_FACE_CLOUD,
  blossom: AGENT_FACE_BLOSSOM,
  block: AGENT_FACE_BLOCK,
  heart: AGENT_FACE_HEART,
};
