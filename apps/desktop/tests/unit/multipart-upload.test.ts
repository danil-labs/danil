import assert from "node:assert/strict";
import test from "node:test";

import { resolveAttachmentRoute } from "../../../../packages/features/chat/src/model/attachmentRoute.ts";
import { reservar, reservarFija, visibles, cerrar, quitarFija, type CajaEnCamino } from "../../../../packages/features/chat/src/model/attachmentSlots.ts";
import { FetchFailure, fetchToMachine, partRange, resumeKey, uploadMultipart, type UploadPorts, type UploadSource } from "../../../../packages/features/chat/src/model/multipartUpload.ts";
import { isUploadRoute, uploadsClient, uploadWorkspaceOf, UploadsUnavailable } from "../../../../packages/platform-client/src/uploads.ts";

const MiB = 1024 * 1024;

/** Un archivo que nunca existe entero: cada `slice` es un Blob del tamaño pedido. */
function archivo(size: number, name = "video.mp4"): UploadSource & { slices: [number, number][] } {
  const slices: [number, number][] = [];
  return {
    name, size, type: "video/mp4", lastModified: 1_700_000_000_000, slices,
    slice(start: number, end: number) { slices.push([start, end]); return new Blob([new Uint8Array(end - start)]); },
  };
}

/** Un S3 y un `workspaces` de mentira, con fallos programables por parte. */
function servidor(opts: { partSize: number; size: number; fail?: Record<number, number[]>; existing?: number[]; expiresInMs?: number }) {
  const partCount = Math.ceil(opts.size / opts.partSize);
  const stored = new Map<number, number>();
  for (const n of opts.existing ?? []) stored.set(n, partRange({ size: opts.size, part_size: opts.partSize }, n)[1] - partRange({ size: opts.size, part_size: opts.partSize }, n)[0]);
  const memoria = new Map<string, string>();
  const log: string[] = [];
  let urlVersion = 0;
  let concurrent = 0;
  let maxConcurrent = 0;
  const failures = new Map(Object.entries(opts.fail ?? {}).map(([k, v]) => [Number(k), [...v]]));
  const upload = { id: "up_1", name: "video.mp4", size: opts.size, part_size: opts.partSize, part_count: partCount, expires_at: "2099-01-01T00:00:00Z" };
  const ports: UploadPorts = {
    async create(input) { log.push(`create ${input.name} ${input.size}`); return upload; },
    async parts(_id, numbers) {
      urlVersion++;
      log.push(`parts ${numbers.join(",")}`);
      const at = new Date(Date.now() + (opts.expiresInMs ?? 3_600_000)).toISOString();
      return numbers.map((n) => ({ part_number: n, url: `https://danil-task-uploads-beta.s3.amazonaws.com/x?part=${n}&v=${urlVersion}`, expires_at: at }));
    },
    async status(id) {
      log.push(`status ${id}`);
      return { upload, parts: [...stored].map(([part_number, size]) => ({ part_number, etag: `"e${part_number}"`, size })) };
    },
    async complete(id) {
      log.push(`complete ${id}`);
      const missing = Array.from({ length: partCount }, (_, i) => i + 1).filter((n) => !stored.has(n));
      if (missing.length) throw Object.assign(new Error("upload_incomplete"), { detail: "upload_incomplete", missing });
      return { name: "video.mp4", size: opts.size, url: "https://danil-task-uploads-beta.s3.amazonaws.com/get", expires_at: "2099-01-01T00:00:00Z" };
    },
    async abort(id) { log.push(`abort ${id}`); },
    async put(url, blob, onProgress, signal) {
      const n = Number(/part=(\d+)/.exec(url)![1]);
      concurrent++;
      maxConcurrent = Math.max(maxConcurrent, concurrent);
      try {
        await new Promise((r) => setTimeout(r, 1));
        if (signal?.aborted) throw Object.assign(new Error("aborted"), { name: "AbortError" });
        const pending = failures.get(n);
        const status = pending?.shift();
        if (status !== undefined) {
          log.push(`put ${n} -> ${status}`);
          throw Object.assign(new Error(`part_put_${status}`), { status, expired: status === 403 });
        }
        onProgress(blob.size);
        stored.set(n, blob.size);
        log.push(`put ${n} ok`);
        return `"e${n}"`;
      } finally {
        concurrent--;
      }
    },
    store: { get: (k) => memoria.get(k) ?? null, set: (k, v) => void memoria.set(k, v), remove: (k) => void memoria.delete(k) },
  };
  return { ports, log, stored, memoria, max: () => maxConcurrent, upload };
}

const noSleep = async () => {};

