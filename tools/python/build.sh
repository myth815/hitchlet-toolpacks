#!/bin/sh
set -eu
mkdir -p /stage/bin /stage/libexec /stage/lib
cp -L /usr/bin/python3 /stage/libexec/python3
mkdir -p /stage/lib/python3.14/lib-dynload
cp /usr/lib/python3.14/lib-dynload/*.so /stage/lib/python3.14/lib-dynload/
python3 - <<'PYTHON'
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile
source = Path("/usr/lib/python3.14")
with ZipFile("/stage/lib/python314.zip", "w", ZIP_DEFLATED, compresslevel=9) as output:
    for path in sorted(source.rglob("*")):
        if path.is_file() and not path.is_symlink():
            name = path.relative_to(source)
            if "lib-dynload" not in name.parts and "__pycache__" not in name.parts and path.suffix != ".pyc":
                output.write(path, name.as_posix())
PYTHON
find /stage/lib/python3.14 -type f -name '*.so' -exec sh /builder/copy-libs.sh /stage/lib {} +
sh /builder/copy-libs.sh /stage/lib /stage/libexec/python3
cat > /stage/bin/python3 <<'WRAPPER'
#!/bin/sh
set -eu
root=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
export LD_LIBRARY_PATH="$root/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
export PYTHONHOME="$root" PYTHONDONTWRITEBYTECODE=1
exec "$root/libexec/python3" "$@"
WRAPPER
chmod 0755 /stage/bin/python3
ln -s python3 /stage/bin/python
