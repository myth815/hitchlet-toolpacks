import { resolve } from "node:path";
import { buildTool } from "./builder/tool.ts";
import { buildVm } from "./builder/vm.ts";
import { publish } from "./builder/release.ts";

const [command, first, second, third, extra] = process.argv.slice(2);

try {
  if (
    command === "tool" &&
    first &&
    (second === "arm64" || second === "amd64") &&
    !third
  ) {
    console.log(await buildTool(first, second));
  } else if (command === "vm" && first && second && third && !extra) {
    console.log(await buildVm(first, second, third));
  } else if (command === "publish" && first && second && third && !extra) {
    await publish(resolve(first), second, third);
  } else {
    throw new Error(
      "Usage: node build.ts tool <id> <arm64|amd64> | vm <recipe.json> <export-directory> <guest-probe> | publish <verified-output> <registry-url> <repository>",
    );
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
