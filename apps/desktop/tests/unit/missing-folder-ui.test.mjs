/**
 * TasksAddMenu and FolderGroupHeader behavior when `list_projects` reports `path_exists: false`:
 * missing folders (git and non-git) leave `+ -> Iniciar sesión en`, keep existing history in the rail,
 * show "No encontrada en disco", hide "Nueva tarea" and offer Ubicar carpeta (`set_project_work_tree`) / Quitar (`delete_project`).
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";

const helper = fileURLToPath(new URL("../helpers/missing-folder-ui.mjs", import.meta.url));

test("TasksAddMenu hides missing folders and FolderGroupHeader shows missing status with Locate/Remove", () => {
  const output = execFileSync(process.execPath, [helper], { encoding: "utf8", timeout: 60_000 });
  assert.match(output, /PASS:/);
});
