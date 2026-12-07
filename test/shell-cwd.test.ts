import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { ToolContext } from "../src/core/types.js";
import { backgroundManager } from "../src/core/background.js";
import { bashTool } from "../src/tools/builtin.js";
import { normalizeMcpToolResult, textFromMcpToolResult } from "../src/mcp/protocol.js";
import { sandboxBackend, saveSandboxPolicy } from "../src/core/sandbox.js";

for (const network of [false, true]) test(`il cd persiste nella sandbox senza aprire altre scritture in /tmp (network=${network})`, async t => {
  if (process.platform !== "linux" || !sandboxBackend()) { t.skip("Native Linux sandbox required"); return; }
  const { root, cwd, ctx, run } = box(t, { TALOS_NO_GLOBAL_CONFIG: "0", TALOS_SANDBOX: "1", TALOS_SANDBOX_NETWORK: network ? "1" : "0" });
  ctx.env!["TALOS_CONFIG_DIR"] = join(cwd, "config");
  saveSandboxPolicy(ctx.env, { enabled: true, network, protectCredentials: true, writePaths: [], denyReadPaths: [], ...(network ? { allowedDomains: [] } : {}) });
  const outside = join(root, "protected.txt");
  writeFileSync(outside, "unchanged");
  await run("cd pkg");
  assert.ok(same(await run("pwd"), join(cwd, "pkg")));
  assert.match(await run("cd inner; false"), /\(uscita 1\)$/);
  assert.ok(same(await run("pwd"), join(cwd, "pkg", "inner")));
  await run(`printf changed > '${outside}'`);
  assert.equal(readFileSync(outside, "utf8"), "unchanged");
});

const PWD = `node -e "console.log(process.cwd())"`;
const same = (a: string, b: string) => process.platform === "win32" ? a.trim().toLowerCase() === b.toLowerCase() : a.trim() === b;

function box(t: { after(fn: () => void): void }, env: NodeJS.ProcessEnv = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "talos-shell-cwd-")));
  const cwd = join(root, "app");
  mkdirSync(join(cwd, "pkg", "inner"), { recursive: true });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const ctx: ToolContext = { cwd, sessionId: `s-cwd-${Math.random()}`, env: { ...process.env, ...env }, signal: new AbortController().signal, confirm: async () => true };
  const run = async (command: string, extra: Record<string, unknown> = {}) => textFromMcpToolResult(normalizeMcpToolResult(await bashTool.handler({ command, ...extra }, ctx)));
  return { root, cwd, ctx, run };
}

test("un cd vale anche per i comandi successivi della stessa sessione", async t => {
  const { cwd, run } = box(t);
  await run("cd pkg");
  assert.ok(same(await run(PWD), join(cwd, "pkg")), "il comando dopo parte da pkg");
  await run("cd inner");
  assert.ok(same(await run(PWD), join(cwd, "pkg", "inner")));
});

test("il codice di uscita resta quello del comando anche con il cd tracciato", async t => {
  const { cwd, run } = box(t);
  assert.match(await run(`cd pkg && node -e "process.exit(3)"`), /\(uscita 3\)$/);
  assert.ok(same(await run(PWD), join(cwd, "pkg")), "la cartella si aggiorna anche se il comando fallisce");
});

test("un cd fuori dalle cartelle autorizzate riporta la shell alla cartella di lavoro", async t => {
  const { cwd, run } = box(t);
  const out = await run("cd ..");
  assert.match(out, /e' fuori dalle cartelle autorizzate: la shell riparte da /);
  assert.ok(same(await run(PWD), cwd));
});

test("anche con PowerShell il cd resta e il codice di uscita e' preservato", { skip: process.platform !== "win32" && "solo Windows" }, async t => {
  const { cwd, run } = box(t);
  await run("Set-Location pkg", { shell: "powershell" });
  assert.ok(same(await run(PWD, { shell: "powershell" }), join(cwd, "pkg")));
  assert.match(await run("exit 4", { shell: "powershell" }), /\(uscita 4\)$/);
});

test("i comandi in background partono dalla cartella corrente ma non la spostano", async t => {
  const { cwd, run, ctx } = box(t);
  await run("cd pkg");
  const started = await run(`${PWD}; cd inner`, { background: true, yield_time_ms: 5000 });
  const id = /shell\d+/.exec(started)?.[0];
  if (id) { for (let i = 0; i < 50 && backgroundManager.get(id)?.status === "running"; i += 1) await new Promise(r => setTimeout(r, 100)); }
  const output = id ? backgroundManager.get(id)!.output : started;
  assert.ok(same(output.split(/\r?\n/).find(Boolean) ?? "", join(cwd, "pkg")), output);
  assert.ok(same(await run(PWD), join(cwd, "pkg")), "il cd del background non ha spostato la shell");
  void ctx;
});

test("CwdChanged follows actual shell directory changes, not command strings or detached work", async t => {
  const { cwd, ctx } = box(t), events: Record<string, unknown>[] = [];
  const context = { ...ctx, emitLifecycle: async (event: string, data: Record<string, unknown>) => { if (event === 'CwdChanged') events.push(data); return []; } };
  const run = async (command: string) => bashTool.handler({ command }, context);
  await run("printf 'cd pkg'"); assert.equal(events.length, 0);
  await run('cd pkg'); assert.equal(events.length, 1); assert.equal(events[0]?.old_cwd, cwd); assert.equal(events[0]?.new_cwd, join(cwd,'pkg'));
  await run('pwd'); assert.equal(events.length, 1);
  await run('cd missing-directory'); assert.equal(events.length, 1);
  await run('cd inner; false'); assert.equal(events.length, 2); assert.equal(events[1]?.new_cwd, join(cwd,'pkg','inner'));
});

test("host-authorized external shell cwd persists without a misleading reset warning", async t => {
  const { root, ctx, run } = box(t);
  const outside = join(root, "frames"); mkdirSync(outside);
  let roots: string[] = [];
  Object.assign(ctx, {
    currentFsRoots: () => roots,
    authorizeShellCwd: async (path: string) => { roots = [...roots, path]; },
  });
  assert.doesNotMatch(await run(`cd '${outside}'`), /fuori dalle cartelle autorizzate/);
  assert.ok(same(await run(PWD), outside));
});

test("a host-denied shell directory still resets without hanging command completion", async t => {
  const { root, cwd, ctx, run } = box(t);
  Object.assign(ctx, { authorizeShellCwd: async () => { throw new Error("host policy denies read"); } });
  assert.match(await run(`cd '${root}'`), /fuori dalle cartelle autorizzate/);
  assert.ok(same(await run(PWD), cwd));
});
