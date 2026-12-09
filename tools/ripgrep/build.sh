#!/bin/sh
set -eu

mkdir -p /stage/bin /stage/libexec
cp /usr/bin/rg /stage/libexec/rg
sh /builder/copy-libs.sh /stage/lib /stage/libexec/rg

cat > /stage/bin/rg <<'WRAPPER'
#!/bin/sh
set -eu
pack_dir=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
export LD_LIBRARY_PATH="$pack_dir/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
exec "$pack_dir/libexec/rg" "$@"
WRAPPER
chmod 0755 /stage/bin/rg
