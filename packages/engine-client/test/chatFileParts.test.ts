import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_CHAT_FILE_BYTES, chatFilePartRequest, readChatFile } from "../src/chatFileParts.ts";
import { TREE_PART_BYTES, TreeFileError, type TreePart } from "../src/treeParts.ts";

const TASK = { project: "p1", session: "s1" };
const b64 = (bytes: number[]) => btoa(String.fromCharCode(...bytes));

test("a loose path goes to file_read_part and an entradas/ attachment to attachment_read_part", () => {
  assert.deepEqual(chatFilePartRequest(TASK, "/home/u/report.docx", 0, 10), {
    command: "file_read_part",
    args: { project: "p1", session: "s1", path: "/home/u/report.docx", offset: 0, size: 10, revision: null },
  });
  assert.deepEqual(chatFilePartRequest(TASK, "entradas/s1/a.zip", 5, 10, "r1"), {
    command: "attachment_read_part",
    args: { project: "p1", session: "s1", rel: "entradas/s1/a.zip", offset: 5, size: 10, revision: "r1" },
  });
});

test("readChatFile assembles the parts and pins the revision after the first", async () => {
  const file = [1, 2, 3, 4, 5];
  const seen: Array<{ command: string; args: Record<string, unknown> }> = [];
  const { bytes, mime } = await readChatFile(TASK, "/tmp/x.bin", async (command, args) => {
    seen.push({ command, args });
    const offset = args.offset as number;
    const end = Math.min(offset + 2, file.length);
    return { data: b64(file.slice(offset, end)), eof: end >= file.length, total: file.length, revision: "r1", mime: "application/octet-stream" };
  });
  assert.deepEqual([...bytes], file);
  assert.equal(mime, "application/octet-stream");
  assert.ok(seen.every((s) => s.command === "file_read_part" && s.args.size === TREE_PART_BYTES));
  assert.equal(seen[0].args.revision, null);
  assert.ok(seen.slice(1).every((s) => s.args.revision === "r1"));
});

test("readChatFile stops after the first part when the file is above the engine cap", async () => {
  let calls = 0;
  const part = async (): Promise<TreePart> => {
    calls++;
    return { data: "", eof: false, total: MAX_CHAT_FILE_BYTES + 1, revision: "r1", mime: "application/zip" };
  };
  await assert.rejects(readChatFile(TASK, "/tmp/big.zip", part), (err: TreeFileError) => err.detail === "tree_file_too_large");
  assert.equal(calls, 1);
});

test("an engine without the extension rejects, and the caller sees the rejection", async () => {
  await assert.rejects(readChatFile(TASK, "/tmp/x", async () => { throw { detail: "command" }; }), (err: { detail?: string }) => err.detail === "command");
});
