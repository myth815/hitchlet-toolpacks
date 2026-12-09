#!/bin/sh
set -eu
address=$1
instance=$2
i=0
until tart exec "$instance" sh -ec '
  test "$(uname -m)" = aarch64
  . /etc/os-release
  test "$ID" = ubuntu
  test "$VERSION_ID" = 24.04
  systemctl is-active --quiet ssh || systemctl is-active --quiet ssh.socket
  file=$(mktemp)
  printf ready > "$file"
  test "$(cat "$file")" = ready
  rm "$file"
'; do
  i=$((i + 1))
  [ "$i" -lt 30 ] || exit 1
  sleep 2
done
nc -z -G 5 "$address" 22
