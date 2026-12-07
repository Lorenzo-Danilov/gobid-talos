import { test } from "node:test";
import assert from "node:assert/strict";
import { ExtensionHost } from "../src/extensions/loader.js";
import { ToolRegistry } from "../src/tools/registry.js";
import type { ExtensionApi } from "../src/extensions/types.js";
import type { ExtensionContext } from "../src/extensions/types.js";

function host(): { host: ExtensionHost; tools: ToolRegistry } {
  const tools = new ToolRegistry();
  return { host: new ExtensionHost(tools, process.cwd()), tools };
}

test("retained startup callbacks use the current UI and permission prompt after the TUI attaches", async () => {
  const { host: h, tools } = host(); let context: ExtensionContext | undefined, confirms = 0;
  h.bind({ createToolContext: (signal, ui) => ({ cwd: process.cwd(), tools, signal, confirm: async () => ui.confirm("command", "details") }) });
  h.publicApi().on("session_start", (_event, ctx) => { context = ctx; });
  await h.emit("session_start", { reason: "startup" });
  assert.equal(context?.mode, "sdk"); assert.equal(context?.hasUI, false);
  h.bind({ mode: "tui", ui: { confirm: async () => { confirms++; return true; }, input: async () => null, select: async () => null,
    notify() {}, setStatus() {}, setWidget() {} } });
  assert.equal(context?.mode, "tui"); assert.equal(context?.hasUI, true);
  assert.equal(await context!.createToolContext!(new AbortController().signal).confirm("command", "details"), true);
  assert.equal(confirms, 1);
});

test("api.log resta nel registro dell'host e non scrive sul terminale", async () => {
  const { host: h } = host(); const original = process.stderr.write; let written = "";
  const previous = process.env["TALOS_EXTENSION_LOG"]; delete process.env["TALOS_EXTENSION_LOG"];
  process.stderr.write = ((chunk: string | Uint8Array) => { written += String(chunk); return true; }) as typeof process.stderr.write;
  try { h.publicApi().log("estensione caricata"); } finally {
    process.stderr.write = original;
    if (previous !== undefined) process.env["TALOS_EXTENSION_LOG"] = previous;
  }
  assert.equal(written, "");
  assert.deepEqual(h.logs(), ["estensione caricata"]);
});

async function setup(host: ExtensionHost, fn: (pi: ExtensionApi) => void): Promise<void> {
  fn(host.publicApi());
}

test("event bus: on + emit raccoglie gli esiti", async () => {
  const { host: h } = host();
  await setup(h, (pi) => {
    pi.on("turn_start", (e) => {
      assert.equal(e.turn, 3);
    });
  });
  const outcomes = await h.emit("turn_start", { turn: 3 });
  assert.equal(outcomes.length, 0);
});

test("tool_call: un handler puo' bloccare", async () => {
  const { host: h } = host();
  await setup(h, (pi) => {
    pi.on("tool_call", (e) => (e.toolName === "bash" ? { block: true, reason: "vietato" } : undefined));
  });
  const outcomes = await h.emit("tool_call", { toolName: "bash", input: { command: "ls" } });
  assert.equal(outcomes.length, 1);
  assert.equal(outcomes[0]?.block, true);
  assert.equal(outcomes[0]?.reason, "vietato");
});

test("context: handler puo' trasformare i messaggi", async () => {
  const { host: h } = host();
  await setup(h, (pi) => {
    pi.on("context", () => ({ messages: [{ role: "user", content: [{ type: "text", text: "X" }] }] }));
  });
  const outcomes = await h.emit("context", { messages: [] });
  assert.equal(outcomes[0]?.messages?.length, 1);
});

test("before_agent_start: inietta messaggio + systemAppend", async () => {
  const { host: h } = host();
  await setup(h, (pi) => {
    pi.on("before_agent_start", () => ({ message: { content: "nota" }, systemAppend: "regola" }));
  });
  const outcomes = await h.emit("before_agent_start", { input: "ciao" });
  assert.equal(outcomes[0]?.message?.content, "nota");
  assert.equal(outcomes[0]?.systemAppend, "regola");
});

