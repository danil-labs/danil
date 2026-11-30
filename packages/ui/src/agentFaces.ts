import type { AstroNode } from "./astro.ts";

/**
 * Las cinco caras de la librería de íconos de agente (`agentIcons.ts`), al
 * mismo nivel que los planetas de `astro.ts`: como ellos, la forma entra al
 * código y no a un `<img>`. Los trazos (~80 KB) viven en `agent-face-<id>.ts` y
 * se piden al pintar la primera cara (`agentFacesData.ts`); aquí solo va lo que
 * pesa poco.
 */
export const AGENT_FACES = ["bubble", "cloud", "blossom", "block", "heart"] as const;
export type AgentFaceId = (typeof AGENT_FACES)[number];

export type AgentFaceArt = {
  /** Ojos abiertos y cerrados, boca, cejas y accesorio. */
  features: AstroNode;
  /** Centros de ojos, boca y accesorio para quien anima por tiempo (`/m`); el CSS usa `fill-box`. */
  origins: { ojos: readonly [number, number]; boca?: readonly [number, number]; accesorio?: readonly [number, number] };
};

export type AgentFaceShape = {
  /** La silueta en el viewBox de 512: recorta el degradado. */
  body: { d: string; transform: string };
  /** El degradado: `cols` × `cols` cuadros de `step` desde (`x`, `y`), seis cifras hex por cuadro, fila a fila. */
  mosaic: { x: number; y: number; step: number; cols: number; colors: string };
  art: AgentFaceArt;
};

/**
 * Los tres tonos de los rasgos, los mismos de `global.css` (`--agent-*`; el
 * guarda `shared-design` compara). La tinta y el blanco no cambian con el
 * tema: van sobre el cuerpo, que es pastel en los dos. La diadema cuelga fuera
 * de la silueta y en oscuro se aclara para no perderse en el fondo.
 */
export function agentFaceInk(dark: boolean): { ink: string; light: string; gear: string } {
  return { ink: "#050505", light: "#ffffff", gear: dark ? "#dfe3f5" : "#050505" };
}

/** El id del degradado de cada agente en el documento (`ensureAgentMosaic`). */
export function agentMosaicId(id: AgentFaceId) {
  return `agente-${id}-mosaico`;
}

/**
 * Pinta una sola vez por documento los 1.296 cuadros del degradado de un
 * agente, en un `<svg>` oculto, y cada cara los usa con `<use>`: con veinte
 * caras en pantalla son veinte nodos y no 26.000. Sin `document` (nativo,
 * pruebas de Node) no hace nada y quien pinta pone los cuadros en línea.
 */
export function ensureAgentMosaic(id: AgentFaceId, mosaic: AgentFaceShape["mosaic"]): boolean {
  if (typeof document === "undefined" || !document.body) return false;
  const name = agentMosaicId(id);
  if (document.getElementById(name)) return true;
  const svgNs = "http://www.w3.org/2000/svg";
  let sprite: Element | null = document.getElementById("agente-mosaicos");
  if (!sprite) {
    sprite = document.createElementNS(svgNs, "svg");
    sprite.id = "agente-mosaicos";
    sprite.setAttribute("aria-hidden", "true");
    sprite.setAttribute("width", "0");
    sprite.setAttribute("height", "0");
    // Ni `display: none` ni `visibility`: un `<use>` de algo oculto así no pinta en todos los motores.
    sprite.setAttribute("style", "position:absolute;width:0;height:0;overflow:hidden;pointer-events:none");
    sprite.appendChild(document.createElementNS(svgNs, "defs"));
    document.body.appendChild(sprite);
  }
  const group = document.createElementNS(svgNs, "g");
  group.id = name;
  for (const cell of agentMosaicCells(mosaic)) {
    const rect = document.createElementNS(svgNs, "rect");
    rect.setAttribute("x", String(cell.x));
    rect.setAttribute("y", String(cell.y));
    rect.setAttribute("width", String(cell.size));
    rect.setAttribute("height", String(cell.size));
    rect.setAttribute("fill", cell.fill);
    group.appendChild(rect);
  }
  sprite.firstChild?.appendChild(group);
  return true;
}

/** Los cuadros del degradado; se pisan un punto para que el difuminado no deje costuras. */
export function agentMosaicCells(mosaic: AgentFaceShape["mosaic"]) {
  const cells: { x: number; y: number; size: number; fill: string }[] = [];
  for (let i = 0; i < mosaic.cols * mosaic.cols; i++) {
    cells.push({
      x: mosaic.x + (i % mosaic.cols) * mosaic.step,
      y: mosaic.y + Math.floor(i / mosaic.cols) * mosaic.step,
      size: mosaic.step + 1,
      fill: `#${mosaic.colors.slice(i * 6, i * 6 + 6)}`,
    });
  }
  return cells;
}

/**
 * Lo que `global.css` hace con clases, para quien anima por tiempo (`/m`,
 * `react-native-svg`), con los mismos tramos: dormido cierra los ojos y achica
 * la boca; despierto parpadea; trabajando mueve el accesorio. `null` es que el
 * nodo no se pinta en ese estado; tiempo en ms.
 */
export function agentFaceMotion(
  classes: string,
  status: "working" | "awake" | "asleep",
  time: number,
  origins: AgentFaceArt["origins"],
): { transform?: string } | null {
  const has = (name: string) => classes.split(" ").includes(name);
  const asleep = status === "asleep";
  if (has("astro-ojos-cerrados")) return asleep ? {} : null;
  if (has("astro-ojos")) {
    if (asleep) return null;
    const [, y] = origins.ojos;
    const blink = time && time % 6000 >= 5750 && time % 6000 < 5833.3333;
    return blink ? { transform: `translate(0 ${y}) scale(1 0.08) translate(0 ${-y})` } : {};
  }
  if (has("agente-boca") && asleep && origins.boca) {
    const [x, y] = origins.boca;
    return { transform: `translate(${x} ${y}) scale(0.7 0.6) translate(${-x} ${-y})` };
  }
  if (has("agente-accesorio") && status === "working" && time && origins.accesorio) {
    const [x, y] = origins.accesorio;
    const p = time % 2000 / 1000;
    return { transform: `rotate(${-3 + (p <= 1 ? p : 2 - p) * 6} ${x} ${y})` };
  }
  return {};
}
