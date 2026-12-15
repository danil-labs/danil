import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { downloadBinaries, placeSidecar, readEndpoint, sidecarPath } from "../../scripts/engine.mjs";
import { parseLockSetArgs, updateLock } from "../../scripts/engine-lock-set.mjs";

const root = resolve(fileURLToPath(import.meta.url), "../../..");
const sha256 = (data) => createHash("sha256").update(data).digest("hex");
const noopLog = () => {};

function baseLock(extraPlatform = {}) {
  const engineBytes = Buffer.from("wave1-engine-payload");
  return {
    version: 1,
    name: "seldon-runtime",
    engine_version: "0.3.1",
    commit: "bc473ea8fb62e69a701d065a196a87f303f09d15",
    release: "seldon-runtime-v0.3.1-bc473ea8",
    manifest: "https://github.com/danil-labs/danil/releases/download/seldon-runtime-v0.3.1-bc473ea8/seldon-runtime.json",
    terms: "https://github.com/danil-labs/danil/releases/download/seldon-runtime-v0.3.1-bc473ea8/TERMS.md",
    contract: "46798e8630db16622e62b79747cde5b02073681ca602d92adc6fdae559d802e5",
    platforms: {
      "x86_64-pc-windows-msvc": {
        url: "https://example.invalid/seldon-runtime-x86_64-pc-windows-msvc.exe",
        sha256: sha256(engineBytes),
      },
      "aarch64-apple-darwin": {
        url: "https://example.invalid/seldon-runtime-aarch64-apple-darwin",
        sha256: sha256(engineBytes),
        ...extraPlatform,
      },
      "x86_64-unknown-linux-gnu": {
        url: "https://example.invalid/seldon-runtime-x86_64-unknown-linux-gnu",
        sha256: sha256(engineBytes),
      },
    },
  };
}

