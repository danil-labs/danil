import { TaskOrbit } from "./TaskOrbit";
import { useTheme } from "./theme";
import { agentFace, agentFaceInk, agentFaceMotion, agentMosaicCells, agentMosaicId, astroBlink, astroMotion, ASTRO_SHAPES, astroBody, astroColors, ensureAgentMosaic, type AgentFace, type AgentFaceArt, type AstroNode } from "@terminus/design";
import { AGENT_FACE_SHAPES } from "@terminus/design/agentFacesData";
import { Image, Platform, View } from "react-native";
import Svg, { Circle, ClipPath, Defs, Ellipse, FeGaussianBlur, Filter, G, Path, Rect, Use } from "react-native-svg";
import { useActivityTime } from "./activityClock";
import { memo, useId, useState } from "react";
import { useWorkspaces } from "../lib/workspaces";

const SHAPES = { g: G, circle: Circle, ellipse: Ellipse, path: Path };
type Status = "working" | "awake" | "asleep";
type Ink = ReturnType<typeof agentFaceInk>;

function camel(attrs: AstroNode["attrs"], ink?: Ink) {
  return Object.fromEntries(Object.entries(attrs).filter(([key]) => key !== "class" && key !== "style").map(([key, value]) => [
    key.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase()),
    typeof value === "string" && ink ? value.replace("var(--agent-ink)", ink.ink).replace("var(--agent-light)", ink.light).replace("var(--agent-gear)", ink.gear) : value,
  ]));
}

function FaceShape({ node, status, time, origins, ink }: { node: AstroNode; status: Status; time: number; origins: AgentFaceArt["origins"]; ink: Ink }) {
  const motion = agentFaceMotion(String(node.attrs.class ?? ""), status, time, origins);
  if (!motion) return null;
  const Component = SHAPES[node.tag];
  return <Component {...camel(node.attrs, ink)} {...motion}>{node.children?.map((child, index) => <FaceShape key={index} node={child} status={status} time={time} origins={origins} ink={ink} />)}</Component>;
}

/**
 * Los 1.296 cuadros del degradado, en línea (nativo, sin `document`). Memoizado
 * por agente: el reloj de la cara cambia en cada tic y no debe reconciliarlos.
 */
const InlineMosaic = memo(function InlineMosaic({ id }: { id: AgentFace["id"] }) {
  return <>{agentMosaicCells(AGENT_FACE_SHAPES[id].mosaic).map((cell, index) => <Rect key={index} x={cell.x} y={cell.y} width={cell.size} height={cell.size} fill={cell.fill} />)}</>;
});

// Como `AgentIcon.tsx`: el difuminado en sRGB. Los tipos de `Filter` no lo traen; en la web llega como atributo.
const SRGB = { colorInterpolationFilters: "sRGB" } as object;

/**
 * La cara de un agente de Business (`packages/ui`, `agentFaces.ts`): las mismas
 * formas del escritorio. En la web el degradado se pinta una vez por documento
 * y cada cara lo usa con `<Use>`; en nativo van sus cuadros en línea.
 */
function AgentFaceSvg({ face, size, status, time, dark }: { face: AgentFace; size: number; status: Status; time: number; dark: boolean }) {
  const shape = AGENT_FACE_SHAPES[face.id];
  const art = face.style === "flat" ? shape.plain : shape.gradient;
  const uid = useId().replace(/[^\w-]/g, "");
  const shared = face.style === "gradient" && Platform.OS === "web" && ensureAgentMosaic(face.id, shape.mosaic);
  return <Svg width={size} height={size} viewBox="0 0 512 512">
    {face.style === "flat" ? <Path d={shape.body.d} transform={shape.body.transform} fill={shape.flat} /> : <>
      <Defs>
        <ClipPath id={`agente-silueta-${uid}`}><Path d={shape.body.d} transform={shape.body.transform} /></ClipPath>
        <Filter id={`agente-difuminado-${uid}`} x="-20%" y="-20%" width="140%" height="140%" {...SRGB}><FeGaussianBlur stdDeviation={12} /></Filter>
      </Defs>
      <G clipPath={`url(#agente-silueta-${uid})`}>
        <G filter={`url(#agente-difuminado-${uid})`}>
          {shared ? <Use href={`#${agentMosaicId(face.id)}`} /> : <InlineMosaic id={face.id} />}
        </G>
      </G>
    </>}
    <FaceShape node={art.features} status={status} time={time} origins={art.origins} ink={agentFaceInk(dark)} />
  </Svg>;
}

