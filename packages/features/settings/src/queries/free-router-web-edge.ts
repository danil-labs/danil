import { EdgeError, type EdgeTransport } from "../../../../platform-client/src/edge.ts";
import type { EdgeSend } from "./free-router-platform.ts";

/** La web y `/m/`: la cookie y el CSRF de `edgeTransport`; un `EdgeError` vuelve a ser un status con su código. */
export function freeRouterWebEdge(transport: EdgeTransport): EdgeSend {
  return async (method, path, body, key) => {
    const relative = path.replace(/^\/v1\//, "");
    try {
      const response = method === "GET"
        ? await transport.call(relative)
        : await transport.mutation(relative, {
          method,
          headers: { ...(key ? { "Idempotency-Key": key } : {}), ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });
      const text = response.status === 204 ? "" : await response.text();
      return { status: response.status, body: text ? JSON.parse(text) : null };
    } catch (e) {
      if (!(e instanceof EdgeError)) throw e;
      const seconds = e.retryAfter && /^\d+$/.test(e.retryAfter) ? Number(e.retryAfter) * 1000 : undefined;
      return { status: e.status, body: e.code ? { code: e.code } : null, ...(seconds === undefined ? {} : { retryAfterMs: seconds }) };
    }
  };
}
