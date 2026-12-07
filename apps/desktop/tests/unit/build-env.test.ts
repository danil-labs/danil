// La lectura de variables de compilación con respaldo al nombre anterior (`packages/session/src/buildEnv.ts`).
// El nombre anterior se arma con `legacyEnvName`: el literal no se escribe fuera de legacyCompat.ts.
import assert from "node:assert/strict";
import test from "node:test";
import { buildFlag, readBuildEnv, webBuildBase } from "../../../../packages/session/src/buildEnv.ts";
import { DEFAULT_WEB_BASE, legacyEnvName } from "../../../../packages/ui/src/lib/legacyCompat.ts";

const old = (name: string) => legacyEnvName(name) as string;

test("el nombre nuevo gana; sin él se lee el anterior", () => {
  assert.equal(readBuildEnv({ DANIL_WEB_BASE: "/a/", [old("DANIL_WEB_BASE")]: "/b/" }, "DANIL_WEB_BASE"), "/a/");
  assert.equal(readBuildEnv({ [old("DANIL_WEB_BASE")]: "/b/" }, "DANIL_WEB_BASE"), "/b/");
  assert.equal(readBuildEnv({}, "DANIL_WEB_BASE"), undefined);
  assert.equal(readBuildEnv({ [old("EXPO_PUBLIC_DANIL_ALPHA")]: "1" }, "EXPO_PUBLIC_DANIL_ALPHA"), "1");
  // Un nuevo definido aunque vacío gana, como la lectura que reemplaza.
  assert.equal(readBuildEnv({ DANIL_WEB_BASE: "", [old("DANIL_WEB_BASE")]: "/b/" }, "DANIL_WEB_BASE"), "");
});

test("una bandera solo se enciende con \"1\", venga del nombre que venga", () => {
  assert.equal(buildFlag({ DANIL_WEB_ALPHA: "1" }, "DANIL_WEB_ALPHA"), true);
  assert.equal(buildFlag({ [old("DANIL_WEB_ALPHA")]: "1" }, "DANIL_WEB_ALPHA"), true);
  assert.equal(buildFlag({ DANIL_WEB_ALPHA: "0", [old("DANIL_WEB_ALPHA")]: "1" }, "DANIL_WEB_ALPHA"), false);
  for (const value of [undefined, "", "true", " 1"]) assert.equal(buildFlag({ DANIL_WEB_ALPHA: value }, "DANIL_WEB_ALPHA"), false, String(value));
});

test("la base de la web se normaliza igual que antes y conserva la de siempre por omisión", () => {
  assert.equal(webBuildBase({}), DEFAULT_WEB_BASE);
  assert.equal(webBuildBase({ DANIL_WEB_BASE: "/" }), "/");
  assert.equal(webBuildBase({ DANIL_WEB_BASE: "" }), "/");
  assert.equal(webBuildBase({ DANIL_WEB_BASE: "app" }), "/app/");
  assert.equal(webBuildBase({ DANIL_WEB_BASE: "//app//" }), "/app/");
  assert.equal(webBuildBase({ [old("DANIL_WEB_BASE")]: "/" }), "/");
  assert.equal(webBuildBase({ [old("DANIL_WEB_BASE")]: "x/y" }), "/x/y/");
});
