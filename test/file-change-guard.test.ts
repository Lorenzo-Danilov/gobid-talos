import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runTurn } from "../src/core/agent.js";
import { buildConfig } from "../src/core/config.js";
import { RewindStore } from "../src/core/rewind.js";
import { Session } from "../src/core/session.js";
import type { Provider } from "../src/core/types.js";
import { builtinTools } from "../src/tools/builtin.js";
import { modFileChange } from "../src/tools/mod-file-change.js";
import { ToolRegistry } from "../src/tools/registry.js";

async function use(name: string, files: Readonly<Record<string, string>>, input: Readonly<Record<string, unknown>>, permissions?: object, confirm: () => Promise<boolean> = async () => true) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "talos-patch-"))), settings = realpathSync(mkdtempSync(join(tmpdir(), "talos-patch-config-")));
  for (const [name, text] of Object.entries(files)) { mkdirSync(join(root, name, ".."), { recursive: true }); writeFileSync(join(root, name), text); }
  if (permissions) writeFileSync(join(settings, "permissions.json"), JSON.stringify({ permissions }));
  const env = { HOME: settings, TALOS_CONFIG_DIR: settings, TALOS_COMPACTION: "0" } as NodeJS.ProcessEnv;
  const config = buildConfig({ cwd: root, env }), session = Session.create(join(settings, "sessions"), "guard"), tools = new ToolRegistry();
  for (const tool of builtinTools) tools.register(tool);
  tools.register(modFileChange);
  let calls = 0;
  const provider: Provider = { id: "guard-test", models: ["model"], complete: async () => ++calls === 1
    ? { text: "", stopReason: "tool_use", toolCalls: [{ type: "tool_call", id: "p", name, input }] } : { text: "Fatto.", toolCalls: [], stopReason: "end" } };
  const deps = { provider, tools, session, config: { ...config, sessionDir: join(settings, "sessions") }, env, confirm };
  await runTurn(deps, "applica", () => {}, new AbortController().signal);
  const part = session.history().flatMap(message => message.content).find(item => item.type === "tool_result");
  assert.ok(part?.type === "tool_result");
  return { root, sessionDir: deps.config.sessionDir, output: part.output, isError: part.isError === true, read: (name: string) => existsSync(join(root, name)) ? readFileSync(join(root, name), "utf8") : null };
}

test("file_change da solo rispetta i divieti di scrittura su origine e destinazione", async () => {
  for (const [input, denied] of [[{ action: "remove", path: "a.txt" }, "a.txt"], [{ action: "rename", path: "a.txt", to: "b.txt" }, "a.txt"], [{ action: "rename", path: "a.txt", to: "b.txt" }, "b.txt"]] as const) {
    const result = await use("file_change", { "a.txt": "k\n" }, input, { deny: ["Write(" + denied + ")"] });
    assert.equal(result.isError, true, JSON.stringify(input));
    assert.match(result.output, /negata/);
    assert.equal(result.read("a.txt"), "k\n");
  }
});

test("un file eliminato o spostato con file_change torna con rewind", async () => {
  for (const input of [{ action: "remove", path: "via.txt" }, { action: "rename", path: "via.txt", to: "altro.txt" }]) {
    const result = await use("file_change", { "via.txt": "addio\n" }, input);
    assert.equal(result.read("via.txt"), null, result.output);
    const store = new RewindStore(result.root, result.sessionDir, "guard");
    store.restore(store.list().at(-1)!.id);
    assert.equal(result.read("via.txt"), "addio\n");
    assert.equal(result.read("altro.txt"), null);
  }
});
