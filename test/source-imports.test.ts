import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { cachedSourceTokens, mayHaveRelativeSpecifier, preserveExtensionImports } from "../src/extensions/source-imports.js";

test("i file senza specificatori relativi vengono saltati senza analisi", () => {
  assert.equal(mayHaveRelativeSpecifier("import x from 'node:fs'; export default () => 1;"), false);
  assert.equal(mayHaveRelativeSpecifier("import x from './y.js';"), true);
  assert.equal(mayHaveRelativeSpecifier("const p = \"../dati\";"), true);
  const source = "import a from './a.js';";
  assert.equal(cachedSourceTokens(source), cachedSourceTokens(source));
});

test("la riscrittura degli import resta uguale quando il contenuto e' gia' stato analizzato", () => {
  const base = mkdtempSync(join(tmpdir(), "talos-source-imports-"));
  try {
    const source = join(base, "source"), shared = join(base, "shared");
    mkdirSync(source); mkdirSync(shared);
    writeFileSync(join(shared, "helper.ts"), "export const value = 1;\n");
    writeFileSync(join(source, "entry.ts"), "import { value } from \"../shared/helper.js\";\nimport local from \"./local.js\";\nexport default () => value + local;\n");
    writeFileSync(join(source, "local.ts"), "export default 2;\n");
    writeFileSync(join(source, "plain.ts"), "import { readFileSync } from \"node:fs\";\nexport default readFileSync;\n");
    const expected = `import { value } from ${JSON.stringify(pathToFileURL(join(shared, "helper.ts")).href)};\nimport local from "./local.js";\nexport default () => value + local;\n`;
    for (const name of ["first", "second"]) {
      const snapshot = join(base, name);
      cpSync(source, snapshot, { recursive: true });
      preserveExtensionImports(source, snapshot);
      assert.equal(readFileSync(join(snapshot, "entry.ts"), "utf8"), expected, name);
      assert.equal(readFileSync(join(snapshot, "plain.ts"), "utf8"), readFileSync(join(source, "plain.ts"), "utf8"));
    }
  } finally { rmSync(base, { recursive: true, force: true }); }
});
