# Hitchlet Toolpacks

One repository for two ways to create OCI artifacts. Tool recipes build compact read-only disks. VM recipes verify complete native exports by booting a fresh copy. Both paths produce a receipt describing the exact files checked before publication.

## Tool packs

Requires Node 24 and a local Docker daemon. On macOS use Colima, with `COLIMA_PROFILE` set if using a named profile. On Linux the mount test needs root or non-interactive sudo on the Docker host. The test process in the container runs unprivileged with its root and tool directories read-only.

```sh
npm ci
npm test
node build.ts tool node arm64
node build.ts tool npm arm64
node build.ts tool ripgrep amd64
node build.ts tool hitchlet arm64
```

Each recipe declares its payload, test, size limit and inputs. External archives use SHA-512 integrity. The builder runs the same test on the staged tree and then on the actual ext4 mounted read-only. The ext4 has no journal and is resized after construction. The size budget applies to the final disk, including filesystem metadata. Runtime files stay separate from compilers, package caches and build dependencies.

| Tool           | Included                                                                  | Consumer requirements                                      | ARM64 disk | x86-64 disk |
| -------------- | ------------------------------------------------------------------------- | ---------------------------------------------------------- | ---------- | ----------- |
| Hitchlet CLI   | Native workload bootstrap and tool commands                               | A lease-scoped Hitchlet Runtime socket for tool operations | 6.11 MiB   | 6.68 MiB    |
| Bash           | Bash shell and runtime libraries                                          | Alpine                                                     | 1.59 MiB   | 1.49 MiB    |
| ripgrep        | `rg` and the PCRE2 search engine                                          | Alpine                                                     | 3.92 MiB   | 4.16 MiB    |
| OpenSSH client | `ssh`, `scp`, `sftp`, key utilities and the agent                         | Alpine with a named user for the calling UID               | 7.38 MiB   | 7.80 MiB    |
| npm            | `npm`, `npx` and `node-gyp` CLI files                                     | Alpine and Node 24 on PATH                                 | 14.27 MiB  | 14.27 MiB   |
| Git            | Git, templates and HTTP(S) transport helpers                              | Alpine, plus an SSH client on PATH for SSH remotes         | 16.59 MiB  | 17.08 MiB   |
| pnpm           | pnpm CLI and Linux payload                                                | Alpine and Node 24 on PATH                                 | 18.96 MiB  | 18.96 MiB   |
| Python         | Interpreter, zipped standard library, native modules and shared libraries | Alpine                                                     | 22.75 MiB  | 23.30 MiB   |
| Node.js        | Node 24, its runtime libraries and English ICU data                       | Alpine                                                     | 66.54 MiB  | 70.57 MiB   |
| code-server    | IDE, private Node 22 and shared libraries                                 | Alpine                                                     | 278.31 MiB | 281.45 MiB  |
| Chromium       | Headless browser, Playwright and one CJK font weight                      | Alpine and Node 24 for Playwright                          | 436.97 MiB | 483.73 MiB  |

Mount a pack read-only and add its `bin` directory to PATH. npm and pnpm can use an installed Node 24 or the separately mounted Node pack. Compiling npm native addons also needs Python and a compiler toolchain.

Runtime injects `bin/hitchlet` before the workload starts. The CLI opens the allocation socket at `/run/hitchlet/control.sock` by default. `hitchlet help tool mount` resolves help through the same command tree used by `hitchlet tool mount python@3.14.11`. To extend the CLI, register a new command or nested group in the tree. The dispatcher and tool transport remain independent.

The TurboCli Worker currently starts Node and sets up its Git remote through `/usr/bin/git` during bootstrap. It uses `/bin/bash` for the workspace login shell. Preserve those paths and provide system CA certificates and the appropriate startup helpers when assembling a Worker base. The Alpine entrypoint uses `tini` and `su-exec`. The Debian entrypoint uses `setpriv` from util-linux.

The Chromium smoke runs without the browser's setuid sandbox inside a container with no network, no extra capabilities and an unprivileged UID. Consumers select the browser sandbox policy for their environment. Writable configuration, caches and project files are outside the mount. code-server passes its private Node directly to the IDE and leaves the caller's Node on PATH.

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

Publication verifies that the receipt covers the entire ext4 or native VM bundle. It detects an existing tag with different content and reads back the final manifest by digest. The printed URL identifies the OCI manifest. A Hitchlet Runtime configured to mount a local disk uses the SHA-256 of the `toolpack.ext4` layer. GitHub Actions can invoke these commands on a suitable runner. The Git repository holds recipes and builders. Release files go to the supplied OCI Registry.

Tool recipes can declare `activation`. The builder checks the declared targets against the staged tool and includes the declaration in the verified `manifest.json` layer. Schema version 1 defines `defaultCommand`, a `commands` map with `path` and `probe` for each alias, and an optional `environment` map of variable names to package-relative paths. Use `.` for the tool root. Hitchlet uses the pinned OCI manifest and disk digests for the lease. The [Python recipe](tools/python/recipe.json) exposes `python`, `python3`, and `PYTHONHOME`.

Set `revision` when packaging changes independently of the upstream version. Python revision 1 produces `dist/tools/python/3.14.11-r1` and tags such as `3.14.11-r1-linux-arm64`, while consumers use `python@3.14.11`. The activation validator is generated from the Hitchlet contracts using `node scripts/export-tool-pack-activation.mjs /path/to/hitchlet-toolpacks/builder/tool-pack-activation.ts` in the Hitchlet checkout.

The `profile` pack samples the current Linux workload. Publish `system-profile` separately for the Hitchlet Runtime to sample the registered Linux host or its `dockerd` process through the Engine's local socket.

## Validation

All eleven packs passed clean-container execution and a second run from their finished read-only ext4 on both ARM64 and x86-64. The x86-64 checks used emulation. pnpm and Chromium passed using Rosetta in a separate Colima profile. On both architectures, npm packed and installed a fixture with network access disabled using a separately mounted Node disk, and Chromium rendered a Chinese sample with Noto Sans CJK.

The Tart path booted a separate Ubuntu ARM64 copy, verified guest work and SSH reachability, and removed the verification instance. The Hyper-V path passed export-structure and PowerShell syntax checks. Native Hyper-V import and boot await a Windows host. Multi-file VM publication was verified with a transport fixture against a disposable Registry.
