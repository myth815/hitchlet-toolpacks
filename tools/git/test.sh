#!/bin/sh
set -eu

test "$(id -u)" = 1000
export PATH="$TOOL_ROOT/bin:$PATH"
test "$(git --version)" = "git version $TOOL_VERSION"
test "$(git --exec-path)" = "$TOOL_ROOT/libexec/git-core"
test -s /etc/ssl/cert.pem
printf 'capabilities\n\n' | git remote-https origin https://example.invalid | grep -qx fetch

work=$(mktemp -d)
git init -q -b main "$work/source"
test -f "$work/source/.git/hooks/pre-commit.sample"
cd "$work/source"
printf '%s\n' 'tracked content' > data
git add data
git -c user.name=Smoke -c user.email=smoke@example.invalid commit -qm initial
git init -q --bare -b main "$work/remote"
git push -q -- "$work/remote" main
git clone -q --no-local "$work/remote" "$work/clone"
cmp data "$work/clone/data"
test "$(git -C "$work/clone" ls-tree --name-only HEAD)" = data
