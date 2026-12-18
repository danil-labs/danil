import { SANDBOX_ARTEFACTO } from "@danil/chat";

/**
 * Una página HTML de la máquina en `iframe`: `srcdoc` y `allow-scripts` sin `allow-same-origin`.
 * @layer atom — Página HTML de la máquina en un `iframe` aislado.
 */
export function SandboxedPage({ html }: { html: string }) {
  return <iframe title="preview" srcDoc={html} sandbox={SANDBOX_ARTEFACTO} style={{ flex: 1, width: "100%", height: "100%", border: 0, background: "transparent" }} />;
}
