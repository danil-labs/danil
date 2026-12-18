import type { JSX } from "solid-js";

/**
 * Un `<button type="button">` que no suma clases. Solo envuelve contenido sin aspecto de botón: una fila o una
 * tarjeta entera clicable (`w-full text-left`), un enlace de texto, una miniatura. Si se ve como botón (fondo,
 * borde, sombra o caja fija), es `Button` con su `variant` y `size`; `ui-ratchet` lo cuenta como botón crudo.
 * Un `type` explícito gana.
 * @layer atom — Envoltorio clicable sin aspecto propio para filas o tarjetas enteras; si se ve como botón, usa `Button`.
 */
export function Pressable(props: JSX.ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" {...props} />;
}
