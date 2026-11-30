import { Dynamic } from "solid-js/web";
import type { AstroNode } from "./astro.ts";

/** Pinta un árbol de formas (`AstroNode`): los planetas de `astro.ts` y las caras de `agentFaces.ts`. */
export function AstroShape(props: { node: AstroNode }) {
  return <Dynamic component={props.node.tag} {...props.node.attrs}>
    {props.node.children?.map((node) => <AstroShape node={node} />)}
  </Dynamic>;
}
