import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { backgroundManager, newProcessTree, PROCESS_TAG_ENV } from "../src/core/background.js";
import type { ToolContext } from "../src/core/types.js";
import { bashTool, resolveShell } from "../src/tools/builtin.js";
import { processStopTool } from "../src/tools/process-stop.js";

test("ogni comando porta un tag; con Git Bash il tag serve a ritrovarne i processi", () => {
  const a = newProcessTree("C:\\Program Files\\Git\\bin\\bash.exe"), b = newProcessTree("/bin/bash");
  assert.notEqual(a.tag, b.tag);
  assert.equal(PROCESS_TAG_ENV, "TALOS_PROCESS_TAG");
  assert.equal(Boolean(a.msysShell), process.platform === "win32");
  assert.equal(newProcessTree("powershell.exe").msysShell, undefined);
});

const npmAvailable = (() => { try { execFileSync(process.platform === "win32" ? "npm.cmd" : "npm", ["--version"], { stdio: "ignore", shell: true }); return true; } catch { return false; } })();
const gitBash = process.platform === "win32" && /bash/i.test(resolveShell("true").shell);

test("process_stop ferma anche il server avviato da npm run dev", { skip: !(gitBash && npmAvailable) && "solo Windows con Git Bash e npm" }, async t => {
  const cwd = mkdtempSync(join(tmpdir(), "talos-stop-npm-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const port = 47_000 + Math.floor(Math.random() * 1000);
  writeFileSync(join(cwd, "server.js"), "require('http').createServer((q,s)=>s.end('ok')).listen(Number(process.argv[2]));\n");
  writeFileSync(join(cwd, "package.json"), JSON.stringify({ name: "stop-test", version: "1.0.0", scripts: { dev: `node server.js ${port}` } }));
  const ctx: ToolContext = { cwd, sessionId: "s-stop", env: { ...process.env }, signal: new AbortController().signal, confirm: async () => true };
  const alive = async () => { try { return (await fetch(`http://127.0.0.1:${port}`, { signal: AbortSignal.timeout(1500) })).ok; } catch { return false; } };

  const started = String(await bashTool.handler({ command: "npm run dev", background: true, yield_time_ms: 0 }, ctx));
  const id = /shell\d+/.exec(started)?.[0];
  assert.ok(id, started);
  t.after(() => backgroundManager.kill(id!));
  let up = false;
  for (let i = 0; i < 60 && !(up = await alive()); i += 1) await new Promise(r => setTimeout(r, 250));
  assert.equal(up, true, "il server deve partire");

  const stopped = await processStopTool.handler({ id }, ctx);
  assert.equal(String(stopped), `terminato ${id}`);
  await new Promise(r => setTimeout(r, 1000));
  assert.equal(await alive(), false, "dopo \"terminato\" la porta non deve piu' rispondere");
});
