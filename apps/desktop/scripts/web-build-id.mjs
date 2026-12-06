import { createHash } from "node:crypto";

/**
 * Build input only (`vite.config.ts`). The id of a web build: a hash of every
 * emitted file name and content. The same sources give the same id (a rebuild of
 * the same commit is not a deploy); any change to a chunk, a stylesheet or the
 * page gives another. 20 hex characters, as `packages/session/src/build-id.ts` expects.
 *
 * @param {Iterable<{ fileName: string; content: string | Uint8Array }>} files
 * @returns {string}
 */
export function webBuildId(files) {
  const hash = createHash("sha256");
  for (const f of [...files].sort((a, b) => (a.fileName < b.fileName ? -1 : a.fileName > b.fileName ? 1 : 0))) {
    hash.update(f.fileName).update("\0").update(f.content).update("\0");
  }
  return hash.digest("hex").slice(0, 20);
}
