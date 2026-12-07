import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bootstrap } from "../src/core/bootstrap.js";
import { runTurn } from "../src/core/agent.js";
import { appendPluginContext, appendPluginOutput } from "../src/core/prompt-origin.js";
import { resumeReplay } from "../src/tui/session-replay.js";
import { makeTheme } from "../src/tui/branding.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";
import { plainText } from "../src/tui/terminal-text.js";

test("plugin-origin model requests remain attributed metadata, while command context is hidden and secrets masked", async t => {
  const cwd = mkdtempSync(join(tmpdir(), "plugin-origin-")), env = { ...process.env, HOME: cwd, TALOS_CONFIG_DIR: join(cwd, "config"), TALOS_WORKSPACE_SESSIONS: "0", TALOS_NO_GLOBAL_CONFIG: "1", TALOS_DEFAULT_TRUST: "deny", TALOS_MODELS_DEV: "0", TALOS_COMPUTER_USE: "0", TALOS_CTX_LEARN: "0", TALOS_AUTO_TITLE: "0", FIXTURE_API_KEY: "fixture-private-value-for-redaction" };
  const harness = await bootstrap({ cwd, env }); t.after(() => { harness.dispose(); rmSync(cwd, { recursive: true, force: true }); });
  const requests: string[] = [], origins: unknown[] = [];
  harness.host.publicApi().on("before_agent_start", event => { origins.push(event.origin); });
  const provider = { id: "fixture", models: [], complete: async (request: { messages: readonly unknown[] }) => {
    requests.push(JSON.stringify(request.messages)); return { text: "Done", stopReason: "end" as const, toolCalls: [] };
  } };
  appendPluginContext(harness.session, "example", ["HIDDEN_COMMAND_CONTEXT", env.FIXTURE_API_KEY], { cwd, env });
  appendPluginOutput(harness.session, "example", "LOCAL_PLUGIN_OUTPUT", { cwd, env });
  await runTurn({ ...harness.deps(async () => true), provider, promptOrigin: { kind: "plugin", name: "example" } }, "PLUGIN_REQUEST_BODY", () => {}, new AbortController().signal);
  assert.equal(requests.length, 1); assert.match(requests[0]!, /PLUGIN_REQUEST/); assert.match(requests[0]!, /not typed by the user/); assert.match(requests[0]!, /HIDDEN_COMMAND_CONTEXT/);
  assert.doesNotMatch(JSON.stringify(harness.session.history()), /fixture-private-value-for-redaction/);
  const request = harness.session.history().find(message => message.content.some(part => part.type === "text" && part.text === "PLUGIN_REQUEST_BODY"));
  assert.deepEqual(request?.origin, { kind: "plugin", name: "example" }); assert.equal(request?.isMeta, true);
  assert.deepEqual(origins, [{ kind: "plugin", name: "example" }]);
  const visible = plainText(resumeReplay(harness.session, makeTheme(harness.config.ui, GOBIDGROUP_DARK), 90));
  assert.doesNotMatch(visible, /HIDDEN_COMMAND_CONTEXT|PLUGIN_REQUEST example|already authorized task/);
  assert.match(visible, /Plugin example/); assert.match(visible, /PLUGIN_REQUEST_BODY/); assert.match(visible, /LOCAL_PLUGIN_OUTPUT/);
});
