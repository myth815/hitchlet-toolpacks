#!/bin/sh
set -eu

test "$(id -u)" = 1000
cli="$TOOL_ROOT/bin/hitchlet"
test "$("$cli" version)" = "$TOOL_VERSION"
"$cli" --help | grep -q 'hitchlet <command>'
"$cli" tool --help | grep -q 'hitchlet tool <command>'
"$cli" help tool mount | grep -Fq 'hitchlet tool mount <tool[@version]>'
"$cli" help tool env | grep -Fq 'hitchlet tool env <tool[@version]> --json'
test "$("$cli" init -- /bin/sh -c 'printf "%s" "$1"' probe ready)" = ready
work=$(mktemp -d)
trap 'rm -r "$work"' EXIT
touch "$work/lock" "$work/entry"
printf 'ipc\n' > "$work/inherited"
status=0
"$cli" tool launch "$work/lock" "$work/entry" /bin/sh -- -ec '
  IFS= read -r marker <&3
  test "$marker" = ipc
  exit 23
' 3<"$work/inherited" || status=$?
test "$status" -eq 23
if touch "$TOOL_ROOT/.write-test" 2>/dev/null; then
  echo "Tool directory was writable" >&2
  exit 1
fi
