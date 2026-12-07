import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { hookEnvironmentFile, plainHookEnvironment } from "../src/hooks/environment.js";
import { runPluginHook } from "../src/plugins/hooks.js";
import { normalizeHookSpec } from "../src/hooks/spec.js";
import { bashTool } from "../src/tools/builtin.js";
import { normalizeMcpToolResult, textFromMcpToolResult } from "../src/mcp/protocol.js";
import { sandboxBackend } from "../src/core/sandbox.js";

test("SessionStart environment reaches later shell commands and remains isolated by session", { skip: process.platform === "win32" }, async () => {
  const cwd = mkdtempSync(join(tmpdir(), "hook-env-")), env = { ...process.env, HOME: cwd, TALOS_CONFIG_DIR: join(cwd, "config") }, signal = new AbortController().signal;
  const hook = normalizeHookSpec({ command: process.execPath, args: ["-e", "require('node:fs').appendFileSync(process.env.CLAUDE_ENV_FILE, 'export TALOS_ENV_TEST=from_hook\\n')"] }, "SessionStart");
  await runPluginHook(hook, { session_id: "owner" }, { cwd, root: cwd, data: cwd, env, options: {}, signal });
  const file = hookEnvironmentFile(env, "owner")!; assert.match(readFileSync(file, "utf8"), /from_hook/);
  const run = async (sessionId: string, sandbox = false) => textFromMcpToolResult(normalizeMcpToolResult(await bashTool.handler({ command: 'printf "%s" "$TALOS_ENV_TEST"', shell: "sh", background: false }, { cwd, env: { ...env, ...(sandbox ? { TALOS_SANDBOX: "1" } : {}) }, sessionId, signal, confirm: async () => true })));
  assert.match(await run("owner"), /from_hook/); assert.doesNotMatch(await run("other"), /from_hook/);
  if (sandboxBackend()) assert.match(await run("owner", true), /from_hook/);
  const forbidden = normalizeHookSpec({ command: process.execPath, args: ["-e", "console.log(JSON.stringify({additionalContext:process.env.CLAUDE_ENV_FILE?'leaked':'hidden'}))"] }, "PreToolUse");
  assert.equal((await runPluginHook(forbidden, { session_id: "owner" }, { cwd, root: cwd, data: cwd, env: { ...env, CLAUDE_ENV_FILE: file }, options: {}, signal }))?.systemAppend, "hidden");
});
test("PowerShell literal parsing never evaluates expressions and rejects the entire nonliteral file", () => {
  assert.deepEqual(plainHookEnvironment("export A='hello world'\ndeclare -x B=\"quoted\\$literal\"\nEMPTY=\n", false), { A: "hello world", B: "quoted$literal", EMPTY: "" });
  assert.equal(plainHookEnvironment('export A=safe\nexport PATH="$PATH:/extra"'), undefined);
  assert.equal(plainHookEnvironment("A=$(touch /tmp/never-evaluate)"), undefined);
  assert.deepEqual(plainHookEnvironment("A=plain\nPATH=/usr/bin\n", true), { A: "plain" });
});
test("session environment rejects symlinks and oversized files before source", () => {
  const cwd = mkdtempSync(join(tmpdir(), "hook-env-validation-")), target = join(cwd, "target"), link = join(cwd, "link");
  writeFileSync(target, "export A=1\n"); symlinkSync(target, link);
  assert.throws(() => hookEnvironmentFile({ CLAUDE_ENV_FILE: link }, "owner"), /non valido/);
  writeFileSync(target, "a".repeat(1024 * 1024 + 1));
  assert.throws(() => hookEnvironmentFile({ CLAUDE_ENV_FILE: target }, "owner"), /1 MiB/);
});

test("CwdChanged variables expire on the next real cd without erasing SessionStart variables", { skip: process.platform === 'win32' }, async () => {
  const { mkdirSync } = await import('node:fs');
  const cwd=mkdtempSync(join(tmpdir(),'hook-cwd-env-'));mkdirSync(join(cwd,'first'));mkdirSync(join(cwd,'second'));
  const env={...process.env,TALOS_CONFIG_DIR:join(cwd,'config')},signal=new AbortController().signal;
  const opts={cwd,root:cwd,data:cwd,env,options:{},signal};
  const startup=normalizeHookSpec({command:process.execPath,args:['-e',"require('node:fs').appendFileSync(process.env.CLAUDE_ENV_FILE,'export STARTUP_VALUE=kept\\n')"]},'SessionStart');
  const changed=normalizeHookSpec({command:process.execPath,args:['-e',"require('node:fs').appendFileSync(process.env.CLAUDE_ENV_FILE,'export CWD_VALUE=temporary\\n')"]},'CwdChanged');
  await runPluginHook(startup,{session_id:'cwd-env-owner'},opts);
  let count=0;
  const ctx={cwd,env,signal,sessionId:'cwd-env-owner',confirm:async()=>true,emitLifecycle:async(event:string)=>{
    if(event==='CwdChanged'&&++count===1)await runPluginHook(changed,{session_id:'cwd-env-owner'},opts);return [];
  }};
  const run=async(command:string)=>textFromMcpToolResult(normalizeMcpToolResult(await bashTool.handler({command,shell:'sh'},ctx)));
  await run('cd first');assert.match(await run('printf "%s/%s" "$STARTUP_VALUE" "$CWD_VALUE"'),/kept\/temporary/);
  await run('cd ../second');assert.match(await run('printf "%s/%s" "$STARTUP_VALUE" "$CWD_VALUE"'),/kept\/$/);
});
