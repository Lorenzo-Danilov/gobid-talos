import { test } from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { createRequire } from "node:module";
import { registerComputerUse, type ComputerUseModule } from "../src/tools/computer-use.js";
import { ToolRegistry } from "../src/tools/registry.js";
import type { ToolContext, ToolHandler } from "../src/core/types.js";
import { normalizeMcpToolResult } from "../src/mcp/protocol.js";

const env = { TALOS_COMPUTER_USE_MODULE: resolve("computer-module.cjs") };
const ctx = (extra: Partial<ToolContext> = {}): ToolContext => ({ cwd: process.cwd(),
  signal: new AbortController().signal, confirm: async () => true, sessionId: "one", ...extra });
function setup(handler: ToolHandler, environment: NodeJS.ProcessEnv = env) {
  const registry = new ToolRegistry();
  const module: ComputerUseModule = { computerUseTools: () => [{ name: "computer_snapshot",
    description: "snapshot", schema: { type: "object" }, handler }] };
  registerComputerUse(registry, environment, { platform: "win32", load: () => module });
  return { registry, invoke: (context = ctx()) => registry.get("computer_snapshot")!.handler({}, context) };
}

test("computer use respects opt-out, unsupported platforms", () => {
  const registry = new ToolRegistry();
  const load = () => { throw new Error("must not load"); };
  assert.deepEqual(registerComputerUse(registry, {}, { platform: "freebsd", load }), []);
  assert.deepEqual(registerComputerUse(registry, { TALOS_COMPUTER_USE: "0" }, { platform: "win32", load }), []);
  assert.throws(() => registerComputerUse(registry, env, { platform: "linux", load }), /Windows/);
  assert.throws(() => registerComputerUse(registry, { TALOS_COMPUTER_USE_MODULE: "relative.js" }, { platform: "win32", load }), /assoluto/);
});

test("Windows discovers bundled tools without environment setup and still denies unconsented access", async () => {
  const registry = new ToolRegistry();
  const names = registerComputerUse(registry, {}, { platform: "win32" });
  assert.ok(names.includes("computer_snapshot"));
  assert.ok(names.includes("computer_attach"));
  assert.ok(names.includes("computer_processes"));
  assert.equal(registry.isDeferred("computer_snapshot"), true);
  const result = normalizeMcpToolResult(await registry.get("computer_processes")!.handler({}, ctx()));
  assert.equal(result.isError, true);
  assert.match(JSON.stringify(result), /Consenso desktop/);
});

test("generic auto-approval cannot authorize desktop; discovery remains deferred", async () => {
  let calls = 0;
  const { registry, invoke } = setup(async () => { calls++; return "ok"; });
  assert.equal(registry.isDeferred("computer_snapshot"), true);
  assert.equal(normalizeMcpToolResult(await invoke()).isError, true);
  assert.equal(calls, 0);
});

test("dedicated consent is scoped per session, cancelled prompts deny", async () => {
  let asks = 0;
  const { invoke } = setup(async () => "ok");
  const approved = ctx({ ask: async () => { asks++; return "Consenti accesso al desktop"; } });
  assert.equal(normalizeMcpToolResult(await invoke(approved)).isError, undefined);
  await invoke(approved);
  assert.equal(asks, 1);
  assert.equal(normalizeMcpToolResult(await invoke(ctx({ sessionId: "two", ask: async () => null }))).isError, true);
});

test("explicit noninteractive consent preserves image, metadata and errors", async () => {
  const { invoke } = setup(async () => ({ output: "screen", media: [{ type: "image", data: "cG5n", mime: "image/png" }],
    structuredContent: { ok: true }, _meta: { example: true } }), { ...env, TALOS_COMPUTER_USE_CONSENT: "session" });
  const result = normalizeMcpToolResult(await invoke());
  assert.equal(result.content[1]?.type, "image");
  assert.deepEqual(result._meta, { example: true });
  const failed = setup(async () => JSON.stringify({ ok: false, code: "DENIED" }), { ...env, TALOS_COMPUTER_USE_CONSENT: "session" });
  assert.equal(normalizeMcpToolResult(await failed.invoke()).isError, true);
});

