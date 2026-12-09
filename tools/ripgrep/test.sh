#!/bin/sh
set -eu

test "$(id -u)" = 1000
export PATH="$TOOL_ROOT/bin:$PATH"
test "$(rg --version | head -n 1 | cut -d ' ' -f 2)" = "$TOOL_VERSION"
work=$(mktemp -d)
cd "$work"
printf '%s\n' 'answer=42' > result.txt
printf '%s\n' 'answer=0' > ignored.txt
printf '%s\n' 'ignored.txt' > .ignore
test "$(rg --pcre2 --no-filename --only-matching 'answer=\K[0-9]+' .)" = 42
test "$(rg --files)" = result.txt
