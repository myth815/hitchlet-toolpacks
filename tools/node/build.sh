#!/bin/sh
set -eu

mkdir -p /stage/bin /stage/libexec /stage/share/icu
cp /usr/bin/node /stage/libexec/node
cp /usr/share/icu/*/icudt*.dat /stage/share/icu/
sh /builder/copy-libs.sh /stage/lib /stage/libexec/node

cat > /stage/bin/node <<'WRAPPER'
#!/bin/sh
set -eu
pack_dir=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
export LD_LIBRARY_PATH="$pack_dir/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
export NODE_ICU_DATA="${NODE_ICU_DATA:-$pack_dir/share/icu}"
exec "$pack_dir/libexec/node" "$@"
WRAPPER
chmod 0755 /stage/bin/node