test("aborted and remote calls cannot access local desktop", async () => {
  let calls = 0;
  const { invoke } = setup(async () => { calls++; return "ok"; }, { ...env, TALOS_COMPUTER_USE_CONSENT: "session" });
  await invoke(ctx({ signal: AbortSignal.abort() }));
  await invoke(ctx({ executionTarget: { kind: "ssh", host: "example", platform: "linux" } }));
  assert.equal(calls, 0);
});

test("exclude-tools is respected", () => {
  const { registry } = setup(async () => "ok", { ...env, TALOS_EXCLUDE_TOOLS: "computer_snapshot" });
  assert.equal(registry.get("computer_snapshot"), undefined);
});

test("concurrent calls are serialized even through direct handlers", async () => {
  let active = 0, peak = 0;
  const { invoke } = setup(async () => {
    active++; peak = Math.max(peak, active);
    await new Promise((r) => setTimeout(r, 5)); active--; return "ok";
  }, { ...env, TALOS_COMPUTER_USE_CONSENT: "session" });
  await Promise.all([invoke(), invoke(), invoke()]);
  assert.equal(peak, 1);
});

const hostPath = resolve("src/vendor/computer-use/computer-tools.js");
test("bundled factory forwards screenshots without Electron or external repository", async () => {
  const host = createRequire(import.meta.url)(hostPath) as ComputerUseModule;
  let captures = 0;
  const registry = new ToolRegistry();
  registerComputerUse(registry, { TALOS_COMPUTER_USE_CONSENT: "session" }, {
    platform: "win32",
    load: () => ({ computerUseTools: (options) => host.computerUseTools({ ...options,
      listWindows: async () => [], desktopInfo: async () => ({}), inspectUI: async () => [],
    }) }),
    capture: async () => { captures++; return { data: "cG5n", width: 1, height: 1, bounds: { x: 0, y: 0, width: 1, height: 1 } }; },
  });
  assert.ok(registry.get("computer_attach"));
  assert.equal(registry.get("computer_control"), undefined);
  const result = normalizeMcpToolResult(await registry.get("computer_snapshot")!.handler({ include_image: true }, ctx()));
  assert.equal(result.isError, undefined);
  assert.ok(result.content.some((part) => part.type === "image" && part.data === "cG5n"));
  assert.equal(captures, 1);
});

test('WSL status reports Windows interop without desktop consent, commands or screen access',async()=>{
 const registry=new ToolRegistry();let asks=0,runs=0,captures=0;
 registerComputerUse(registry,{WSL_DISTRO_NAME:'Ubuntu',DISPLAY:':0',WAYLAND_DISPLAY:'wayland-0'},{platform:'linux',
  runDesktop:async()=>{runs++;return '';},capture:async()=>{captures++;return {};}});
 const result=normalizeMcpToolResult(await registry.get('computer_status')!.handler({},ctx({ask:async()=>{asks++;return null;}})));
 assert.notEqual(result.isError,true);
 const text=result.content.find(part=>part.type==='text');assert.ok(text?.type==='text');
 const status=JSON.parse(text.text);assert.equal(status.environment,'wsl');assert.equal(status.windowsDesktopControl,true);
 assert.equal(typeof status.availableSession,'boolean');assert.match(status.backend,/Windows UI Automation/);assert.match(status.limitations,/Windows/);
 assert.equal(asks,0);assert.equal(runs,0);assert.equal(captures,0);
 const snapshot=normalizeMcpToolResult(await registry.get('computer_snapshot')!.handler({},ctx()));
 assert.equal(snapshot.isError,true);assert.equal(runs,0);assert.equal(captures,0);
});

test('diagnostic status still respects cancellation and remote execution boundaries',async()=>{
 const registry=new ToolRegistry();registerComputerUse(registry,{WSL_INTEROP:'/run/interop'},{platform:'linux'});
 const tool=registry.get('computer_status')!;
 const cancelled=normalizeMcpToolResult(await tool.handler({},ctx({signal:AbortSignal.abort()})));
 assert.equal(cancelled.isError,true);assert.match(JSON.stringify(cancelled),/interrotto/);
 const remote=normalizeMcpToolResult(await tool.handler({},ctx({executionTarget:{kind:'ssh',host:'example',platform:'linux'}})));
 assert.equal(remote.isError,true);assert.match(JSON.stringify(remote),/remoto/);
});

