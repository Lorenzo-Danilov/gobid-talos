import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawn } from "node:child_process";
import { HOST_MARK, HOST_SCRIPT, WindowsScriptHost, hostEnabled } from "../src/tools/computer-host.js";

const FAKE_HOST = `
const mark = ${JSON.stringify(HOST_MARK)};
const send = value => process.stdout.write("noise line\\n" + mark + JSON.stringify(value) + "\\n");
let buffer = "";
let starts = Number(process.env.FAKE_HOST_STARTS || 0);
send({ ready: true });
process.stdin.setEncoding("utf8");
process.stdin.on("data", chunk => {
  buffer += chunk;
  let index;
  while ((index = buffer.indexOf("\\n")) >= 0) {
    const request = JSON.parse(buffer.slice(0, index));
    buffer = buffer.slice(index + 1);
    const script = Buffer.from(request.s, "base64").toString("utf8");
    const input = Buffer.from(request.i, "base64").toString("utf8");
    if (script === "hang") continue;
    if (script === "die") process.exit(3);
    if (script === "fail") { send({ id: request.id, ok: false, o: "", e: "rotto" }); continue; }
    if (script === "big") { send({ id: request.id, ok: true, o: Buffer.from("x".repeat(30000)).toString("base64"), e: "" }); continue; }
    send({ id: request.id, ok: true, o: Buffer.from("\\uFEFF" + script + "|" + input + "|" + process.pid).toString("base64"), e: "" });
  }
});
`;

function fixture(t: { after(fn: () => void): void }) {
  const root = mkdtempSync(join(tmpdir(), "talos-host-"));
  const file = join(root, "host.cjs");
  writeFileSync(file, FAKE_HOST);
  let spawned = 0;
  const host = new WindowsScriptHost(() => { spawned++; return spawn(process.execPath, [file], { stdio: ["pipe", "pipe", "pipe"] }); }, 5000);
  t.after(() => { host.close(); rmSync(root, { recursive: true, force: true }); });
  return { host, spawned: () => spawned };
}

test("one persistent host serves sequential scripts with Unicode input and ignores foreign output", async t => {
  const f = fixture(t);
  const first = await f.host.run("uno", { input: "città €" });
  const second = await f.host.run("due");
  assert.equal(first?.ok, true);
  const [script, input, pid] = first!.output!.split("|");
  assert.equal(script, "uno");
  assert.equal(input, "città €");
  assert.equal(second?.output?.split("|")[2], pid);
  assert.equal(f.spawned(), 1);
  const parallel = await Promise.all(["a", "b", "c"].map(name => f.host.run(name)));
  assert.deepEqual(parallel.map(result => result?.output?.split("|")[0]), ["a", "b", "c"]);
});

test("failures, oversized output, timeouts, aborts and crashes are explicit and the host restarts", async t => {
  const f = fixture(t);
  assert.deepEqual(await f.host.run("fail"), { ok: false, error: "rotto" });
  assert.match((await f.host.run("big", { maxOutput: 24000 }))!.error!, /limite/);
  assert.match((await f.host.run("hang", { timeoutMs: 150 }))!.error!, /timeout/);
  const abort = new AbortController();
  const pending = f.host.run("hang", {}, abort.signal);
  setTimeout(() => abort.abort(), 50);
  assert.match((await pending)!.error!, /interrotto/);
  assert.match((await f.host.run("die"))!.error!, /terminato/);
  assert.equal((await f.host.run("dopo"))?.ok, true);
  assert.ok(f.spawned() >= 4);
});

test("a host that cannot start reports unavailable so the caller falls back to single processes", async () => {
  let spawned = 0;
  const host = new WindowsScriptHost(() => { spawned++; return spawn(process.execPath, ["-e", "process.exit(1)"], { stdio: ["pipe", "pipe", "pipe"] }); }, 2000);
  for (let i = 0; i < 4; i++) assert.equal(await host.run("x"), undefined);
  assert.equal(spawned, 3);
  host.close();
});

test("host script keeps console redirection, local scope and the opt-out switch", () => {
  assert.match(HOST_SCRIPT, /\[Console\]::SetOut\(\$captured\)/);
  assert.match(HOST_SCRIPT, /AddScript\(\$script, \$true\)/);
  assert.match(HOST_SCRIPT, /\[Console\]::SetOut\(\$writer\)/);
  assert.equal(hostEnabled({}), true);
  assert.equal(hostEnabled({ TALOS_COMPUTER_HOST: "0" }), false);
});
