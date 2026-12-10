import assert from "node:assert/strict";
import test from "node:test";
import { createMemo, createRoot } from "solid-js";
import { remoteLoopback, setRemoteLoopback, type RemoteLoopback } from "../src/lib/chat/remoteLoopback.ts";

test("remoteLoopback reactively notifies consumers when setRemoteLoopback resolves later", () => {
  setRemoteLoopback(null);
  try {
    createRoot((dispose) => {
      const target = createMemo(() => remoteLoopback(3000));
      assert.equal(target(), null);

      const entry: RemoteLoopback = {
        port: 3000,
        machine: "vm-1",
        status: "awake",
        state: () => null,
        open: () => {},
        copyUrl: async () => "https://tunnel.example",
        stop: async () => {},
        retry: () => {},
        wake: async () => {},
      };
      setRemoteLoopback((port) => (port === 3000 ? entry : null));
      assert.equal(target(), entry);

      setRemoteLoopback(null);
      assert.equal(target(), null);
      dispose();
    });
  } finally {
    setRemoteLoopback(null);
  }
});
