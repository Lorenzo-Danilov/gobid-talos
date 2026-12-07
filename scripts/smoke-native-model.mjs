import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { copyFileSync, chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";

const original = resolve(process.argv[2] ?? ""), root = mkdtempSync(join(tmpdir(), "talos-native-loop-"));
const binary = join(root, basename(original)), config = join(root, "config");
copyFileSync(original, binary); chmodSync(binary, 0o700); mkdirSync(config);
let requests = 0, observed = false, child;
const server = createServer((request, response) => {
  let body = ""; request.setEncoding("utf8"); request.on("data", chunk => { body += chunk; });
  request.on("end", () => {
    try {
      const input = JSON.parse(body); requests++;
      response.writeHead(200, { "Content-Type": "text/event-stream" });
      const message = requests === 1 ? { tool_calls: [{ index: 0, id: "native-program", type: "function", function: {
        name: "run_program", arguments: JSON.stringify({ code: "console.log('NATIVE_LOOP_KERNEL_OK'); return 7;" }) } }] } : { content: "NATIVE_MODEL_LOOP_DONE" };
      if (requests > 1 && JSON.stringify(input.messages).includes("NATIVE_LOOP_KERNEL_OK")) observed = true;
      response.end("data: " + JSON.stringify({ choices: [{ index: 0, delta: message, finish_reason: null }] }) + "\n\ndata: "
        + JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: requests === 1 ? "tool_calls" : "stop" }] }) + "\n\ndata: [DONE]\n\n");
    } catch { response.destroy(); }
  });
});
try {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  writeFileSync(join(config, "config.json"), JSON.stringify({ customProviders: { "custom-native-smoke": { id: "custom-native-smoke", label: "Offline native fixture",
    apiKey: "native-fixture-only", baseUrl: `http://127.0.0.1:${server.address().port}/v1`, models: ["fixture"] } }, compaction: { enabled: false, perRoom: false } }));
  if (process.argv.includes("--sandbox")) writeFileSync(join(config, "sandbox.json"), JSON.stringify({ enabled: true, network: true,
    protectCredentials: true, writePaths: [], denyReadPaths: [], allowedDomains: [], allowedPorts: [80, 443], allowPrivateNetwork: false }));
  const env = { ...process.env, HOME: root, USERPROFILE: root, TALOS_CONFIG_DIR: config, TALOS_NO_GLOBAL_CONFIG: "0", TALOS_NO_UPDATE_CHECK: "1",
    TALOS_NO_LOGIN: "1", TALOS_NO_ONBOARDING: "1", TALOS_DEFAULT_TRUST: "deny", TALOS_MODELS_DEV: "0", TALOS_WORKSPACE_SESSIONS: "0",
    TALOS_COMPUTER_USE: "0", TALOS_AUTO_TITLE: "0", TALOS_CTX_LEARN: "0", TALOS_ROOM_MEMORY: "0", TALOS_TOOL_PROFILE: "standard", TALOS_DEFER_TOOLS: "0" };
  delete env.BUN_BE_BUN; delete env.BUN_OPTIONS; delete env.NODE_OPTIONS;
  let output = "", errors = "";
  child = spawn(binary, ["--print", "--yolo", "--model", "custom-native-smoke/fixture", "Exercise the native fixture tool"], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout.on("data", chunk => { output += chunk; }); child.stderr.on("data", chunk => { errors += chunk; });
  const timer = setTimeout(() => child.kill("SIGKILL"), 30000);
  const code = await new Promise((resolve, reject) => { child.once("exit", resolve); child.once("error", reject); }).finally(() => clearTimeout(timer));
  assert.equal(code, 0, errors + output); assert.ok(requests >= 2); assert.ok(observed, "Provider did not receive the real kernel result");
  assert.match(output, /NATIVE_MODEL_LOOP_DONE/);
  console.log("PASS: relocated native CLI, local SSE provider, real run_program subprocess, tool-result round trip and clean exit" + (process.argv.includes("--sandbox") ? " with native network sandbox" : ""));
} finally { child?.kill("SIGKILL"); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); rmSync(root, { recursive: true, force: true }); }
