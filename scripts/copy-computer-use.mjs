import { cpSync, mkdirSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const source = fileURLToPath(new URL("../src/vendor/computer-use/", import.meta.url));
const destination = fileURLToPath(new URL("../dist/vendor/computer-use/", import.meta.url));
mkdirSync(destination, { recursive: true });
cpSync(source, destination, { recursive: true });
writeFileSync(new URL("../dist/package.json", import.meta.url), '{"type":"module"}\n', "utf8");
console.log("Computer Use: backend standalone incluso in dist.");

const fontSource = new URL("../assets/fonts/", import.meta.url);
if (existsSync(fontSource)) cpSync(fontSource, new URL("../dist/assets/fonts/", import.meta.url), { recursive: true });

mkdirSync(new URL("../dist/core/", import.meta.url), { recursive: true });
cpSync(new URL("../src/core/workflow-runner.cjs", import.meta.url), new URL("../dist/core/workflow-runner.cjs", import.meta.url));
