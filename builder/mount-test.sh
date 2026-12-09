#!/bin/sh
set -eu

expected_daemon=$1
disk=$2
tool_root=$3
shift 3
test "$(docker info --format '{{.ID}}')" = "$expected_daemon" || {
  echo "Mount test and build refer to different Docker daemons" >&2
  exit 1
}
work="$(mktemp -d)"
root="$work/pack"
mkdir "$root"
chmod 0755 "$work" "$root"

privileged() {
  if [ "$(id -u)" = 0 ]; then
    "$@"
  else
    sudo -n "$@"
  fi
}

cleanup() {
  if mountpoint -q "$root"; then
    privileged umount "$root" || return 1
  fi
  if [ -f "$work/toolpack.ext4" ]; then
    rm "$work/toolpack.ext4"
  fi
  rmdir "$root" "$work"
}
trap 'status=$?; cleanup || exit 1; exit "$status"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# Use the Linux VM's filesystem for the loop device, even when the output is on a shared macOS directory.
cp "$disk" "$work/toolpack.ext4"
privileged mount -t ext4 -o loop,ro,noload,nosuid,nodev "$work/toolpack.ext4" "$root"
test "$(findmnt -n -o FSTYPE --target "$root")" = ext4
case ",$(findmnt -n -o OPTIONS --target "$root")," in
  *,ro,*) ;;
  *) echo "Expected a read-only ext4 mount" >&2; exit 1 ;;
esac
printf 'Verified a fresh read-only ext4 mount in the Linux builder\n'
docker run --rm --mount "type=bind,src=$root,dst=$tool_root,readonly" "$@"
