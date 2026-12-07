#!/usr/bin/env node
/**
 * Compila el Danil del teléfono (`apps/mobile`, Expo para web) en `dist-web/<base>m/`,
 * después de `vite build --mode web`. La web manda ahí a los teléfonos (`phone.ts`)
 * y las dos comparten origen, borde y política (`_headers` cubre `<base>*`).
 *
 * Todo va por el borde `/v1` (`DANIL_WEB_API_ORIGIN`, obligatorio y validado como en
 * `vite.config.ts`) y el canal de datos solo a los relays exactos (`RELAY_ORIGIN`):
 * nada de Supabase, del plano de control de `computers` ni de mensajería.
 * Necesita `npm ci` en `apps/mobile`; al final escribe el manifest y las cabeceras.
 */
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PHONE_DIR, phoneHeaders, phoneManifest, phoneWorker } from "./web-phone-pwa.mjs";
import { webRelayOrigins, webSessionDeployment } from "../../../packages/session/src/session-config.ts";
import { webBuildBase } from "../../../packages/session/src/buildEnv.ts";
import { phoneExpoEnv } from "./web-mobile-env.mjs";

const env = process.env;
const mobile = fileURLToPath(new URL("../../mobile/", import.meta.url));
const root = fileURLToPath(new URL("../dist-web/", import.meta.url));
// `DANIL_WEB_BASE`, o el nombre anterior mientras dure `legacyCompat.ts`: la misma base que `vite.config.ts`.
const base = webBuildBase(env);
const out = join(root, base, PHONE_DIR);

if (!existsSync(join(mobile, "node_modules", "expo"))) {
  console.error("web-mobile: falta `npm ci` en apps/mobile; la web saldría sin la versión del teléfono.");
  process.exit(1);
}
if (!existsSync(join(root, base, "index.html"))) {
  console.error("web-mobile: corre primero `vite build --mode web` (no encuentro dist-web).");
  process.exit(1);
}

// Las mismas entradas que la web: sin borde válido no se publica nada.
const edge = webSessionDeployment(env);
const relays = webRelayOrigins(env.RELAY_ORIGIN);
const expoEnv = phoneExpoEnv(env, { base, phoneDir: PHONE_DIR, edge, relays });
// El worker de pdf.js va en `public/` (lo copia el `postinstall`); por si el `npm ci` fue anterior.
const worker = spawnSync(process.execPath, ["scripts/pdf-worker.mjs"], { cwd: mobile, stdio: "inherit" });
if (worker.status !== 0) process.exit(worker.status ?? 1);

const npx = process.platform === "win32" ? "npx.cmd" : "npx";
const run = spawnSync(npx, ["expo", "export", "--platform", "web", "--clear", "--output-dir", out], {
  cwd: mobile,
  env: expoEnv,
  stdio: "inherit",
  shell: process.platform === "win32",
});
if (run.status !== 0) process.exit(run.status ?? 1);

// Un aviso de «inicia sesión» abre la entrada del propio teléfono (`signin.tsx`).
writeFileSync(join(out, "sw.js"), phoneWorker(readFileSync(join(out, "sw.js"), "utf8"), `${base}${PHONE_DIR}/signin`, base));
writeFileSync(join(out, "manifest.webmanifest"), `${JSON.stringify(phoneManifest(base), null, 2)}\n`);
appendFileSync(join(root, "_headers"), `\n${phoneHeaders(base).join("\n")}`);
console.log(`web-mobile: ${out}`);
