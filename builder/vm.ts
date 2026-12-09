import { constants } from "node:fs";
import { createHash } from "node:crypto";
import { copyFile, lstat, mkdir, readdir, realpath } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import {
  declaration,
  digest,
  exec,
  json,
  layer,
  phase,
  project,
  safePath,
  staged,
  writeJson,
  type Declaration,
  type Layer,
} from "./common.ts";

export type Provider = "tart" | "hyperv";
export type VmRecipe = Declaration & {
  provider: Provider;
  guest: string;
  config: string;
};

export async function templateFiles(
  source: string,
  recipe: VmRecipe,
): Promise<string[]> {
  if (!(await lstat(source)).isDirectory())
    throw new Error("Expected a complete stopped VM export directory");
  if (recipe.provider === "tart") {
    const files = ["config.json", "disk.img", "nvram.bin"];
    if (recipe.architecture !== "arm64" || recipe.config !== "config.json") {
      throw new Error("Tart templates must be arm64 and use config.json");
    }
    for (const file of files) {
      if (!(await lstat(join(source, file))).isFile())
        throw new Error(`Expected a regular file: ${file}`);
    }
    return files;
  }
  if (
    recipe.provider !== "hyperv" ||
    recipe.architecture !== "amd64" ||
    !safePath(recipe.config) ||
    !/^Virtual Machines\/[^/]+\.vmcx$/iu.test(recipe.config)
  ) {
    throw new Error(
      "Hyper-V needs an amd64 export with a Virtual Machines/*.vmcx configuration",
    );
  }
  const files: string[] = [];
  async function visit(path: string): Promise<void> {
    for (const entry of await readdir(join(source, path), {
      withFileTypes: true,
    })) {
      const next = path ? `${path}/${entry.name}` : entry.name;
      if (!safePath(next) || /^Snapshots(?:\/|$)|\.avhdx?$/iu.test(next)) {
        throw new Error(
          `Saved state, checkpoints and unsafe paths are unsupported: ${next}`,
        );
      }
      if (entry.isDirectory()) await visit(next);
      else if (entry.isFile()) files.push(next);
      else throw new Error(`Non-regular export file: ${next}`);
    }
  }
  await visit("");
  if (
    !files.includes(recipe.config) ||
    !files.some((file) => /\.vhdx$/iu.test(file))
  ) {
    throw new Error(
      "Hyper-V export is missing its declared configuration or VHDX",
    );
  }
  return files.sort();
}

export function verifyHost(
  provider: Provider,
  arch: Declaration["architecture"],
  platform: NodeJS.Platform = process.platform,
  hostArch: string = process.arch,
): void {
  const expectedPlatform = provider === "tart" ? "darwin" : "win32";
  const host = hostArch === "x64" ? "amd64" : hostArch;
  if (platform !== expectedPlatform || host !== arch) {
    throw new Error(
      `Verification requires a native ${provider} host (${arch})`,
    );
  }
}

export async function buildVm(
  recipeFile: string,
  sourceArg: string,
  guestProbe: string,
): Promise<string> {
  const recipe = await json<VmRecipe>(recipeFile);
  const metadata = declaration(recipe);
  if (
    typeof recipe.guest !== "string" ||
    !/^[a-z][a-z0-9-]{0,47}$/u.test(recipe.guest)
  )
    throw new Error("Set a guest OS identifier");
  if (recipe.provider !== "tart" && recipe.provider !== "hyperv")
    throw new Error("Select the Tart or Hyper-V adapter");
  verifyHost(recipe.provider, recipe.architecture);
  const source = await realpath(sourceArg);
  const probe = resolve(guestProbe);
  const files = await templateFiles(source, recipe);
  const destination = join(
    project,
    "dist",
    "vms",
    `${recipe.provider}-${recipe.guest}`,
    recipe.version,
    recipe.architecture,
  );

  await staged(destination, async (work, output) => {
    const candidate = join(work, "candidate");
    const nativeConfig = recipe.config;
    const layers: Layer[] = [];
    phase("Freeze the complete export and create a separate verification copy");
    for (const file of files) {
      const artifact = `bundle/${file}`;
      const outputFile = join(output, artifact);
      const verificationFile = join(candidate, file);
      await mkdir(dirname(outputFile), { recursive: true });
      await mkdir(dirname(verificationFile), { recursive: true });
      await copyFile(
        join(source, file),
        outputFile,
        constants.COPYFILE_FICLONE,
      );
      const sealed = await layer(output, artifact, "application/octet-stream");
      if (sealed.digest !== (await digest(join(source, file))))
        throw new Error(`Source changed while freezing: ${file}`);
      layers.push(sealed);
      await copyFile(outputFile, verificationFile, constants.COPYFILE_FICLONE);
    }
    phase(
      "Boot a fresh instance of the frozen export, run the guest probe and clean up",
    );
    if (recipe.provider === "tart") {
      exec(
        "sh",
        [join(project, "vm-templates/tart/verify.sh"), candidate, probe, work],
        { timeout: 660_000 },
      );
    } else {
      exec(
        "powershell",
        [
          "-NoProfile",
          "-File",
          join(project, "vm-templates/hyperv/verify.ps1"),
          candidate,
          nativeConfig,
          probe,
          work,
        ],
        { timeout: 660_000 },
      );
    }
    await writeJson(join(output, "manifest.json"), metadata);
    await writeJson(join(output, "template.json"), {
      formatVersion: 1,
      provider: recipe.provider,
      guest: recipe.guest,
      architecture: recipe.architecture,
      configureFrom: `bundle/${nativeConfig}`,
    });
    const inputs =
      "sha256:" +
      createHash("sha256")
        .update(await digest(recipeFile))
        .update(await digest(probe))
        .digest("hex");
    await writeJson(join(output, "build-receipt.json"), {
      kind: "vm-template",
      inputs,
      files: [
        await layer(output, "manifest.json", "application/json"),
        await layer(output, "template.json", "application/json"),
        ...layers,
      ],
    });
  });
  return destination;
}
