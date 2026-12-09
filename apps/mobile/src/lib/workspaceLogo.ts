import { readAccountAsset } from "../../../../packages/platform-client/src/workspace-assets.ts";
import { useEffect, useState } from "react";
import { useAccount } from "./account";
import { COMPUTERS } from "./computersEndpoint";
import { useMachines } from "./machines";

/**
 * El logo de un workspace de la cuenta (`logo_url` de `GET /v1/workspaces`),
 * leído con la sesión como `data:`, igual en iOS, Android y la web (la política
 * de la página no carga imágenes remotas). Funciona tanto por el borde `/v1`
 * (`plane.workspaceLogo`) como por el plano de portador (`plane.bearerServices`).
 */
const read = new Map<string, string>();
const pending = new Map<string, Promise<string | null>>();

const toDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

function loadWithCache(key: string, fetcher: () => Promise<Blob | null>): Promise<string | null> {
  let reading = pending.get(key);
  if (!reading) {
    reading = fetcher()
      .then((blob) => (blob ? toDataUrl(blob) : null))
      .catch(() => null)
      .then((image) => {
        pending.delete(key);
        if (image) read.set(key, image);
        return image;
      });
    pending.set(key, reading);
  }
  return reading;
}

/** La imagen del logo, o `null` sin logo, mientras carga o si no se pudo leer. */
export function useWorkspaceLogo(workspace: string | null | undefined): string | null {
  const { registry } = useMachines();
  const { getToken, unauthorized, plane } = useAccount();
  const url = registry?.find((row) => row.id === workspace)?.logo_url ?? null;
  const canRead = Boolean(url && (plane.workspaceLogo || plane.bearerServices));
  const cacheKey = url ? `${plane.scope ?? "default"}:${url}` : null;
  const [loaded, setLoaded] = useState<{ key: string; image: string } | null>(null);

  useEffect(() => {
    if (!url || !cacheKey || !canRead || read.has(cacheKey)) return;
    let live = true;
    const fetcher = plane.workspaceLogo
      ? () => plane.workspaceLogo!(url)
      : () =>
          getToken().then((token) =>
            readAccountAsset(COMPUTERS, url, "logo", token, undefined, () => void unauthorized()),
          );
    void loadWithCache(cacheKey, fetcher).then((image) => {
      if (live && image) setLoaded({ key: cacheKey, image });
    });
    return () => {
      live = false;
    };
  }, [url, cacheKey, canRead, plane, getToken, unauthorized]);

  if (!cacheKey || !canRead) return null;
  return read.get(cacheKey) ?? (loaded?.key === cacheKey ? loaded.image : null);
}
