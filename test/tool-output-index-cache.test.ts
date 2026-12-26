import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sessionArtifactDir } from "../src/core/session-layout.js";
import { ToolOutputStore } from "../src/core/tool-result-store.js";

let base: string;
beforeEach(() => { base = mkdtempSync(join(tmpdir(), "talos-indice-")); });
afterEach(() => { rmSync(base, { recursive: true, force: true }); });

test("due archivi aperti sulla stessa chat non si sovrascrivono", () => {
  const first = ToolOutputStore.open(base, "chat"), second = ToolOutputStore.open(base, "chat");
  expect(first.put("a", "bash", "uno")?.id).toBe("tr1");
  expect(second.put("b", "bash", "due")?.id).toBe("tr2");
  expect(first.put("c", "bash", "tre")?.id).toBe("tr3");
  expect(first.byCallId("b")?.id).toBe("tr2");
  expect(second.byCallId("c")?.id).toBe("tr3");
  expect(ToolOutputStore.open(base, "chat").byCallId("a")?.id).toBe("tr1");
});

test("un indice rovinato non viene riscritto, nemmeno dopo una lettura", () => {
  const store = ToolOutputStore.open(base, "chat");
  store.put("a", "bash", "uno");
  const path = join(sessionArtifactDir(base, "chat", "tool-outputs"), "index.json");
  writeFileSync(path, "{rotto");
  expect(store.byCallId("a")).toBeNull();
  expect(store.put("b", "bash", "due")).toBeNull();
  expect(store.alias("c", "tr1")).toBeNull();
  expect(readFileSync(path, "utf8")).toBe("{rotto");
});
