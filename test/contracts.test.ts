import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  declaration,
  layer,
  releaseVersion,
  staged,
  validateReceipt,
  type Receipt,
  writeJson,
} from "../builder/common.ts";
import { publish } from "../builder/release.ts";
import { templateFiles, verifyHost, type VmRecipe } from "../builder/vm.ts";

test("artifact revision keeps the upstream tool version and produces a new tag version", () => {
  const metadata = declaration({ name: "Python", version: "3.14.11", revision: 1, architecture: "arm64" });
  assert.equal(metadata.version, "3.14.11");
  assert.equal(releaseVersion(metadata), "3.14.11-r1");
});

test("rejects activation declarations outside the shared contract", () => {
  const command = { path: "bin/python3", probe: ["--version"] };
  const commands = Object.fromEntries(Array.from({length: 33}, (_, i) => [`python${i}`, command]));
  assert.throws(() => declaration({
    name: "Python",
    version: "3.14.11",
    architecture: "arm64",
    activation: { schemaVersion: 1, defaultCommand: "python0", commands },
  }), /commands/u);
});

async function fixture(
  fn: (directory: string) => Promise<void>,
): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "hitchlet-toolpacks-test-"));
  try {
    await fn(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test("failed verification never yields a publishable directory", () =>
  fixture(async (root) => {
    const out = join(root, "finished");
    await assert.rejects(
      staged(out, async (_work, output) => {
        await writeFile(join(output, "disk.img"), "fixture");
        throw new Error("verification failed");
      }),
      /verification failed/u,
    );
    await assert.rejects(validateReceipt(out), { code: "ENOENT" });
  }));

test("publishing rejects changed disk bytes even if the size is unchanged", () =>
  fixture(async (root) => {
    await writeFile(join(root, "manifest.json"), "{}");
    const disk = join(root, "disk.img");
    await writeFile(disk, "old");
    const proof: Receipt = {
      kind: "vm-template",
      inputs: "fixture",
      files: [
        await layer(root, "manifest.json", "application/json"),
        await layer(root, "disk.img", "application/octet-stream"),
      ],
    };
    await writeJson(join(root, "build-receipt.json"), proof);
    await verifyReceipt();
    await writeFile(disk, "new");
    await assert.rejects(verifyReceipt(), /Tested bytes changed/u);
    async function verifyReceipt(): Promise<Receipt> {
      return validateReceipt(root);
    }
  }));

test("publishing a tool pack requires a verified ext4 layer", () =>
  fixture(async (root) => {
    await writeJson(join(root, "manifest.json"), {
      name: "Tool",
      version: "1",
      architecture: "arm64",
    });
    await writeFile(join(root, "toolpack.ext4"), "disk");
    await writeJson(join(root, "build-receipt.json"), {
      kind: "tool-pack",
      inputs: "fixture",
      files: [await layer(root, "manifest.json", "application/json")],
    });
    await assert.rejects(
      publish(root, "http://127.0.0.1:1", "review/tool"),
      /receipt does not cover the complete artifact/u,
    );
  }));

const tart: VmRecipe = {
  provider: "tart",
  guest: "ubuntu",
  config: "config.json",
  name: "Ubuntu",
  version: "1",
  architecture: "arm64",
};

test("publishing a VM requires a receipt covering the complete native bundle", () =>
  fixture(async (root) => {
    await writeJson(join(root, "manifest.json"), {
      name: tart.name,
      version: tart.version,
      architecture: tart.architecture,
    });
    await writeJson(join(root, "template.json"), {
      formatVersion: 1,
      provider: tart.provider,
      guest: tart.guest,
      architecture: tart.architecture,
      configureFrom: "bundle/config.json",
    });
    await mkdir(join(root, "bundle"));
    for (const name of ["config.json", "disk.img", "nvram.bin"]) {
      await writeFile(join(root, "bundle", name), name);
    }
    await writeJson(join(root, "build-receipt.json"), {
      kind: "vm-template",
      inputs: "fixture",
      files: [
        await layer(root, "manifest.json", "application/json"),
        await layer(root, "template.json", "application/json"),
        await layer(root, "bundle/config.json", "application/octet-stream"),
        await layer(root, "bundle/disk.img", "application/octet-stream"),
      ],
    });
    await assert.rejects(
      publish(root, "http://127.0.0.1:1", "review/vm"),
      /receipt does not cover the complete artifact/u,
    );
  }));

test("Tart requires the complete bundle and rejects a symlink to a host file", () =>
  fixture(async (root) => {
    await writeFile(join(root, "config.json"), "{}");
    await writeFile(join(root, "disk.img"), "disk");
    await assert.rejects(templateFiles(root, tart), { code: "ENOENT" });
    await symlink("disk.img", join(root, "nvram.bin"));
    await assert.rejects(templateFiles(root, tart), /regular file/u);
  }));

test("Hyper-V preserves native paths and rejects differencing disks", () =>
  fixture(async (root) => {
    const recipe: VmRecipe = {
      provider: "hyperv",
      guest: "windows",
      config: "Virtual Machines/VM.vmcx",
      name: "Windows",
      version: "1",
      architecture: "amd64",
    };
    await mkdir(join(root, "Virtual Machines"));
    await mkdir(join(root, "Virtual Hard Disks"));
    await writeFile(join(root, recipe.config), "conf");
    await writeFile(join(root, "Virtual Hard Disks/disk.vhdx"), "disk");
    assert.deepEqual(await templateFiles(root, recipe), [
      "Virtual Hard Disks/disk.vhdx",
      recipe.config,
    ]);
    await writeFile(join(root, "Virtual Hard Disks/delta.avhdx"), "snapshot");
    await assert.rejects(templateFiles(root, recipe), /checkpoints/u);
  }));

test("maps Node x64 to the Hyper-V amd64 target", () => {
  assert.doesNotThrow(() => verifyHost("hyperv", "amd64", "win32", "x64"));
  assert.doesNotThrow(() => verifyHost("tart", "arm64", "darwin", "arm64"));
  assert.throws(
    () => verifyHost("hyperv", "amd64", "darwin", "x64"),
    /native hyperv/u,
  );
});
