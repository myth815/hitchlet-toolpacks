#!/bin/sh
set -eu
mkdir -p /stage/bin /stage/lib /stage/libexec
cp /usr/local/bin/node /stage/libexec/node
cp -R -P /opt/ide/node_modules /stage/lib/
# Upstream bundles both libc variants; only musl binaries are used on Alpine.
find /stage/lib/node_modules -type d \( -name 'watcher-linux-*-glibc' -o -name 'resolver-binding-linux-*-gnu' \) \
  -prune -exec rm -r {} +
find /stage/lib/node_modules -type f -name '*.map' -delete
find /stage/lib/node_modules -type f -name '*.node' -exec sh /builder/copy-libs.sh /stage/lib {} +
sh /builder/copy-libs.sh /stage/lib /stage/libexec/node
cat > /stage/bin/code-server <<'WRAPPER'
#!/bin/sh
set -eu
root=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
export LD_LIBRARY_PATH="$root/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
exec "$root/libexec/node" "$root/lib/node_modules/code-server/out/node/entry.js" "$@"
WRAPPER
chmod 0755 /stage/bin/code-server
