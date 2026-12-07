// El entorno del teléfono publicado (`scripts/web-mobile-env.mjs`): lo que fija la publicación gana sobre el de
// quien compila, con el nombre nuevo y el anterior (regla 7). El anterior se arma con `legacyEnvName`.
import assert from "node:assert/strict";
import test from "node:test";
import { phoneExpoEnv } from "../../scripts/web-mobile-env.mjs";
import { buildFlag, readBuildEnv } from "../../../../packages/session/src/buildEnv.ts";
import { legacyEnvName } from "../../../../packages/ui/src/lib/legacyCompat.ts";

const old = (name: string) => legacyEnvName(name) as string;
const options = { base: "/", phoneDir: "m", edge: { origin: "https://edge.danil.ai", timeoutMs: 15000 }, relays: ["wss://connect.danil.ai"] };

test("un entorno con alfa o con otra base, en cualquier nombre, no gana a la publicación", () => {
  const hostile = {
    EXPO_PUBLIC_DANIL_ALPHA: "1",
    [old("EXPO_PUBLIC_DANIL_ALPHA")]: "1",
    EXPO_PUBLIC_DANIL_WEB_BASE: "/otro/",
    [old("EXPO_PUBLIC_DANIL_WEB_BASE")]: "/otro/",
    EXPO_PUBLIC_DANIL_PUSH_TEST: "1",
    DANIL_MOBILE_WEB_BASE: "/otro/m",
  };
  const env = phoneExpoEnv(hostile, options);
  assert.equal(buildFlag(env, "EXPO_PUBLIC_DANIL_ALPHA"), false);
  assert.equal(env.EXPO_PUBLIC_DANIL_ALPHA, "0");
  assert.equal(env[old("EXPO_PUBLIC_DANIL_ALPHA")], "0");
  assert.equal(readBuildEnv(env, "EXPO_PUBLIC_DANIL_WEB_BASE"), "/");
  assert.equal(env[old("EXPO_PUBLIC_DANIL_WEB_BASE")], "/");
  assert.equal(readBuildEnv(env, "EXPO_PUBLIC_DANIL_PUSH_TEST"), "0");
  // `app.config.js` todavía lee el nombre anterior de la base del teléfono.
  assert.equal(env[old("DANIL_MOBILE_WEB_BASE")], "/m");
  assert.equal(env.DANIL_MOBILE_WEB_BASE, "/m");
});

test("lleva el borde y los relays, y no deja pasar Supabase, computers ni el login viejo", () => {
  const env = phoneExpoEnv({
    EXPO_PUBLIC_SUPABASE_URL: "x",
    EXPO_PUBLIC_COMPUTERS_URL: "x",
    EXPO_PUBLIC_DANIL_WEB_LOGIN: "x",
    [old("EXPO_PUBLIC_DANIL_WEB_WORKOS")]: "x",
    PATH: "/bin",
  }, options);
  assert.equal(env.EXPO_PUBLIC_DANIL_EDGE_ORIGIN, "https://edge.danil.ai");
  assert.equal(env.EXPO_PUBLIC_DANIL_EDGE_TIMEOUT_MS, "15000");
  assert.equal(env.EXPO_PUBLIC_DANIL_RELAY_ORIGINS, "wss://connect.danil.ai");
  assert.equal(env.PATH, "/bin");
  for (const key of ["EXPO_PUBLIC_SUPABASE_URL", "EXPO_PUBLIC_COMPUTERS_URL", "EXPO_PUBLIC_DANIL_WEB_LOGIN", old("EXPO_PUBLIC_DANIL_WEB_WORKOS")]) {
    assert.equal(key in env, false, key);
  }
});
