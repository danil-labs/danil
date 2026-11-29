/**
 * Las cuentas de IA por workspace en la web: `credentials` por el borde con la
 * cookie y el CSRF de la página (`/v1/credentials/workspaces/:ws/accounts`).
 * Leer y quitar los puede la web; sellar (`PUT`) es solo de Desk. Así la lista
 * sale de la cuenta aunque la VM esté apagada y no pasa por el motor.
 */
import type { CredentialSource } from "./account-credentials.ts";
import { EdgeError, type EdgeTransport } from "./edge.ts";
import { withIdempotencyKey } from "./idempotency.ts";

/**
 * Las respuestas de `/v1/credentials` salen del OpenAPI vendorizado (`contract/openapi.json`, R2 y R7). Este
 * adaptador pasa el cuerpo tal cual; quien lo lee (`account-credentials.ts`, `credentialOf`) lo normaliza desde
 * `unknown`. Lo que esa lectura usa y el contrato no trae (`workspace_id`, `delivery`, `kind: "github"`,
 * `name`/`created_at` y los estados `signed_in`/`unsupported` de la máquina, `name`/`online`/
 * `service_features` del destinatario) es hallazgo para danil-contracts, no un campo aquí.
 */

export function webCredentialSource(origin: string, transport: EdgeTransport): CredentialSource {
  const root = origin.replace(/\/+$/, "");
  const base = `${root}/v1/`;
  return {
    // Las rutas ya llevan `/v1` (`/v1/credentials/...`): el endpoint es el origen, y aquí se quita `/v1/` para el transporte.
    endpoint: root,
    // La sesión es la cookie: token vacío, y `bearerCall` no manda `Authorization`.
    getToken: async () => "",
    fetch: async (url, init) => {
      const relative = url.startsWith(base) ? url.slice(base.length) : url.replace(/^\/?v1\//, "");
      const method = init?.method ?? "GET";
      try {
        const response = method === "GET"
          ? await transport.call(relative)
          : await transport.mutation(relative, { method, headers: withIdempotencyKey(init?.headers), ...(init?.body === undefined ? {} : { body: init.body }) });
        const text = response.status === 204 ? "" : await response.text();
        return { status: response.status, ok: response.ok, json: async () => (text ? JSON.parse(text) : null) };
      } catch (e) {
        if (!(e instanceof EdgeError)) throw e;
        return { status: e.status, ok: false, json: async () => (e.code ? { error: { code: e.code } } : null) };
      }
    },
  };
}
