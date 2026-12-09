import { createHash } from "node:crypto";
import { constants } from "node:fs";
import {
  access,
  mkdir,
  readFile,
  readdir,
  realpath,
  stat,
} from "node:fs/promises";
import { join } from "node:path";
import {
  bind,
  declaration,
  digest,
  download,
  exec,
  json,
  layer,
  phase,
  present,
  project,
  releaseVersion,
  staged,
  validateReceipt,
  writeJson,
  type Arch,
  type Declaration,
  type Receipt,
} from "./common.ts";
import type { ToolPackActivation } from "./tool-pack-activation.ts";

type AlpineLock = { images: Record<Arch, string>; e2fsprogsApk: string };
type Source = { url: string; integrity: string };
type Recipe = Omit<Declaration, "architecture"> & {
  archives?: Record<string, Source>;
  buildPackages?: string[];
  testPackages?: string[];
  build?: Record<Arch, Record<string, string>>;
  buildInputs?: string[];
  maxMiB: number;
};

async function checkActivation(
  stage: string,
  activation: ToolPackActivation,
): Promise<void> {
  const root = await realpath(stage);
  const requireTarget = async (path: string, mode?: number) => {
    const target = await realpath(join(root, path));
    if (target !== root && !target.startsWith(root + "/"))
      throw new Error("Activation target escapes the built tool");
    await access(target, mode);
  };
  for (const command of Object.values(activation.commands)) {
    await requireTarget(command.path, constants.X_OK);
  }
  for (const path of Object.values(activation.environment ?? {})) {
    await requireTarget(path);
  }
}

export async function fingerprint(
  root: string,
  paths: string[],
): Promise<string> {
  const sha = createHash("sha256");
  async function add(path: string): Promise<void> {
    for (const entry of (
      await readdir(join(root, path), { withFileTypes: true })
    ).sort((a, b) => a.name.localeCompare(b.name))) {
      const child = join(path, entry.name);
      if (entry.isDirectory()) await add(child);
      else if (entry.isFile())
        sha.update(child + "\0" + (await digest(join(root, child))) + "\0");
      else throw new Error(`Non-regular recipe input: ${child}`);
    }
  }
  for (const path of paths) {
    if ((await stat(join(root, path))).isDirectory()) await add(path);
    else sha.update(path + "\0" + (await digest(join(root, path))) + "\0");
  }
  return "sha256:" + sha.digest("hex");
}

function image(
  arch: Arch,
  file: string,
  target?: string,
  args: Record<string, string> = {},
): string {
  return exec(
    "docker",
    [
      "build",
      "--quiet",
      "--platform",
      `linux/${arch}`,
      "--file",
      file,
      ...(target ? ["--target", target] : []),
      ...Object.entries(args).flatMap(([key, value]) => [
        "--build-arg",
        `${key}=${value}`,
      ]),
      project,
    ],
    { capture: true },
  );
}

function apk(packages: string[] = []): string {
  if (
    !packages.every((item) =>
      /^[a-z0-9][a-z0-9._+-]*(?:=[a-z0-9.+_-]+)?$/iu.test(item),
    )
  ) {
    throw new Error("Invalid Alpine package list");
  }
  return packages.join(" ");
}

function remount(
  disk: string,
  root: string,
  smoke: string[],
  script: Buffer,
): void {
  const daemon = exec("docker", ["info", "--format", "{{.ID}}"], {
    capture: true,
  });
  const args = ["sh", "-s", "--", daemon, disk, root, ...smoke];
  if (process.platform === "darwin") {
    exec(
      "colima",
      [
        "--profile",
        process.env.COLIMA_PROFILE ?? "default",
        "ssh",
        "--",
        ...args,
      ],
      { input: script },
    );
    return;
  }
  if (process.platform !== "linux")
    throw new Error("Tool mounts require a Linux Docker host or Colima");
  const host =
    process.env.DOCKER_HOST ??
    exec(
      "docker",
      [
        "context",
        "inspect",
        "--format",
        '{{(index .Endpoints "docker").Host}}',
      ],
      { capture: true },
    );
  if (!host.startsWith("unix://"))
    throw new Error("Use a local Linux Docker daemon");
  exec("sh", args.slice(1), { input: script });
}

