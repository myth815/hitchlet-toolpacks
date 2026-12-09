#!/bin/sh
set -eu
test "$(id -u)" = 1000
"$TOOL_ROOT/bin/chromium" --version > /tmp/version
grep -F "$TOOL_VERSION" /tmp/version
node - "$TOOL_ROOT" <<'JS'
const assert = require("node:assert/strict");
const root = process.argv[2];
const { chromium } = require(root + "/lib/node_modules/playwright");
(async () => {
  const browser = await chromium.launch({
    executablePath: root + "/bin/chromium",
    headless: true,
    args: ["--disable-gpu", "--no-sandbox"],
  });
  try {
    const page = await browser.newPage();
    await page.setContent("<p>工具包验证</p>");
    assert.equal(await page.textContent("p"), "工具包验证");
    assert.ok((await page.screenshot()).length > 500);
    const session = await page.context().newCDPSession(page);
    await session.send("DOM.enable");
    await session.send("CSS.enable");
    const { root } = await session.send("DOM.getDocument");
    const { nodeId } = await session.send("DOM.querySelector", { nodeId: root.nodeId, selector: "p" });
    const { fonts } = await session.send("CSS.getPlatformFontsForNode", { nodeId });
    assert.ok(fonts.some((font) => font.familyName.includes("Noto Sans CJK") && font.glyphCount > 0));
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
JS
if touch "$TOOL_ROOT/.write-check" 2>/dev/null; then exit 1; fi
