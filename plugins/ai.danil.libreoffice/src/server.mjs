#!/usr/bin/env node
/**
 * Local stdio MCP server for `ai.danil.libreoffice`.
 *
 * Strictly resolves `soffice` ONLY inside the `--office-root` directory
 * declared by the plugin manifest (never falls back to system-wide binaries),
 * ensuring uninstalling the plugin cleanly removes the capability.
 */
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { editOoxml, inspectOoxml } from "./ooxml.mjs";

const SERVER_NAME = "danil-libreoffice-mcp";
const SERVER_VERSION = "1.0.2";
const SUPPORTED_PROTOCOL_VERSION = "2025-03-26";
const CONVERT_TIMEOUT_MS = 90_000;

const ALLOWED_TARGET_FORMATS = new Set([
  "pdf",
  "docx",
  "xlsx",
  "pptx",
  "odt",
  "ods",
  "odp",
  "csv",
  "txt",
]);

const ALLOWED_INPUT_EXTS = new Set([
  ".docx",
  ".doc",
  ".odt",
  ".rtf",
  ".xlsx",
  ".xls",
  ".ods",
  ".csv",
  ".pptx",
  ".ppt",
  ".odp",
  ".txt",
]);

const OOXML_EXTS = new Set([".docx", ".xlsx", ".pptx"]);

export function parseArgs(argv) {
  let officeRoot = null;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--office-root" && i + 1 < argv.length) {
      officeRoot = argv[i + 1];
      i++;
    } else if (argv[i].startsWith("--office-root=")) {
      officeRoot = argv[i].slice("--office-root=".length);
    }
  }
  return { officeRoot: officeRoot ? path.resolve(officeRoot) : null };
}

function isContainedExecutableFile(realRoot, candidate) {
  if (!existsSync(candidate)) return false;
  try {
    const st = statSync(candidate);
    if (!st.isFile()) return false;
    const realCand = realpathSync(candidate);
    return realCand === realRoot || realCand.startsWith(`${realRoot}${path.sep}`);
  } catch {
    return false;
  }
}

/**
 * Finds the `soffice` executable strictly inside `officeRoot` (rejecting symlinks
 * that escape `officeRoot` and non-file directories).
 */
export function findSofficeInRoot(officeRoot) {
  if (!officeRoot || !existsSync(officeRoot)) return null;
  let realRoot;
  try {
    realRoot = realpathSync(officeRoot);
  } catch {
    return null;
  }

  const directCandidates = [
    path.join(officeRoot, "program", "soffice"),
    path.join(officeRoot, "program", "soffice.exe"),
    path.join(officeRoot, "LibreOffice.app", "Contents", "MacOS", "soffice"),
    path.join(officeRoot, "Contents", "MacOS", "soffice"),
    path.join(officeRoot, "soffice"),
    path.join(officeRoot, "soffice.exe"),
  ];
  for (const candidate of directCandidates) {
    if (isContainedExecutableFile(realRoot, candidate)) return candidate;
  }

  // Linux .deb extraction layout: <root>/opt/libreoffice*/program/soffice
  const optDir = path.join(officeRoot, "opt");
  if (existsSync(optDir)) {
    try {
      for (const entry of readdirSync(optDir)) {
        if (!entry.toLowerCase().startsWith("libreoffice")) continue;
        const bin = path.join(optDir, entry, "program", "soffice");
        if (isContainedExecutableFile(realRoot, bin)) return bin;
      }
    } catch {
      // ignore unreadable opt dir
    }
  }

  // Windows msiexec /a or macOS nested layout
  try {
    for (const entry of readdirSync(officeRoot)) {
      const candidateUnix = path.join(officeRoot, entry, "program", "soffice");
      if (isContainedExecutableFile(realRoot, candidateUnix)) return candidateUnix;
      const candidateWin = path.join(officeRoot, entry, "program", "soffice.exe");
      if (isContainedExecutableFile(realRoot, candidateWin)) return candidateWin;
      const candidateMac = path.join(officeRoot, entry, "Contents", "MacOS", "soffice");
      if (isContainedExecutableFile(realRoot, candidateMac)) return candidateMac;
    }
  } catch {
    // ignore
  }
  return null;
}

function assertSafePath(rawPath, label) {
  if (typeof rawPath !== "string" || rawPath.trim().length === 0 || rawPath.includes("\0")) {
    throw new Error(`${label} must be a non-empty valid file path`);
  }
  return path.resolve(rawPath);
}

