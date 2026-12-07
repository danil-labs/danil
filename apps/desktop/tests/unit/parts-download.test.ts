import assert from "node:assert/strict";
import test from "node:test";

import { classOf, deadlineOf, DEADLINES } from "../../../../packages/features/machines/src/model/fleet/deadlines.ts";
import { uploadFromEngine, type DownloadUploadPorts, type EnginePartUpload } from "../../../../packages/platform-client/src/partsDownload.ts";

const MiB = 1024 * 1024;
const noSleep = async () => {};

/** Un `workspaces` y un S3 de mentira: el motor sube rangos, aquí se guardan por URL. */
function nube(size: number, partSize: number) {
  const partCount = Math.ceil(size / partSize);
  const log: string[] = [];
  let urlVersion = 0;
  const upload = { id: "up_1", name: "video.mp4", size, part_size: partSize, part_count: partCount, expires_at: "2099-01-01T00:00:00Z" };
  const api: DownloadUploadPorts & { aborted: string[]; completed: number } = {
    aborted: [],
    completed: 0,
    async create(input) { log.push(`create ${input.name} ${input.size} ${input.content_type ?? ""}`); return upload; },
    async parts(_id, numbers) {
      urlVersion++;
      return numbers.map((n) => ({ part_number: n, url: `https://danil-task-uploads-beta.s3.amazonaws.com/k?part=${n}&v=${urlVersion}`, expires_at: "2099-01-01T00:00:00Z" }));
    },
    async status() { return null; },
    async complete() { api.completed++; return { name: "video.mp4", size, url: "https://danil-task-uploads-beta.s3.amazonaws.com/k?get", expires_at: "2099-01-01T00:00:00Z" }; },
    async abort(id) { api.aborted.push(id); },
  };
  return { api, log, partCount };
}

test("una URL vencida (403 de S3) se pide otra sin gastar reintento", async () => {
  const { api } = nube(10, 16 * MiB);
  const seen: string[] = [];
  const engine: EnginePartUpload = async ({ url }) => {
    seen.push(new URL(url).searchParams.get("v")!);
    if (seen.length === 1) throw { detail: "http_403" };
    return { etag: '"ok"' };
  };
  await uploadFromEngine({ name: "a.bin", size: 10 }, "42", api, engine, { retries: 0, sleep: noSleep });
  assert.deepEqual(seen, ["1", "2"]);
});

test("un corte se reintenta con espera; al agotar los reintentos la subida se aborta en el servidor", async () => {
  const { api } = nube(10, 16 * MiB);
  const waits: number[] = [];
  let calls = 0;
  const flaky: EnginePartUpload = async () => { calls++; if (calls < 3) throw { detail: "http_503" }; return { etag: '"ok"' }; };
  await uploadFromEngine({ name: "a.bin", size: 10 }, "42", api, flaky, { baseDelayMs: 10, sleep: async (ms) => void waits.push(ms) });
  assert.equal(calls, 3);
  assert.deepEqual(waits, [10, 20]);
  assert.deepEqual(api.aborted, []);

  const broken: EnginePartUpload = async () => { throw { detail: "disk_read_failed" }; };
  await assert.rejects(uploadFromEngine({ name: "a.bin", size: 10 }, "42", api, broken, { retries: 2, sleep: noSleep }),
    (e: { detail?: string; message?: string }) => e.message === "part_put_failed" && e.detail === "disk_read_failed");
  assert.deepEqual(api.aborted, ["up_1"]);
});

test("los tramos a S3 llevan el plazo largo, no el de una acción", () => {
  for (const command of ["artifact_upload_part", "tree_upload_part", "attachment_upload_part"]) {
    assert.equal(deadlineOf(command, classOf(command), DEADLINES), DEADLINES.intent);
  }
  assert.equal(deadlineOf("rename_session", "action", DEADLINES), DEADLINES.action);
  assert.equal(deadlineOf("list_storage", "read", DEADLINES), DEADLINES.action);
});
