import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  layer,
  staged,
  validateReceipt,
  type Receipt,
  writeJson,
} from "../builder/common.ts";
import { templateFiles, verifyHost, type VmRecipe } from "../builder/vm.ts";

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

const tart: VmRecipe = {
  provider: "tart",
  guest: "ubuntu",
  config: "config.json",
  name: "Ubuntu",
  version: "1",
  architecture: "arm64",
};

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
