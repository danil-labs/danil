import { createRoot, createSignal } from "solid-js";

/**
 * Quien intercepta el envío del composer antes de que salga (F3 del onboarding web, 2026-12-01): una cuenta Free en
 * la web sin suscripción puede escribir un borrador, pero al enviarlo se reabren los planes y el texto se queda en la
 * caja. Lo registra el shell mientras aplica; el chat solo pregunta si hay uno. No sustituye al servidor, que también
 * rechaza el turno sin plan: esto solo evita que el borrador se pierda en un envío que no va a salir.
 */
type Interceptor = () => void;

const [interceptor, setInterceptor] = createRoot(() => createSignal<Interceptor | null>(null));

/** Registra `onBlocked`; devuelve cómo retirarlo (solo retira el suyo, nunca el de otro). */
export function interceptSend(onBlocked: Interceptor): () => void {
  setInterceptor(() => onBlocked);
  return () => { if (interceptor() === onBlocked) setInterceptor(null); };
}

/** El interceptor vigente (reactivo): el composer habilita su botón para que el clic llegue hasta él. */
export const sendInterceptor = (): Interceptor | null => interceptor();
