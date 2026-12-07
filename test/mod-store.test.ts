import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { createModStore } from "../src/plugins/mod-store.js";

test("mod store canonicalizes JSON, bounds bytes and preserves previous contents after failed writes", () => {
  const root = mkdtempSync(join(tmpdir(), "mod-store-")), file = join(root, "store.json"), store = createModStore(file);
  const value = { when: new Date("2026-11-06T00:00:00Z"), ignored: undefined, map: new Map() };
  store.set("value", value);
  assert.deepEqual(store.get("value"), { when: "2026-11-06T00:00:00.000Z", map: {} });
  assert.deepEqual(store.keys(), ["value"]); assert.equal(store.get("missing"), undefined);
  const previous = readFileSync(file, "utf8"), cycle: Record<string, unknown> = {}; cycle.self = cycle;
  for (const bad of [undefined, () => 1, { nested: () => 1 }, 1n, cycle, "é".repeat(3 * 1024 * 1024)]) assert.throws(() => store.set("bad", bad));
  for (const bad of ["__proto__", "constructor", "prototype", "../other"]) assert.throws(() => store.set(bad, 1));
  assert.equal(readFileSync(file, "utf8"), previous);
  store.delete("value"); assert.deepEqual(store.keys(), []);
  writeFileSync(file, "broken"); assert.throws(() => store.set("next", 1)); assert.equal(readFileSync(file, "utf8"), "broken");
});
test("mod store rejects a symbolic link rather than overwriting another namespace", () => {
  const root = mkdtempSync(join(tmpdir(), "mod-store-link-")), target = join(root, "other.json"), file = join(root, "store.json");
  writeFileSync(target, '{"secret":true}'); symlinkSync(target, file);
  assert.throws(() => createModStore(file).set("value", 1), /simbolico/);
  assert.equal(readFileSync(target, "utf8"), '{"secret":true}');
});
test("independent processes merge concurrent keys without losing another session's writes", async () => {
  const root = mkdtempSync(join(tmpdir(), "mod-store-process-")), file = join(root, "store.json");
  const module = new URL("../src/plugins/mod-store.ts", import.meta.url).href;
  const run = (prefix: string) => new Promise<void>((done, reject) => {
    const code = `import {createModStore} from ${JSON.stringify(module)}; const store=createModStore(${JSON.stringify(file)}); for(let n=0;n<30;n++)store.set(${JSON.stringify(prefix)}+n,n);`;
    const child = spawn(process.execPath, ["--eval", code], { stdio: ["ignore", "ignore", "pipe"] }); let stderr = "";
    child.stderr.on("data", data => stderr += data); child.on("error", reject); child.on("exit", code => code === 0 ? done() : reject(new Error(stderr)));
  });
  await Promise.all([run("a"), run("b"), run("c")]);
  assert.equal(createModStore(file).keys().length, 90);
});
