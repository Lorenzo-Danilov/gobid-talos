import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const posix = (path: string): string => path.replaceAll("\\", "/");
const sources = readdirSync(join(root, "src"), { recursive: true, encoding: "utf8" })
  .filter(name => name.endsWith(".ts"))
  .map(name => ({ file: posix(join("src", name)), text: readFileSync(join(root, "src", name), "utf8") }));

function targets(file: string, text: string): string[] {
  return [...text.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)["'](\.[^"']+)["']/g)]
    .map(match => posix(relative(root, join(root, dirname(file), match[1]!))));
}

function importers(from: string, to: string): string[] {
  return sources.filter(({ file, text }) => file.startsWith(from) && targets(file, text).some(target => target.startsWith(to))).map(({ file }) => file).sort();
}

const CORE_USING_TEAM: readonly string[] = [
  "src/core/agent.ts",
  "src/core/bootstrap.ts",
  "src/core/compaction-checkpoint.ts",
  "src/core/config-storage.ts",
  "src/core/config.ts",
  "src/core/context-pack.ts",
  "src/core/file-lease-store.ts",
  "src/core/memory-search.ts",
  "src/core/plan-grounding.ts",
  "src/core/prompt-memories.ts",
  "src/core/prompt-memory-prewarm.ts",
  "src/core/session-migration.ts",
  "src/core/session-storage.ts",
  "src/core/storage-retention.ts",
  "src/core/team-mailbox.ts",
  "src/core/tool-result-store.ts",
  "src/core/tool-space-defaults.ts",
  "src/core/tool-space-text.ts",
  "src/core/vibe-modes.ts",
];

test("the engine never depends on the interfaces built on top of it", () => {
  for (const engine of ["src/core/", "src/tools/", "src/providers/", "src/gobidgroup/"])
    for (const surface of ["src/tui/", "src/rpc/", "src/acp/", "src/backend/"])
      assert.deepEqual(importers(engine, surface), [], `${engine} -> ${surface}`);
});

test("providers do not know about the team", () => {
  assert.deepEqual(importers("src/providers/", "src/gobidgroup/"), []);
});

test("the core modules that depend on the team can only decrease", () => {
  const added = importers("src/core/", "src/gobidgroup/").filter(file => !CORE_USING_TEAM.includes(file));
  assert.deepEqual(added, [], "move the logic to src/gobidgroup or pass it in from the caller");
});

test("the documented environment variables are all read by the source", () => {
  const documented = [...new Set(readFileSync(join(root, "docs/variabili-ambiente.md"), "utf8").match(/TALOS_[A-Z0-9_]*[A-Z0-9]/g))];
  assert.ok(documented.length > 20);
  const code = sources.map(({ text }) => text).join("\n");
  assert.deepEqual(documented.filter(name => !code.includes(`"${name}"`) && !code.includes(`env.${name}`)), []);
});
