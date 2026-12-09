#!/bin/sh
# Copy only ELF dependencies, following their SONAMEs. Alpine supplies musl.
set -eu
destination=$1
shift
mkdir -p "$destination"

copy_for() {
  local libraries soname folder
  libraries=$(scanelf -n -q -F '%n' "$1" | awk '{print $1}')
  for soname in $(printf '%s' "$libraries" | tr ',\n' '  '); do
    case "$soname" in
      libc.musl-*|ld-musl-*) continue ;;
      *[!a-zA-Z0-9_.+-]*) echo "Unexpected ELF dependency: $soname" >&2; exit 1 ;;
    esac
    [ -f "$destination/$soname" ] && continue
    for folder in ${EXTRA_LIBRARY_DIRS:-} /lib /usr/lib /usr/local/lib; do
      if [ -f "$folder/$soname" ]; then
        cp -L "$folder/$soname" "$destination/$soname"
        copy_for "$folder/$soname"
        break
      fi
    done
    [ -f "$destination/$soname" ] || { echo "Unresolved ELF dependency: $soname" >&2; exit 1; }
  done
}
for elf do copy_for "$elf"; done
