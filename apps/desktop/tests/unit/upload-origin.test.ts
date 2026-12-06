/**
 * Las partes de un adjunto grande salen del navegador con un `PUT` a una URL
 * prefirmada del bucket de `workspaces`. Si la política de contenido no deja
 * salir ese origen, el navegador corta el `PUT` sin respuesta (status 0) y la
 * persona ve «part_put_0» tras cinco reintentos. El origen vive en un sitio y
 * los demás lo repiten: aquí se comprueba que digan lo mismo.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { TASK_UPLOADS_ORIGIN } from "../../../../packages/platform-client/src/upload-origin.ts";
import { PartPutFailure, uploadUrlAllowed } from "../../../../packages/platform-client/src/uploads.ts";

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");
const connectOf = (csp: string) => /connect-src([^;]*)/.exec(csp)?.[1].trim().split(/\s+/) ?? [];

test("una URL firmada como la de workspaces sale; otro origen no", () => {
  const signed = `${TASK_UPLOADS_ORIGIN}/uploads/org/ws/id/app.danil.ai.har?partNumber=1&uploadId=abc&X-Amz-Signature=x`;
  assert.equal(uploadUrlAllowed(signed), true);
  for (const other of [
    "https://danil-task-uploads-beta-692771913305.s3.amazonaws.com/k?partNumber=1",
    "https://s3.us-east-1.amazonaws.com/danil-task-uploads-beta-692771913305/k",
    "https://evil.test/k",
    "http://danil-task-uploads-beta-692771913305.s3.us-east-1.amazonaws.com/k",
    "no es una url",
  ]) assert.equal(uploadUrlAllowed(other), false, other);
});

test("una URL fuera del bucket falla con un detalle propio y no se reintenta", () => {
  const e = new PartPutFailure(0, "upload_origin_not_allowed");
  assert.equal(e.detail, "upload_origin_not_allowed");
  assert.equal(e.permanent, true);
  const cut = new PartPutFailure(0);
  assert.equal(cut.detail, "part_put_0");
  assert.equal(cut.permanent, false, "un corte de red sí se reintenta");
  assert.equal(new PartPutFailure(403).expired, true);
});

test("la ventana de Desk deja salir el bucket en sus tres sitios", () => {
  const tauri = JSON.parse(read("../../src-tauri/tauri.conf.json")).app.security.csp as string;
  const index = /http-equiv="Content-Security-Policy"\s*\n?\s*content="([^"]*)"/.exec(read("../../index.html"))?.[1] ?? "";
  const lab = /http-equiv="Content-Security-Policy"\s*\n?\s*content="([^"]*)"/.exec(read("../security/window.html"))?.[1] ?? "";
  for (const [name, csp] of [["tauri.conf.json", tauri], ["index.html", index], ["tests/security/window.html", lab]]) {
    assert.ok(connectOf(csp).includes(TASK_UPLOADS_ORIGIN), name);
  }
});

test("la comprobación del Worker repite el mismo origen", () => {
  const line = read("../../alpha-entry/check-dist.mjs").split("\n").find((l) => l.startsWith("const TASK_UPLOADS_ORIGIN = "));
  assert.equal(JSON.parse(line?.slice("const TASK_UPLOADS_ORIGIN = ".length).replace(/;$/, "") ?? "null"), TASK_UPLOADS_ORIGIN);
});
