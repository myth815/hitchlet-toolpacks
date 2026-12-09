#!/bin/sh
set -eu

test "$(id -u)" = 1000
test "$(node --version)" = v24.22.3
export PATH="$TOOL_ROOT/bin:$PATH"
test "$(pnpm --version)" = "$TOOL_VERSION"

work="$(mktemp -d)"
cd "$work"
printf '%s\n' '{"name":"tool-pack-smoke","version":"0.0.0","private":true,"scripts":{"smoke":"node -e \"process.stdout.write(String(6*7))\""}}' > package.json
test "$(pnpm --silent run smoke)" = 42

if touch "$TOOL_ROOT/.write-test" 2>/dev/null; then
  echo "Tool directory was writable" >&2
  exit 1
fi
printf 'pnpm %s ran a project script as uid 1000 from a read-only tool directory\n' "$TOOL_VERSION"
