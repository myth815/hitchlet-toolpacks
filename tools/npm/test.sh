#!/bin/sh
set -eu

test "$(id -u)" = 1000
export PATH="$TOOL_ROOT/bin:$PATH"
test "$(npm --version)" = "$TOOL_VERSION"
test "$(npx --version)" = "$TOOL_VERSION"
node-gyp --version >/dev/null

work=$(mktemp -d)
export npm_config_cache="$work/cache"
mkdir -p "$work/package"
cd "$work/package"
printf '%s\n' '{"name":"tool-pack-smoke","version":"1.0.0","scripts":{"smoke":"node -e \"process.stdout.write(String(6*7))\""}}' > package.json
test "$(npm --offline --silent run smoke)" = 42
archive=$(npm --offline --silent pack --ignore-scripts --pack-destination "$work")
test "$archive" = tool-pack-smoke-1.0.0.tgz
test -s "$work/$archive"

mkdir "$work/consumer"
cd "$work/consumer"
npm --offline --silent install --ignore-scripts --no-audit --no-fund "$work/$archive"
test -f node_modules/tool-pack-smoke/package.json
