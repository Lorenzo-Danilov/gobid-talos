import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { sandboxBackend, sandboxPolicy, saveSandboxPolicy } from "../src/core/sandbox.js";
import { bashTool } from "../src/tools/builtin.js";

const quote = (value: string) => "'" + value.replace(/'/g, "'\\''") + "'";
test("the actual Bash tool enforces domain rules even if a command overrides proxy environment variables", async t => {
  if (process.platform !== "linux" || !sandboxBackend() || !existsSync("/usr/bin/python3")) { t.skip("Native Linux network sandbox"); return; }
  const cwd = mkdtempSync(join(tmpdir(), "network-tool-")), env = { ...process.env, TALOS_CONFIG_DIR: join(cwd, "config"), TALOS_NO_GLOBAL_CONFIG: "0", TALOS_SANDBOX: "1", TALOS_SANDBOX_NETWORK: "1" };
  let requests = 0; const server = createServer((_request, response) => { requests++; response.end("approved tool request"); });
  await new Promise<void>(done => server.listen(0, "127.0.0.1", done));
  const port = (server.address() as { port: number }).port;
  saveSandboxPolicy(env, { enabled: true, network: true, protectCredentials: true, writePaths: [], denyReadPaths: [], allowedDomains: ["127.0.0.1"], allowedPorts: [port], allowPrivateNetwork: true });
  const code = `import urllib.request,os\nu='http://127.0.0.1:${port}/'\nassert urllib.request.urlopen(u,timeout=4).read()==b'approved tool request'\nos.environ['NO_PROXY']='*'\nos.environ['no_proxy']='*'\ntry:\n urllib.request.build_opener(urllib.request.ProxyHandler()).open(u,timeout=1)\n raise Exception('Direct network escaped')\nexcept OSError: pass\nprint('tool network enforced')`;
  try {
    const result = await bashTool.handler({ command: "/usr/bin/python3 -c " + quote(code), timeout_seconds: 10 }, { cwd, env, sessionId: "network-integration", signal: new AbortController().signal, confirm: async () => true });
    assert.equal(typeof result === "object" && result.isError, false, JSON.stringify(result)); assert.match(JSON.stringify(result), /tool network enforced/); assert.equal(requests, 1);
    saveSandboxPolicy(env, { ...sandboxPolicy(env), allowedDomains: [] });
    const denied = await bashTool.handler({ command: "/usr/bin/python3 -c " + quote(`import urllib.request;urllib.request.urlopen('http://127.0.0.1:${port}/',timeout=3)`), timeout_seconds: 5 }, { cwd, env, signal: new AbortController().signal, confirm: async () => true });
    assert.equal(typeof denied === "object" && denied.isError, true); assert.equal(requests, 1);
  } finally { await new Promise<void>(done => server.close(() => done())); }
});

test("the persistent JavaScript kernel starts behind the same default-deny network bridge", async t => {
  if (process.platform !== "linux" || !sandboxBackend()) { t.skip("Native Linux kernel network sandbox"); return; }
  const { runProgramTool, disposeProgramKernels } = await import("../src/tools/program.js");
  const { ToolRegistry } = await import("../src/tools/registry.js");
  const cwd = mkdtempSync(join(tmpdir(), "network-kernel-")), env = { ...process.env, TALOS_CONFIG_DIR: join(cwd, "config"), TALOS_NO_GLOBAL_CONFIG: "0", TALOS_SANDBOX: "1", TALOS_SANDBOX_NETWORK: "1" };
  saveSandboxPolicy(env, { enabled: true, network: true, protectCredentials: true, writePaths: [], denyReadPaths: [], allowedDomains: [] });
  const ctx = { cwd, env, sessionId: "network-kernel", signal: new AbortController().signal, confirm: async () => true, tools: new ToolRegistry() };
  try {
    const first = await runProgramTool.handler({ code: "state.number = 41; return state.number + 1" }, ctx);
    assert.equal(typeof first === "object" && first.isError, false, JSON.stringify(first)); assert.match(JSON.stringify(first), /42/);
    const second = await runProgramTool.handler({ code: "return state.number + 2" }, ctx);
    assert.equal(typeof second === "object" && second.isError, false, JSON.stringify(second)); assert.match(JSON.stringify(second), /43/);
  } finally { disposeProgramKernels(); await new Promise(done => setTimeout(done, 100)); }
});

test("a detached shell retains its network relay after the originating turn is cancelled", async t => {
  if (process.platform !== "linux" || !sandboxBackend() || !existsSync("/usr/bin/python3")) { t.skip("Native Linux detached network sandbox"); return; }
  const { backgroundManager } = await import("../src/core/background.js");
  const cwd = mkdtempSync(join(tmpdir(), "network-detached-")), env = { ...process.env, TALOS_CONFIG_DIR: join(cwd, "config"), TALOS_NO_GLOBAL_CONFIG: "0", TALOS_SANDBOX: "1", TALOS_SANDBOX_NETWORK: "1" };
  let requests = 0; const server = createServer((_request, response) => { requests++; response.end("after detach"); });
  await new Promise<void>(done => server.listen(0, "127.0.0.1", done));
  const port = (server.address() as { port: number }).port;
  saveSandboxPolicy(env, { enabled: true, network: true, protectCredentials: true, writePaths: [], denyReadPaths: [], allowedDomains: ["127.0.0.1"], allowedPorts: [port], allowPrivateNetwork: true });
  const controller = new AbortController(); let task: ReturnType<typeof backgroundManager.get>;
  try {
    const code = `import time,urllib.request;time.sleep(.15);print(urllib.request.urlopen('http://127.0.0.1:${port}/',timeout=3).read().decode())`;
    const result = await bashTool.handler({ command: "/usr/bin/python3 -c " + quote(code), background: true, yield_time_ms: 0 }, { cwd, env, sessionId: "network-detached", signal: controller.signal, confirm: async () => true });
    assert.match(String(result), /comando in background/);
    task = backgroundManager.list().find(row => row.sessionId === "network-detached"); assert.ok(task);
    controller.abort();
    const until = Date.now() + 5000; while (backgroundManager.get(task.id)?.status === "running" && Date.now() < until) await new Promise(done => setTimeout(done, 10));
    assert.equal(backgroundManager.get(task.id)?.status, "done"); assert.equal(requests, 1); assert.match(backgroundManager.get(task.id)?.output ?? "", /after detach/);
  } finally { if (task?.status === "running") backgroundManager.kill(task.id); await new Promise<void>(done => server.close(() => done())); }
});