test("Wave 1 lock without cli/kn places only engine sidecars and downloads only engine", async () => {
  const dir = mkdtempSync(join(tmpdir(), "danil-wave1-"));
  try {
    const engineBytes = Buffer.from("wave1-engine-payload");
    const lock = baseLock();
    const fetched = [];
    const fetcher = async (url) => {
      fetched.push(url);
      return engineBytes;
    };

    await placeSidecar("aarch64-apple-darwin", { lock, root: dir, fetcher, log: noopLog });
    assert.deepEqual(fetched, ["https://example.invalid/seldon-runtime-aarch64-apple-darwin"]);
    assert.equal(existsSync(sidecarPath("aarch64-apple-darwin", "danil-engine", dir)), true);
    assert.equal(existsSync(sidecarPath("aarch64-apple-darwin", "seldon-runtime", dir)), false);
    assert.equal(existsSync(sidecarPath("aarch64-apple-darwin", "danil", dir)), false);
    assert.equal(existsSync(sidecarPath("aarch64-apple-darwin", "kn", dir)), false);

    const downloaded = await downloadBinaries({
      lock,
      platform: "aarch64-apple-darwin",
      engineDir: join(dir, ".engine"),
      fetcher,
      log: noopLog,
    });
    assert.equal(existsSync(downloaded.engine), true);
    assert.equal(downloaded.engine, join(dir, ".engine", "bin", "danil-engine"));
    assert.deepEqual(downloaded.companions, {});
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Wave 2 lock downloads, verifies sha256 and size, caches and sets executable bits for danil and kn", async () => {
  const dir = mkdtempSync(join(tmpdir(), "danil-wave2-"));
  try {
    const engineBytes = Buffer.from("wave2-engine-binary");
    const cliBytes = Buffer.from("#!/bin/sh\necho danil\n");
    const knBytes = Buffer.from("#!/bin/sh\necho kn\n");
    const lock = baseLock({
      url: "https://example.invalid/seldon-runtime-aarch64-apple-darwin",
      sha256: sha256(engineBytes),
      size: engineBytes.length,
      cli: { url: "https://example.invalid/danil-aarch64-apple-darwin", sha256: sha256(cliBytes), size: cliBytes.length },
      kn: { url: "https://example.invalid/kn-aarch64-apple-darwin", sha256: sha256(knBytes), size: knBytes.length },
    });
    const payloads = new Map([
      ["https://example.invalid/seldon-runtime-aarch64-apple-darwin", engineBytes],
      ["https://example.invalid/danil-aarch64-apple-darwin", cliBytes],
      ["https://example.invalid/kn-aarch64-apple-darwin", knBytes],
    ]);
    const fetched = [];
    const fetcher = async (url) => {
      fetched.push(url);
      return payloads.get(url);
    };

    await placeSidecar("aarch64-apple-darwin", { lock, root: dir, fetcher, log: noopLog });
    assert.equal(fetched.length, 3);
    const danilSidecar = sidecarPath("aarch64-apple-darwin", "danil", dir);
    const knSidecar = sidecarPath("aarch64-apple-darwin", "kn", dir);
    assert.deepEqual(readFileSync(danilSidecar), cliBytes);
    assert.deepEqual(readFileSync(knSidecar), knBytes);
    if (process.platform !== "win32") {
      assert.equal(statSync(danilSidecar).mode & 0o777, 0o755);
      assert.equal(statSync(knSidecar).mode & 0o777, 0o755);
    }

    // Second run hits cache for engine, danil and kn.
    await placeSidecar("aarch64-apple-darwin", { lock, root: dir, fetcher, log: noopLog });
    assert.equal(fetched.length, 3);

    const downloaded = await downloadBinaries({
      lock,
      platform: "aarch64-apple-darwin",
      engineDir: join(dir, ".engine"),
      fetcher,
      log: noopLog,
    });
    assert.deepEqual(readFileSync(downloaded.companions.cli), cliBytes);
    assert.deepEqual(readFileSync(downloaded.companions.kn), knBytes);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("placeSidecar rejects sha256 mismatch, size mismatch and archive urls for cli/kn without placing files", async () => {
  const dir = mkdtempSync(join(tmpdir(), "danil-wave2-reject-"));
  try {
    const engineBytes = Buffer.from("wave1-engine-payload");
    const cliBytes = Buffer.from("real-cli");
    const badLock = baseLock({
      cli: { url: "https://example.invalid/danil-aarch64-apple-darwin", sha256: sha256(cliBytes), size: cliBytes.length },
    });
    await assert.rejects(
      placeSidecar("aarch64-apple-darwin", {
        lock: badLock,
        root: dir,
        fetcher: async (url) => (url.includes("danil-") ? Buffer.from("tampered-cli") : engineBytes),
        log: noopLog,
      }),
      /SHA-256 mismatch for danil/,
    );
    assert.equal(existsSync(sidecarPath("aarch64-apple-darwin", "danil", dir)), false);

    const badSizeLock = baseLock({
      kn: { url: "https://example.invalid/kn-aarch64-apple-darwin", sha256: sha256(cliBytes), size: cliBytes.length + 10 },
    });
    await assert.rejects(
      placeSidecar("aarch64-apple-darwin", {
        lock: badSizeLock,
        root: dir,
        fetcher: async (url) => (url.includes("kn-") ? cliBytes : engineBytes),
        log: noopLog,
      }),
      /Size mismatch for kn/,
    );
    assert.equal(existsSync(sidecarPath("aarch64-apple-darwin", "kn", dir)), false);

    const archiveLock = baseLock({
      cli: { url: "https://example.invalid/danil-aarch64-apple-darwin.tar.gz", sha256: sha256(cliBytes) },
    });
    await assert.rejects(
      placeSidecar("aarch64-apple-darwin", {
        lock: archiveLock,
        root: dir,
        fetcher: async () => engineBytes,
        log: noopLog,
      }),
      /bare executable/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--cli-from and --kn-from place local builds in download and sidecar even on a Wave 1 lock", async () => {
  const dir = mkdtempSync(join(tmpdir(), "danil-wave2-local-"));
  try {
    const localDir = join(dir, "local");
    mkdirSync(localDir, { recursive: true });
    const localEngine = join(localDir, "seldon-runtime");
    const localCli = join(localDir, "danil");
    const localKn = join(localDir, "kn");
    writeFileSync(localEngine, "local-engine");
    writeFileSync(localCli, "local-danil");
    writeFileSync(localKn, "local-kn");
    const lock = baseLock();

    await placeSidecar("x86_64-pc-windows-msvc", {
      lock,
      root: dir,
      from: localEngine,
      cliFrom: localCli,
      knFrom: localKn,
      log: noopLog,
    });
    assert.equal(readFileSync(sidecarPath("x86_64-pc-windows-msvc", "danil", dir), "utf8"), "local-danil");
    assert.equal(readFileSync(sidecarPath("x86_64-pc-windows-msvc", "kn", dir), "utf8"), "local-kn");

    const downloaded = await downloadBinaries({
      lock,
      platform: "x86_64-unknown-linux-gnu",
      engineDir: join(dir, ".engine"),
      from: localEngine,
      cliFrom: localCli,
      knFrom: localKn,
      log: noopLog,
    });
    assert.equal(readFileSync(downloaded.companions.cli, "utf8"), "local-danil");
    assert.equal(readFileSync(downloaded.companions.kn, "utf8"), "local-kn");

    await assert.rejects(
      downloadBinaries({
        lock,
        platform: "x86_64-unknown-linux-gnu",
        engineDir: join(dir, ".engine"),
        from: localEngine,
        cliFrom: join(localDir, "missing-danil"),
        log: noopLog,
      }),
      /--cli-from file does not exist/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("engine-lock-set updates optional cli and kn pins via flags and via --manifest without breaking untouched platforms", () => {
  const lock = baseLock();
  const commit = "1111111122222222333333334444444455555555";
  const release = "seldon-runtime-v0.3.2-11111111";
  const engineSha = "a".repeat(64);
  const cliSha = "b".repeat(64);
  const knSha = "c".repeat(64);

  const parsed = parseLockSetArgs([
    "--release",
    release,
    "--commit",
    commit,
    "--engine-version",
    "0.3.2",
    "--platform",
    `x86_64-unknown-linux-gnu=${engineSha}`,
    "--cli",
    `x86_64-unknown-linux-gnu=${cliSha}`,
    "--cli-size",
    "x86_64-unknown-linux-gnu=1048576",
    "--kn",
    `x86_64-unknown-linux-gnu=${knSha}`,
    "--kn-size",
    "x86_64-unknown-linux-gnu=524288",
  ]);
  const { next, preserved } = updateLock(lock, parsed);
  assert.equal(next.name, "seldon-runtime");
  assert.deepEqual(preserved, ["x86_64-pc-windows-msvc", "aarch64-apple-darwin"]);
  assert.equal(next.platforms["aarch64-apple-darwin"].release, "seldon-runtime-v0.3.1-bc473ea8");
  assert.deepEqual(next.platforms["x86_64-unknown-linux-gnu"], {
    url: `https://github.com/danil-labs/danil/releases/download/${release}/seldon-runtime-x86_64-unknown-linux-gnu`,
    sha256: engineSha,
    cli: {
      url: `https://github.com/danil-labs/danil/releases/download/${release}/danil-x86_64-unknown-linux-gnu`,
      sha256: cliSha,
      size: 1048576,
    },
    kn: {
      url: `https://github.com/danil-labs/danil/releases/download/${release}/kn-x86_64-unknown-linux-gnu`,
      sha256: knSha,
      size: 524288,
    },
  });

  // Updating from a danil-engine.json manifest imports url, sha256, size and cli/kn.
  const dir = mkdtempSync(join(tmpdir(), "danil-lock-set-"));
  try {
    const lockFile = join(dir, "danil-engine.lock");
    const manifestFile = join(dir, "danil-engine.json");
    writeFileSync(lockFile, `${JSON.stringify(next, null, 2)}\n`);
    const manifest = {
      engine_version: "0.3.2",
      commit,
      release,
      platforms: {
        "x86_64-pc-windows-msvc": {
          url: `https://github.com/danil-labs/danil/releases/download/${release}/seldon-runtime-x86_64-pc-windows-msvc.exe`,
          sha256: "d".repeat(64),
          size: 9_000_000,
          signed: true,
          notices: "https://example.invalid/NOTICES.txt",
          cli: {
            url: `https://github.com/danil-labs/danil/releases/download/${release}/danil-x86_64-pc-windows-msvc.exe`,
            sha256: "e".repeat(64),
            size: 900_000,
          },
          kn: {
            url: `https://github.com/danil-labs/danil/releases/download/${release}/kn-x86_64-pc-windows-msvc.exe`,
            sha256: "f".repeat(64),
            size: 800_000,
          },
        },
      },
    };
    writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);

    const run = spawnSync(
      process.execPath,
      [join(root, "scripts/engine-lock-set.mjs"), "--lock", lockFile, "--manifest", manifestFile],
      { encoding: "utf8" },
    );
    assert.equal(run.status, 0, run.stdout + run.stderr);
    const written = JSON.parse(readFileSync(lockFile, "utf8"));
    assert.deepEqual(written.platforms["x86_64-pc-windows-msvc"], {
      url: manifest.platforms["x86_64-pc-windows-msvc"].url,
      sha256: "d".repeat(64),
      size: 9_000_000,
      cli: manifest.platforms["x86_64-pc-windows-msvc"].cli,
      kn: manifest.platforms["x86_64-pc-windows-msvc"].kn,
    });
    // Untouched Wave 2 Linux pin keeps its cli and kn intact.
    assert.equal(written.platforms["x86_64-unknown-linux-gnu"].cli.sha256, cliSha);
    assert.equal(written.platforms["x86_64-unknown-linux-gnu"].kn.sha256, knSha);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("engine-lock-set rejects orphan --cli/--kn flags and malformed sizes", () => {
  const lock = baseLock();
  const commit = "1111111122222222333333334444444455555555";
  const release = "seldon-runtime-v0.3.2-11111111";
  assert.throws(
    () =>
      updateLock(
        lock,
        parseLockSetArgs([
          "--release",
          release,
          "--commit",
          commit,
          "--engine-version",
          "0.3.2",
          "--platform",
          `x86_64-unknown-linux-gnu=${"a".repeat(64)}`,
          "--cli",
          `aarch64-apple-darwin=${"b".repeat(64)}`,
        ]),
      ),
    /--cli requiere actualizar aarch64-apple-darwin/,
  );
  assert.throws(() => parseLockSetArgs(["--cli-size", "aarch64-apple-darwin=0"]), /--cli-size espera/);
});

test("engine-lock-set updates contract from manifest or --contract and validates sha256", () => {
  const lock = baseLock();
  const commit = "7fe089a122222222333333334444444455555555";
  const release = "seldon-runtime-v0.3.2-7fe089a1";
  const nextContract = "c709fce517516b3530a0979b80682e7a906bb5238111b08213671a220b1d1de9";
  const overrideContract = "9".repeat(64);
  const manifest = {
    version: "0.3.2",
    commit,
    release,
    contract: nextContract,
    platforms: {
      "aarch64-apple-darwin": {
        url: `https://github.com/danil-labs/danil/releases/download/${release}/seldon-runtime-aarch64-apple-darwin`,
        sha256: "a".repeat(64),
        size: 12_345_678,
      },
    },
  };

  const fromManifest = updateLock(lock, parseLockSetArgs([]), manifest);
  assert.equal(fromManifest.next.contract, nextContract);

  const fromFlag = updateLock(
    lock,
    parseLockSetArgs([
      "--release",
      release,
      "--commit",
      commit,
      "--engine-version",
      "0.3.2",
      "--contract",
      overrideContract,
      "--platform",
      `aarch64-apple-darwin=${"b".repeat(64)}`,
    ]),
    manifest,
  );
  assert.equal(fromFlag.next.contract, overrideContract);

  const preserved = updateLock(
    lock,
    parseLockSetArgs([
      "--release",
      release,
      "--commit",
      commit,
      "--engine-version",
      "0.3.2",
      "--platform",
      `aarch64-apple-darwin=${"c".repeat(64)}`,
    ]),
  );
  assert.equal(preserved.next.contract, lock.contract);

  assert.throws(() => parseLockSetArgs(["--contract", "not-a-sha"]), /--contract espera sha256/);
  assert.throws(
    () => updateLock(lock, parseLockSetArgs([]), { ...manifest, contract: "bad" }),
    /manifest\.contract espera sha256/,
  );
});

test("engine-lock-set accepts canonical danil-engine-v* releases and legacy seldon-runtime-v* releases", () => {
  const lock = baseLock();
  const commit = "abcdef1222222222333333334444444455555555";
  const canonicalRelease = "danil-engine-v0.3.2-abcdef12";
  const { next } = updateLock(
    lock,
    parseLockSetArgs([
      "--release",
      canonicalRelease,
      "--commit",
      commit,
      "--engine-version",
      "0.3.2",
      "--platform",
      `aarch64-apple-darwin=${"d".repeat(64)}`,
    ]),
  );
  assert.equal(next.name, "danil-engine");
  assert.equal(next.release, canonicalRelease);
  assert.equal(next.manifest, `https://github.com/danil-labs/danil/releases/download/${canonicalRelease}/danil-engine.json`);
  assert.equal(
    next.platforms["aarch64-apple-darwin"].url,
    `https://github.com/danil-labs/danil/releases/download/${canonicalRelease}/danil-engine-aarch64-apple-darwin`,
  );

  assert.throws(
    () =>
      updateLock(
        lock,
        parseLockSetArgs([
          "--release",
          "other-v0.3.2-abcdef12",
          "--commit",
          commit,
          "--engine-version",
          "0.3.2",
          "--platform",
          `aarch64-apple-darwin=${"d".repeat(64)}`,
        ]),
      ),
    /--release debe ser danil-engine-v0\.3\.2-abcdef12 \(o legado seldon-runtime-v0\.3\.2-abcdef12\)/,
  );
});

test("engine-lock-set and placeSidecar support optional danil-auth companion binary", async () => {
  const lock = baseLock();
  const commit = "abcdef1222222222333333334444444455555555";
  const release = "danil-engine-v0.3.2-abcdef12";
  const authBytes = Buffer.from("fake-danil-auth-binary");
  const authSha = sha256(authBytes);
  const engBytes = Buffer.from("fake-danil-engine-binary");
  const engSha = sha256(engBytes);

  const { next } = updateLock(
    lock,
    parseLockSetArgs([
      "--release",
      release,
      "--commit",
      commit,
      "--engine-version",
      "0.3.2",
      "--platform",
      `x86_64-unknown-linux-gnu=${engSha}`,
      "--auth",
      `x86_64-unknown-linux-gnu=${authSha}`,
      "--auth-size",
      `x86_64-unknown-linux-gnu=${authBytes.length}`,
    ]),
  );
  assert.equal(next.platforms["x86_64-unknown-linux-gnu"].auth.sha256, authSha);
  assert.equal(next.platforms["x86_64-unknown-linux-gnu"].auth.size, authBytes.length);
  assert.equal(
    next.platforms["x86_64-unknown-linux-gnu"].auth.url,
    `https://github.com/danil-labs/danil/releases/download/${release}/danil-auth-x86_64-unknown-linux-gnu`,
  );

  const dir = mkdtempSync(join(tmpdir(), "danil-auth-sidecar-"));
  try {
    const fetcher = async (url) => {
      if (url.includes("danil-auth-")) return authBytes;
      return engBytes;
    };
    await placeSidecar("x86_64-unknown-linux-gnu", {
      lock: next,
      root: dir,
      fetcher,
      log: () => {},
    });
    const placed = sidecarPath("x86_64-unknown-linux-gnu", "danil-auth", dir);
    assert.equal(readFileSync(placed).toString(), "fake-danil-auth-binary");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("downloadBinaries unpacks both danil-engine and legacy seldon-runtime archives into .engine/bin/danil-engine", async () => {
  const dir = mkdtempSync(join(tmpdir(), "danil-archive-"));
  try {
    for (const [innerName, payload] of [
      ["danil-engine", "canonical-archive-engine"],
      ["seldon-runtime", "legacy-archive-engine"],
    ]) {
      const stage = join(dir, `stage-${innerName}`);
      const nested = join(stage, "pkg");
      mkdirSync(nested, { recursive: true });
      writeFileSync(join(nested, innerName), payload);
      const tgz = join(dir, `${innerName}.tar.gz`);
      const tar = spawnSync("tar", ["-czf", tgz, "-C", stage, "pkg"], { encoding: "utf8" });
      assert.equal(tar.status, 0, tar.stderr);
      const archiveBytes = readFileSync(tgz);
      const lock = baseLock({
        url: `https://example.invalid/${innerName}-aarch64-apple-darwin.tar.gz`,
        sha256: sha256(archiveBytes),
        size: archiveBytes.length,
      });
      const engineDir = join(dir, `out-${innerName}`);
      const downloaded = await downloadBinaries({
        lock,
        platform: "aarch64-apple-darwin",
        engineDir,
        fetcher: async () => archiveBytes,
        log: noopLog,
      });
      assert.equal(downloaded.engine, join(engineDir, "bin", "danil-engine"));
      assert.equal(readFileSync(downloaded.engine, "utf8"), payload);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("readEndpoint prefers danil-endpoint.json, falls back only on ENOENT or dead process, and fails closed on untrusted inputs", () => {
  const dir = mkdtempSync(join(tmpdir(), "danil-endpoint-dual-"));
  const outside = mkdtempSync(join(tmpdir(), "danil-endpoint-outside-"));
  const writePrivate = (path, content) => {
    writeFileSync(path, content);
    if (process.platform !== "win32") chmodSync(path, 0o600);
  };
  try {
    if (process.platform !== "win32") {
      chmodSync(dir, 0o700);
      chmodSync(outside, 0o700);
    }
    const legacyPath = join(dir, "seldon-endpoint.json");
    const legacyToken = join(dir, "seldon-token");
    const primaryPath = join(dir, "danil-endpoint.json");
    const primaryToken = join(dir, "danil-token");
    const makeEp = (pid, runtime, overrides = {}) =>
      JSON.stringify({
        pid,
        runtime,
        address: "127.0.0.1:4321",
        data_directory: dir,
        token_file: runtime === "legacy" ? legacyToken : primaryToken,
        ...overrides,
      });

    writePrivate(legacyToken, "legacy-secret");
    writePrivate(legacyPath, makeEp(200, "legacy"));

    // 1. Primario ausente -> cae a seldon-endpoint.json.
    const fromLegacy = readEndpoint(dir, (pid) => pid === 200);
    assert.equal(fromLegacy.path, legacyPath);
    assert.equal(fromLegacy.ep.runtime, "legacy");

    // 2. Primario presente y vivo -> precedencia sobre legado.
    writePrivate(primaryToken, "danil-secret");
    writePrivate(primaryPath, makeEp(100, "danil"));
    const fromPrimary = readEndpoint(dir, (pid) => pid === 100 || pid === 200);
    assert.equal(fromPrimary.path, primaryPath);
    assert.equal(fromPrimary.ep.runtime, "danil");

    // 3. Primario muerto y legado vivo -> fallback controlado.
    const fromDeadPrimary = readEndpoint(dir, (pid) => pid === 200);
    assert.equal(fromDeadPrimary.path, legacyPath);
    assert.equal(fromDeadPrimary.ep.runtime, "legacy");

    // 4. IP no loopback -> falla cerrado sin caer a legado.
    writePrivate(primaryPath, makeEp(100, "danil", { address: "192.0.2.10:4321" }));
    assert.throws(() => readEndpoint(dir, (pid) => pid === 200), /Untrusted endpoint address/);

    // 5. token_file cruzado (danil-endpoint.json -> seldon-token) -> falla cerrado.
    writePrivate(primaryPath, makeEp(100, "danil", { token_file: legacyToken }));
    assert.throws(() => readEndpoint(dir, (pid) => pid === 200), /Untrusted endpoint token_file/);

    // 6. token_file fuera de raíz -> falla cerrado.
    const foreignToken = join(outside, "danil-token");
    writePrivate(foreignToken, "foreign");
    writePrivate(primaryPath, makeEp(100, "danil", { token_file: foreignToken }));
    assert.throws(() => readEndpoint(dir, (pid) => pid === 200), /Untrusted endpoint token_file/);

    // 7. data_directory fuera de raíz -> falla cerrado.
    writePrivate(primaryPath, makeEp(100, "danil", { data_directory: outside }));
    assert.throws(() => readEndpoint(dir, (pid) => pid === 200), /Untrusted endpoint data_directory/);

    // 8. Hardlink en danil-endpoint.json -> falla cerrado.
    writePrivate(primaryPath, makeEp(100, "danil"));
    const aliasPath = join(dir, "alias.json");
    linkSync(primaryPath, aliasPath);
    assert.throws(() => readEndpoint(dir, (pid) => pid === 200), /Untrusted hardlink/);
    rmSync(aliasPath);

    if (process.platform !== "win32") {
      // 9. Permisos 0644 en danil-endpoint.json -> falla cerrado.
      chmodSync(primaryPath, 0o644);
      assert.throws(() => readEndpoint(dir, (pid) => pid === 200), /Untrusted permissions/);
      chmodSync(primaryPath, 0o600);

      // 10. Permisos 0644 en danil-token -> falla cerrado.
      chmodSync(primaryToken, 0o644);
      assert.throws(() => readEndpoint(dir, (pid) => pid === 200), /Untrusted permissions/);
      chmodSync(primaryToken, 0o600);

      // 11. Symlink en danil-endpoint.json -> falla cerrado.
      rmSync(primaryPath);
      symlinkSync(legacyPath, primaryPath);
      assert.throws(() => readEndpoint(dir, (pid) => pid === 200), /Untrusted file/);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});
