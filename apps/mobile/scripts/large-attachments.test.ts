import assert from "node:assert/strict";
import { test } from "node:test";
import { LargeUploadError, routeOf, uploadLargeAttachment } from "../src/lib/largeAttachments.ts";

const MiB = 1024 * 1024;
const withUrl = { features: () => ["attachment_documents_v1", "attachment_url_v1"] };
const old = { features: () => ["attachment_documents_v1"] };

test("/m: small admitted files keep `guardar_adjunto`; the rest go in parts on the web only", () => {
  assert.equal(routeOf({ name: "a.png", mime: "image/png", size: MiB }, withUrl, true, true), "bytes");
  assert.equal(routeOf({ name: "v.mov", mime: "video/quicktime", size: 900 * MiB }, withUrl, true, true), "parts");
  assert.equal(routeOf({ name: "x.zip", mime: "application/zip", size: 10 }, withUrl, true, true), "parts");
  assert.equal(routeOf({ name: "v.mov", mime: "video/quicktime", size: 900 * MiB }, old, true, true), "updating");
  assert.equal(routeOf({ name: "v.mov", mime: "video/quicktime", size: 900 * MiB }, withUrl, true, false), "updating", "native app has no browser File");
});

test("/m: a machine that has not said what it can do still gets the file; only a known old one is refused", () => {
  const sheet = { name: "presupuesto.xlsx", mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", size: 20 * MiB };
  assert.equal(routeOf({ ...sheet, size: MiB }, { features: () => [] }, true, true), "bytes");
  assert.equal(routeOf(sheet, { features: () => [] }, true, true), "parts");
  assert.equal(routeOf(sheet, {}, true, true), "parts");
  assert.equal(routeOf(sheet, old, true, true), "updating");
});

function fakeHost(fetchStates: object[]) {
  const calls: string[] = [];
  return {
    calls,
    async call<T>(command: string, _workspace: string | null, args: Record<string, unknown> = {}) {
      calls.push(command);
      if (command === "attachment_fetch_start") return { value: { id: "f1" } as T, cachedAt: null };
      if (command === "attachment_fetch_status") return { value: fetchStates.shift() as T, cachedAt: null };
      if (command === "prepare_attachments") return { value: (args.paths as string[]).map((p) => `${p}.ready`) as T, cachedAt: null };
      return { value: null as T, cachedAt: null };
    },
  };
}

function edge() {
  const log: string[] = [];
  const send = async (method: string, path: string) => {
    log.push(`${method} ${path}`);
    if (path.endsWith("/uploads")) return { status: 201, body: { upload: { id: "up_123456789012345", name: "v.mov", size: 20 * MiB, part_size: 16 * MiB, part_count: 2, expires_at: "2099-01-01T00:00:00Z" } } };
    if (path.endsWith("/parts")) return { status: 200, body: { parts: [1, 2].map((n) => ({ part_number: n, url: `https://danil-task-uploads-beta.s3.amazonaws.com/x?n=${n}`, expires_at: "2099-01-01T00:00:00Z" })) } };
    if (path.endsWith("/complete")) return { status: 200, body: { file: { name: "v.mov", size: 20 * MiB, url: "https://danil-task-uploads-beta.s3.amazonaws.com/get", expires_at: "2099-01-01T00:00:00Z" } } };
    return { status: 204, body: undefined };
  };
  return { log, send: send as never };
}

const file = { name: "v.mov", size: 20 * MiB, type: "video/quicktime", lastModified: 1, slice: (a: number, b: number) => new Blob([new Uint8Array(b - a)]) };

test("/m: uploads in parts, the machine fetches it and the path is prepared", async () => {
  const host = fakeHost([{ state: "running", received: 1 }, { state: "done", path: "/ws/attachments/ab/v.mov" }]);
  const e = edge();
  const phases: string[] = [];
  const path = await uploadLargeAttachment(host as never, "ws", "proj", file, { workspace: "42", send: e.send }, {
    progress: (phase) => phases.push(phase),
    ports: { put: async (_url, blob) => `"e${blob.size}"` },
  });
  assert.equal(path, "/ws/attachments/ab/v.mov.ready");
  assert.deepEqual(host.calls.filter((c) => c !== "attachment_fetch_status"), ["attachment_fetch_start", "prepare_attachments"]);
  assert.ok(phases.includes("subiendo") && phases.includes("llevando"));
  assert.ok(e.log.includes("POST /v1/workspaces/42/uploads/up_123456789012345/complete"));
});

test("/m: a full disk is the plan's disk quota", async () => {
  const host = fakeHost([{ state: "failed", error: { what: "chat.attachments.disk_full", detail: "disk_quota_exceeded" } }]);
  await assert.rejects(
    uploadLargeAttachment(host as never, "ws", "proj", file, { workspace: "42", send: edge().send }, { ports: { put: async () => '"e"' } }),
    (error: unknown) => error instanceof LargeUploadError && error.detail === "disk_quota_exceeded",
  );
});
