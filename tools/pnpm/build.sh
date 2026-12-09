#!/bin/sh
set -eu

mkdir -p /stage/bin /stage/lib/pnpm
tar -xzf /input/pnpm.tgz -C /stage/lib/pnpm --strip-components=1

# Skip platform-specific executables and documentation from the universal npm archive.
reflink=/stage/lib/pnpm/dist/node_modules/@reflink
for optional in "$reflink"/reflink-darwin-* "$reflink"/reflink-win32-*; do
  if [ -d "$optional" ]; then rm -r "$optional"; fi
done
find /stage/lib/pnpm/dist/vendor -type f -name '*.exe' -delete
rm /stage/lib/pnpm/CHANGELOG.md
cat > /stage/bin/pnpm <<'WRAPPER'
#!/bin/sh
set -eu
pack_dir=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
exec node "$pack_dir/lib/pnpm/bin/pnpm.cjs" "$@"
WRAPPER
chmod 0755 /stage/bin/pnpm
