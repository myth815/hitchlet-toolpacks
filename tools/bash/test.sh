#!/bin/sh
set -eu

test "$(id -u)" = 1000
export PATH="$TOOL_ROOT/bin:$PATH"
actual=$(bash --noprofile --norc -c 'printf "%s.%s.%s" "${BASH_VERSINFO[@]:0:3}"')
test "$actual" = "$TOOL_VERSION"
test "$(bash --noprofile --norc -c 'values=(6 7); printf "%s" "$((values[0]*values[1]))"')" = 42
