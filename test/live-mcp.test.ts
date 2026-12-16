import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LiveControlServer } from "../src/live/live-server.js";
import { listLiveInstances, newLiveInstance, registerLiveInstance } from "../src/live/live-registry.js";
import { TalosLiveMcp } from "../src/live/live-mcp.js";
import { LIVE_APP_MIME, LIVE_APP_URI } from "../src/live/live-app.js";
import { liveInputRefusal, liveKeySequence, type LiveHost, type LiveMessage, type LiveTab } from "../src/live/live-protocol.js";
import { liveMessages } from "../src/live/live-conversation.js";

function fakeHost() {
  const listeners = new Set<() => void>();
  const messages: Record<string, LiveMessage[]> = { main: [], "chat:a": [] };
  let tabs: LiveTab[] = [
    { id: "main", title: "Principale", kind: "main", running: false, activity: "", viewed: true },
    { id: "chat:a", title: "Analisi RAM", kind: "chat", running: false, activity: "", viewed: false },
  ];
  const submitted: { tab: string; text: string; origin: string }[] = [];
  const keys: string[] = [];
  let panel = false, screen = ["> "];
  const later = (ms: number, change: () => void) => setTimeout(change, ms);
  const set = (id: string, patch: Partial<LiveTab>) => { tabs = tabs.map(tab => tab.id === id ? { ...tab, ...patch } : tab); for (const l of listeners) l(); };
  const host: LiveHost = {
    state: () => ({ cwd: "/p", title: "Principale", model: "m", permissions: "default", viewed: tabs.find(tab => tab.viewed)!.id, waitingForUser: false, panelOpen: panel, tabs }),
    read: (tab, limit) => messages[tab]?.slice(-limit),
    submit: (tab, text, origin) => {
      submitted.push({ tab, text, origin });
      if (text === "/model") { later(30, () => { panel = true; screen = [" /model", " > anthropic/claude"]; }); return { ok: true }; }
      messages[tab]!.push({ role: "user", text });
      set(tab, { running: true, activity: "Sta scrivendo" });
      setTimeout(() => { messages[tab]!.push({ role: "assistant", text: `fatto: ${text}` }); set(tab, { running: false, activity: "" }); }, 30);
      return { ok: true };
    },
    view: tab => { tabs = tabs.map(entry => ({ ...entry, viewed: entry.id === tab })); return true; },
    newChat: async () => "chat:new", resume: async id => `chat:${id}`, close: tab => tab !== "main", stop: () => true,
    saved: () => [{ id: "s-1", title: "vecchia" }], commands: () => [{ name: "model", description: "" }],
    memories: (name, query) => ({ index: name || query ? "" : "- [Brand](brand.md)", memories: [{ name: "brand", description: "GobidGroup", type: "project", ...(name ? { body: "solo GobidGroup" } : {}) }] }),
    models: async () => ({ model: "anthropic/claude", effort: "high", efforts: ["low", "high"], models: ["anthropic/claude", "openai/gpt"] }),
    vault: () => ["DB_PASSWORD"],
    screen: () => screen,
    keys: sequence => {
      keys.push(sequence);
      if (panel && sequence === "\x1b") { later(20, () => { screen = [" /model", " closing"]; }); later(70, () => { panel = false; screen = ["> "]; }); }
      return { ok: true };
    },
    frame: () => ({ columns: 40, rows: 2, lines: ["\x1b[48;2;17;31;36m\x1b[1m Talos\x1b[0m\x1b[20G\x1b]8;;talos-session:main\x1b\\ 1 Main \x1b]8;;\x1b\\", "> <b>x</b> 中文"], cursor: { row: 2, col: 3 }, background: "#111f24", foreground: "#e8ebef" }),
    subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); },
  };
  return { host, submitted, keys };
}

