/**
 * Los permisos de la cuenta de un plugin en palabras de quien la usa. El texto es del manifiesto: aquí no hay
 * ninguna lista por proveedor, y el nombre técnico de un permiso no llega a la pantalla.
 */
import { localizedExtensionText, type ExtensionOAuthConnection } from "./extensions.ts";

/** Scopes estándar de OpenID Connect: no son de ningún proveedor y todos dicen lo mismo, qué cuenta es. */
const OIDC_SCOPES = new Set(["openid", "email", "profile"]);

/** Los permisos de una conexión, listos para pintar. */
export type ConnectionPermissions = {
  items: { label: string; missing: boolean }[];
  /** Pide además `openid`, `email` o `profile`, sin texto del manifiesto. */
  identity: boolean;
  /** El servidor dice que falta alguno de esos. */
  identityMissing: boolean;
  /** Pide algo que el manifiesto no explica: se avisa sin enseñar el nombre técnico. */
  unexplained: boolean;
};

/**
 * Lo que un plugin podrá hacer con la cuenta, en las palabras de su manifiesto (`auth[].permissions`) y en su orden.
 * Un scope sin texto **nunca** sale con su nombre técnico: los de OpenID Connect cuentan como `identity` y el resto
 * como `unexplained`. Un grupo «falta» si falta cualquiera de sus scopes.
 */
export function connectionPermissions(
  connection: Pick<ExtensionOAuthConnection, "scopes" | "permissions"> | null | undefined,
  missing: ReadonlySet<string>,
  lang: string,
): ConnectionPermissions {
  const asked = new Set([...(connection?.scopes ?? []), ...missing]);
  const explained = new Set<string>();
  const items: ConnectionPermissions["items"] = [];
  for (const group of connection?.permissions ?? []) {
    const label = localizedExtensionText(group.label, lang);
    const scopes = group.scopes.filter((scope) => asked.has(scope));
    if (!label || scopes.length === 0) continue;
    for (const scope of scopes) explained.add(scope);
    items.push({ label, missing: scopes.some((scope) => missing.has(scope)) });
  }
  const rest = [...asked].filter((scope) => !explained.has(scope));
  return {
    items,
    identity: rest.some((scope) => OIDC_SCOPES.has(scope.toLowerCase())),
    identityMissing: rest.some((scope) => missing.has(scope) && OIDC_SCOPES.has(scope.toLowerCase())),
    unexplained: rest.some((scope) => !OIDC_SCOPES.has(scope.toLowerCase())),
  };
}
