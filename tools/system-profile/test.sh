#!/bin/sh
set -eu
test "$(id -u)" = 1000
test "$("$TOOL_ROOT/bin/hitchlet-system-profile" --version)" = "$TOOL_VERSION"
if "$TOOL_ROOT/bin/hitchlet-system-profile" --host-once >/tmp/unbound-profile 2>/dev/null; then
  echo "The system tool accepted a host command without an Engine socket" >&2
  exit 1
fi
test ! -s /tmp/unbound-profile
