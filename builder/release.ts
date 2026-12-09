import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  bind,
  declaration,
  exec,
  json,
  validateReceipt,
  type Declaration,
} from "./common.ts";

const orasImage =
  "ghcr.io/oras-project/oras@sha256:6ce045ce069a89934d6666b8b49f9c4c0145201bd6de6dbe2aee267814c55468";
const types = {
  "tool-pack": "application/vnd.hitchlet.toolpack.v1",
  "vm-template": "application/vnd.hitchlet.vm-template.v1",
};

export async function publish(
  output: string,
  registry: string,
  repository: string,
): Promise<void> {
  const origin = new URL(registry);
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(origin.hostname);
  if (
    (origin.protocol !== "https:" && !(origin.protocol === "http:" && local)) ||
    origin.href !== origin.origin + "/"
  ) {
    throw new Error("Supply a Registry HTTPS origin or loopback HTTP origin");
  }
  if (!/^[a-z0-9][a-z0-9._-]*(?:\/[a-z0-9][a-z0-9._-]*)+$/u.test(repository)) {
    throw new Error("Expected an OCI repository such as hitchlet-tools/pnpm");
  }
  const proof = await validateReceipt(output);
  const metadata = declaration(
    await json<Declaration>(join(output, "manifest.json")),
  );
  const suffix =
    proof.kind === "tool-pack"
      ? "linux"
      : (await json<{ provider: string }>(join(output, "template.json")))
          .provider;
  if (!["linux", "tart", "hyperv"].includes(suffix))
    throw new Error("Unsupported target");
  const type = types[proof.kind];
  const tag = `${metadata.version}-${suffix}-${metadata.architecture}`;
  const reference = `${origin.host}/${repository}:${tag}`;
  const user = process.env.REGISTRY_USER;
  const passwordFile = process.env.REGISTRY_PASSWORD_FILE;
  if (Boolean(user) !== Boolean(passwordFile))
    throw new Error("Set both REGISTRY_USER and REGISTRY_PASSWORD_FILE");
  const secret = passwordFile ? await readFile(passwordFile) : undefined;
  const flags = [
    ...(origin.protocol === "http:" ? ["--plain-http"] : []),
    ...(user ? ["--username", user, "--password-stdin"] : []),
  ];
  const program =
    process.env.ORAS ?? (process.platform === "win32" ? "oras" : "docker");
  const docker = program === "docker";
  const prefix = docker
    ? [
        "run",
        "--rm",
        "--network",
        "host",
        "-i",
        "--mount",
        bind(output, "/pack"),
        "--workdir",
        "/pack",
        orasImage,
      ]
    : [];
  const fetchManifest = (ref: string) =>
    spawnSync(program, [...prefix, "manifest", "fetch", ...flags, ref], {
      encoding: "utf8",
      input: secret,
      cwd: output,
    });

  const verifyRemote = (raw: string): void => {
    const remote = JSON.parse(raw) as {
      artifactType?: string;
      layers?: {
        digest: string;
        mediaType: string;
        size: number;
        annotations?: Record<string, string>;
      }[];
    };
    if (
      remote.artifactType !== type ||
      remote.layers?.length !== proof.files.length ||
      !proof.files.every((file) =>
        remote.layers?.some(
          (item) =>
            item.digest === file.digest &&
            item.size === file.bytes &&
            item.mediaType === file.mediaType &&
            item.annotations?.["org.opencontainers.image.title"] === file.path,
        ),
      )
    ) {
      throw new Error(`Registry tag points to different content: ${reference}`);
    }
  };

  const previous = fetchManifest(reference);
  if (previous.error) throw previous.error;
  if (previous.status === 0) {
    verifyRemote(previous.stdout);
  } else {
    if (!/not found|MANIFEST_UNKNOWN|NAME_UNKNOWN/iu.test(previous.stderr)) {
      throw new Error(
        `Cannot check the Registry tag: ${previous.stderr.trim()}`,
      );
    }
    exec(
      program,
      [
        ...prefix,
        "push",
        ...flags,
        "--image-spec",
        "v1.1",
        "--artifact-type",
        type,
        reference,
        ...proof.files.map((file) => `${file.path}:${file.mediaType}`),
      ],
      { input: secret, cwd: output },
    );
  }
  const result = fetchManifest(reference);
  if (result.status !== 0)
    throw result.error ?? new Error("Cannot verify the published manifest");
  verifyRemote(result.stdout);
  const descriptor = JSON.parse(
    exec(
      program,
      [...prefix, "manifest", "fetch", "--descriptor", ...flags, reference],
      { capture: true, input: secret, cwd: output },
    ),
  ) as { digest: string };
  if (!/^sha256:[a-f0-9]{64}$/u.test(descriptor.digest))
    throw new Error("Registry returned an invalid digest");
  const immutable = fetchManifest(
    `${origin.host}/${repository}@${descriptor.digest}`,
  );
  if (immutable.status !== 0)
    throw immutable.error ?? new Error("Cannot verify the digest URL");
  verifyRemote(immutable.stdout);
  console.log(
    `${origin.origin}/v2/${repository}/manifests/${descriptor.digest}`,
  );
}
