#!/bin/sh
set -eu
mkdir -p /stage/bin /stage/lib /stage/share/fonts /stage/etc /stage/lib/chromium
browser=/usr/lib/chromium
if [ ! -x "$browser/chromium" ]; then browser=/usr/lib/chromium-browser; fi
# Keep the browser and its shipped resources. Browser fonts use a single CJK weight.
cp -R -P "$browser/." /stage/lib/chromium/
rm /stage/lib/chromium/ui_test.pak
# Only the headless launcher is shipped; use the consumer's sandbox policy.
rm /stage/lib/chromium/chrome-sandbox /stage/lib/chromium/chromium-launcher.sh
if [ -d /stage/lib/chromium/locales ]; then
  find /stage/lib/chromium/locales -type f ! -name 'en-US.*' ! -name 'zh-CN.*' -delete
fi
font=$(find /usr/share/fonts -iname 'NotoSansCJK-Regular.ttc' -print -quit)
test -n "$font"
cp "$font" /stage/share/fonts/
for npm in playwright playwright-core; do
  mkdir -p "/stage/lib/node_modules/$npm"
  tar -xzf "/input/$npm.tgz" -C "/stage/lib/node_modules/$npm" --strip-components=1
done
export EXTRA_LIBRARY_DIRS="$browser /usr/lib/pulseaudio"
find /stage/lib/chromium -type f \( -name chromium -o -name chrome_crashpad_handler -o -name '*.so' \) \
  -exec sh /builder/copy-libs.sh /stage/lib {} +
cat > /stage/etc/fonts.conf <<'XML'
<?xml version="1.0"?>
<!DOCTYPE fontconfig SYSTEM "urn:fontconfig:fonts.dtd">
<fontconfig>
  <dir prefix="relative">../share/fonts</dir>
  <cachedir prefix="xdg">fontconfig</cachedir>
  <alias><family>sans-serif</family><prefer><family>Noto Sans CJK SC</family></prefer></alias>
</fontconfig>
XML
cat > /stage/bin/chromium <<'WRAPPER'
#!/bin/sh
set -eu
root=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
export LD_LIBRARY_PATH="$root/lib:$root/lib/chromium${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
export FONTCONFIG_FILE="$root/etc/fonts.conf"
exec "$root/lib/chromium/chromium" "$@"
WRAPPER
chmod 0755 /stage/bin/chromium
