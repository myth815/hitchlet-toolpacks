#!/bin/sh
set -eu
export TART_HOME="$3/tart-home"
candidate=$1
probe=$2
vm=verification
pid=
mkdir -p "$TART_HOME/vms"
mv "$candidate" "$TART_HOME/vms/frozen"

cleanup() {
  if [ -n "$pid" ]; then
    tart stop "$vm" >/dev/null 2>&1 || kill "$pid" 2>/dev/null || :
    wait "$pid" 2>/dev/null || :
  fi
  if [ -d "$TART_HOME/vms/$vm" ]; then tart delete "$vm" || return 1; fi
  [ ! -d "$TART_HOME/vms/$vm" ]
}
trap 'status=$?; cleanup || exit 1; exit "$status"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

tart clone frozen "$vm"
tart run --no-graphics "$vm" > "$3/tart-run.log" 2>&1 &
pid=$!
i=0
ip=
while [ -z "$ip" ]; do
  ip=$(tart ip "$vm" 2>/dev/null || :)
  if [ -z "$ip" ]; then
    i=$((i + 1))
    if [ "$i" -ge 60 ] || ! kill -0 "$pid" 2>/dev/null; then
      cat "$3/tart-run.log" >&2
      exit 1
    fi
    sleep 2
  fi
done
sh "$probe" "$ip" "$vm"
