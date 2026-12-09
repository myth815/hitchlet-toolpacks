# Hitchlet Toolpacks

One repository for two ways to create OCI artifacts. Tool recipes build compact read-only disks. VM recipes verify complete native exports by booting a fresh copy. Both paths produce a receipt describing the exact files checked before publication.

## Tool packs

Requires Node 24 and a local Docker daemon. On macOS use Colima, with `COLIMA_PROFILE` set if using a named profile. On Linux the mount test needs root or non-interactive sudo on the Docker host. The test process in the container runs unprivileged with its root and tool directories read-only.

```sh
npm test
node build.ts tool pnpm arm64
node build.ts tool python arm64
node build.ts tool chromium arm64
node build.ts tool code-server arm64
```

Each recipe supplies archives with SHA-512 integrity, its Alpine build and test dependencies, a payload script and a smoke test. The builder runs the same test on the staged tree and then on the actual ext4 mounted read-only. The ext4 has no journal and is resized after construction. The size budget applies to the final disk, including filesystem metadata. Runtime files stay separate from compilers, package caches and build dependencies.

| Tool        | Included                                                                  | Consumer requirements             |
| ----------- | ------------------------------------------------------------------------- | --------------------------------- | ---------- |
| pnpm        | pnpm CLI and Linux payload                                                | Alpine and Node 24 on PATH        |
| Python      | Interpreter, zipped standard library, native modules and shared libraries | Alpine                            |
| Chromium    | Headless browser, Playwright and one CJK font weight                      | Alpine and Node 24 for Playwright | 436.97 MiB |
| code-server | IDE and private Node 22, plus required shared libraries                   | Alpine                            |

The Chromium smoke runs without the browser's setuid sandbox inside a container with no network, no extra capabilities and an unprivileged UID. Consumers select the browser sandbox policy for their environment. Writable configuration, caches and project files are outside the mount. code-server passes its private Node directly to the IDE and leaves the caller's Node on PATH.

The measured sizes are from native ARM64 builds that passed both smoke runs. The recipes also accept `amd64`. Verify a release on its target architecture.

## VM templates

Supply a **stopped, self-contained export**, a recipe and a trusted guest-probe script. The builder stages a complete copy, imports or clones another copy for testing, boots it, runs the probe and removes the instance. The receipt covers the preserved copy. The guest probe should authenticate to the guest or use the native guest agent and check a real workload.

```sh
node build.ts vm vm-templates/tart/ubuntu-arm64.json /path/to/stopped-tart-vm vm-templates/tart/probe-ubuntu.sh
```

Tart accepts `config.json`, `disk.img` and `nvram.bin` and requires an Apple Silicon host with Tart. The probe receives the guest IP and the owned instance name. On a Windows Hyper-V host, use the Hyper-V recipe and a PowerShell probe that receives the imported VM GUID. Set the Hyper-V recipe's `config` to the export's actual VMCX path. Hyper-V rejects snapshot/differencing disks and checks the copied VM's disks before starting.

The OCI VM template preserves the export's relative files under `bundle/` alongside its declaration and format metadata. Format metadata describes the native provider and entry configuration. The working guest, temporary credentials and VM state used during testing are outside the published files.

## Publish

```sh
REGISTRY_USER=publisher REGISTRY_PASSWORD_FILE=/path/to/token \
  node build.ts publish dist/tools/pnpm/11.25.0/arm64 https://registry.example.com hitchlet-tools/pnpm
```

Publication verifies the output against the receipt, detects an existing tag with different content and reads back the final manifest by digest. GitHub Actions can invoke these commands on a suitable runner. The Git repository holds recipes and builders. Release files go to the supplied OCI Registry.

## Initial validation

All four ARM64 packs passed clean-container execution and a second run from their finished read-only ext4. Chromium also reported Noto Sans CJK as the font rendering a Chinese sample. The four tool releases were listed by Hitchlet from a local Registry. The AMD64 pnpm check failed in local QEMU during Node/libuv execution, before a disk could be released.

The Tart path booted a separate Ubuntu ARM64 copy, verified guest work and SSH reachability, and removed the verification instance. The Hyper-V path passed export-structure and PowerShell syntax checks. Native Hyper-V import and boot await a Windows host. Multi-file VM publication was verified with a transport fixture against a disposable Registry.
