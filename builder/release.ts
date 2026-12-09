import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  bind,
  declaration,
  exec,
  json,
  validateReceipt,
  releaseVersion,
  type Declaration,
  type Receipt,
} from "./common.ts";
import { templateFiles, type Provider } from "./vm.ts";

const orasImage =
  "ghcr.io/oras-project/oras@sha256:6ce045ce069a89934d6666b8b49f9c4c0145201bd6de6dbe2aee267814c55468";
const types = {
  "tool-pack": "application/vnd.hitchlet.toolpack.v1",
  "vm-template": "application/vnd.hitchlet.vm-template.v1",
};

async function verifyArtifactLayout(
  output: string,
  proof: Receipt,
  metadata: Declaration,
): Promise<"linux" | Provider> {
  const expected = new Map([["manifest.json", "application/json"]]);
  let target: "linux" | Provider = "linux";
  if (proof.kind === "tool-pack") {
    expected.set("toolpack.ext4", "application/vnd.hitchlet.disk.ext4");
  } else {
    if (
      !proof.files.some(
        (file) =>
          file.path === "template.json" &&
          file.mediaType === "application/json",
      )
    ) {
      throw new Error("Build receipt does not cover the complete artifact");
    }
    const template = await json<Record<string, unknown>>(
      join(output, "template.json"),
    );
    if (
      template?.formatVersion !== 1 ||
      (template.provider !== "tart" && template.provider !== "hyperv") ||
      template.architecture !== metadata.architecture ||
      typeof template.guest !== "string" ||
      !/^[a-z][a-z0-9-]{0,47}$/u.test(template.guest) ||
      typeof template.configureFrom !== "string" ||
      !template.configureFrom.startsWith("bundle/")
    ) {
      throw new Error("Invalid VM template metadata");
    }
    target = template.provider;
    expected.set("template.json", "application/json");
    for (const file of await templateFiles(join(output, "bundle"), {
      ...metadata,
      provider: template.provider,
      guest: template.guest,
      config: template.configureFrom.slice("bundle/".length),
    })) {
      expected.set(`bundle/${file}`, "application/octet-stream");
    }
  }
  if (
    proof.files.length !== expected.size ||
    proof.files.some((file) => expected.get(file.path) !== file.mediaType)
  ) {
    throw new Error("Build receipt does not cover the complete artifact");
  }
  return target;
}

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
  const suffix = await verifyArtifactLayout(output, proof, metadata);
  const type = types[proof.kind];
  const tag = `${releaseVersion(metadata)}-${suffix}-${metadata.architecture}`;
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
  const transport = {
    cwd: output,
    ...(secret === undefined ? {} : { input: secret }),
  };
  const fetchManifest = (ref: string) =>
    spawnSync(program, [...prefix, "manifest", "fetch", ...flags, ref], {
      ...transport,
      encoding: "utf8",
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
      transport,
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
      { ...transport, capture: true },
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