async function live() {
  const dir = mkdtempSync(join(tmpdir(), "talos-live-"));
  const env = { TALOS_LIVE_DIR: dir } as NodeJS.ProcessEnv;
  const fake = fakeHost();
  const instance = newLiveInstance(env, "/p", "test");
  const unregister = registerLiveInstance(instance, env);
  const server = new LiveControlServer(fake.host, { token: instance.token, settle: { quietMs: 60, firstChangeMs: 150, capMs: 600 } });
  await server.listen(instance.socket);
  const notifications: Record<string, unknown>[] = [];
  const mcp = new TalosLiveMcp(env, message => notifications.push(message as Record<string, unknown>));
  let id = 0;
  const rpc = async (method: string, params: Record<string, unknown> = {}) => (await mcp.handle({ jsonrpc: "2.0", id: ++id, method, params })) as { result?: any; error?: any };
  const call = async (name: string, args: Record<string, unknown> = {}) => (await rpc("tools/call", { name, arguments: args })).result;
  const close = () => { mcp.close(); server.close(); unregister(); rmSync(dir, { recursive: true, force: true }); };
  return { env, instance, fake, rpc, call, notifications, close };
}

test("talos mcp advertises the MCP App: ui resource, html with the app profile, tools linked to it", async () => {
  const t = await live();
  try {
    const init = await t.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "claude-ai", title: "Claude Desktop" } });
    assert.ok(init.result.capabilities.resources && init.result.capabilities.tools);
    const resources = (await t.rpc("resources/list")).result.resources;
    assert.deepEqual(resources.map((r: { uri: string; mimeType: string }) => [r.uri, r.mimeType]), [[LIVE_APP_URI, LIVE_APP_MIME], ["talos://guide", "text/markdown"]]);
    const read = (await t.rpc("resources/read", { uri: LIVE_APP_URI })).result.contents[0];
    assert.equal(read.mimeType, LIVE_APP_MIME);
    assert.match(read.text, /<!doctype html>/);
    assert.match(read.text, /ui\/initialize/);
    assert.match(read.text, /talos_app_poll/);
    assert.match(read.text, /talos_app_input/);
    assert.doesNotMatch(read.text, /innerHTML/);
    assert.ok((await t.rpc("resources/read", { uri: "ui://other" })).error);
    const tools = (await t.rpc("tools/list")).result.tools as { name: string; _meta?: { ui?: { resourceUri?: string; visibility?: string[] } } }[];
    for (const name of ["talos_show", "talos_new_chat", "talos_resume"]) assert.equal(tools.find(tool => tool.name === name)?._meta?.ui?.resourceUri, LIVE_APP_URI, name);
    assert.deepEqual(tools.find(tool => tool.name === "talos_app_poll")?._meta?.ui?.visibility, ["app"]);
    assert.ok(tools.length <= 13, `few tools: ${tools.length}`);
    for (const tool of tools as unknown as { name: string; description: string }[]) assert.ok(tool.description.length <= 200, tool.name);
    const talos = tools.find(tool => tool.name === "talos") as unknown as { inputSchema: { properties: { action: { enum: string[] } } } };
    assert.deepEqual(talos.inputSchema.properties.action.enum, ["state", "screen", "keys", "send", "models", "read", "wait", "switch", "stop"]);
  } finally { t.close(); }
});