test("registrazioni: shortcut, flag, renderer, command", async () => {
  const { host: h } = host();
  await setup(h, (pi) => {
    pi.registerShortcut({ key: "ctrl+k", description: "k", run: () => {} });
    pi.registerFlag({ name: "--foo", description: "foo", run: () => {} });
    pi.registerMessageRenderer("custom", () => ["x"]);
    pi.registerCommand({ name: "deploy", description: "d", run: async () => null });
  });
  assert.ok(h.shortcuts.has("ctrl+k"));
  assert.ok(h.flags.has("--foo"));
  assert.ok(h.renderers.has("custom"));
  assert.ok(h.commands.has("deploy"));
});

test("flag estensione: runFlag esegue nel vero contesto e valida il valore", async () => {
  const { host: h } = host();
  let seen = "";
  await setup(h, (pi) => {
    pi.registerFlag({
      name: "--level",
      description: "livello",
      hasValue: true,
      run: (value, ctx) => { seen = `${value}:${ctx.cwd}`; },
    });
  });
  const missing = await h.runFlag("--level", undefined);
  assert.equal(missing.ok, false);
  const result = await h.runFlag("--level", "3");
  assert.equal(result.ok, true);
  assert.match(seen, /^3:/);
  assert.equal((await h.runFlag("--unknown", undefined)).ok, false);
});

test("registerTool: passa al ToolRegistry", async () => {
  const { host: h, tools } = host();
  await setup(h, (pi) => {
    pi.registerTool({ name: "mytool", description: "", schema: {}, handler: async () => "ok" });
  });
  assert.ok(tools.get("mytool"));
});

test("compat Pi: registerTool parameters/execute viene adattato", async () => {
  const { host: h, tools } = host();
  await setup(h, (pi) => {
    pi.registerTool({
      name: "pi_greet",
      label: "Pi greet",
      description: "saluta",
      parameters: {
        type: "object",
        properties: { name: { type: "string" } },
        required: ["name"],
      },
      execute: async (_id, params, signal, _onUpdate, ctx) => ({
        content: [{ type: "text", text: `ciao ${String(params["name"])} da ${ctx.cwd}` }],
        details: { aborted: signal.aborted },
      }),
    });
  });
  const tool = tools.get("pi_greet");
  assert.ok(tool);
  assert.equal(tool.title, "Pi greet");
  assert.equal(tool.schema.type, "object");
  const result = await tool.handler(
    { name: "Ada" },
    { cwd: process.cwd(), signal: new AbortController().signal, confirm: async () => true },
  );
  assert.equal(typeof result, "object");
  assert.equal(typeof result === "object" && "content" in result ? result.content?.[0]?.type : "", "text");
  assert.deepEqual(typeof result === "object" && "structuredContent" in result ? result.structuredContent : null, { aborted: false });
});

test("compat Pi: overload comandi, shortcut, flag e tool attivi", async () => {
  const { host: h, tools } = host();
  tools.register({ name: "core_a", description: "a", schema: {}, handler: async () => "a" });
  tools.register({ name: "core_b", description: "b", schema: {}, handler: async () => "b" });
  let shortcutRan = false;
  await setup(h, (pi) => {
    pi.registerCommand("hello", {
      description: "hello",
      handler: (args) => `ciao ${args}`,
    });
    pi.registerShortcut("ctrl+p", { description: "pi", handler: () => { shortcutRan = true; } });
    pi.registerFlag("flavor", { description: "flavor", type: "string", default: "fast" });
    assert.deepEqual(pi.getAllTools().map((tool) => tool.name).sort(), ["command_run", "configuration_set", "core_a", "core_b", "environment_get", "environment_set", "prompt_submit"]);
    pi.setActiveTools(["core_b"]);
  });

  assert.equal(await h.commands.get("hello")?.run("Ada", h.publicApi()), "ciao Ada");
  await h.shortcuts.get("ctrl+p")?.run({} as never);
  assert.equal(shortcutRan, true);
  assert.equal(h.publicApi().getFlag("flavor"), "fast");
  assert.deepEqual(h.publicApi().getActiveTools(), ["core_b"]);
  assert.equal((await h.runFlag("--flavor", "slow")).ok, true);
  assert.equal(h.publicApi().getFlag("flavor"), "slow");
});