test("uploads every part with a slice each, four at a time, and completes", async () => {
  const f = archivo(100 * MiB);
  const s = servidor({ partSize: 16 * MiB, size: f.size });
  const progress: number[] = [];
  const result = await uploadMultipart(f, "42", s.ports, { sleep: noSleep, onProgress: (sent) => progress.push(sent) });
  assert.equal(result.url, "https://danil-task-uploads-beta.s3.amazonaws.com/get");
  assert.equal(s.stored.size, 7);
  assert.deepEqual(f.slices.map(([a, b]) => b - a).reduce((x, y) => x + y, 0), f.size);
  assert.ok(f.slices.every(([a, b]) => b - a <= 16 * MiB), "never reads more than one part at a time");
  assert.ok(s.max() <= 4 && s.max() >= 2, `concurrency ${s.max()}`);
  assert.equal(progress.at(-1), f.size);
  assert.equal(s.memoria.size, 0, "the resume key is forgotten once complete");
  assert.equal(s.log.filter((l) => l.startsWith("parts ")).length, 1, "one batch of URLs for 7 parts");
});

test("a part that fails is retried with backoff, up to five times", async () => {
  const f = archivo(40 * MiB);
  const s = servidor({ partSize: 16 * MiB, size: f.size, fail: { 2: [500, 0, 503] } });
  const waits: number[] = [];
  await uploadMultipart(f, "42", s.ports, { sleep: async (ms) => void waits.push(ms), baseDelayMs: 100 });
  assert.deepEqual(waits, [100, 200, 400]);
  assert.equal(s.stored.size, 3);
});

test("after five failed retries the upload stops and keeps its resume key", async () => {
  const f = archivo(20 * MiB);
  const s = servidor({ partSize: 16 * MiB, size: f.size, fail: { 1: [500, 500, 500, 500, 500, 500] } });
  await assert.rejects(uploadMultipart(f, "42", s.ports, { sleep: noSleep }), /part_put_500/);
  assert.equal(s.memoria.size, 1, "a network cut is resumable: the key stays");
  assert.ok(!s.log.includes("abort up_1"), "only a cancel aborts on the server");
});

test("an expired URL (403) asks for a new one without spending a retry", async () => {
  const f = archivo(20 * MiB);
  const s = servidor({ partSize: 16 * MiB, size: f.size, fail: { 1: [403] } });
  const waits: number[] = [];
  await uploadMultipart(f, "42", s.ports, { sleep: async (ms) => void waits.push(ms) });
  assert.deepEqual(waits, []);
  assert.ok(s.log.filter((l) => l.startsWith("parts ")).length >= 2, "a fresh URL was requested");
  assert.equal(s.stored.size, 2);
});

test("URLs about to expire are renewed before the PUT", async () => {
  const f = archivo(20 * MiB);
  const s = servidor({ partSize: 16 * MiB, size: f.size, expiresInMs: 10_000 });
  await uploadMultipart(f, "42", s.ports, { sleep: noSleep });
  assert.ok(s.log.filter((l) => l.startsWith("parts ")).length >= 2);
});

test("resumes from the saved upload and skips the parts S3 already has", async () => {
  const f = archivo(64 * MiB);
  const s = servidor({ partSize: 16 * MiB, size: f.size, existing: [1, 3] });
  s.memoria.set(resumeKey("42", f), JSON.stringify({ id: "up_1" }));
  await uploadMultipart(f, "42", s.ports, { sleep: noSleep });
  assert.ok(!s.log.some((l) => l.startsWith("create")), "no new upload");
  assert.deepEqual(s.log.filter((l) => l.startsWith("put")).sort(), ["put 2 ok", "put 4 ok"]);
  assert.deepEqual(f.slices.sort((a, b) => a[0] - b[0]), [[16 * MiB, 32 * MiB], [48 * MiB, 64 * MiB]]);
});

test("a saved upload the server no longer knows starts over", async () => {
  const f = archivo(20 * MiB);
  const s = servidor({ partSize: 16 * MiB, size: f.size });
  s.ports.status = async () => null;
  s.memoria.set(resumeKey("42", f), JSON.stringify({ id: "gone" }));
  await uploadMultipart(f, "42", s.ports, { sleep: noSleep });
  assert.ok(s.log.some((l) => l.startsWith("create")));
});

test("complete reporting missing parts re-reads S3 and uploads only those", async () => {
  const f = archivo(32 * MiB);
  const s = servidor({ partSize: 16 * MiB, size: f.size });
  const real = s.ports.put;
  let dropped = false;
  s.ports.put = async (url, blob, onProgress, signal) => {
    const etag = await real(url, blob, onProgress, signal);
    if (!dropped && url.includes("part=2")) { dropped = true; s.stored.delete(2); }
    return etag;
  };
  await uploadMultipart(f, "42", s.ports, { sleep: noSleep });
  assert.equal(s.log.filter((l) => l === "put 2 ok").length, 2);
  assert.equal(s.log.filter((l) => l.startsWith("complete")).length, 2);
});

