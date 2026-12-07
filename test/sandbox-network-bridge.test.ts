import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, openSync, closeSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { sandboxProcess } from "../src/core/sandbox.js";
import { sandboxNetworkSeccomp } from "../src/core/sandbox-network-seccomp.js";
import { startSandboxNetworkProxy } from "../src/core/sandbox-network-proxy.js";
import { startSandboxNetworkBridge } from "../src/core/sandbox-network-bridge.js";

test("real Linux namespace reaches allowed HTTP only through the FIFO bridge and cannot open host Unix sockets", async t => {
  if (process.platform !== "linux" || !["x64", "arm64"].includes(process.arch) || !existsSync("/usr/bin/bwrap") || !existsSync("/usr/bin/python3")) { t.skip("Native Linux bridge fixture"); return; }
  const root = mkdtempSync(join(tmpdir(), "sandbox-bridge-")), upstream = createServer((_request, response) => response.end("through approved proxy"));
  await new Promise<void>(done => upstream.listen(0, "127.0.0.1", done));
  const port = (upstream.address() as { port: number }).port;
  const proxy = await startSandboxNetworkProxy(join(root, "proxy.sock"), { allowedDomains: ["allowed.example"], allowedPorts: [port], allowPrivateNetwork: true }, { lookup: async () => [{ address: "127.0.0.1", family: 4 }] });
  const bridge = startSandboxNetworkBridge(proxy.socketPath, root), filter = join(root, "filter.bpf"); writeFileSync(filter, sandboxNetworkSeccomp());
  const python = `import urllib.request,socket,errno\nassert urllib.request.urlopen('http://allowed.example:${port}/',timeout=5).read()==b'through approved proxy'\ntry:\n urllib.request.urlopen('http://denied.example:${port}/',timeout=5)\n raise Exception('Denied host connected')\nexcept urllib.error.HTTPError as e:\n assert e.code==403\ntry:\n socket.create_connection(('127.0.0.1',${port}),timeout=1)\n raise Exception('Direct host connection succeeded')\nexcept OSError: pass\ntry:\n socket.socket(socket.AF_UNIX)\n raise Exception('Unix socket allowed')\nexcept OSError as e:\n assert e.errno==errno.EPERM\nprint('isolated network bridge passed')`;
  const wrapper = sandboxProcess(process.execPath, [bridge.script, "/usr/bin/python3", "-c", python], { cwd: root, env: { ...process.env, TALOS_NO_GLOBAL_CONFIG: "1" }, fsRoots: [] }, { force: true, readOnlyPaths: bridge.paths });
  const fd = openSync(filter, "r");
  try {
    const result = await new Promise<{ code: number | null; stdout: string; stderr: string }>((done, fail) => {
      const child = spawn(wrapper.command, ["--seccomp", "3", ...wrapper.args], { cwd: root, env: wrapper.env, stdio: ["ignore", "pipe", "pipe", fd] });
      let stdout = "", stderr = ""; child.stdout!.on("data", bytes => stdout += bytes); child.stderr!.on("data", bytes => stderr += bytes);
      const timer = setTimeout(() => { child.kill("SIGKILL"); fail(new Error("Bridge timed out: " + stderr)); }, 15000);
      child.on("error", error => { clearTimeout(timer); fail(error); }); child.on("close", code => { clearTimeout(timer); done({ code, stdout, stderr }); });
    });
    assert.equal(result.code, 0, result.stderr); assert.match(result.stdout, /isolated network bridge passed/);
  } finally { closeSync(fd); wrapper.cleanup(); bridge.close(); await proxy.close(); await new Promise<void>(done => upstream.close(() => done())); }
});