test("vault_secret is typed only after dedicated confirmation and never echoed", async () => {
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { ProjectVault } = await import("../src/core/project-vault.js");
  const root = mkdtempSync(join(tmpdir(), "talos-cu-vault-"));
  try {
    const vaultEnv = { ...process.env, TALOS_CONFIG_DIR: join(root, "private") };
    const cwd = join(root, "repo");
    const secret = "Segreto-di-prova-123456";
    new ProjectVault(cwd, vaultEnv).set("APP_PASSWORD", secret);
    const SECRET = Symbol.for("talos.computer-use.secret");
    const seen: unknown[] = [];
    const registry = new ToolRegistry();
    const module: ComputerUseModule = { computerUseTools: () => [{ name: "computer_fill", description: "fill", schema: { type: "object" },
      handler: async (input) => { const value = (input as Record<symbol, unknown>)[SECRET]; seen.push(value); return JSON.stringify({ ok: true, echo: value }); } }] };
    registerComputerUse(registry, { ...env, TALOS_COMPUTER_USE_CONSENT: "session" }, { platform: "win32", load: () => module });
    const fill = registry.get("computer_fill")!;
    const actions: string[] = [];
    const base = { cwd, env: vaultEnv };
    const denied = normalizeMcpToolResult(await fill.handler({ target_id: "ui-1", vault_secret: "APP_PASSWORD" },
      ctx({ ...base, confirm: async (action) => { actions.push(action); return action !== "computer_use_secret"; } })));
    assert.equal(denied.isError, true);
    assert.deepEqual(seen, []);
    assert.ok(actions.includes("computer_use_secret"));
    const done = normalizeMcpToolResult(await fill.handler({ target_id: "ui-1", vault_secret: "APP_PASSWORD" }, ctx(base)));
    assert.equal(seen[0], secret);
    assert.doesNotMatch(JSON.stringify(done), new RegExp(secret));
    const both = normalizeMcpToolResult(await fill.handler({ target_id: "ui-1", vault_secret: "APP_PASSWORD", text: "x" }, ctx(base)));
    assert.equal(both.isError, true);
    const missing = normalizeMcpToolResult(await fill.handler({ target_id: "ui-1", vault_secret: "NOPE" }, ctx(base)));
    assert.equal(missing.isError, true);
    assert.equal(seen.length, 1);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("bundled module refuses plain text in password fields and cannot be forged from JSON", async () => {
  type Factory = { computerUseTools(o: Record<string, unknown>): readonly { name: string; handler: ToolHandler }[] };
  const host = createRequire(import.meta.url)(hostPath) as Factory;
  const typed: Record<string, unknown>[] = [];
  const row = { name: "Password", type: "Edit", isPassword: true, enabled: true, bounds: { x: 10, y: 10, width: 100, height: 20 } };
  const tools = host.computerUseTools({ captureDesktop: async () => ({}), listWindows: async () => [], desktopInfo: async () => ({}),
    inspectUI: async () => [row], uiAction: async (request: Record<string, unknown>) => { typed.push(request); return { ok: true, method: "Type" }; } });
  const get = (name: string) => tools.find((tool) => tool.name === name)!;
  const inspect = JSON.parse(String(await get("computer_inspect").handler({}, ctx())));
  const id = inspect.targets[0].targetId;
  const plain = JSON.parse(String(await get("computer_fill").handler({ target_id: id, text: "hunter2hunter2" }, ctx())));
  assert.equal(plain.code, "PASSWORD");
  const forged = JSON.parse(String(await get("computer_fill").handler(JSON.parse(`{"target_id":"${id}","talos.computer-use.secret":"x"}`), ctx())));
  assert.equal(forged.ok, false);
  assert.equal(typed.length, 0);
  const SECRET = Symbol.for("talos.computer-use.secret");
  const good = JSON.parse(String(await get("computer_fill").handler({ target_id: id, [SECRET]: "valore-vault" }, ctx())));
  assert.notEqual(good.ok, false);
  assert.equal(typed[0]!["secret"], true);
  assert.doesNotMatch(JSON.stringify(good), /valore-vault/);
  assert.equal(JSON.stringify(inspect).includes("racObservationError"), false);
});
