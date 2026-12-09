#!/bin/sh
set -eu

mkdir -p /stage/bin /stage/libexec
cp /bin/bash /stage/libexec/bash
sh /builder/copy-libs.sh /stage/lib /stage/libexec/bash

cat > /stage/bin/bash <<'WRAPPER'
#!/bin/sh
set -eu
pack_dir=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
export LD_LIBRARY_PATH="$pack_dir/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
exec "$pack_dir/libexec/bash" "$@"
WRAPPER
chmod 0755 /stage/bin/bash
