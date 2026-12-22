const CHANNEL = 'danil.web.session';

/**
 * Las pestañas de este navegador comparten la cookie. Al terminar la sesión en una, `announce` avisa a las demás; cada
 * una llama a `check`, que lo confirma con identity antes de cerrar: el aviso por sí solo no cierra nada.
 */
export function sessionEndedChannel(check: () => void) {
  const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(CHANNEL);
  if (channel) channel.onmessage = () => check();
  return { announce: () => channel?.postMessage('ended'), close: () => channel?.close() };
}