function runSofficeConvert(sofficeBin, inputPath, targetFormat, outputDir) {
  return new Promise((resolve, reject) => {
    const profileDir = path.join(os.tmpdir(), `danil-lo-profile-${randomUUID()}`);
    mkdirSync(profileDir, { recursive: true });
    mkdirSync(outputDir, { recursive: true });

    const profileUrl = pathToFileURL(profileDir).href;
    const args = [
      "--headless",
      "--nologo",
      "--nodefault",
      "--nofirststartwizard",
      "--norestore",
      `-env:UserInstallation=${profileUrl}`,
      "--convert-to",
      targetFormat,
      "--outdir",
      outputDir,
      inputPath,
    ];

    const env = {
      ...process.env,
      HOME: profileDir,
      SAL_USE_VCLPLUGIN: "svp",
    };

    const child = execFile(
      sofficeBin,
      args,
      {
        timeout: CONVERT_TIMEOUT_MS,
        killSignal: "SIGKILL",
        maxBuffer: 4 * 1024 * 1024,
        shell: false,
        env,
      },
      (error, stdout, stderr) => {
        try {
          rmSync(profileDir, { recursive: true, force: true });
        } catch {
          // best effort
        }
        if (error) {
          const detail = (stderr || stdout || error.message || "soffice failed").trim().slice(0, 600);
          reject(new Error(`LibreOffice conversion failed: ${detail}`));
          return;
        }
        resolve({ stdout, stderr });
      },
    );
    child.stdin?.end();
  });
}

export async function convertDocument(officeRoot, args) {
  const sofficeBin = findSofficeInRoot(officeRoot);
  if (!sofficeBin) {
    throw new Error("libreoffice_missing: LibreOffice binary not found in plugin office root");
  }
  const inputPath = assertSafePath(args?.input_path, "input_path");
  if (!existsSync(inputPath)) {
    throw new Error(`Input file does not exist: ${inputPath}`);
  }
  const ext = path.extname(inputPath).toLowerCase();
  if (!ALLOWED_INPUT_EXTS.has(ext)) {
    throw new Error(`Unsupported input document extension: ${ext}`);
  }
  const targetFormat = String(args?.target_format ?? "").trim().toLowerCase();
  if (!ALLOWED_TARGET_FORMATS.has(targetFormat)) {
    throw new Error(`Unsupported target_format: ${targetFormat}`);
  }
  const outputDir = args?.output_dir
    ? assertSafePath(args.output_dir, "output_dir")
    : path.dirname(inputPath);

  await runSofficeConvert(sofficeBin, inputPath, targetFormat, outputDir);

  const baseName = path.basename(inputPath, path.extname(inputPath));
  const outPath = path.join(outputDir, `${baseName}.${targetFormat}`);
  if (!existsSync(outPath)) {
    throw new Error(`Expected output file was not created: ${outPath}`);
  }
  const stat = statSync(outPath);
  if (stat.size <= 0) {
    throw new Error(`Converted output file is empty: ${outPath}`);
  }
  if (targetFormat === "pdf") {
    const header = readFileSync(outPath).subarray(0, 5).toString("ascii");
    if (header !== "%PDF-") {
      throw new Error(`Converted PDF has invalid header: ${JSON.stringify(header)}`);
    }
  }
  const encodedPath = outPath.replaceAll(" ", "%20");
  return {
    output_path: outPath,
    format: targetFormat,
    bytes: stat.size,
    viewer_markdown: `![${path.basename(outPath)}](${encodedPath})`,
  };
}

export async function inspectDocument(officeRoot, args) {
  const inputPath = assertSafePath(args?.input_path, "input_path");
  if (!existsSync(inputPath)) {
    throw new Error(`Input file does not exist: ${inputPath}`);
  }
  const ext = path.extname(inputPath).toLowerCase();
  if (OOXML_EXTS.has(ext)) {
    return inspectOoxml(inputPath);
  }
  if (!ALLOWED_INPUT_EXTS.has(ext)) {
    throw new Error(`Unsupported document extension: ${ext}`);
  }
  // Legacy Office/ODF formats: convert to UTF-8 text via bundled LibreOffice
  const tmpDir = path.join(os.tmpdir(), `danil-lo-inspect-${randomUUID()}`);
  try {
    const converted = await convertDocument(officeRoot, {
      input_path: inputPath,
      target_format: "txt",
      output_dir: tmpDir,
    });
    const text = readFileSync(converted.output_path, "utf8");
    return {
      format: ext.slice(1),
      text: text.slice(0, 200_000),
      truncated: text.length > 200_000,
    };
  } finally {
    try {
      rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // best effort
    }
  }
}

export async function editDocument(officeRoot, args) {
  const inputPath = assertSafePath(args?.input_path, "input_path");
  if (!existsSync(inputPath)) {
    throw new Error(`Input file does not exist: ${inputPath}`);
  }
  const ext = path.extname(inputPath).toLowerCase();
  if (!OOXML_EXTS.has(ext)) {
    throw new Error(`office_edit only supports .docx, .xlsx, and .pptx (got ${ext})`);
  }
  const outputPath = assertSafePath(args?.output_path, "output_path");
  const result = editOoxml(inputPath, outputPath, args?.operations);
  if (args?.export_pdf === true) {
    const pdf = await convertDocument(officeRoot, {
      input_path: result.output_path,
      target_format: "pdf",
      output_dir: path.dirname(result.output_path),
    });
    return { ...result, pdf_path: pdf.output_path, viewer_markdown: pdf.viewer_markdown };
  }
  return result;
}