test("cancel aborts on the server with DELETE and forgets the resume key", async () => {
  const f = archivo(200 * MiB);
  const s = servidor({ partSize: 16 * MiB, size: f.size });
  const control = new AbortController();
  const run = uploadMultipart(f, "42", s.ports, { sleep: noSleep, signal: control.signal, onProgress: (sent) => { if (sent > 0) control.abort(); } });
  await assert.rejects(run);
  assert.ok(s.log.includes("abort up_1"));
  assert.equal(s.memoria.size, 0);
  assert.ok(s.stored.size < 13);
});

test("the machine fetches the file and the path comes back; disk quota is its own failure", async () => {
  const states = [{ state: "running" as const, received: 10, total: 100 }, { state: "done" as const, received: 100, total: 100, path: "/ws/attachments/ab12/video.mp4" }];
  const seen: number[] = [];
  const path = await fetchToMachine({ url: "https://x", name: "video.mp4", size: 100 }, undefined, {
    start: async () => ({ id: "f1" }), status: async () => states.shift()!, cancel: async () => {},
  }, { sleep: noSleep, onProgress: (r) => seen.push(r) });
  assert.equal(path, "/ws/attachments/ab12/video.mp4");
  assert.deepEqual(seen, [10]);

  await assert.rejects(fetchToMachine({ url: "https://x", name: "v", size: 1 }, undefined, {
    start: async () => ({ id: "f2" }),
    status: async () => ({ state: "failed", received: 0, error: { what: { Frase: "chat.attachments.disk_full" }, detail: "disk_quota_exceeded" } }),
    cancel: async () => {},
  }, { sleep: noSleep }), (e: unknown) => e instanceof FetchFailure && e.detail === "disk_quota_exceeded");
});

test("cancelling while the machine fetches cancels there too", async () => {
  const control = new AbortController();
  const calls: string[] = [];
  await assert.rejects(fetchToMachine({ url: "https://x", name: "v", size: 1 }, undefined, {
    start: async () => ({ id: "f3" }),
    status: async () => { control.abort(); return { state: "running", received: 0 }; },
    cancel: async (id) => void calls.push(`cancel ${id}`),
  }, { signal: control.signal }));
  assert.deepEqual(calls, ["cancel f3"]);
});

test("route per file: small and admitted as bytes, the rest in parts or a notice", () => {
  const grandes = { documents: true, large: true };
  const viejo = { documents: true, large: false };
  assert.equal(resolveAttachmentRoute({ name: "a.png", type: "image/png", size: 1 * MiB }, grandes), "bytes");
  assert.equal(resolveAttachmentRoute({ name: "a.pdf", type: "application/pdf", size: 11 * MiB }, grandes), "bytes");
  assert.equal(resolveAttachmentRoute({ name: "a.pdf", type: "application/pdf", size: 11 * MiB + 1 }, grandes), "parts");
  assert.equal(resolveAttachmentRoute({ name: "a.zip", type: "application/zip", size: 10 }, grandes), "parts");
  assert.equal(resolveAttachmentRoute({ name: "a.mov", type: "video/quicktime", size: 3 * 1024 * MiB }, grandes), "parts");
  assert.equal(resolveAttachmentRoute({ name: "a.mov", type: "video/quicktime", size: 3 * 1024 * MiB }, viejo), "updating");
  assert.equal(resolveAttachmentRoute({ name: "a.png", type: "image/png", size: 1 * MiB }, viejo), "bytes");
  assert.equal(resolveAttachmentRoute({ name: "a.pdf", type: "application/pdf", size: 1 * MiB }, { documents: false, large: true }), "parts");
});

test("a large file's box stays at the end and does not shift the others", () => {
  let cajas: CajaEnCamino[] = [];
  cajas = reservarFija(cajas, "archivo", "video.mp4", 100, 1);
  const paso = reservar(cajas, ["imagen"], 0, () => 2);
  cajas = paso.cajas;
  assert.equal(cajas.find((c) => c.id === 2)!.orden, 0, "the small file takes index 0, not 1");
  assert.deepEqual(visibles(cajas, 0).map((c) => c.id), [2, 1]);
  cajas = cerrar(cajas, [2], 0);
  assert.deepEqual(visibles(cajas, 1).map((c) => c.id), [1], "the large box is still visible after the small file landed");
  cajas = quitarFija(cajas, 1);
  assert.equal(cajas.length, 0);
});