test("talos_send types into the live tab with the client origin, waits for the turn and returns the reply; the app sees actions", async () => {
  const t = await live();
  try {
    await t.rpc("initialize", { clientInfo: { name: "claude-ai", title: "Claude Desktop" } });
    const sent = await t.call("talos", { action: "send", text: "conta i file", tab: "2" });
    assert.equal(sent.isError, undefined, JSON.stringify(sent));
    assert.equal(sent.structuredContent.finished, true);
    assert.equal(sent.structuredContent.reply, "fatto: conta i file");
    assert.deepEqual(t.fake.submitted, [{ tab: "chat:a", text: "conta i file", origin: "Claude Desktop" }]);
    const end = t.notifications.find(n => n["method"] === "notifications/message") as { params: { data: { event: string; tab: string; reply: string } } } | undefined;
    assert.equal(end?.params.data.event, "turn_end");
    assert.equal(end?.params.data.tab, "chat:a");
    const poll = (await t.call("talos_app_poll")).structuredContent;
    assert.equal(poll.state.viewed, "main");
    assert.deepEqual(poll.actions.map((a: { tool: string; ok: boolean }) => [a.tool, a.ok]), [["talos_send", true]]);
    assert.equal(poll.frame.background, "#111f24");
    assert.deepEqual(poll.frame.cursor, { row: 2, col: 3 });
    const first = poll.frame.lines[0] as { t: string; bg?: string; b?: number; h?: string }[];
    assert.deepEqual(first[0], { t: " Talos", bg: "#111f24", b: 1 });
    assert.equal(first.map(run => run.t).join(""), " Talos" + " ".repeat(13) + " 1 Main ");
    assert.equal(first.at(-1)?.h, "talos-session:main");
    assert.equal(poll.frame.lines[1].map((run: { t: string }) => run.t).join(""), "> <b>x</b> 中文");
    const same = (await t.call("talos_app_poll", { rev: poll.frame.rev, wait_ms: 60 })).structuredContent.frame;
    assert.deepEqual([same.rev, same.base, same.changes, same.lines], [poll.frame.rev, poll.frame.rev, [], undefined], "an unchanged frame sends no rows");
    await t.call("talos_app_input", { keys: ["h", "i", "click@3,1", "wheelup@5,2"] });
    assert.equal(t.fake.keys.at(-1), "hi\x1b[<0;3;1M\x1b[<0;3;1m\x1b[<64;5;2M");
    assert.equal((await t.call("talos_app_poll")).structuredContent.actions.length, 1, "the view's own input is not listed as a Claude action");
    const refused = await t.call("talos", { action: "send", text: "! rm -rf ." });
    assert.equal(refused.isError, true);
    assert.equal((await t.call("talos", { action: "send", text: "/permissions" })).isError, true);
    assert.equal((await t.call("talos", { action: "nope" })).isError, true);
    assert.equal(t.fake.submitted.length, 1);
    const instances = (await t.call("talos_instances")).structuredContent.instances;
    assert.equal(instances[0].instance, t.instance.id);
    assert.equal((await t.call("talos", { action: "switch", tab: "Analisi RAM" })).structuredContent.tab, "chat:a");
  } finally { t.close(); }
});

test("memories, models, vault names and the guide are reachable; the guide is also a resource", async () => {
  const t = await live();
  try {
    const memories = (await t.call("talos_memories")).structuredContent;
    assert.equal(memories.index, "- [Brand](brand.md)");
    assert.equal((await t.call("talos_memories", { name: "brand" })).structuredContent.memories[0].body, "solo GobidGroup");
    assert.deepEqual((await t.call("talos", { action: "models" })).structuredContent.models, ["anthropic/claude", "openai/gpt"]);
    assert.equal((await t.call("talos", { action: "models" })).structuredContent.screen, undefined);
    assert.deepEqual((await t.call("talos", { action: "models", screen: true })).structuredContent.screen, ["> "]);
    const state = (await t.call("talos", { action: "state", screen: true })).structuredContent;
    assert.deepEqual([state.viewed, state.panelOpen, state.screen], ["main", false, ["> "]]);
    const vault = (await t.call("talos_vault")).structuredContent;
    assert.deepEqual(vault.names, ["DB_PASSWORD"]);
    assert.ok(!JSON.stringify(vault).includes("secret-value"));
    const guide = (await t.call("talos_guide")).content[0].text as string;
    for (const topic of ["talos_show", "action=send", "action=keys", "screen=true", "panelOpen", "/model", "/import", "/plugins", "/extensions", "/voult", "wsl.exe"]) assert.ok(guide.includes(topic), topic);
    assert.equal((await t.rpc("resources/read", { uri: "talos://guide" })).result.contents[0].text, guide);
    assert.match((await t.rpc("resources/read", { uri: LIVE_APP_URI })).result.contents[0].text, /talos_guide/);
    await t.call("talos", { action: "send", text: "/model openai/gpt", wait: false });
    assert.equal(t.fake.submitted.at(-1)?.text, "/model openai/gpt");
  } finally { t.close(); }
});

test("a wrong token is refused and dead instances leave the registry", async () => {
  const t = await live();
  try {
    const { connectLive } = await import("../src/live/live-client.js");
    await assert.rejects(connectLive({ ...t.instance, token: "bad" }));
    assert.equal(listLiveInstances(t.env, () => false).length, 0);
  } finally { t.close(); }
});

