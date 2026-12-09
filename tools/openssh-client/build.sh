#!/bin/sh
set -eu

mkdir -p /stage/bin /stage/libexec
for tool in ssh scp sftp ssh-keygen ssh-agent ssh-add ssh-keyscan; do
  cp -L "/usr/bin/$tool" "/stage/libexec/$tool"
  ln -s ../libexec/run-client "/stage/bin/$tool"
done
sh /builder/copy-libs.sh /stage/lib /stage/libexec/*

cat > /stage/libexec/run-client <<'WRAPPER'
#!/bin/sh
set -eu
pack_dir=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
tool=${0##*/}
export LD_LIBRARY_PATH="$pack_dir/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
case "$tool" in
  scp|sftp) set -- -S "$pack_dir/bin/ssh" "$@" ;;
esac
exec "$pack_dir/libexec/$tool" "$@"
WRAPPER
chmod 0755 /stage/libexec/run-client
