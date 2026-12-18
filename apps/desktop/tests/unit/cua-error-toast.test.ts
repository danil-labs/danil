import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { elegirLengua, registrarCatalogo, type Manifiesto } from "../../../../packages/ui/src/lib/i18n.ts";
import { formatCuaErrorToast, resolveCuaErrorKey, type CuaErrorKey } from "../../../../packages/shell/src/shell/cua-error-toast.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const esManifest: Manifiesto = JSON.parse(readFileSync(join(root, "src/locales/es/manifiesto.json"), "utf8"));
const enManifest: Manifiesto = JSON.parse(readFileSync(join(root, "src/locales/en/manifiesto.json"), "utf8"));
const esShell: Record<string, string> = JSON.parse(readFileSync(join(root, "src/locales/es/shell.json"), "utf8"));
const enShell: Record<string, string> = JSON.parse(readFileSync(join(root, "src/locales/en/shell.json"), "utf8"));

registrarCatalogo(esManifest, esShell);
registrarCatalogo(enManifest, enShell);

const KNOWN_CASES: ReadonlyArray<readonly [string, CuaErrorKey]> = [
  ["cua_disabled_on_machine", "shell.cua.error.disabled_on_machine"],
  ["permissions_pending", "shell.cua.error.permissions_pending"],
  ["cua_permission_denied", "shell.cua.error.permission_denied"],
  ["cua_not_installed", "shell.cua.error.not_installed"],
  ["cua_actor_busy", "shell.cua.error.actor_busy"],
  ["cua_screen_locked", "shell.cua.error.screen_locked"],
  ["cua_secure_input", "shell.cua.error.secure_input"],
  ["cua_killswitch_failed", "shell.cua.error.killswitch_failed"],
  ["cua_workspace_required", "shell.cua.error.workspace_required"],
  ["cua_sensitive_app_blocked", "shell.cua.error.sensitive_app_blocked"],
  ["cua_app_policy_blocked", "shell.cua.error.app_policy_blocked"],
  ["cua_act_not_allowed", "shell.cua.error.act_not_allowed"],
  ["cua_helper_unhealthy", "shell.cua.error.helper_unhealthy"],
  ["cua_stopped_by_user", "shell.cua.error.stopped_by_user"],
];

test("resolveCuaErrorKey and formatCuaErrorToast map every known code to natural ES/EN prose without leaking raw codes", () => {
  for (const [code, expectedKey] of KNOWN_CASES) {
    assert.equal(resolveCuaErrorKey(code, code), expectedKey);
    elegirLengua("es");
    const esText = formatCuaErrorToast(code, code);
    assert.equal(esText, esShell[expectedKey]);
    assert.doesNotMatch(esText, /cua_|exit status|shell\.cua\.|\{|\}/i);

    elegirLengua("en");
    const enText = formatCuaErrorToast(code, code);
    assert.equal(enText, enShell[expectedKey]);
    assert.doesNotMatch(enText, /cua_|exit status|shell\.cua\.|\{|\}/i);
  }
});

test("formatCuaErrorToast detects raw exit status 75 / permissions_pending and falls back safely for unknown errors", () => {
  const raw75 = "helper exited with exit status: 75: permissions_pending {\"screen_recording\":false}";
  assert.equal(resolveCuaErrorKey(null, raw75), "shell.cua.error.permissions_pending");
  assert.equal(resolveCuaErrorKey("unknown_code", "exit status: 75"), "shell.cua.error.permissions_pending");

  elegirLengua("es");
  const formattedEs = formatCuaErrorToast(null, raw75);
  assert.equal(formattedEs, esShell["shell.cua.error.permissions_pending"]);
  assert.doesNotMatch(formattedEs, /exit status|75|permissions_pending|shell\.cua\.|\{/i);

  elegirLengua("en");
  const formattedEn = formatCuaErrorToast(null, raw75);
  assert.equal(formattedEn, enShell["shell.cua.error.permissions_pending"]);
  assert.doesNotMatch(formattedEn, /exit status|75|permissions_pending|shell\.cua\.|\{/i);

  const rawJson = '{"error":"internal_panic","stack":"/Users/alice/foo.rs:42"}';
  assert.equal(resolveCuaErrorKey(null, rawJson), "shell.cua.error.generic");
  elegirLengua("es");
  const fallbackEs = formatCuaErrorToast("unexpected_engine_fault", rawJson);
  assert.equal(fallbackEs, esShell["shell.cua.error.generic"]);
  assert.doesNotMatch(fallbackEs, /unexpected_engine_fault|internal_panic|stack|shell\.cua\.|\{/i);

  elegirLengua("en");
  const fallbackEn = formatCuaErrorToast("unexpected_engine_fault", rawJson);
  assert.equal(fallbackEn, enShell["shell.cua.error.generic"]);
  assert.doesNotMatch(fallbackEn, /unexpected_engine_fault|internal_panic|stack|shell\.cua\.|\{/i);
});
