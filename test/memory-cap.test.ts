import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { capMemory, commandMemoryMb, memoryNote } from "../src/tools/memory-cap.js";
import { bashTool } from "../src/tools/builtin.js";
import type { ToolContext } from "../src/core/types.js";

const bytes = (mb: number) => `${mb * 1024 * 1024}\n`;

test("the cap comes from the user settings, never from the open project", t => {
  const home = mkdtempSync(join(tmpdir(), "memory-cap-")), conf = join(home, "conf"), env = { TALOS_CONFIG_DIR: conf };
  t.after(() => rmSync(home, { recursive: true, force: true }));
  mkdirSync(conf);
  assert.equal(commandMemoryMb(env), 0);
  for (const [value, expected] of [[2048, 2048], [1, 128], [0, 0], ["molto", 0]] as const) {
    writeFileSync(join(conf, "config.json"), JSON.stringify({ commandMemoryMb: value }));
    assert.equal(commandMemoryMb(env), expected);
  }
  assert.equal(commandMemoryMb({ ...env, TALOS_COMMAND_MEMORY_MB: "512" }), 512);
});

test("the command is wrapped only when the system really applies the cap", async () => {
  const args = ["-c", "echo 'a b'"], base = { mb: 256, env: { PATH: "/prova-si" }, platform: "linux" as const };
  const wrapped = await capMemory("/bin/bash", args, { ...base, probe: async () => bytes(256) });
  assert.equal(wrapped.command, "systemd-run"); assert.equal(wrapped.limitMb, 256);
  assert.deepEqual(wrapped.args.slice(wrapped.args.indexOf("--") + 1), ["/bin/bash", ...args]);
  assert.deepEqual(await capMemory("/bin/bash", args, { ...base, mb: 0, probe: async () => assert.fail() }), { command: "/bin/bash", args });
});

test("without systemd the command still runs and the person is told once per chat", async () => {
  let probes = 0;
  const run = (sessionId: string, probe: () => Promise<string>, platform: NodeJS.Platform = "linux") =>
    capMemory("sh", ["-c", "true"], { mb: 256, env: { PATH: "/prova-no" }, sessionId, platform, probe });
  const first = await run("una", async () => { probes++; throw new Error("ENOENT"); });
  assert.equal(first.command, "sh"); assert.match(first.warning!, /256 MB non applicato/);
  assert.equal((await run("una", async () => { probes++; return "max"; })).warning, undefined);
  assert.match((await run("due", async () => { probes++; return "max"; })).warning!, /non applicato/);
  assert.equal(probes, 1);
  assert.match((await run("tre", async () => bytes(256), "darwin")).warning!, /non applicato/);
});

test("a killed command explains the cap", () => {
  const launch = { command: "x", args: [], limitMb: 256 };
  assert.match(memoryNote(launch, 137, null), /tetto di memoria di 256 MB/); assert.match(memoryNote(launch, null, "SIGKILL"), /256 MB/);
  assert.equal(memoryNote(launch, 0, null), ""); assert.equal(memoryNote(launch, null, null), "");
  assert.equal(memoryNote({ command: "x", args: [] }, 137, null), "");
});

test("bash keeps working with the cap, whether or not the system supports it", async t => {
  const cwd = mkdtempSync(join(tmpdir(), "memory-bash-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const env = { ...process.env, TALOS_CONFIG_DIR: cwd, TALOS_COMMAND_MEMORY_MB: "200" };
  const ctx: ToolContext = { cwd, env, sessionId: "cap", signal: new AbortController().signal, confirm: async () => true };
  const text = async (command: string) => { const out = await bashTool.handler({ command }, ctx); return typeof out === "string" ? out : out.output; };
  assert.match(await text("echo ciao; exit 0"), /^ciao/);
  const supported = (await capMemory("true", [], { mb: 200, env, sessionId: "altro" })).limitMb === 200;
  if (!supported) return;
  const out = await text(`"${process.execPath}" -e 'const a=[];for(let i=0;i<60;i++)a.push(Buffer.alloc(1e7,1))'; echo "esito $?"; exit 137`);
  assert.match(out, /esito 137/); assert.match(out, /tetto di memoria di 200 MB/);
});