test("input filters, key names and conversation conversion", () => {
  assert.equal(liveInputRefusal("> ls"), "shell");
  assert.equal(liveInputRefusal("/permissions bypass"), "permissions");
  assert.equal(liveInputRefusal("/voult"), undefined);
  assert.equal(liveInputRefusal("/model"), undefined);
  assert.equal(liveKeySequence(["down", "enter"]), "\x1b[B\r");
  assert.equal(liveKeySequence(["\x03"]), undefined);
  assert.equal(liveKeySequence(["click@x,1"]), undefined);
  const messages = liveMessages([
    { role: "user", content: [{ type: "text", text: "ciao" }] },
    { role: "assistant", content: [{ type: "text", text: "leggo" }, { type: "tool_call", id: "1", name: "read_file", input: { path: "a" } }] },
    { role: "user", content: [{ type: "tool_result", callId: "1", output: "x", isError: false }] },
  ], 10);
  assert.deepEqual(messages.map(m => m.role), ["user", "assistant", "tool", "tool"]);
});

test("socket paths too long for unix sockets fall back to a short private folder", async () => {
  const { liveSocketPath } = await import("../src/live/live-registry.js");
  const id = "00000000-0000-0000-0000-000000000000";
  assert.equal(liveSocketPath("/home/u/.talos/live", id, "linux"), `/home/u/.talos/live/${id}.sock`);
  const long = liveSocketPath("/tmp/" + "x".repeat(150), id, "linux");
  assert.ok(Buffer.byteLength(long) <= 100 && long.endsWith(`${id}.sock`), long);
  assert.match(liveSocketPath("/any", id, "win32"), /^\\\\\.\\pipe\\talos-live-/);
});

test("frame patches carry only the changed rows against the known revision", async () => {
  const { framePatch, frameRevision } = await import("../src/live/live-frame.js");
  const before = { columns: 10, rows: 3, lines: ["a", "b", "c"], background: "#000000", foreground: "#ffffff" };
  const after = { ...before, lines: ["a", "\x1b[1mB\x1b[0m", "c"] };
  const patch = framePatch(after, frameRevision(after), { rev: frameRevision(before), lines: before.lines });
  assert.equal(patch.base, frameRevision(before));
  assert.deepEqual(patch.changes, [[1, [{ t: "B", b: 1 }]]]);
  assert.equal(patch.lines, undefined);
  assert.equal(framePatch(after, "r", { rev: "x", lines: ["a"] }).lines?.length, 3, "a different size sends the whole frame");
  assert.notEqual(frameRevision(before), frameRevision(after));
});

test("the live view keeps the cell proportions and crops instead of squashing small panels", async () => {
  const { terminalFit, liveAppHtml } = await import("../src/live/live-app.js");
  const small = terminalFit(364, 150, 150, 40, 1);
  assert.ok(small.ch >= 12, "readable rows");
  assert.equal(Math.round(small.cw / small.ch * 100), 48);
  assert.ok(small.rows * small.ch <= 150 && small.columns * small.cw <= 364 + 1e-6);
  assert.equal(small.rowOffset, 40 - small.rows, "the bottom rows with the composer stay visible");
  const large = terminalFit(1324, 900, 150, 40, 2);
  assert.deepEqual([large.rows, large.columns, large.rowOffset], [40, 150, 0]);
  assert.equal(Math.round(large.cw / large.ch * 100), 48);
  assert.ok(large.columns * large.cw <= 1324 && large.rows * large.ch <= 900);
  assert.match(liveAppHtml(), /const terminalFit = function terminalFit|const terminalFit = function/);
});

test("a slash command that opens a panel returns it at once and keys return the screen only after it settles", async () => {
  const t = await live();
  try {
    const opened = (await t.call("talos", { action: "send", text: "/model" })).structuredContent;
    assert.deepEqual([opened.sent, opened.panelOpen, opened.lines], [true, true, [" /model", " > anthropic/claude"]]);
    assert.equal(opened.finished, undefined, "no waiting for a turn that never starts");
    const quick = (await t.call("talos", { action: "send", text: "/model", wait: false })).structuredContent;
    assert.equal(quick.panelOpen, true);
    const started = Date.now();
    const closed = (await t.call("talos", { action: "keys", keys: ["escape"] })).structuredContent;
    assert.deepEqual([closed.lines, closed.panelOpen, closed.waitingForUser], [["> "], false, false], "the screen after the panel closed, not the one before");
    assert.ok(Date.now() - started < 600, "bounded by the cap");
    const poll = (await t.call("talos_app_poll")).structuredContent;
    assert.deepEqual(poll.actions.map((a: { tool: string }) => a.tool), ["talos_send", "talos_send", "talos_keys"]);
  } finally { t.close(); }
});
