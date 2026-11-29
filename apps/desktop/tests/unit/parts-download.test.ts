import assert from "node:assert/strict";
import test from "node:test";

import { classOf, deadlineOf, DEADLINES } from "../../../../packages/features/machines/src/model/fleet/deadlines.ts";
import { enginePut, uploadFromEngine, type DownloadUploadPorts, type EnginePartUpload } from "../../../../packages/platform-client/src/partsDownload.ts";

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

test("el motor sube cada rango exacto a su URL, 4 a la vez, y se baja de la URL GET", async () => {
  const size = 70 * MiB + 3;
  const { api, log, partCount } = nube(size, 16 * MiB);
  const ranges: [number, number][] = [];
  let concurrent = 0;
  let maxConcurrent = 0;
  const engine: EnginePartUpload = async ({ offset, length, url }) => {
    concurrent++;
    maxConcurrent = Math.max(maxConcurrent, concurrent);
    await new Promise((r) => setTimeout(r, 2));
    concurrent--;
    assert.match(url, /^https:\/\/danil-task-uploads-/);
    ranges.push([offset, offset + length]);
    return { etag: `"e${offset}"` };
  };
  const progress: number[] = [];
  const file = await uploadFromEngine({ name: "video.mp4", size, content_type: "video/mp4" }, "42", api, engine, {
    onProgress: (done) => progress.push(done),
    sleep: noSleep,
  });
  assert.equal(file.url, "https://danil-task-uploads-beta.s3.amazonaws.com/k?get");
  assert.deepEqual(log, [`create video.mp4 ${size} video/mp4`]);
  assert.equal(ranges.length, partCount);
  assert.deepEqual(ranges.sort((a, b) => a[0] - b[0]).map(([a, b]) => b - a), [16 * MiB, 16 * MiB, 16 * MiB, 16 * MiB, 6 * MiB + 3]);
  assert.equal(maxConcurrent, 4);
  assert.equal(progress.at(-1), size);
  assert.equal(api.completed, 1);
  assert.deepEqual(api.aborted, []);
});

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

test("cancelar aborta una vez y no reintenta", async () => {
  const { api } = nube(10, 16 * MiB);
  const control = new AbortController();
  const engine: EnginePartUpload = async () => { control.abort(new DOMException("Aborted", "AbortError")); throw new DOMException("Aborted", "AbortError"); };
  await assert.rejects(uploadFromEngine({ name: "a.bin", size: 10 }, "42", api, engine, { signal: control.signal, sleep: noSleep }));
  assert.deepEqual(api.aborted, ["up_1"]);
});

test("enginePut: el ETag del motor, el progreso del rango y un 403 como URL vencida", async () => {
  const progress: number[] = [];
  const put = enginePut(async ({ offset, length }) => ({ etag: `"${offset}-${length}"` }));
  assert.equal(await put("https://x", new Blob(), (n) => progress.push(n), undefined, [32, 48]), '"32-16"');
  assert.deepEqual(progress, [16]);
  const expired = enginePut(async () => { throw { detail: "http_403" }; });
  await assert.rejects(expired("https://x", new Blob(), () => {}, undefined, [0, 1]), (e: { expired?: boolean; status?: number }) => e.expired === true && e.status === 403);
  const noEtag = enginePut(async () => ({ etag: "" }));
  await assert.rejects(noEtag("https://x", new Blob(), () => {}, undefined, [0, 1]), (e: { detail?: string }) => e.detail === "part_etag_missing");
});

test("un archivo que cambió entre tramos no se reintenta: se aborta la subida y se dice file_changed", async () => {
  const { api } = nube(40 * MiB, 16 * MiB);
  let calls = 0;
  const engine: EnginePartUpload = async ({ offset }) => { calls++; if (offset > 0) throw { detail: "file_changed" }; return { etag: '"a"' }; };
  await assert.rejects(uploadFromEngine({ name: "a.bin", size: 40 * MiB }, "42", api, engine, { concurrency: 1, sleep: noSleep }),
    (e: { detail?: string; permanent?: boolean }) => e.detail === "file_changed" && e.permanent === true);
  assert.equal(calls, 2);
  assert.deepEqual(api.aborted, ["up_1"]);
});

test("los tramos a S3 llevan el plazo largo, no el de una acción", () => {
  for (const command of ["artifact_upload_part", "tree_upload_part", "attachment_upload_part"]) {
    assert.equal(deadlineOf(command, classOf(command), DEADLINES), DEADLINES.intent);
  }
  assert.equal(deadlineOf("rename_session", "action", DEADLINES), DEADLINES.action);
  assert.equal(deadlineOf("list_storage", "read", DEADLINES), DEADLINES.action);
});
