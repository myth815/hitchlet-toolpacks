#!/bin/sh
set -eu

test "$(id -u)" = 1000
cli="$TOOL_ROOT/bin/hitchlet"
test "$("$cli" version)" = "$TOOL_VERSION"
"$cli" --help | grep -q 'hitchlet <command>'
"$cli" tool --help | grep -q 'hitchlet tool <command>'
"$cli" help tool mount | grep -Fq 'hitchlet tool mount <tool[@version]>'
test "$("$cli" init -- /bin/sh -c 'printf "%s" "$1"' probe ready)" = ready
if touch "$TOOL_ROOT/.write-test" 2>/dev/null; then
  echo "Tool directory was writable" >&2
  exit 1
fi
