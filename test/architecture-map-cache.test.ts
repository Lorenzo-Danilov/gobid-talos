import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, renameSync, rmSync, statSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clearArchitectureCache, renderArchitectureMap, scanArchitectureMap } from "../src/gobidgroup/architecture-map.js";

function snapshot(root: string, options: Parameters<typeof scanArchitectureMap>[1] = {}): string {
  const map = scanArchitectureMap(root, options);
  return JSON.stringify(map) + "\n" + renderArchitectureMap(map);
}

function expectWarmEqualsCold(root: string, options: Parameters<typeof scanArchitectureMap>[1] = {}): string {
  const warm = snapshot(root, options);
  clearArchitectureCache();
  const cold = snapshot(root, options);
  assert.equal(warm, cold);
  return warm;
}

test("architecture map: cached file analysis matches a cold scan after edits, additions, renames and deletions", () => {
  const root = mkdtempSync(join(tmpdir(), "talos-archcache-"));
  try {
    mkdirSync(join(root, "src", "core"), { recursive: true });
    mkdirSync(join(root, "src", "ui"), { recursive: true });
    mkdirSync(join(root, "test"), { recursive: true });
    writeFileSync(join(root, "package.json"), JSON.stringify({ main: "src/index.ts" }));
    writeFileSync(join(root, "src", "index.ts"), 'import { run } from "./core/run.js";\nexport const main = run;\n');
    writeFileSync(join(root, "src", "core", "run.ts"), 'import { draw } from "../ui/draw.js";\nexport function run() { return draw(); }\n');
    writeFileSync(join(root, "src", "ui", "draw.ts"), "export function draw() { return 1; }\n");
    writeFileSync(join(root, "test", "test_tool.py"), "import requests\n");
    scanArchitectureMap(root);
    expectWarmEqualsCold(root);
    const drawFile = join(root, "src", "ui", "draw.ts");
    const before = statSync(drawFile);
    writeFileSync(drawFile, 'import { run } from "../core/run.js";\nexport function draw() { return 2; }\n');
    utimesSync(drawFile, before.atime, before.mtime);
    assert.match(expectWarmEqualsCold(root), /CICLO/);
    writeFileSync(join(root, "src", "ui", "extra.ts"), 'import lodash from "lodash";\nexport const a = 1;\nexport const b = 2;\n');
    assert.match(expectWarmEqualsCold(root, { moduleDepth: 3 }), /lodash/);
    renameSync(join(root, "src", "ui", "extra.ts"), join(root, "src", "core", "extra.ts"));
    expectWarmEqualsCold(root);
    unlinkSync(join(root, "src", "core", "extra.ts"));
    assert.doesNotMatch(expectWarmEqualsCold(root), /lodash/);
    expectWarmEqualsCold(join(root, "src"));
    expectWarmEqualsCold(root, { fileVisible: (path) => !path.includes("/ui") });
  } finally {
    clearArchitectureCache();
    rmSync(root, { recursive: true, force: true });
  }
});
