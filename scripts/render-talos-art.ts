import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { renderBlockLogo } from "../src/tui/logo.ts";
import { TALOS_LOGO_SVG } from "../src/tui/talos-art-data.ts";
import { TALOS_ART_OPTIONS } from "../src/tui/talos-art-options.ts";

const rows = renderBlockLogo(TALOS_LOGO_SVG, TALOS_ART_OPTIONS);
const target = fileURLToPath(new URL("../src/tui/talos-art-rows.ts", import.meta.url));
const body = rows.map((row) => `  ${JSON.stringify(row)},`).join("\n");
writeFileSync(target, `export const TALOS_ART_ROWS: readonly string[] = Object.freeze([\n${body}\n]);\n`);
console.log(`${rows.length} righe scritte in ${target}`);
