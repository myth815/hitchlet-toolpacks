#!/bin/sh
set -eu
test "$(id -u)" = 1000
"$TOOL_ROOT/bin/python3" - "$TOOL_VERSION" <<'PY'
import bz2, ctypes, lzma, sqlite3, ssl, sys, venv
assert sys.version.split()[0] == sys.argv[1]
assert sqlite3.connect(":memory:").execute("select 42").fetchone() == (42,)
assert bz2.decompress(bz2.compress(b"pack")) == b"pack"
assert lzma.decompress(lzma.compress(b"pack")) == b"pack"
assert ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
assert ctypes.CDLL(None)
print("Python stdlib, SQLite, OpenSSL and native extensions work")
PY
if touch "$TOOL_ROOT/.write-check" 2>/dev/null; then exit 1; fi
