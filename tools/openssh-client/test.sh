#!/bin/sh
set -eu

test "$(id -u)" = 1000
export PATH="$TOOL_ROOT/bin:$PATH"

# The smoke container's numeric user has no passwd entry. Provide one for
# OpenSSH without touching the image or the read-only tool directory.
work=$(mktemp -d)
printf 'tester:x:1000:1000:Tool Tester:%s:/bin/sh\n' "$work" > "$work/passwd"
printf 'tester:x:1000:\n' > "$work/group"
export NSS_WRAPPER_PASSWD="$work/passwd"
export NSS_WRAPPER_GROUP="$work/group"
export LD_PRELOAD=/usr/lib/libnss_wrapper.so

test "$(ssh -V 2>&1 | cut -d ' ' -f 1 | tr -d ',')" = "OpenSSH_$TOOL_VERSION"
ssh -G -F /dev/null localhost </dev/null | grep -qx 'hostname localhost'

ssh-keygen -q -t ed25519 -N '' -f "$work/id_ed25519"
ssh-keygen -l -f "$work/id_ed25519.pub" | grep -q '(ED25519)'
printf '%s\n' 'read-only package smoke check' > "$work/source"
scp "$work/source" "$work/copy"
cmp "$work/source" "$work/copy"
printf 'put %s/source %s/uploaded\nget %s/uploaded %s/downloaded\n' "$work" "$work" "$work" "$work" > "$work/batch"
sftp -D /usr/lib/ssh/sftp-server -b "$work/batch" >/dev/null
cmp "$work/source" "$work/downloaded"
