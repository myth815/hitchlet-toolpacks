#!/bin/sh
set -eu
test "$(id -u)" = 1000
test "$("$TOOL_ROOT/bin/hitchlet-profile" --version)" = "$TOOL_VERSION"
if touch "$TOOL_ROOT/.write-test" 2>/dev/null; then
  echo "Tool directory was writable" >&2
  exit 1
fi
