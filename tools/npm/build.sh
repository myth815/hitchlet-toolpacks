#!/bin/sh
set -eu

mkdir -p /stage/bin /stage/lib/node_modules/npm
npm_dir=/stage/lib/node_modules/npm
tar -xzf /input/npm.tgz -C "$npm_dir" --strip-components=1
rm -rf "$npm_dir/docs" "$npm_dir/man"
find "$npm_dir" -type f \( -name '*.cmd' -o -name '*.ps1' -o -name '*.map' \) -delete
ln -s ../lib/node_modules/npm/bin/npm-cli.js /stage/bin/npm
ln -s ../lib/node_modules/npm/bin/npx-cli.js /stage/bin/npx
ln -s ../lib/node_modules/npm/node_modules/node-gyp/bin/node-gyp.js /stage/bin/node-gyp