export async function buildTool(id: string, arch: Arch): Promise<string> {
  if (!/^[a-z][a-z0-9-]{0,62}$/u.test(id)) throw new Error("Invalid tool ID");
  const relative = `tools/${id}`;
  const recipeDir = join(project, relative);
  const recipe = await json<Recipe>(join(recipeDir, "recipe.json"));
  const metadata = declaration({ ...recipe, architecture: arch, os: "linux" });
  if (!Number.isSafeInteger(recipe.maxMiB) || recipe.maxMiB < 1)
    throw new Error("Set a size limit in MiB");
  const buildInputs = recipe.buildInputs ?? [];
  if (buildInputs.some((path) => !/^tools\/[a-z0-9_-]+(?:\/[a-zA-Z0-9_-]+)+$/u.test(path)))
    throw new Error("Additional build inputs must be relative tool source paths");
  const files = [
    "builder/common.ts",
    "builder/tool-pack-activation.ts",
    "package-lock.json",
    "builder/tool.ts",
    "builder/Alpine.Dockerfile",
    "builder/alpine.lock.json",
    "builder/copy-libs.sh",
    "builder/make-ext4.sh",
    "builder/mount-test.sh",
    relative,
    ...buildInputs,
  ];
  const inputs = await fingerprint(project, files);
  const destination = join(
    project,
    "dist",
    "tools",
    id,
    releaseVersion(metadata),
    arch,
  );
  if (await present(destination)) {
    const proof = await validateReceipt(destination);
    if (proof.inputs !== inputs)
      throw new Error(
        "Recipe changed since this artifact was verified. Move the old output aside before rebuilding.",
      );
    return destination;
  }
  const lock = await json<AlpineLock>(
    join(project, "builder/alpine.lock.json"),
  );
  const base = lock.images[arch];
  const dockerfile = join(project, "builder/Alpine.Dockerfile");

  await staged(destination, async (work, output) => {
    const stage = join(work, "stage");
    const archives = join(work, "input");
    const root = `/opt/hitchlet-tools/${id}`;
    const disk = join(output, "toolpack.ext4");
    await mkdir(stage);
    await mkdir(archives);
    phase("Verify inputs and prepare separate build and test images");
    for (const [name, source] of Object.entries(recipe.archives ?? {})) {
      if (!/^[a-z0-9][a-z0-9._-]*$/iu.test(name))
        throw new Error("Invalid archive name");
      await download(source, join(archives, name));
    }
    const build = recipe.build
      ? image(
          arch,
          join(recipeDir, "builder.Dockerfile"),
          undefined,
          recipe.build[arch],
        )
      : image(arch, dockerfile, "recipes", {
          ALPINE: base,
          PACKAGES: apk(recipe.buildPackages),
        });
    const test = image(arch, dockerfile, "recipes", {
      ALPINE: base,
      PACKAGES: apk(recipe.testPackages),
    });
    const filesystem = image(arch, dockerfile, "ext4", {
      ALPINE: base,
      E2FSPROGS_APK: lock.e2fsprogsApk,
    });
    const sandbox = [
      "--platform",
      `linux/${arch}`,
      "--network",
      "none",
      "--read-only",
      "--cap-drop",
      "ALL",
      "--security-opt",
      "no-new-privileges",
      "--tmpfs",
      "/tmp:rw,nosuid,nodev,mode=1777",
      "--env",
      "HOME=/tmp",
    ];
    const builder = [
      ...sandbox,
      "--user",
      `${process.getuid!()}:${process.getgid!()}`,
    ];
    const shell = (file: string) => ["--mount", bind(file, "/run-toolpack.sh")];
    phase("Assemble the minimal payload");
    exec("docker", [
      "run",
      "--rm",
      ...builder,
      "--env",
      `TOOL_ARCH=${arch}`,
      "--mount",
      bind(archives, "/input"),
      "--mount",
      bind(stage, "/stage", true),
      "--mount",
      bind(join(project, "builder"), "/builder"),
      ...shell(join(recipeDir, "build.sh")),
      build,
      "sh",
      "/run-toolpack.sh",
    ]);
    if (metadata.activation) await checkActivation(stage, metadata.activation);
    const smoke = [
      ...sandbox,
      "--user",
      "1000:1000",
      "--env",
      `TOOL_ROOT=${root}`,
      "--env",
      `TOOL_VERSION=${metadata.version}`,
      "--env",
      `TOOL_ARCH=${arch}`,
      ...shell(join(recipeDir, "test.sh")),
      test,
      "sh",
      "/run-toolpack.sh",
    ];
    phase("Test in a clean Alpine container");
    exec("docker", ["run", "--rm", "--mount", bind(stage, root), ...smoke]);
    phase("Build and shrink ext4");
    exec("docker", [
      "run",
      "--rm",
      ...builder,
      "--mount",
      bind(stage, "/stage"),
      "--mount",
      bind(output, "/output", true),
      ...shell(join(project, "builder/make-ext4.sh")),
      filesystem,
      "sh",
      "/run-toolpack.sh",
    ]);
    const packed = await layer(
      output,
      "toolpack.ext4",
      "application/vnd.hitchlet.disk.ext4",
    );
    if (packed.bytes > recipe.maxMiB * 1024 * 1024)
      throw new Error(`Tool exceeds its ${recipe.maxMiB} MiB budget`);
    phase("Remount the actual ext4 read-only and repeat the same test");
    remount(
      disk,
      root,
      smoke,
      await readFile(join(project, "builder/mount-test.sh")),
    );
    await writeJson(join(output, "manifest.json"), metadata);
    const proof: Receipt = {
      kind: "tool-pack",
      inputs,
      files: [await layer(output, "manifest.json", "application/json"), packed],
    };
    await writeJson(join(output, "build-receipt.json"), proof);
    if ((await fingerprint(project, files)) !== inputs)
      throw new Error("Build inputs changed during verification");
    console.log(
      `Verified ext4 size: ${(packed.bytes / 1024 ** 2).toFixed(2)} MiB`,
    );
  });
  return destination;
}
