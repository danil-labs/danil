import { apiUrl } from "./api.ts";

export type WorkspaceAssetKind = "logo" | "background";
export type AccountAssetKind = WorkspaceAssetKind;

export const ACCOUNT_ASSET_TYPES: readonly string[] = ["image/png", "image/jpeg", "image/webp"];
export const ACCOUNT_ASSET_MAX_BYTES: Record<AccountAssetKind, number> = { logo: 1024 * 1024, background: 6 * 1024 * 1024 };

/** Lo que hace falta de `fetch` para traer una imagen. */
export type BlobFetch = (input: string, init?: { headers?: Record<string, string> }) => Promise<{ ok: boolean; status: number; blob(): Promise<Blob> }>;

const globalBlobFetch: BlobFetch = (input, init) => (globalThis.fetch as unknown as BlobFetch)(input, init);

/** La dirección del asset si es del origen del plano de control; si no, `null`. */
export function accountAssetUrl(endpoint: string, url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const target = new URL(url);
    return target.origin === new URL(apiUrl(endpoint, "/")).origin ? target.href : null;
  } catch {
    return null;
  }
}

/**
 * La imagen como `Blob`, o `null` si no se puede pintar: otro origen, una
 * respuesta que no es 2xx, otro tipo, demasiado grande o un fallo de red.
 * `onUnauthorized` se llama con un 401 (la sesión venció).
 */
export async function readAccountAsset(
  endpoint: string,
  url: string | null | undefined,
  kind: AccountAssetKind,
  token: string,
  f: BlobFetch = globalBlobFetch,
  onUnauthorized?: () => void,
): Promise<Blob | null> {
  const target = accountAssetUrl(endpoint, url);
  if (!target) return null;
  try {
    const response = await f(target, { headers: { authorization: `Bearer ${token}` } });
    if (response.status === 401) onUnauthorized?.();
    if (!response.ok) return null;
    const blob = await response.blob();
    return ACCOUNT_ASSET_TYPES.includes(blob.type) && blob.size <= ACCOUNT_ASSET_MAX_BYTES[kind] ? blob : null;
  } catch {
    return null;
  }
}

/** The background setting the account keeps beside the image (`settings.chat_background`). */
export type AccountChatBackground = { preset: string | null; veil: unknown };

export type WorkspaceAssetsSource = {
  /** The image as `data:`; `null` if the account has none; `undefined` if the account does not know (not linked, older control plane). */
  read(workspace: string, kind: WorkspaceAssetKind, context?: string): Promise<string | null | undefined>;
  /** Preset and veils saved in the account, if any. */
  setting(workspace: string): Promise<AccountChatBackground | null>;
  /** `false` if the workspace is not in the account: the caller goes through the engine. */
  put(workspace: string, kind: WorkspaceAssetKind, image: Blob, context?: string): Promise<boolean>;
  remove(workspace: string, kind: WorkspaceAssetKind, context?: string): Promise<boolean>;
  /** Read the list again on the next call. */
  forget(context?: string): void;
};