test("upload routes: workspace header from the path and the closed list", () => {
  assert.equal(uploadWorkspaceOf("/v1/workspaces/42/uploads"), "42");
  assert.equal(uploadWorkspaceOf("/v1/workspaces/42/uploads/up_1/parts"), "42");
  assert.equal(uploadWorkspaceOf("/v1/workspaces/42/spaces"), null);
  assert.ok(isUploadRoute("POST", "/v1/workspaces/42/uploads"));
  assert.ok(isUploadRoute("POST", "/v1/workspaces/42/uploads/up_1/parts"));
  assert.ok(isUploadRoute("GET", "/v1/workspaces/42/uploads/up_1"));
  assert.ok(isUploadRoute("DELETE", "/v1/workspaces/42/uploads/up_1"));
  assert.ok(isUploadRoute("POST", "/v1/workspaces/42/uploads/up_1/complete"));
  assert.ok(!isUploadRoute("GET", "/v1/workspaces/42/uploads"));
  assert.ok(!isUploadRoute("POST", "/v1/workspaces/42/uploads/../x"));
});

test("create retries 404/501/503 and then says «not available yet», not an error", async () => {
  const calls: number[] = [];
  const client = uploadsClient(async (method, path) => {
    calls.push(Date.now());
    assert.equal(method, "POST");
    assert.equal(path, "/v1/workspaces/42/uploads");
    return { status: calls.length === 1 ? 404 : 501, body: { code: "not_found" } } as never;
  }, "42", { createBudgetMs: 50, minDelayMs: 5 });
  await assert.rejects(client.create({ name: "v", size: 1 }), (e: unknown) => e instanceof UploadsUnavailable);
  assert.ok(calls.length >= 2);

  let n = 0;
  const later = uploadsClient(async () => (++n < 3
    ? { status: 503, body: { code: "uploads_unavailable" } }
    : { status: 201, body: { upload: { id: "up_9", name: "v", size: 1, part_size: 16 * MiB, part_count: 1, expires_at: "x" } } }) as never,
  "42", { createBudgetMs: 5_000, minDelayMs: 5 });
  assert.equal((await later.create({ name: "v", size: 1 })).id, "up_9");
});

test("Desk → remote: what does not fit in bytes goes through `large` when both machines know how", async () => {
  const { moveAttachments, NotMovable } = await import("../../../../packages/features/chat/src/queries/remoteAttachments.ts");
  const calls: string[] = [];
  const mover = {
    documents: true,
    read: async (path: string) => (path.endsWith(".png") ? { data_url: "data:image/png;base64,AAAA" } : { data_url: null }),
    save: async (_mime: string, _datos: string, nombre: string) => { calls.push(`save ${nombre}`); return `/vm/${nombre}`; },
    prepare: async (paths: string[]) => { calls.push(`prepare ${paths.join(",")}`); return paths; },
  };
  await assert.rejects(moveAttachments(["/mac/a.png", "/mac/video.mov"], mover), (e: unknown) => e instanceof NotMovable);
  assert.deepEqual(calls, [] as string[], "without `large` nothing travels");
  const out = await moveAttachments(["/mac/a.png", "/mac/video.mov"], { ...mover, large: async (path) => { calls.push(`large ${path}`); return "/vm/attachments/x/video.mov"; } });
  assert.deepEqual(out, ["/vm/a.png", "/vm/attachments/x/video.mov"]);
  assert.deepEqual(calls, ["save a.png", "large /mac/video.mov", "prepare /vm/a.png,/vm/attachments/x/video.mov"]);
});

test("upload ids as long as workspaces emits them (base64url up to 8192) are accepted", () => {
  const id = "A".repeat(2000);
  assert.equal(uploadWorkspaceOf(`/v1/workspaces/42/uploads/${id}/complete`), "42");
  assert.ok(isUploadRoute("GET", `/v1/workspaces/42/uploads/${id}`));
  assert.ok(!isUploadRoute("GET", `/v1/workspaces/42/uploads/${"A".repeat(8193)}`));
});

test("a saved upload past its 24 h expiry starts a new one", async () => {
  const f = archivo(20 * MiB);
  const s = servidor({ partSize: 16 * MiB, size: f.size, existing: [1] });
  const status = s.ports.status;
  s.ports.status = async (id) => { const st = await status(id); return st && { ...st, upload: { ...st.upload, expires_at: "2020-01-01T00:00:00Z" } }; };
  s.memoria.set(resumeKey("42", f), JSON.stringify({ id: "up_1" }));
  await uploadMultipart(f, "42", s.ports, { sleep: noSleep });
  assert.ok(s.log.some((l) => l.startsWith("create")));
});