test("registerProvider/unregisterProvider via bindings", async () => {
  const { host: h } = host();
  const registered: string[] = [];
  const removed: string[] = [];
  h.bind({
    registerProvider: (name) => registered.push(name),
    unregisterProvider: (name) => removed.push(name),
  });
  await setup(h, (pi) => {
    pi.registerProvider("custom", { baseUrl: "http://x", models: ["m"] });
    pi.unregisterProvider("custom");
  });
  assert.deepEqual(registered, ["custom"]);
  assert.deepEqual(removed, ["custom"]);
});

test("ctx: campi esposti via bindings", async () => {
  const { host: h } = host();
  h.bind({
    mode: "rpc",
    isProjectTrusted: () => true,
    contextUsage: () => ({ tokens: 100, window: 200 }),
    systemPrompt: () => "SYS",
  });
  let captured: { mode: string; trusted: boolean; tokens: number; sys: string } | null = null;
  await setup(h, (pi) => {
    pi.on("agent_start", (_e, ctx) => {
      captured = {
        mode: ctx.mode,
        trusted: ctx.isProjectTrusted(),
        tokens: ctx.getContextUsage().tokens,
        sys: ctx.getSystemPrompt(),
      };
    });
  });
  await h.emit("agent_start", { input: "x" });
  assert.equal(captured!.mode, "rpc");
  assert.equal(captured!.trusted, true);
  assert.equal(captured!.tokens, 100);
  assert.equal(captured!.sys, "SYS");
});

test("sendMessage/sendUserMessage accodano", async () => {
  const { host: h } = host();
  await setup(h, (pi) => {
    pi.sendMessage("m1");
    pi.sendUserMessage("u1");
  });
  assert.equal(h.pendingMessages[0]?.content, "m1");
  assert.equal(h.pendingUserMessages[0], "u1");
});

test("inventory: estensioni da disco con stato, enable/disable e settings", async () => {
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "talos-ext-"));
  const extDir = path.join(dir, ".talos", "extensions");
  fs.mkdirSync(extDir, { recursive: true });
  fs.writeFileSync(
    path.join(extDir, "alpha.mjs"),
    `export default (api) => { api.registerTool({ name: "alpha_tool", description: "x", schema: { type: "object", properties: {} }, handler: async () => "ok" }); api.registerCommand({ name: "alpha", description: "c", run: async () => null }); };`,
  );
  fs.writeFileSync(
    path.join(extDir, "beta.mjs"),
    `export default (api) => { api.registerTool({ name: "beta_tool", description: "y", schema: { type: "object", properties: {} }, handler: async () => "ok" }); };`,
  );

  const tools = new ToolRegistry();
  const h = new ExtensionHost(tools, dir);
  await h.loadDir();

  let inv = h.inventory();
  assert.equal(inv.length, 2);
  const alpha = inv.find((e) => e.id === "alpha.mjs");
  assert.ok(alpha);
  assert.equal(alpha.enabled, true);
  assert.equal(alpha.loaded, true);
  assert.deepEqual(alpha.tools, ["alpha_tool"]);
  assert.deepEqual(alpha.commands, ["alpha"]);
  assert.ok(tools.get("alpha_tool"));

  const r = await h.setEnabled("beta.mjs", false);
  assert.equal(r.ok, true);
  inv = h.inventory();
  const beta = inv.find((e) => e.id === "beta.mjs");
  assert.ok(beta);
  assert.equal(beta.enabled, false);
  assert.equal(beta.loaded, false);
  assert.equal(tools.get("beta_tool"), undefined);
  assert.ok(tools.get("alpha_tool"));

  const settingsFile = path.join(dir, ".talos", "extensions-settings.json");
  assert.ok(fs.existsSync(settingsFile));
  const saved = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
  assert.equal(saved["beta.mjs"].enabled, false);

  await h.setOption("alpha.mjs", "level", 3);
  const saved2 = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
  assert.equal(saved2["alpha.mjs"].options.level, 3);

  assert.equal(h.resolveId("alpha"), "alpha.mjs");
  assert.equal(h.resolveId("ignoto"), null);

  fs.rmSync(dir, { recursive: true, force: true });
});
