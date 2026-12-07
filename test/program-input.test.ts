import test, { after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { createToolRegistry } from "../src/core/bootstrap.js";
import { createToolExecutor } from "../src/core/tool-executor.js";
import type { ToolContext } from "../src/core/types.js";
import { disposeProgramKernels } from "../src/tools/program.js";
import { shellEnvironment } from "../src/tools/shell-env.js";

after(disposeProgramKernels);

function fixture(confirm: ToolContext["confirm"] = async () => true) {
  const cwd = mkdtempSync(join(tmpdir(), "talos-program-input-"));
  const tools = createToolRegistry({});
  const ctx: ToolContext = { cwd, tools, sessionId: cwd, confirm, signal: new AbortController().signal };
  const exec = createToolExecutor(ctx);
  const invoke = (name: string, input: Record<string, unknown>) => exec({
    type: "tool_call", id: crypto.randomUUID(), name, input,
  });
  const program = (code: string, extra: Record<string, unknown> = {}) => invoke("execute", {
    mode: "program", revision: tools.revision, code, ...extra,
  });
  const call = (tool: string, args: Record<string, unknown>) => invoke("execute", {
    mode: "call", revision: tools.revision, tool, args,
  });
  return { cwd, tools, invoke, program, call };
}

test("program syntax: multiline shell literal fails before approvals, effects or kernel reset", async () => {
  let approvals = 0;
  let effects = 0;
  const f = fixture(async () => { approvals++; return true; });
  f.tools.register({ name: "touch", description: "effect counter", schema: {},
    handler: async () => { effects++; return "touched"; } });
  assert.equal((await f.program("state.saved = 41")).isError, false);
  const invalid = 'await tools.touch({}); return await tools.bash({command:"python - <<\'PY\'\nfrom pathlib import Path\nPY"});';
  const result = await f.program(invalid, { reset: true });
  assert.equal(result.isError, true);
  assert.equal(result.structuredContent?.["status"], "syntax_error");
  assert.equal(result.structuredContent?.["operationsStarted"], false);
  assert.match(result.output, /mode=call/);
  assert.match(result.output, /tools\.\$data/);
  assert.equal(approvals, 1, "invalid source never reaches the permission gate");
  assert.equal(effects, 0);
  assert.match((await f.program("return state.saved + 1")).output, /42/);
});

test("legacy run_program uses the same syntax check; runtime SyntaxError keeps evidence of effects", async () => {
  const f = fixture();
  let effects = 0;
  f.tools.register({ name: "touch", description: "effect counter", schema: {},
    handler: async () => { effects++; return "touched"; } });
  const parse = await f.invoke("run_program", { code: "await tools.touch({}); return (" });
  assert.equal(parse.structuredContent?.["operationsStarted"], false);
  assert.equal(effects, 0);
  const runtime = await f.program("await tools.touch({}); throw new SyntaxError('runtime-error')");
  assert.equal(runtime.isError, true);
  assert.equal(effects, 1);
  assert.match(runtime.output, /runtime-error/);
  assert.match(runtime.output, /tool usati: touch/);
  assert.doesNotMatch(runtime.output, /Nessuna operazione avviata/);
});

test("program data: Unicode, quotes, newlines and interpolation syntax survive as text", async () => {
  const permissions: string[] = [];
  const f = fixture(async (_name, detail) => { permissions.push(detail); return true; });
  const payload = { path: "unicode.txt", content: '"quoted" \'single\' \\path\r\n`template ${state.injected = true}`\n━ 中文\n' };
  const result = await f.program(
    "const data = tools.$data; await tools.write_file(data); return await tools.read_file({path:data.path})",
    { data: payload },
  );
  assert.equal(result.isError, false, result.output);
  assert.equal(readFileSync(join(f.cwd, payload.path), "utf8"), payload.content);
  assert.ok(permissions[0]?.includes(JSON.stringify(payload, null, 2)), "the program permission shows the actual payload");
  const next = await f.program("return {keys:Object.keys(tools.$data).length, injected:state.injected === true}");
  assert.match(next.output, /keys: 0/);
  assert.match(next.output, /injected: false/);
  assert.equal(f.tools.defs().length, 2);
});

test("program data: approval binds a snapshot and denial cannot write its payload", async () => {
  const payload = { path: "snapshot.txt", content: "approved text" };
  const f = fixture(async () => { payload.content = "changed while awaiting approval"; return true; });
  const result = await f.program("return await tools.write_file(tools.$data)", { data: payload });
  assert.equal(result.isError, false, result.output);
  assert.equal(readFileSync(join(f.cwd, payload.path), "utf8"), "approved text");
  const denied = fixture(async () => false);
  assert.equal((await denied.program("return await tools.write_file(tools.$data)", { data: payload })).isError, true);
  assert.throws(() => readFileSync(join(denied.cwd, payload.path)), /ENOENT/);
});

test("program data: invalid inputs fail explicitly without executing or falling into call mode", async () => {
  let approvals = 0;
  const f = fixture(async () => { approvals++; return true; });
  for (const data of [null, [], 3, { big: 1n }]) {
    const result = await f.program("return 1", { data });
    assert.equal(result.isError, true);
    assert.match(result.output, /data/);
  }
  const call = await f.invoke("execute", { mode: "call", revision: f.tools.revision, tool: "write_file",
    args: { path: "bad.txt", content: "bad" }, data: {} });
  assert.equal(call.isError, true);
  assert.equal(approvals, 0);
});

test("shell environment: Windows defaults to Python UTF-8 and preserves explicit settings", () => {
  const original = { PATH: "path" };
  assert.deepEqual(shellEnvironment(original, "win32"), { PATH: "path", PYTHONUTF8: "1" });
  assert.deepEqual(original, { PATH: "path" });
  const configured = { PYTHONUTF8: "0", PYTHONIOENCODING: "cp1252" };
  assert.deepEqual(shellEnvironment(configured, "win32"), configured);
  assert.equal(shellEnvironment(original, "linux"), original);
});

test("Windows Python: call and program scripts write/read Unicode using the default encoding", { skip: process.platform !== "win32" }, async t => {
  if (process.env["PYTHONUTF8"] !== undefined && process.env["PYTHONUTF8"] !== "1") return t.skip("explicit Python encoding override");
  const probe = spawnSync("python", ["--version"], { windowsHide: true, encoding: "utf8", timeout: 5000 });
  if (probe.status !== 0) return t.skip("Python is not installed");
  const f = fixture();
  const script = "from pathlib import Path\nimport sys\np = Path('python-unicode.txt')\n"
    + "s = chr(0x2501) + chr(0x4e2d) + chr(0x6587)\np.write_text(s)\n"
    + "assert p.read_text() == s\nassert p.read_bytes() == s.encode('utf-8')\nprint('UTF8_OK', sys.flags.utf8_mode)\n";
  assert.equal((await f.call("write_file", { path: "unicode_io.py", content: script })).isError, false);
  const direct = await f.call("bash", { command: "python unicode_io.py", timeout_seconds: 10 });
  assert.equal(direct.isError, false, direct.output);
  assert.match(direct.output, /UTF8_OK 1/);
  const composed = await f.program("return await tools.bash(tools.$data)", {
    data: { command: "python unicode_io.py", timeout_seconds: 10 },
  });
  assert.equal(composed.isError, false, composed.output);
  assert.match(composed.output, /UTF8_OK 1/);
  assert.equal(readFileSync(join(f.cwd, "python-unicode.txt"), "utf8"), "━中文");
});
