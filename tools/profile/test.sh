#!/bin/sh
set -eu
test "$(id -u)" = 1000
test "$("$TOOL_ROOT/bin/hitchlet-profile" --version)" = "$TOOL_VERSION"
if "$TOOL_ROOT/bin/hitchlet-profile" --host-once >/tmp/lease-host-profile 2>/dev/null; then
  echo "The workload tool accepted a host command" >&2
  exit 1
fi
test ! -s /tmp/lease-host-profile
if "$TOOL_ROOT/bin/hitchlet-profile" --dockerd-once /run/docker.sock >/tmp/lease-engine-profile 2>/dev/null; then
  echo "The workload tool accepted an Engine command" >&2
  exit 1
fi
test ! -s /tmp/lease-engine-profile
if touch "$TOOL_ROOT/.write-test" 2>/dev/null; then
  echo "Tool directory was writable" >&2
  exit 1
fi