export const TOOLS = [
  {
    name: "office_convert",
    description: "Convierte documentos Office/ODF (docx, xlsx, pptx, odt, ods, odp) a PDF u otro formato sin pantalla.",
    inputSchema: {
      type: "object",
      required: ["input_path", "target_format"],
      properties: {
        input_path: { type: "string", minLength: 1 },
        target_format: {
          type: "string",
          enum: ["pdf", "docx", "xlsx", "pptx", "odt", "ods", "odp", "csv", "txt"],
        },
        output_dir: { type: "string", minLength: 1 },
      },
      additionalProperties: false,
    },
  },
  {
    name: "office_inspect",
    description: "Inspecciona texto, hojas o diapositivas de un documento docx, xlsx o pptx.",
    inputSchema: {
      type: "object",
      required: ["input_path"],
      properties: {
        input_path: { type: "string", minLength: 1 },
      },
      additionalProperties: false,
    },
  },
  {
    name: "office_edit",
    description: "Edita texto, celdas o diapositivas en docx, xlsx o pptx y opcionalmente exporta a PDF.",
    inputSchema: {
      type: "object",
      required: ["input_path", "output_path", "operations"],
      properties: {
        input_path: { type: "string", minLength: 1 },
        output_path: { type: "string", minLength: 1 },
        export_pdf: { type: "boolean" },
        operations: {
          type: "array",
          minItems: 1,
          items: {
            type: "object",
            required: ["kind"],
            properties: {
              kind: { type: "string", enum: ["replace_text", "append_paragraph", "set_cell", "append_slide"] },
              find: { type: "string" },
              replace: { type: "string" },
              text: { type: "string" },
              sheet: { type: "string" },
              cell: { type: "string" },
              value: { type: "string" },
              title: { type: "string" },
              body: { type: "string" },
            },
            additionalProperties: false,
          },
        },
      },
      additionalProperties: false,
    },
  },
];

export async function handleRpcMessage(officeRoot, msg) {
  if (!msg || typeof msg !== "object" || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
    return {
      jsonrpc: "2.0",
      id: msg?.id ?? null,
      error: { code: -32600, message: "Invalid JSON-RPC 2.0 request" },
    };
  }
  const { id, method, params } = msg;
  const isNotification = id === undefined;

  if (method === "notifications/initialized" || method === "notifications/cancelled") {
    return null;
  }
  if (method === "ping") {
    return isNotification ? null : { jsonrpc: "2.0", id, result: {} };
  }
  if (method === "initialize") {
    const clientVersion = typeof params?.protocolVersion === "string" ? params.protocolVersion : SUPPORTED_PROTOCOL_VERSION;
    return isNotification
      ? null
      : {
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion: clientVersion,
            capabilities: { tools: {} },
            serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
          },
        };
  }
  if (method === "tools/list") {
    return isNotification ? null : { jsonrpc: "2.0", id, result: { tools: TOOLS } };
  }
  if (method === "tools/call") {
    const name = params?.name;
    const args = params?.arguments ?? {};
    try {
      let data;
      if (name === "office_convert") {
        data = await convertDocument(officeRoot, args);
      } else if (name === "office_inspect") {
        data = await inspectDocument(officeRoot, args);
      } else if (name === "office_edit") {
        data = await editDocument(officeRoot, args);
      } else {
        return {
          jsonrpc: "2.0",
          id,
          error: { code: -32601, message: `Unknown tool: ${String(name)}` },
        };
      }
      return {
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: JSON.stringify(data) }],
          structuredContent: data,
          isError: false,
        },
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: message }],
          isError: true,
        },
      };
    }
  }
  if (isNotification) return null;
  return {
    jsonrpc: "2.0",
    id,
    error: { code: -32601, message: `Method not found: ${method}` },
  };
}

function startStdioServer(officeRoot) {
  let buffer = "";
  let queue = Promise.resolve();

  const send = (response) => {
    if (!response) return;
    process.stdout.write(`${JSON.stringify(response)}\n`);
  };

  const enqueueLine = (rawLine) => {
    const trimmed = rawLine.trim();
    if (!trimmed) return;
    queue = queue.then(async () => {
      let msg;
      try {
        msg = JSON.parse(trimmed);
      } catch {
        send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
        return;
      }
      const reply = await handleRpcMessage(officeRoot, msg);
      send(reply);
    });
  };

  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk) => {
    buffer += chunk;
    while (true) {
      const nl = buffer.indexOf("\n");
      if (nl < 0) break;
      const line = buffer.slice(0, nl);
      buffer = buffer.slice(nl + 1);
      enqueueLine(line);
    }
  });
  process.stdin.on("end", () => {
    if (buffer.trim()) enqueueLine(buffer);
  });
}

const isMain = process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isMain) {
  const { officeRoot } = parseArgs(process.argv.slice(2));
  startStdioServer(officeRoot);
}
