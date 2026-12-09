#!/bin/sh
set -eu

mkdir -p /stage/bin /stage/libexec /stage/share
cp /usr/bin/git /stage/libexec/git
cp -R -P /usr/libexec/git-core /stage/libexec/git-core
cp -R -P /usr/share/git-core/templates /stage/share/templates

# Alpine's aliases refer to /usr/bin/git in its package layout.
for helper in /stage/libexec/git-core/*; do
  if [ -L "$helper" ] && [ "$(readlink "$helper")" = ../../bin/git ]; then
    ln -sf ../git "$helper"
  fi
done
sh /builder/copy-libs.sh /stage/lib /stage/libexec/git \
  /stage/libexec/git-core/git-http-fetch /stage/libexec/git-core/git-http-push \
  /stage/libexec/git-core/git-remote-http

cat > /stage/bin/git <<'WRAPPER'
#!/bin/sh
set -eu
pack_dir=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
export LD_LIBRARY_PATH="$pack_dir/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
export GIT_EXEC_PATH="${GIT_EXEC_PATH:-$pack_dir/libexec/git-core}"
export GIT_TEMPLATE_DIR="${GIT_TEMPLATE_DIR:-$pack_dir/share/templates}"
exec "$pack_dir/libexec/git" "$@"
WRAPPER
chmod 0755 /stage/bin/git
