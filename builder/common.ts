import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { constants, createReadStream, createWriteStream } from "node:fs";
import {
  access,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as WebStream } from "node:stream/web";
import { fileURLToPath } from "node:url";
import { ToolPackActivationSchema, type ToolPackActivation } from "./tool-pack-activation.ts";

export const project = fileURLToPath(new URL("../", import.meta.url));
export type Arch = "arm64" | "amd64";
export type Declaration = {
  name: string;
  version: string;
  architecture: Arch;
  description?: string;
  os?: "linux";
  activation?: ToolPackActivation;
  revision?: number;
};
export type Layer = {
  path: string;
  mediaType: string;
  digest: string;
  bytes: number;
};
export type Receipt = {
  kind: "tool-pack" | "vm-template";
  inputs: string;
  files: Layer[];
};

export function exec(
  program: string,
  argv: string[],
  options: {
    input?: Buffer;
    cwd?: string;
    capture?: boolean;
    env?: NodeJS.ProcessEnv;
    timeout?: number;
  } = {},
): string {
  const result = spawnSync(program, argv, {
    encoding: "utf8",
    cwd: options.cwd,
    env: options.env,
    timeout: options.timeout,
    input: options.input,
    stdio: [
      options.input === undefined ? "ignore" : "pipe",
      options.capture ? "pipe" : "inherit",
      "inherit",
    ],
  });
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw new Error(`${program} exited with ${result.status ?? result.signal}`);
  return result.stdout?.trim() ?? "";
}

export function phase(name: string): void {
  console.log(`\n== ${name} ==`);
}

export async function json<T>(file: string): Promise<T> {
  return JSON.parse(await readFile(file, "utf8")) as T;
}

export async function digest(file: string): Promise<string> {
  const sha = createHash("sha256");
  for await (const chunk of createReadStream(file)) sha.update(chunk);
  return "sha256:" + sha.digest("hex");
}

export async function layer(
  root: string,
  path: string,
  mediaType: string,
): Promise<Layer> {
  if (!safePath(path)) throw new Error(`Invalid artifact path: ${path}`);
  const file = join(root, path);
  const info = await lstat(file);
  if (!info.isFile()) throw new Error(`Expected a regular file: ${path}`);
  return { path, mediaType, digest: await digest(file), bytes: info.size };
}

export function safePath(path: string): boolean {
  return path
    .split("/")
    .every(
      (part) =>
        part.length > 0 &&
        part !== "." &&
        part !== ".." &&
        !/[\\:\u0000-\u001f]/u.test(part),
    );
}

export function declaration(value: Declaration): Declaration {
  if (
    !value ||
    typeof value.name !== "string" ||
    !value.name.trim() ||
    value.name.length > 100 ||
    typeof value.version !== "string" ||
    !/^[a-z0-9][a-z0-9._-]{0,95}$/iu.test(value.version) ||
    (value.architecture !== "arm64" && value.architecture !== "amd64") ||
    (value.revision !== undefined &&
      (!Number.isInteger(value.revision) || value.revision < 1 || value.revision > 999999)) ||
    (value.description !== undefined &&
      (typeof value.description !== "string" ||
        value.description.length > 1600))
  ) {
    throw new Error(
      "Expected a name, version, architecture and optional description",
    );
  }
  return {
    name: value.name,
    version: value.version,
    architecture: value.architecture,
    ...(value.description !== undefined
      ? { description: value.description }
      : {}),
    ...(value.os === undefined ? {} : { os: value.os }),
    ...(value.activation === undefined ? {} : { activation: ToolPackActivationSchema.parse(value.activation) }),
    ...(value.revision === undefined ? {} : { revision: value.revision }),
  };
}

export function releaseVersion(metadata: Pick<Declaration, "version" | "revision">): string {
  return metadata.revision === undefined ? metadata.version : `${metadata.version}-r${metadata.revision}`;
}

export async function validateReceipt(output: string): Promise<Receipt> {
  const proof = await json<Receipt>(join(output, "build-receipt.json"));
  if (
    !["tool-pack", "vm-template"].includes(proof.kind) ||
    !Array.isArray(proof.files) ||
    new Set(proof.files.map((file) => file.path)).size !== proof.files.length ||
    !proof.files.some(
      (file) =>
        file.path === "manifest.json" && file.mediaType === "application/json",
    )
  ) {
    throw new Error("Invalid build receipt");
  }
  for (const expected of proof.files) {
    const actual = await layer(output, expected.path, expected.mediaType);
    if (actual.digest !== expected.digest || actual.bytes !== expected.bytes) {
      throw new Error(`Tested bytes changed: ${expected.path}`);
    }
  }
  return proof;
}

export async function staged(
  destination: string,
  build: (work: string, output: string) => Promise<void>,
): Promise<void> {
  const parent = dirname(destination);
  await mkdir(parent, { recursive: true });
  const work = await mkdtemp(join(parent, ".build-"));
  try {
    const output = join(work, "output");
    await mkdir(output);
    await build(work, output);
    await validateReceipt(output);
    await rename(output, destination);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

export async function present(file: string): Promise<boolean> {
  try {
    await access(file, constants.F_OK);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return false;
  }
}

export async function writeJson(file: string, value: unknown): Promise<void> {
  await writeFile(file, JSON.stringify(value, null, 2) + "\n", { flag: "wx" });
}

export async function download(
  source: { url: string; integrity: string },
  file: string,
): Promise<void> {
  if (
    new URL(source.url).protocol !== "https:" ||
    !/^sha512-[A-Za-z0-9+/]{86}==$/u.test(source.integrity)
  ) {
    throw new Error("Archives need HTTPS and a pinned SHA-512 integrity");
  }
  const response = await fetch(source.url, {
    signal: AbortSignal.timeout(120_000),
  });
  if (!response.ok || !response.body)
    throw new Error(`Source download failed (${response.status})`);
  const sha = createHash("sha512");
  await pipeline(
    Readable.fromWeb(response.body as WebStream<Uint8Array>),
    new Transform({
      transform(bytes, _encoding, callback) {
        sha.update(bytes);
        callback(null, bytes);
      },
    }),
    createWriteStream(file, { flags: "wx", mode: 0o644 }),
  );
  if ("sha512-" + sha.digest("base64") !== source.integrity)
    throw new Error("Archive integrity mismatch");
}

export function bind(path: string, target: string, writable = false): string {
  if (path.includes(","))
    throw new Error("Docker bind sources cannot contain a comma");
  return `type=bind,src=${path},dst=${target}${writable ? "" : ",readonly"}`;
}
