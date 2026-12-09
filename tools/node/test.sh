#!/bin/sh
set -eu

test "$(id -u)" = 1000
export PATH="$TOOL_ROOT/bin:$PATH"
test "$(node --version)" = "v$TOOL_VERSION"
node --input-type=module - <<'JS'
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';
import { getCACertificates } from 'node:tls';
import { spawnSync } from 'node:child_process';

assert.equal(createHash('sha256').update('read-only').digest().length, 32);
assert.equal(gunzipSync(gzipSync('42')).toString(), '42');
assert.equal(new Intl.NumberFormat('en-US').format(1000), '1,000');
assert(getCACertificates('default').length > 0);
assert.equal(spawnSync(process.execPath, ['-p', '6 * 7'], {encoding: 'utf8'}).stdout.trim(), '42');
JS