function Shape({ node, colors, time, eye }: { node: AstroNode; colors: readonly [string, string]; time: number; eye: string }) {
  const Component = SHAPES[node.tag];
  const props = Object.fromEntries(Object.entries(camel(node.attrs)).map(([key, value]) => [
    key,
    typeof value === "string" ? value.replace("var(--astro-1)", colors[0]).replace("var(--astro-2)", colors[1]).replace("var(--astro-ojo)", eye) : value,
  ]));
  const motion = astroMotion(String(node.attrs.class ?? ""), time, node.attrs.style as Record<string, string> | undefined);
  return <Component {...props} {...motion}>{node.children?.map((child, index) => <Shape key={index} node={child} colors={colors} time={time} eye={eye} />)}</Component>;
}

/** La misma identidad del escritorio; las imágenes viajan por preview_file, nunca por file://. */
/** `pkg`: el paquete del agente, si la pantalla lo sabe (`.agents/paquetes.json`); sin cuerpo, solo así cuenta su nombre. */
export function AgentAvatar({ name, size = 32, host, folder, working = false, pkg }: { name: string; size?: number; host?: string; folder?: string; working?: boolean; pkg?: string }) {
  const { snapshot, agentsIn } = useWorkspaces();
  // En una carpeta, el agente de ese contexto (uno de su repo tapa al del workspace); sin ella, el del workspace.
  const agent = (folder ? agentsIn(folder) : snapshot?.agents ?? []).find((a) => a.name === name && (!host || a.places.some((p) => p.host === host && (folder === undefined || p.folder === folder))));
  const appearance = host ? agent?.places.find((p) => p.host === host && (folder === undefined || p.folder === folder)) : agent;
  const body = astroBody(name, appearance?.body);
  const dark = useTheme().dark;
  const colors = astroColors(body, dark);
  const [failed, setFailed] = useState<string | null>(null);
  const face = agentFace(name, appearance?.body, { pkg, avatar: appearance?.avatar });
  const image = face ? null : appearance?.avatar ?? null;
  const time = useActivityTime(working && !(image && failed !== image));
  const eye = body === "hole" ? "#eef1fa" : "#0b1026";
  const asleep = !working && agent?.status === "asleep";
  const status: Status = working ? "working" : asleep ? "asleep" : "awake";
  return <View style={{ width: size, height: size, opacity: asleep ? 0.62 : 1 }}>
    {face ? <>
      <AgentFaceSvg face={face} size={size} status={status} time={time} dark={dark} />
      {working ? <View pointerEvents="none" style={{ position: "absolute", inset: -3 }}><TaskOrbit size={size + 6} /></View> : null}
    </> : image && failed !== image ? <><Image source={{ uri: image }} style={{ width: size, height: size, borderRadius: size / 2 }} resizeMode="contain" onError={() => setFailed(image)} />{working ? <View pointerEvents="none" style={{ position: "absolute", inset: -3 }}><TaskOrbit size={size + 6} /></View> : null}</> : (
      <Svg width={size} height={size} viewBox="0 0 64 64">
        <Shape node={ASTRO_SHAPES[body]} colors={colors} time={time} eye={eye} />
        {asleep ? <G fill="none" stroke={body === "hole" ? "#eef1fa" : "#0b1026"} strokeWidth={2.7} strokeLinecap="round"><Path d="M21.5 34q4.5 4 9 0M33.5 34q4.5 4 9 0" /></G> : <G fill={eye} transform={astroBlink(time)}><Ellipse cx={26} cy={34} rx={2.7} ry={3.5} /><Ellipse cx={38} cy={34} rx={2.7} ry={3.5} /></G>}
      </Svg>
    )}
  </View>;
}
