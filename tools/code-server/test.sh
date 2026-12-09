#!/bin/sh
set -eu
test "$(id -u)" = 1000
cd /tmp
"$TOOL_ROOT/bin/code-server" --version > version
grep -F "$TOOL_VERSION" version
mkdir workspace
"$TOOL_ROOT/bin/code-server" --auth none --bind-addr 127.0.0.1:18080 \
  --user-data-dir /tmp/ide-data --extensions-dir /tmp/extensions /tmp/workspace > ide.log 2>&1 &
server=$!
trap 'kill "$server" 2>/dev/null || :; wait "$server" 2>/dev/null || :' EXIT
i=0
until wget -q -O health http://127.0.0.1:18080/healthz 2>/dev/null; do
  i=$((i + 1))
  if [ "$i" -ge 30 ] || ! kill -0 "$server" 2>/dev/null; then cat ide.log; exit 1; fi
  sleep 1
done
grep -Eq '"status"[[:space:]]*:[[:space:]]*"(alive|expired)"' health
wget -q -O editor http://127.0.0.1:18080/?folder=/tmp/workspace
grep -Eq 'workbench|code-server' editor
if touch "$TOOL_ROOT/.write-check" 2>/dev/null; then exit 1; fi
echo "code-server health reached from a read-only pack"
