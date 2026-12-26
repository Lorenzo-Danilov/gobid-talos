import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runTurn } from "../src/core/agent.js";
import { buildConfig } from "../src/core/config.js";
import { RESPONSE_STYLES, responseStyle, responseStyleBlock } from "../src/core/response-style.js";
import { Session } from "../src/core/session.js";
import type { Provider } from "../src/core/types.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { runStyleCommand } from "../src/tui/response-commands.js";

test("every style but the default tells the model something different and leaves the work alone", () => {
  const blocks = RESPONSE_STYLES.map(style => responseStyleBlock({ TALOS_NO_GLOBAL_CONFIG: "1", TALOS_RESPONSE_STYLE: style }));
  assert.equal(blocks[0], "");
  assert.equal(new Set(blocks).size, RESPONSE_STYLES.length);
  for (const block of blocks.slice(1)) assert.match(block, /not what you do, check or ask permission for/);
});

test("the command saves the choice, reaches the model and ignores the project file", async t => {
  const root = mkdtempSync(join(tmpdir(), "reply-style-")), folder = join(root, "config"), saved = () => JSON.parse(readFileSync(join(folder, "config.json"), "utf8")) as unknown;
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(folder); writeFileSync(join(folder, "config.json"), "{}"); writeFileSync(join(root, "talos.config.json"), JSON.stringify({ responseStyle: "formal" }));
  const env: NodeJS.ProcessEnv = { HOME: root, TALOS_CONFIG_DIR: folder }, shown: string[] = [], host = { env, notify: (text: string) => { shown.push(text); } };
  assert.equal(responseStyle(env), "default");
  await runStyleCommand("Concise", host);
  assert.deepEqual(saved(), { responseStyle: "concise" });
  let system = "";
  const provider: Provider = { id: "fake", models: ["one"], async complete(request) { system = request.system ?? ""; return { text: "ok", toolCalls: [], stopReason: "end" }; } };
  const config = buildConfig({ cwd: root, env });
  await runTurn({ provider, tools: new ToolRegistry(), session: Session.create(config.sessionDir), config, env, confirm: async () => true }, "ciao", () => {}, new AbortController().signal);
  assert.match(system, /# Reply style: concise/);
  await runStyleCommand("poetic", host);
  assert.match(shown.at(-1)!, /concise, explanatory/);
  await runStyleCommand("", { ...host, pick: async (options, current) => { assert.equal(options.length, RESPONSE_STYLES.length); assert.equal(current, "concise"); return "default"; } });
  assert.deepEqual(saved(), {});
});
